import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const backupFile = path.join(projectRoot, 'data', 'backup.json');
const catalogFile = path.join(projectRoot, 'data', 'courses-catalog.json');
const thumbsDir = path.join(projectRoot, 'data', 'thumbnails');
const subThumbsDir = path.join(projectRoot, 'data', 'sub_thumbnails');

const candidateRoots = [
    'F:\\GATE LECTURES',
    'F:\\KOCHIKAME DUB',
    'F:\\1. category',
    'F:\\2. SKILLS',
    'F:\\7. ANIME',
    'F:\\',
    'E:\\projects',
    'E:\\',
    'D:\\',
    'C:\\'
];

function findFolderOnDisk(folderName) {
    if (!folderName) return null;
    const clean = folderName.trim().toLowerCase();

    for (const root of candidateRoots) {
        if (!fs.existsSync(root)) continue;
        const direct = path.join(root, folderName.trim());
        if (fs.existsSync(direct) && fs.statSync(direct).isDirectory()) return direct;

        try {
            const list = fs.readdirSync(root, { withFileTypes: true });
            for (const item of list) {
                if (item.isDirectory() && item.name.toLowerCase() === clean) {
                    return path.join(root, item.name);
                }
            }
        } catch (e) {}
    }
    return null;
}

function resolveLectureDiskPath(courseDir, lecture) {
    if (!courseDir || !fs.existsSync(courseDir)) return null;

    const idParts = String(lecture.id).split('_');
    const rawName = idParts[0];
    const expectedSize = idParts.length > 1 ? parseInt(idParts[1]) : null;
    const subParts = (lecture.chapter || '').split('/').filter(Boolean);
    const chapterDir = path.join(courseDir, ...subParts);

    // 1. Direct match with extension in chapter directory
    if (fs.existsSync(chapterDir)) {
        const direct = path.join(chapterDir, rawName);
        if (fs.existsSync(direct) && fs.statSync(direct).isFile()) return direct;

        for (const ext of ['.mp4', '.mkv', '.webm', '.mov', '.m4v', '.avi']) {
            const withExt = direct + ext;
            if (fs.existsSync(withExt) && fs.statSync(withExt).isFile()) return withExt;
        }

        // 2. Scan chapterDir by size or prefix
        try {
            const files = fs.readdirSync(chapterDir);
            for (const f of files) {
                const fullP = path.join(chapterDir, f);
                const stat = fs.statSync(fullP);
                if (stat.isFile()) {
                    if (expectedSize && stat.size === expectedSize) return fullP;
                    if (f.toLowerCase().startsWith(rawName.toLowerCase() + '_') || 
                        f.toLowerCase().startsWith(rawName.toLowerCase() + '.')) {
                        return fullP;
                    }
                }
            }
        } catch(e) {}
    }

    // 3. Fallback: Search anywhere in courseDir
    function searchDeep(dir) {
        try {
            const items = fs.readdirSync(dir, { withFileTypes: true });
            for (const item of items) {
                const p = path.join(dir, item.name);
                if (item.isDirectory()) {
                    const found = searchDeep(p);
                    if (found) return found;
                } else if (item.isFile()) {
                    const stat = fs.statSync(p);
                    if (expectedSize && stat.size === expectedSize) return p;
                    if (item.name.toLowerCase() === rawName.toLowerCase() ||
                        item.name.toLowerCase().startsWith(rawName.toLowerCase() + '.')) {
                        return p;
                    }
                }
            }
        } catch(e) {}
        return null;
    }

    return searchDeep(courseDir);
}

// Convert image file to base64 Data URL
function fileToDataUrl(filePath) {
    if (!filePath || !fs.existsSync(filePath)) return null;
    try {
        const buf = fs.readFileSync(filePath);
        const ext = path.extname(filePath).toLowerCase();
        const mime = ext === '.png' ? 'image/png' : (ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/webp');
        return `data:${mime};base64,${buf.toString('base64')}`;
    } catch (e) {
        return null;
    }
}

export function buildUnifiedCatalog() {
    console.log('[UnifiedCatalogBuilder] Reading backup data...');
    const backup = JSON.parse(fs.readFileSync(backupFile, 'utf8'));

    const unifiedCourses = [];
    const lectureFileMap = {};

    for (const bCourse of backup.courses || []) {
        console.log(`Processing course: "${bCourse.title}"...`);

        // Resolve course folder on disk
        const diskPath = findFolderOnDisk(bCourse.folderName || bCourse.title);

        // Convert thumbnail
        let courseThumb = null;
        if (bCourse.thumbnailFilename) {
            const p = path.join(thumbsDir, bCourse.thumbnailFilename);
            courseThumb = fileToDataUrl(p) || `/api/thumbnails/${bCourse.thumbnailFilename}`;
        }

        // Process subCourseData
        const subCourseData = { ...(bCourse.subCourseData || {}) };
        for (const subKey of Object.keys(subCourseData)) {
            const subObj = { ...subCourseData[subKey] };
            if (subObj.thumbnailFilename) {
                const sp = path.join(subThumbsDir, subObj.thumbnailFilename);
                const dataUrl = fileToDataUrl(sp);
                if (dataUrl) {
                    subObj.thumbnail = dataUrl;
                } else {
                    subObj.thumbnail = `/api/sub_thumbnails/${subObj.thumbnailFilename}`;
                }
            }
            // Ensure isSplitView is preserved
            if (subObj.isSplitView === undefined) {
                subObj.isSplitView = true;
            }
            subCourseData[subKey] = subObj;
        }

        // Process lectures and map disk paths
        const lectures = (bCourse.lectures || []).map(l => {
            const lClone = { ...l };
            delete lClone.handle;
            delete lClone.file;

            if (diskPath) {
                const resolved = resolveLectureDiskPath(diskPath, l);
                if (resolved) {
                    lClone.diskPath = resolved;
                    lectureFileMap[String(l.id)] = resolved;
                }
            }
            return lClone;
        });

        // Ensure isSplitView is true if course has subCourseData or multiple chapters
        const hasSubfolders = Object.keys(subCourseData).length > 0 || (bCourse.chapters && bCourse.chapters.length > 1);
        const isSplitView = bCourse.isSplitView !== undefined ? bCourse.isSplitView : hasSubfolders;

        const unifiedCourse = {
            ...bCourse,
            diskPath: diskPath || null,
            isLinked: true,
            isServerBacked: true,
            isSplitView: !!isSplitView,
            rating: bCourse.rating !== undefined ? bCourse.rating : 5,
            thumbnail: courseThumb || bCourse.thumbnail || null,
            subCourseData: subCourseData,
            lectures: lectures
        };
        delete unifiedCourse.handle;

        unifiedCourses.push(unifiedCourse);
    }

    // Also include KOCHIKAME DUB or any disk course not in backup
    const kochiPath = 'F:\\KOCHIKAME DUB';
    if (fs.existsSync(kochiPath) && !unifiedCourses.some(c => c.diskPath === kochiPath || c.title === 'KOCHIKAME DUB')) {
        console.log('Adding KOCHIKAME DUB from disk...');
        const kochiFiles = fs.readdirSync(kochiPath).filter(f => /\.(mp4|mkv|webm|mov)$/i.test(f));
        const kLectures = kochiFiles.map(f => {
            const p = path.join(kochiPath, f);
            const stat = fs.statSync(p);
            const id = `${f}_${stat.size}_${Math.floor(stat.mtimeMs)}`;
            lectureFileMap[id] = p;
            return {
                id,
                name: f.replace(/\.[^/.]+$/, ''),
                displayName: f.replace(/\.[^/.]+$/, ''),
                duration: 0,
                chapter: 'Main Content',
                relativePath: f,
                diskPath: p,
                fileSize: stat.size,
                lastModified: stat.mtimeMs
            };
        });

        unifiedCourses.push({
            id: 1782999999000,
            title: 'KOCHIKAME DUB',
            folderName: 'KOCHIKAME DUB',
            diskPath: kochiPath,
            isLinked: true,
            isServerBacked: true,
            isSplitView: false,
            rating: 5,
            videoCount: kLectures.length,
            totalDuration: 0,
            chapters: [{ name: 'Main Content', lectures: kLectures }],
            lectures: kLectures,
            subCourseData: {}
        });
    }

    // Format progress as map
    const progressMap = {};
    if (Array.isArray(backup.progress)) {
        for (const p of backup.progress) {
            if (p.id) progressMap[p.id] = p;
        }
    } else if (backup.progress && typeof backup.progress === 'object') {
        Object.assign(progressMap, backup.progress);
    }

    const unifiedCatalog = {
        version: 2,
        lastUpdated: Date.now(),
        courses: unifiedCourses,
        progress: progressMap,
        history: backup.history || [],
        doubts: backup.doubts || [],
        dpps: backup.dpps || [],
        localStorage: backup.localStorage || {},
        lectureFileMap: lectureFileMap,
        scanRoots: candidateRoots.filter(r => fs.existsSync(r))
    };

    fs.writeFileSync(catalogFile, JSON.stringify(unifiedCatalog, null, 2), 'utf8');
    console.log(`[UnifiedCatalogBuilder] Successfully saved ${unifiedCourses.length} courses to ${catalogFile}!`);
    console.log(`[UnifiedCatalogBuilder] Total progress records: ${Object.keys(progressMap).length}`);
    console.log(`[UnifiedCatalogBuilder] Total history records: ${(backup.history || []).length}`);
    console.log(`[UnifiedCatalogBuilder] Total lecture file mappings: ${Object.keys(lectureFileMap).length}`);

    return unifiedCatalog;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    buildUnifiedCatalog();
}
