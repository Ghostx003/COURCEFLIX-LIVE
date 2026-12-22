import { isServerConfirmedAvailable } from './dashboardCache.js';

/**
 * Pure Utility Functions for Subcourse and Hierarchical Folder Calculations
 * Zero DOM / FileSystem dependencies.
 */

/**
 * Natural alphabetical / alphanumeric sort for folder names.
 */
export const naturalSortByNameOnly = (a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/**
 * Returns the parent folder path given a slash-delimited path string.
 * @param {string} path - e.g. "GATE CS/Algorithms/Sorting"
 * @returns {string} - e.g. "GATE CS/Algorithms" (or "" for root)
 */
export function getParentPath(path) {
    if (!path) return '';
    const parts = path.split('/');
    parts.pop();
    return parts.join('/');
}

/**
 * Returns the display name for a subfolder (custom alias if edited, or the folder basename).
 * @param {Object} course
 * @param {string} subfolder
 * @returns {string}
 */
export function getSubfolderDisplayName(course, subfolder) {
    if (!subfolder) return '';
    if (course?.subCourseData?.[subfolder]?.customName) {
        return course.subCourseData[subfolder].customName;
    }
    return subfolder.split('/').pop();
}

/**
 * Resolves the faculty / teacher name for a subfolder, walking up ancestor folders if needed.
 * @param {Object} course
 * @param {string} fullPath
 * @returns {string}
 */
export function getSubfolderFacultyName(course, fullPath) {
    if (!course) return 'N/A Faculty';
    if (!fullPath) return course.facultyName || 'N/A Faculty';

    const parts = fullPath.split('/');
    for (let i = parts.length; i > 0; i--) {
        const currentPath = parts.slice(0, i).join('/');
        if (course.subCourseData?.[currentPath]?.facultyName) {
            return course.subCourseData[currentPath].facultyName;
        }
    }
    return course.facultyName || 'N/A Faculty';
}

/**
 * Checks whether a subfolder path has been deleted or marked hidden.
 * @param {Object} course
 * @param {string} subfolderPath
 * @returns {boolean}
 */
export function isSubfolderPathHidden(course, subfolderPath) {
    if (!course || !course.subCourseData || !subfolderPath) return false;

    const normSub = String(subfolderPath).toLowerCase().trim();
    for (const key of Object.keys(course.subCourseData)) {
        const item = course.subCourseData[key];
        if (item && item.hidden) {
            const normKey = String(key).toLowerCase().trim();
            if (
                normSub === normKey ||
                normSub.startsWith(normKey + '/')
            ) {
                return true;
            }
        }
    }
    return false;
}

/**
 * Extracts immediate direct child subdirectories sitting inside a given basePath.
 * @param {Array<Object>} chapters - Array of { name, lectures }
 * @param {string} basePath - Current folder path (e.g. "" or "Algorithms")
 * @returns {Array<string>} Array of full subfolder paths sorted naturally
 */
export function getImmediateSubfolders(chapters = [], basePath = '') {
    if (!Array.isArray(chapters)) return [];

    const relevantChapters = chapters.filter(ch =>
        basePath === '' ||
        (ch.name || '').startsWith(basePath + '/') ||
        (ch.name || '') === basePath
    );

    const immediateSubfoldersSet = new Set();
    relevantChapters.forEach(ch => {
        if (ch.name === basePath) return;
        const relativePath = basePath === '' ? ch.name : ch.name.substring(basePath.length + 1);
        if (!relativePath) return;
        const firstLevelFolder = relativePath.split('/')[0];
        const fullPath = basePath === '' ? firstLevelFolder : `${basePath}/${firstLevelFolder}`;
        immediateSubfoldersSet.add(fullPath);
    });

    return Array.from(immediateSubfoldersSet).sort(naturalSortByNameOnly);
}

/**
 * Checks whether a subfolder has deeper nested child folders.
 * @param {Array<Object>} chapters
 * @param {string} fullPath
 * @returns {boolean}
 */
export function hasDeeperSubfolders(chapters = [], fullPath = '') {
    if (!Array.isArray(chapters) || !fullPath) return false;
    return chapters.some(
        ch => (ch.name || '').startsWith(fullPath + '/') && (ch.name || '').length > fullPath.length + 1
    );
}

/**
 * Looks up a subCourseData entry with exact match first, then slash/case-normalized fallback
 * so nested subfolder keys always resolve reliably.
 */
function findSubCourseEntry(subCourseData, pathKey) {
    if (!subCourseData || typeof subCourseData !== 'object' || !pathKey) return null;
    if (Object.prototype.hasOwnProperty.call(subCourseData, pathKey)) {
        return subCourseData[pathKey];
    }
    const norm = String(pathKey).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim();
    if (Object.prototype.hasOwnProperty.call(subCourseData, norm)) {
        return subCourseData[norm];
    }
    const lowerNorm = norm.toLowerCase();
    for (const key of Object.keys(subCourseData)) {
        const kNorm = String(key).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim().toLowerCase();
        if (kNorm === lowerNorm) {
            return subCourseData[key];
        }
    }
    return null;
}

function resolveEntryThumbnailSources(entry, isSubfolder, serverLive) {
    if (!entry || typeof entry !== 'object') return null;
    const inline = (entry.thumbnail && typeof entry.thumbnail === 'string') ? entry.thumbnail : null;
    const baseDir = isSubfolder ? '/api/sub_thumbnails/' : '/api/thumbnails/';
    const version = entry.thumbnailVersion || entry.updatedAt || '';
    const serverUrl = entry.thumbnailFilename
        ? `${baseDir}${encodeURIComponent(entry.thumbnailFilename)}${version ? `?v=${encodeURIComponent(String(version))}` : ''}`
        : null;

    if (inline && !inline.startsWith('data:')) {
        return { primary: inline, fallback: serverLive ? serverUrl : null };
    }
    if (serverLive && serverUrl && !entry._hasFreshLocalThumbnail) {
        return { primary: serverUrl, fallback: inline };
    }
    if (inline) {
        return { primary: inline, fallback: null };
    }
    if (serverLive && serverUrl) {
        return { primary: serverUrl, fallback: null };
    }
    return null;
}

/**
 * Resolves `{ primary, fallback }` thumbnail sources for a subfolder or nested subfolder,
 * checking subCourseData, ancestor folders, and parent course fallback.
 */
export function resolveSubfolderThumbnailSources(course, fullPath) {
    if (!course) return { primary: null, fallback: null };
    const serverLive = isServerConfirmedAvailable();

    // 1. Direct match (exact, slash-normalized, or case-insensitive)
    const normPath = String(fullPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const directEntry = findSubCourseEntry(course.subCourseData, normPath);
    const directRes = resolveEntryThumbnailSources(directEntry, true, serverLive);
    if (directRes) return directRes;

    // 2. Walk ancestor folders (deep nested subfolders inherit parent thumbnail)
    if (normPath && course.subCourseData) {
        const parts = normPath.split('/');
        for (let i = parts.length - 1; i > 0; i--) {
            const parentPath = parts.slice(0, i).join('/');
            const parentEntry = findSubCourseEntry(course.subCourseData, parentPath);
            const parentRes = resolveEntryThumbnailSources(parentEntry, true, serverLive);
            if (parentRes) return parentRes;
        }
    }

    // 3. Parent course thumbnail fallback
    const courseRes = resolveEntryThumbnailSources(course, false, serverLive);
    if (courseRes) return courseRes;

    return { primary: null, fallback: null };
}

/**
 * Resolves thumbnail for a subfolder by checking subcourseData, ancestors, and course fallback.
 * @param {Object} course
 * @param {string} fullPath
 * @returns {string|null}
 */
export function resolveSubfolderThumbnail(course, fullPath) {
    return resolveSubfolderThumbnailSources(course, fullPath).primary;
}
