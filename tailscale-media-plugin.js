import os from 'os';
import path from 'path';
import fs from 'fs';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import { buildUnifiedCatalog } from './tools/build-unified-catalog.js';
import { fetchYouTubePlaylistData } from './api/youtube/playlist.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// MIME type map for video, audio, and documents
const mimeMap = {
    '.mp4': 'video/mp4',
    '.mkv': 'video/x-matroska',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.m4v': 'video/mp4',
    '.avi': 'video/x-msvideo',
    '.ts': 'video/mp2t',
    '.flv': 'video/x-flv',
    '.wmv': 'video/x-ms-wmv',
    '.ogv': 'video/ogg',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.pdf': 'application/pdf',
    '.epub': 'application/epub+zip',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml'
};

const videoExtRegex = /\.(mp4|mkv|webm|mov|avi|m4v|ts|flv|wmv|3gp|ogv|mp3|m4a|aac)$/i;

// Natural alphanumeric sort
const naturalSort = (a, b) => (a?.name || '').localeCompare(b?.name || '', undefined, { numeric: true, sensitivity: 'base' });

// Candidate scan roots on this machine
const candidateRoots = [
    'F:\\GATE LECTURES',
    'F:\\1. category',
    'F:\\2. SKILLS',
    'F:\\7. ANIME',
    'F:\\KOCHIKAME DUB',
    'F:\\',
    'E:\\projects',
    'E:\\',
    'D:\\',
    'C:\\',
    path.join(os.homedir(), 'Downloads'),
    path.join(os.homedir(), 'Videos'),
    path.join(os.homedir(), 'Desktop'),
    path.join(os.homedir(), 'Documents')
];

// Persistent catalog path
const dataDir = path.join(__dirname, 'data');
const catalogFile = path.join(dataDir, 'courses-catalog.json');

// Ensure data directory exists
if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
}

// In-memory catalog and file mapping
let catalog = {
    version: 1,
    lastUpdated: Date.now(),
    courses: [],
    progress: {},
    appState: {},
    scanRoots: candidateRoots.filter(r => fs.existsSync(r))
};

// Map of lectureId -> absoluteDiskFilePath
const lectureFileMap = new Map();
// Cache folderName -> diskPath
const folderDiskMap = new Map();

// Cached serialized lightweight /api/courses response (invalidated on catalog save)
let cachedCoursesResponseJson = null;
let cachedCoursesResponseVersion = 0;

function invalidateCoursesApiCache() {
    cachedCoursesResponseJson = null;
    cachedCoursesResponseVersion = 0;
}

function detectImageMimeType(filePath) {
    try {
        const fd = fs.openSync(filePath, 'r');
        const buf = Buffer.alloc(12);
        const bytesRead = fs.readSync(fd, buf, 0, 12, 0);
        fs.closeSync(fd);
        if (bytesRead >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
            return 'image/jpeg';
        }
        if (bytesRead >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
            return 'image/png';
        }
        if (bytesRead >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
            return 'image/webp';
        }
        if (bytesRead >= 6 && (buf.toString('ascii', 0, 6) === 'GIF87a' || buf.toString('ascii', 0, 6) === 'GIF89a')) {
            return 'image/gif';
        }
    } catch (e) {}
    return 'image/png';
}

function extractBase64Payload(dataUrl) {
    if (typeof dataUrl !== 'string') return null;
    const m = dataUrl.match(/^data:[^;,]+;base64,(.+)$/s);
    return m ? m[1] : null;
}

function serveStaticThumbnail(req, res, filePath) {
    if (!fs.existsSync(filePath)) {
        res.statusCode = 404;
        res.end('Thumbnail not found');
        return;
    }
    try {
        const stat = fs.statSync(filePath);
        const etag = `"${stat.size}-${Math.floor(stat.mtimeMs)}"`;
        res.setHeader('ETag', etag);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        if (req.headers['if-none-match'] === etag) {
            res.statusCode = 304;
            res.end();
            return;
        }
        res.setHeader('Content-Type', detectImageMimeType(filePath));
        res.setHeader('Content-Length', stat.size);
        fs.createReadStream(filePath).pipe(res);
    } catch (e) {
        res.statusCode = 500;
        res.end('Error reading thumbnail');
    }
}

function saveCatalogToDisk() {
    try {
        catalog.lastUpdated = Date.now();
        invalidateCoursesApiCache();
        fs.writeFileSync(catalogFile, JSON.stringify(catalog, null, 2), 'utf8');
    } catch (err) {
        console.error('[TailscaleMediaServer] Failed to save catalog:', err.message);
    }
}

function loadCatalogFromDisk() {
    try {
        if (fs.existsSync(catalogFile)) {
            const raw = fs.readFileSync(catalogFile, 'utf8');
            const parsed = JSON.parse(raw);
            if (parsed && Array.isArray(parsed.courses)) {
                catalog = parsed;
                // Rebuild in-memory file index
                rebuildFileIndex();
                console.log(`[TailscaleMediaServer] Loaded ${catalog.courses.length} courses from disk catalog.`);
                return true;
            }
        }
    } catch (err) {
        console.warn('[TailscaleMediaServer] Could not parse existing catalog file:', err.message);
    }
    return false;
}

function rebuildFileIndex() {
    lectureFileMap.clear();
    if (catalog.lectureFileMap && typeof catalog.lectureFileMap === 'object') {
        for (const [id, p] of Object.entries(catalog.lectureFileMap)) {
            if (fs.existsSync(p)) {
                lectureFileMap.set(String(id), p);
            }
        }
    }
    for (const course of catalog.courses || []) {
        if (course.diskPath && fs.existsSync(course.diskPath)) {
            folderDiskMap.set(course.title, course.diskPath);
            if (course.folderName) folderDiskMap.set(course.folderName, course.diskPath);
        }
        for (const lecture of course.lectures || []) {
            if (lecture.diskPath && fs.existsSync(lecture.diskPath)) {
                lectureFileMap.set(String(lecture.id), lecture.diskPath);
            }
        }
    }
}

// Locate a folder name across candidate roots
function findFolderOnDisk(folderName) {
    if (!folderName) return null;
    const cleanName = folderName.trim();

    if (folderDiskMap.has(cleanName)) {
        const cached = folderDiskMap.get(cleanName);
        if (cached && fs.existsSync(cached)) return cached;
    }

    // Direct path check if folderName is already an absolute path
    if (path.isAbsolute(cleanName) && fs.existsSync(cleanName) && fs.statSync(cleanName).isDirectory()) {
        folderDiskMap.set(cleanName, cleanName);
        return cleanName;
    }

    const roots = [...(catalog.scanRoots || []), ...candidateRoots];
    const uniqueRoots = Array.from(new Set(roots));

    for (const root of uniqueRoots) {
        try {
            if (!fs.existsSync(root)) continue;

            // 1. Direct match
            const direct = path.join(root, cleanName);
            if (fs.existsSync(direct) && fs.statSync(direct).isDirectory()) {
                folderDiskMap.set(cleanName, direct);
                return direct;
            }

            // 2. Search 1 level down
            const subdirs = fs.readdirSync(root, { withFileTypes: true });
            for (const dirent of subdirs) {
                if (dirent.isDirectory()) {
                    const subMatch = path.join(root, dirent.name, cleanName);
                    if (fs.existsSync(subMatch) && fs.statSync(subMatch).isDirectory()) {
                        folderDiskMap.set(cleanName, subMatch);
                        return subMatch;
                    }
                }
            }
        } catch (e) {
            // Ignore access errors on protected folders
        }
    }
    return null;
}

// Recursively scan a disk directory into a full CourseFlix course structure
function scanDiskDirectory(folderPath, courseTitle = null) {
    if (!fs.existsSync(folderPath)) {
        throw new Error(`Directory does not exist: ${folderPath}`);
    }

    const stat = fs.statSync(folderPath);
    if (!stat.isDirectory()) {
        throw new Error(`Path is not a directory: ${folderPath}`);
    }

    const finalTitle = courseTitle || path.basename(folderPath) || 'Course';
    const chapters = {};
    const lectures = [];

    function recurse(currentDir, currentRelPath) {
        const chapterName = currentRelPath || 'Main Content';
        if (!chapters[chapterName]) {
            chapters[chapterName] = { name: chapterName, lectures: [] };
        }

        let dirents = [];
        try {
            dirents = fs.readdirSync(currentDir, { withFileTypes: true });
            dirents.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
        } catch (e) {
            console.warn(`[TailscaleMediaServer] Could not read directory ${currentDir}:`, e.message);
            return;
        }

        for (const dirent of dirents) {
            const fullPath = path.join(currentDir, dirent.name);
            const nextRelPath = currentRelPath ? `${currentRelPath}/${dirent.name}` : dirent.name;

            if (dirent.isDirectory()) {
                recurse(fullPath, nextRelPath);
            } else if (dirent.isFile() && videoExtRegex.test(dirent.name)) {
                try {
                    const fileStat = fs.statSync(fullPath);
                    const ext = path.extname(dirent.name);
                    const rawName = path.basename(dirent.name, ext);
                    const id = `${dirent.name}_${fileStat.size}_${Math.floor(fileStat.mtimeMs)}`;

                    const lecture = {
                        id,
                        name: rawName,
                        displayName: rawName,
                        duration: 0, // Duration measured dynamically on client or enriched in background
                        chapter: chapterName,
                        relativePath: nextRelPath,
                        diskPath: fullPath,
                        fileSize: fileStat.size,
                        lastModified: fileStat.mtimeMs
                    };

                    chapters[chapterName].lectures.push(lecture);
                    lectures.push(lecture);
                    lectureFileMap.set(String(id), fullPath);
                } catch (err) {
                    console.warn(`[TailscaleMediaServer] Error processing file ${fullPath}:`, err.message);
                }
            }
        }
    }

    recurse(folderPath, '');

    const sortedChapters = Object.values(chapters)
        .filter(ch => ch.lectures.length > 0)
        .sort((a, b) => naturalSort(a, b));

    const courseId = Date.now() + Math.floor(Math.random() * 1000);

    const course = {
        id: courseId,
        title: finalTitle,
        folderName: path.basename(folderPath),
        diskPath: folderPath,
        isLinked: true,
        isServerBacked: true,
        videoCount: lectures.length,
        totalDuration: 0,
        chapters: sortedChapters,
        lectures: lectures,
        subCourseData: {}
    };

    folderDiskMap.set(finalTitle, folderPath);
    return course;
}

// Get Tailscale network details
function getTailscaleInfo() {
    let tailscaleIp = null;
    let tailscaleHostname = null;

    // 1. Try tailscale CLI
    try {
        const ipOut = execSync('tailscale ip -4', { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], timeout: 2000 });
        if (ipOut && ipOut.trim()) {
            tailscaleIp = ipOut.trim().split('\n')[0].trim();
        }
    } catch (e) {}

    try {
        const statusOut = execSync('tailscale status --json', { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], timeout: 2000 });
        if (statusOut) {
            const parsed = JSON.parse(statusOut);
            if (parsed.Self) {
                if (!tailscaleIp && parsed.Self.TailscaleIPs && parsed.Self.TailscaleIPs[0]) {
                    tailscaleIp = parsed.Self.TailscaleIPs[0];
                }
                if (parsed.Self.HostName) {
                    tailscaleHostname = parsed.Self.HostName;
                }
            }
        }
    } catch (e) {}

    // 2. Fallback to network interfaces scan for 100.x.y.z
    if (!tailscaleIp) {
        const interfaces = os.networkInterfaces();
        for (const name of Object.keys(interfaces)) {
            for (const iface of interfaces[name]) {
                if (iface.family === 'IPv4' && !iface.internal) {
                    if (iface.address.startsWith('100.')) {
                        tailscaleIp = iface.address;
                        break;
                    }
                }
            }
            if (tailscaleIp) break;
        }
    }

    // 3. Fallback hostname
    if (!tailscaleHostname) {
        tailscaleHostname = os.hostname();
    }

    // Get all local IPv4 addresses
    const localIps = [];
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name]) {
            if (iface.family === 'IPv4' && !iface.internal) {
                localIps.push(iface.address);
            }
        }
    }

    return {
        tailscaleIp: tailscaleIp || '100.83.20.17',
        tailscaleHostname: tailscaleHostname || 'internet',
        localIps,
        port: 5173
    };
}

// Initial auto-seed from known folders if catalog is empty
function autoSeedCatalogIfEmpty() {
    if (catalog.courses && catalog.courses.length > 0) return;

    const backupJson = path.join(dataDir, 'backup.json');
    if (fs.existsSync(backupJson)) {
        console.log('[TailscaleMediaServer] Building rich authoritative catalog from backup.json...');
        try {
            catalog = buildUnifiedCatalog();
            rebuildFileIndex();
            return;
        } catch (e) {
            console.error('[TailscaleMediaServer] Error building from backup:', e);
        }
    }

    console.log('[TailscaleMediaServer] Catalog is empty. Checking F:\\GATE LECTURES for automatic course discovery...');
    const defaultRoot = 'F:\\GATE LECTURES';
    if (fs.existsSync(defaultRoot)) {
        try {
            const subdirs = fs.readdirSync(defaultRoot, { withFileTypes: true });
            for (const dirent of subdirs) {
                if (dirent.isDirectory()) {
                    const courseDir = path.join(defaultRoot, dirent.name);
                    try {
                        const course = scanDiskDirectory(courseDir, dirent.name);
                        if (course.videoCount > 0) {
                            catalog.courses.push(course);
                            console.log(`[TailscaleMediaServer] Auto-discovered course: "${course.title}" (${course.videoCount} videos)`);
                        }
                    } catch (e) {
                        console.warn(`[TailscaleMediaServer] Skipping ${courseDir}:`, e.message);
                    }
                }
            }
            if (catalog.courses.length > 0) {
                saveCatalogToDisk();
                console.log(`[TailscaleMediaServer] Auto-seeded ${catalog.courses.length} courses from ${defaultRoot}.`);
            }
        } catch (e) {
            console.warn('[TailscaleMediaServer] Error scanning default root:', e.message);
        }
    }
}

export function tailscaleSyncPlugin() {
    loadCatalogFromDisk();
    autoSeedCatalogIfEmpty();

    const attachApiMiddleware = (server, port) => {
        const netInfo = getTailscaleInfo();
        const activePort = port || netInfo.port;

        console.log('\n========================================================================');
        console.log('  🚀 CourseFlix Tailscale & Multi-Device Streaming Server is Active!');
        console.log('');
        console.log('  🌐 Tailscale Network (Watch from Phone, Tablet, or any Device):');
        console.log(`     👉 http://${netInfo.tailscaleIp}:${activePort}`);
        console.log(`     👉 http://${netInfo.tailscaleHostname}:${activePort}`);
        console.log('');
        console.log('  💻 Localhost (This PC):');
        console.log(`     👉 http://localhost:${activePort}`);
        if (netInfo.localIps.length > 0) {
            console.log(`     👉 http://${netInfo.localIps[0]}:${activePort} (Local Wi-Fi)`);
        }
        console.log('========================================================================\n');

        server.middlewares.use(async (req, res, next) => {
                const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

                // Enable CORS for all API calls
                res.setHeader('Access-Control-Allow-Origin', '*');
                res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE');
                res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range, Authorization');

                if (req.method === 'OPTIONS') {
                    res.statusCode = 200;
                    res.end();
                    return;
                }

                // Helper to parse JSON body
                const getJsonBody = () => new Promise((resolve) => {
                    let body = '';
                    req.on('data', chunk => { body += chunk; });
                    req.on('end', () => {
                        try {
                            resolve(JSON.parse(body || '{}'));
                        } catch (e) {
                            resolve(null);
                        }
                    });
                });

                // 1. Network / Tailscale Status Endpoint
                if (url.pathname === '/api/network-info' || url.pathname === '/api/tailscale-status') {
                    res.setHeader('Content-Type', 'application/json');
                    res.end(JSON.stringify(getTailscaleInfo()));
                    return;
                }

                // 2. GET /api/courses - List all courses in server catalog (strip inline base64 thumbnails so mobile/Tailscale & desktop load fast)
                if (url.pathname === '/api/courses' && req.method === 'GET') {
                    const currentVersion = catalog.lastUpdated || 1;
                    if (!cachedCoursesResponseJson || cachedCoursesResponseVersion !== currentVersion) {
                        const lightweightCourses = (catalog.courses || []).map(c => {
                            const clone = { ...c };
                            if (clone.thumbnail && clone.thumbnail.startsWith('data:')) {
                                if (!clone.thumbnailFilename) {
                                    try {
                                        const b64 = extractBase64Payload(clone.thumbnail);
                                        if (b64) {
                                            const fname = `thumb_${clone.id}.png`;
                                            const dir = path.join(dataDir, 'thumbnails');
                                            if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
                                            fs.writeFileSync(path.join(dir, fname), Buffer.from(b64, 'base64'));
                                            clone.thumbnailFilename = fname;
                                            c.thumbnailFilename = fname;
                                        }
                                    } catch (e) {}
                                }
                                if (clone.thumbnailFilename) {
                                    delete clone.thumbnail;
                                }
                            }
                            if (clone.subCourseData && typeof clone.subCourseData === 'object') {
                                const subClone = {};
                                for (const [subKey, subVal] of Object.entries(clone.subCourseData)) {
                                    if (!subVal || typeof subVal !== 'object') {
                                        subClone[subKey] = subVal;
                                        continue;
                                    }
                                    const sCopy = { ...subVal };
                                    if (sCopy.thumbnail && sCopy.thumbnail.startsWith('data:')) {
                                        if (!sCopy.thumbnailFilename) {
                                            try {
                                                const b64 = extractBase64Payload(sCopy.thumbnail);
                                                if (b64) {
                                                    const safeKey = subKey.replace(/[^a-zA-Z0-9_-]/g, '_');
                                                    const fname = `sub_${clone.id}_${safeKey}.png`;
                                                    const dir = path.join(dataDir, 'sub_thumbnails');
                                                    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
                                                    fs.writeFileSync(path.join(dir, fname), Buffer.from(b64, 'base64'));
                                                    sCopy.thumbnailFilename = fname;
                                                    subVal.thumbnailFilename = fname;
                                                }
                                            } catch (e) {}
                                        }
                                        if (sCopy.thumbnailFilename) {
                                            delete sCopy.thumbnail;
                                        }
                                    }
                                    subClone[subKey] = sCopy;
                                }
                                clone.subCourseData = subClone;
                            }
                            return clone;
                        });
                        cachedCoursesResponseJson = JSON.stringify({
                            success: true,
                            count: lightweightCourses.length,
                            courses: lightweightCourses,
                            deletedCourseIds: catalog.deletedCourseIds || []
                        });
                        cachedCoursesResponseVersion = currentVersion;
                    }
                    res.setHeader('Content-Type', 'application/json');
                    res.setHeader('Cache-Control', 'no-cache');
                    res.end(cachedCoursesResponseJson);
                    return;
                }

                // 2b. POST /api/courses/delete - Delete a course from server catalog
                if (url.pathname === '/api/courses/delete' && req.method === 'POST') {
                    const body = await getJsonBody();
                    const targetId = body && body.id !== undefined ? String(body.id) : null;
                    if (targetId) {
                        catalog.courses = (catalog.courses || []).filter(c => String(c.id) !== targetId);
                        if (!Array.isArray(catalog.deletedCourseIds)) catalog.deletedCourseIds = [];
                        if (!catalog.deletedCourseIds.includes(targetId)) {
                            catalog.deletedCourseIds.push(targetId);
                        }
                        saveCatalogToDisk();
                    }
                    res.setHeader('Content-Type', 'application/json');
                    res.end(JSON.stringify({ success: true, count: catalog.courses.length }));
                    return;
                }

                // 3. POST /api/sync/courses - Sync multiple courses from host's IndexedDB
                if (url.pathname === '/api/sync/courses' && req.method === 'POST') {
                    const payload = await getJsonBody();
                    const courses = Array.isArray(payload) ? payload : (payload && payload.courses ? payload.courses : []);
                    const deletedSet = new Set((catalog.deletedCourseIds || []).map(String));

                    let updated = 0;
                    for (const incoming of courses) {
                        if (!incoming || !incoming.title) continue;
                        if (incoming.id !== undefined && deletedSet.has(String(incoming.id))) continue;

                        const isYt = !!(incoming.isYouTubeCourse || incoming.courseType === 'youtube');
                        let diskPath = isYt ? null : incoming.diskPath;
                        if (!isYt && !diskPath) {
                            diskPath = findFolderOnDisk(incoming.folderName || incoming.title);
                        }

                        // Check if existing course in catalog (YouTube courses match strictly by ID)
                        const existingIdx = isYt
                            ? catalog.courses.findIndex(c => String(c.id) === String(incoming.id))
                            : catalog.courses.findIndex(c => !c.isYouTubeCourse && (String(c.id) === String(incoming.id) || c.title === incoming.title));
                        const mergedCourse = {
                            ...incoming,
                            diskPath: diskPath || incoming.diskPath || null,
                            isLinked: true,
                            isServerBacked: true
                        };

                        // Strip non-serializable FileSystemHandles if any
                        delete mergedCourse.handle;
                        if (Array.isArray(mergedCourse.lectures)) {
                            for (const l of mergedCourse.lectures) {
                                delete l.handle;
                                delete l.file;
                                // If diskPath is available, resolve lecture diskPath
                                if (diskPath && typeof diskPath === 'string' && !l.diskPath) {
                                    const sub = l.chapter && l.chapter !== 'Main Content' ? String(l.chapter) : '';
                                    const fileName = l.relativePath || l.name || (l.id ? String(l.id).split('_')[0] : '');
                                    if (fileName) {
                                        const candidate = path.join(diskPath, ...sub.split('/').filter(Boolean), String(fileName));
                                        if (fs.existsSync(candidate)) {
                                            l.diskPath = candidate;
                                            lectureFileMap.set(String(l.id), candidate);
                                        }
                                    }
                                } else if (l.diskPath && fs.existsSync(l.diskPath)) {
                                    lectureFileMap.set(String(l.id), l.diskPath);
                                }
                            }
                        }

                        if (existingIdx !== -1) {
                            catalog.courses[existingIdx] = { ...catalog.courses[existingIdx], ...mergedCourse };
                        } else {
                            catalog.courses.push(mergedCourse);
                        }
                        updated++;
                    }

                    saveCatalogToDisk();
                    res.setHeader('Content-Type', 'application/json');
                    res.end(JSON.stringify({ success: true, updated, total: catalog.courses.length }));
                    return;
                }

                // 4. POST /api/sync/course - Sync single course
                if (url.pathname === '/api/sync/course' && req.method === 'POST') {
                    const incoming = await getJsonBody();
                    if (!incoming || !incoming.title) {
                        res.statusCode = 400;
                        res.end(JSON.stringify({ error: 'Invalid course object' }));
                        return;
                    }

                    const isYt = !!(incoming.isYouTubeCourse || incoming.courseType === 'youtube');
                    let diskPath = isYt ? null : incoming.diskPath;
                    if (!isYt && !diskPath) {
                        diskPath = findFolderOnDisk(incoming.folderName || incoming.title);
                    }

                    const existingIdx = isYt
                        ? catalog.courses.findIndex(c => String(c.id) === String(incoming.id))
                        : catalog.courses.findIndex(c => !c.isYouTubeCourse && (String(c.id) === String(incoming.id) || c.title === incoming.title));
                    const mergedCourse = {
                        ...incoming,
                        diskPath: diskPath || incoming.diskPath || null,
                        isLinked: true,
                        isServerBacked: true
                    };

                    delete mergedCourse.handle;
                    if (Array.isArray(mergedCourse.lectures)) {
                        for (const l of mergedCourse.lectures) {
                            delete l.handle;
                            delete l.file;
                            if (diskPath && typeof diskPath === 'string' && !l.diskPath) {
                                const sub = l.chapter && l.chapter !== 'Main Content' ? String(l.chapter) : '';
                                const fileName = l.relativePath || l.name || (l.id ? String(l.id).split('_')[0] : '');
                                if (fileName) {
                                    const candidate = path.join(diskPath, ...sub.split('/').filter(Boolean), String(fileName));
                                    if (fs.existsSync(candidate)) {
                                        l.diskPath = candidate;
                                        lectureFileMap.set(String(l.id), candidate);
                                    }
                                }
                            } else if (l.diskPath && fs.existsSync(l.diskPath)) {
                                lectureFileMap.set(String(l.id), l.diskPath);
                            }
                        }
                    }

                    if (existingIdx !== -1) {
                        catalog.courses[existingIdx] = { ...catalog.courses[existingIdx], ...mergedCourse };
                    } else {
                        catalog.courses.push(mergedCourse);
                    }

                    saveCatalogToDisk();
                    res.setHeader('Content-Type', 'application/json');
                    res.end(JSON.stringify({ success: true, course: mergedCourse }));
                    return;
                }

                // 5. POST /api/courses/add-folder - Add folder by disk path on host
                if (url.pathname === '/api/courses/add-folder' && req.method === 'POST') {
                    const { folderPath, title } = await getJsonBody();
                    if (!folderPath || !fs.existsSync(folderPath)) {
                        res.statusCode = 400;
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify({ error: `Directory not found on host: ${folderPath}` }));
                        return;
                    }

                    try {
                        const newCourse = scanDiskDirectory(folderPath, title);
                        const existingIdx = catalog.courses.findIndex(c => c.diskPath === folderPath || c.title === newCourse.title);
                        if (existingIdx !== -1) {
                            catalog.courses[existingIdx] = newCourse;
                        } else {
                            catalog.courses.push(newCourse);
                        }

                        saveCatalogToDisk();
                        console.log(`[TailscaleMediaServer] Added course from path: "${newCourse.title}" (${newCourse.videoCount} videos)`);

                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify({ success: true, course: newCourse }));
                    } catch (err) {
                        res.statusCode = 500;
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify({ error: err.message }));
                    }
                    return;
                }

                // 6. POST /api/courses/auto-scan - Scan a root folder for all subfolders containing videos
                if (url.pathname === '/api/courses/auto-scan' && req.method === 'POST') {
                    const { rootPath } = await getJsonBody() || {};
                    const targetRoot = rootPath || 'F:\\GATE LECTURES';

                    if (!fs.existsSync(targetRoot)) {
                        res.statusCode = 400;
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify({ error: `Directory not found: ${targetRoot}` }));
                        return;
                    }

                    const added = [];
                    try {
                        const subdirs = fs.readdirSync(targetRoot, { withFileTypes: true });
                        for (const dirent of subdirs) {
                            if (dirent.isDirectory()) {
                                const courseDir = path.join(targetRoot, dirent.name);
                                try {
                                    const course = scanDiskDirectory(courseDir, dirent.name);
                                    if (course.videoCount > 0) {
                                        const existingIdx = catalog.courses.findIndex(c => c.diskPath === courseDir || c.title === course.title);
                                        if (existingIdx !== -1) {
                                            catalog.courses[existingIdx] = course;
                                        } else {
                                            catalog.courses.push(course);
                                        }
                                        added.push(course);
                                    }
                                } catch (e) {
                                    // Skip folders that fail to scan
                                }
                            }
                        }

                        saveCatalogToDisk();
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify({ success: true, addedCount: added.length, total: catalog.courses.length, added }));
                    } catch (err) {
                        res.statusCode = 500;
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify({ error: err.message }));
                    }
                    return;
                }

                // 7. GET /api/browse-folders - Browse directories on the host
                if (url.pathname === '/api/browse-folders' && req.method === 'GET') {
                    const requestedPath = url.searchParams.get('path');
                    const drives = ['C:\\', 'D:\\', 'E:\\', 'F:\\'].filter(d => fs.existsSync(d));

                    if (!requestedPath) {
                        // Return top-level roots and candidate course folders
                        const quickDirs = candidateRoots.filter(r => fs.existsSync(r)).map(r => ({
                            name: path.basename(r) || r,
                            path: r,
                            isDirectory: true
                        }));

                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify({
                            currentPath: '',
                            drives,
                            quickLocations: quickDirs,
                            items: []
                        }));
                        return;
                    }

                    if (!fs.existsSync(requestedPath)) {
                        res.statusCode = 404;
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify({ error: 'Path not found' }));
                        return;
                    }

                    try {
                        const entries = fs.readdirSync(requestedPath, { withFileTypes: true });
                        const folders = [];
                        for (const entry of entries) {
                            if (entry.isDirectory()) {
                                folders.push({
                                    name: entry.name,
                                    path: path.join(requestedPath, entry.name),
                                    isDirectory: true
                                });
                            }
                        }
                        folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify({
                            currentPath: requestedPath,
                            parentPath: path.dirname(requestedPath) === requestedPath ? '' : path.dirname(requestedPath),
                            drives,
                            items: folders
                        }));
                    } catch (err) {
                        res.statusCode = 500;
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify({ error: err.message }));
                    }
                    return;
                }

                // 8. Progress endpoints: GET and POST /api/progress
                if (url.pathname === '/api/progress') {
                    if (req.method === 'GET') {
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify(catalog.progress || {}));
                        return;
                    }
                    if (req.method === 'POST') {
                        const incomingProgress = await getJsonBody();
                        if (!catalog.progress) catalog.progress = {};
                        if (incomingProgress && incomingProgress.bulk && typeof incomingProgress.bulk === 'object') {
                            for (const [pid, rec] of Object.entries(incomingProgress.bulk)) {
                                if (!rec || !pid) continue;
                                const prev = catalog.progress[pid];
                                const prevTs = prev?.lastUpdated || (prev?.lastStudiedAt ? Date.parse(prev.lastStudiedAt) : 0) || 0;
                                const nextTs = rec.lastUpdated || (rec.lastStudiedAt ? Date.parse(rec.lastStudiedAt) : 0) || 0;
                                if (!prev || nextTs >= prevTs) {
                                    catalog.progress[pid] = { ...(prev || {}), ...rec, id: pid };
                                }
                            }
                            saveCatalogToDisk();
                        } else if (incomingProgress && incomingProgress.id) {
                            catalog.progress[incomingProgress.id] = {
                                ...(catalog.progress[incomingProgress.id] || {}),
                                ...incomingProgress,
                                lastUpdated: incomingProgress.lastUpdated || Date.now()
                            };
                            saveCatalogToDisk();
                        }
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify({ success: true }));
                        return;
                    }
                }

                // 8d. POST /api/youtube/playlist - Fetch all videos from a public/unlisted YouTube playlist
                if (url.pathname === '/api/youtube/playlist' && req.method === 'POST') {
                    const body = await getJsonBody();
                    const playlistId = String(body?.playlistId || '').trim();
                    try {
                        const data = await fetchYouTubePlaylistData(playlistId);
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify(data));
                    } catch (err) {
                        res.statusCode = 400;
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify({ error: err?.message || 'Failed to fetch YouTube playlist.' }));
                    }
                    return;
                }

                // 8c. POST /api/youtube/durations - Fetch real video durations (seconds) from YouTube watch pages
                if (url.pathname === '/api/youtube/durations' && req.method === 'POST') {
                    const body = await getJsonBody();
                    const rawIds = Array.isArray(body?.videoIds) ? body.videoIds : [];
                    const videoIdRe = /^[a-zA-Z0-9_-]{11}$/;
                    const uniqueIds = Array.from(new Set(rawIds.map(id => String(id || '').trim()).filter(id => videoIdRe.test(id)))).slice(0, 60);

                    if (!globalThis.__ytDurationCache) {
                        globalThis.__ytDurationCache = new Map();
                    }
                    const cache = globalThis.__ytDurationCache;
                    const durations = {};
                    const missing = [];

                    for (const vid of uniqueIds) {
                        if (cache.has(vid)) {
                            durations[vid] = cache.get(vid);
                        } else {
                            missing.push(vid);
                        }
                    }

                    const parseIsoDuration = (iso) => {
                        const m = String(iso || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
                        if (!m) return 0;
                        return (parseInt(m[1] || '0', 10) * 3600) + (parseInt(m[2] || '0', 10) * 60) + parseInt(m[3] || '0', 10);
                    };

                    const fetchOneDuration = async (vid) => {
                        const controller = new AbortController();
                        const timer = setTimeout(() => controller.abort(), 8000);
                        try {
                            const r = await fetch(`https://www.youtube.com/watch?v=${vid}`, {
                                headers: {
                                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                                    'Accept-Language': 'en-US,en;q=0.9'
                                },
                                signal: controller.signal
                            });
                            if (!r.ok) return 0;
                            const html = await r.text();
                            let secs = 0;
                            const mLen = html.match(/"lengthSeconds":"(\d+)"/);
                            if (mLen) secs = parseInt(mLen[1], 10) || 0;
                            if (!secs) {
                                const mMs = html.match(/"approxDurationMs":"(\d+)"/);
                                if (mMs) secs = Math.round((parseInt(mMs[1], 10) || 0) / 1000);
                            }
                            if (!secs) {
                                const mIso = html.match(/itemprop="duration" content="(PT[^"]+)"/);
                                if (mIso) secs = parseIsoDuration(mIso[1]);
                            }
                            if (secs > 0) {
                                cache.set(vid, secs);
                            }
                            return secs;
                        } catch {
                            return 0;
                        } finally {
                            clearTimeout(timer);
                        }
                    };

                    // Fetch in polite batches of 6 in parallel
                    for (let i = 0; i < missing.length; i += 6) {
                        const batch = missing.slice(i, i + 6);
                        const results = await Promise.all(batch.map(async vid => [vid, await fetchOneDuration(vid)]));
                        for (const [vid, secs] of results) {
                            if (secs > 0) durations[vid] = secs;
                        }
                    }

                    res.setHeader('Content-Type', 'application/json');
                    res.end(JSON.stringify({ durations }));
                    return;
                }

                // 8b. Shared App State (localStorage keys: goals, settings, logs, etc.): GET and POST /api/state
                if (url.pathname === '/api/state') {
                    if (!catalog.appState) catalog.appState = {};
                    if (req.method === 'GET') {
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify(catalog.appState));
                        return;
                    }
                    if (req.method === 'POST') {
                        const incomingState = await getJsonBody();
                        if (incomingState && typeof incomingState === 'object') {
                            for (const [k, v] of Object.entries(incomingState)) {
                                if (v === null || v === undefined) {
                                    delete catalog.appState[k];
                                } else {
                                    catalog.appState[k] = v;
                                }
                            }
                            saveCatalogToDisk();
                        }
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify({ success: true }));
                        return;
                    }
                }

                // Static thumbnail streaming with MIME detection & ETag caching
                if (url.pathname.startsWith('/api/thumbnails/')) {
                    const filename = path.basename(url.pathname);
                    const filePath = path.join(dataDir, 'thumbnails', filename);
                    serveStaticThumbnail(req, res, filePath);
                    return;
                }

                // Static sub-thumbnail streaming with MIME detection & ETag caching
                if (url.pathname.startsWith('/api/sub_thumbnails/')) {
                    const filename = path.basename(url.pathname);
                    const filePath = path.join(dataDir, 'sub_thumbnails', filename);
                    serveStaticThumbnail(req, res, filePath);
                    return;
                }

                // History endpoint: GET and POST /api/history
                if (url.pathname === '/api/history') {
                    if (req.method === 'GET') {
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify(catalog.history || []));
                        return;
                    }
                    if (req.method === 'POST') {
                        const incomingHistory = await getJsonBody();
                        if (incomingHistory) {
                            if (!Array.isArray(catalog.history)) catalog.history = [];
                            catalog.history.push(incomingHistory);
                            saveCatalogToDisk();
                        }
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify({ success: true }));
                        return;
                    }
                }

                // Doubts endpoint: GET and POST /api/doubts
                if (url.pathname === '/api/doubts') {
                    if (req.method === 'GET') {
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify(catalog.doubts || []));
                        return;
                    }
                    if (req.method === 'POST') {
                        const incomingDoubt = await getJsonBody();
                        if (incomingDoubt) {
                            if (!Array.isArray(catalog.doubts)) catalog.doubts = [];
                            catalog.doubts.push(incomingDoubt);
                            saveCatalogToDisk();
                        }
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify({ success: true }));
                        return;
                    }
                }

                // DPPs endpoint: GET /api/dpps
                if (url.pathname === '/api/dpps' && req.method === 'GET') {
                    res.setHeader('Content-Type', 'application/json');
                    res.end(JSON.stringify(catalog.dpps || []));
                    return;
                }

                // 9. HIGH-PERFORMANCE VIDEO / MEDIA STREAMING WITH HTTP RANGE SUPPORT
                // GET /api/media?courseId=...&lectureId=... or ?id=... or ?path=...
                if (url.pathname === '/api/media') {
                    const lectureId = url.searchParams.get('lectureId') || url.searchParams.get('id');
                    const courseId = url.searchParams.get('courseId');
                    const explicitPath = url.searchParams.get('path');

                    let resolvedPath = null;

                    // Direct path requested
                    if (explicitPath && fs.existsSync(explicitPath)) {
                        resolvedPath = explicitPath;
                    }

                    // Fast Map Lookup by ID
                    if (!resolvedPath && lectureId && lectureFileMap.has(String(lectureId))) {
                        const candidate = lectureFileMap.get(String(lectureId));
                        if (fs.existsSync(candidate)) {
                            resolvedPath = candidate;
                        }
                    }

                    // Search catalog
                    if (!resolvedPath && (courseId || lectureId)) {
                        for (const course of catalog.courses) {
                            if (courseId && String(course.id) !== String(courseId)) continue;

                            // Match lecture
                            const matchedLec = (course.lectures || []).find(l => String(l.id) === String(lectureId));
                            if (matchedLec) {
                                if (matchedLec.diskPath && fs.existsSync(matchedLec.diskPath)) {
                                    resolvedPath = matchedLec.diskPath;
                                    break;
                                }

                                // Try resolving relative to course.diskPath
                                if (course.diskPath && typeof course.diskPath === 'string') {
                                    const subfolder = matchedLec.chapter && matchedLec.chapter !== 'Main Content' ? String(matchedLec.chapter) : '';
                                    const parts = subfolder ? subfolder.split('/').filter(Boolean) : [];
                                    const fileName = matchedLec.relativePath || matchedLec.name || (matchedLec.id ? String(matchedLec.id).split('_')[0] : '');
                                    if (fileName) {
                                        const candidate = path.join(course.diskPath, ...parts, String(fileName));
                                        if (fs.existsSync(candidate)) {
                                            resolvedPath = candidate;
                                            break;
                                        }

                                        // Try with extensions
                                        for (const ext of Object.keys(mimeMap)) {
                                            const withExt = candidate + ext;
                                            if (fs.existsSync(withExt)) {
                                                resolvedPath = withExt;
                                                break;
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Deep disk resolution fallback by folder name
                    if (!resolvedPath && courseId && lectureId) {
                        const targetCourse = catalog.courses.find(c => String(c.id) === String(courseId));
                        if (targetCourse) {
                            const diskFolder = targetCourse.diskPath || findFolderOnDisk(targetCourse.folderName || targetCourse.title);
                            if (diskFolder) {
                                targetCourse.diskPath = diskFolder;
                                const matchedLec = (targetCourse.lectures || []).find(l => String(l.id) === String(lectureId));
                                const fileName = matchedLec ? (matchedLec.relativePath || matchedLec.name) : lectureId.split('_')[0];
                                
                                // Search within diskFolder
                                function findFile(dir) {
                                    try {
                                        const list = fs.readdirSync(dir, { withFileTypes: true });
                                        for (const item of list) {
                                            const itemPath = path.join(dir, item.name);
                                            if (item.isDirectory()) {
                                                const found = findFile(itemPath);
                                                if (found) return found;
                                            } else if (item.name.toLowerCase() === fileName.toLowerCase() || item.name.toLowerCase().startsWith(fileName.toLowerCase())) {
                                                return itemPath;
                                            }
                                        }
                                    } catch (e) {}
                                    return null;
                                }

                                const found = findFile(diskFolder);
                                if (found) {
                                    resolvedPath = found;
                                    if (matchedLec) matchedLec.diskPath = found;
                                    lectureFileMap.set(String(lectureId), found);
                                    saveCatalogToDisk();
                                }
                            }
                        }
                    }

                    // If file not resolved, return 404
                    if (!resolvedPath || !fs.existsSync(resolvedPath)) {
                        res.statusCode = 404;
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify({
                            error: 'Media file could not be found on server disk',
                            lectureId,
                            courseId
                        }));
                        return;
                    }

                    // Stream video/media with Range request support (HTTP 206 Partial Content)
                    try {
                        const stat = fs.statSync(resolvedPath);
                        const totalSize = stat.size;
                        const ext = path.extname(resolvedPath).toLowerCase();
                        const contentType = mimeMap[ext] || 'application/octet-stream';
                        const range = req.headers.range;

                        res.setHeader('Accept-Ranges', 'bytes');
                        res.setHeader('Content-Type', contentType);
                        res.setHeader('Cache-Control', 'public, max-age=3600');

                        if (range) {
                            const parts = range.replace(/bytes=/, '').split('-');
                            const start = parseInt(parts[0], 10);
                            const end = parts[1] ? parseInt(parts[1], 10) : totalSize - 1;

                            if (start >= totalSize || end >= totalSize) {
                                res.statusCode = 416; // Range Not Satisfiable
                                res.setHeader('Content-Range', `bytes */${totalSize}`);
                                res.end();
                                return;
                            }

                            const chunkSize = (end - start) + 1;
                            res.statusCode = 206;
                            res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
                            res.setHeader('Content-Length', chunkSize);

                            const stream = fs.createReadStream(resolvedPath, { start, end });
                            stream.pipe(res);
                            stream.on('error', (err) => {
                                console.error('[TailscaleMediaServer] Stream pipe error:', err.message);
                                if (!res.headersSent) res.statusCode = 500;
                                res.end();
                            });
                        } else {
                            res.statusCode = 200;
                            res.setHeader('Content-Length', totalSize);
                            const stream = fs.createReadStream(resolvedPath);
                            stream.pipe(res);
                            stream.on('error', (err) => {
                                console.error('[TailscaleMediaServer] File stream error:', err.message);
                                if (!res.headersSent) res.statusCode = 500;
                                res.end();
                            });
                        }
                        return;
                    } catch (err) {
                        console.error('[TailscaleMediaServer] Streaming error for file:', resolvedPath, err);
                        res.statusCode = 500;
                        res.end('Internal streaming error');
                        return;
                    }
                }

                // 10. Attached PDF / Document Streaming
                if (url.pathname === '/api/document') {
                    const filePath = url.searchParams.get('path');
                    if (filePath && fs.existsSync(filePath)) {
                        const stat = fs.statSync(filePath);
                        res.setHeader('Content-Type', 'application/pdf');
                        res.setHeader('Content-Length', stat.size);
                        fs.createReadStream(filePath).pipe(res);
                        return;
                    }
                    res.statusCode = 404;
                    res.end('Document not found');
                    return;
                }

                next();
            });
    };

    return {
        name: 'tailscale-media-sync-server',
        configureServer(server) {
            attachApiMiddleware(server, server.config?.server?.port || 5173);
        },
        configurePreviewServer(server) {
            attachApiMiddleware(server, server.config?.preview?.port || 4173);
        }
    };
}
