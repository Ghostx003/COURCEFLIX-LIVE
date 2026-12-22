// Lightweight dashboard snapshot cache for instant F5 rendering.
// Stores ONLY minimal display metadata (NO lectures arrays, NO base64 thumbnails)
// so the dashboard renders enterable course cards on frame 0 with near-zero RAM.

const SNAPSHOT_KEY = 'courseflix_dashboard_snapshot_v1';
const SNAPSHOT_VERSION = 1;
const SUBCOURSE_SNAPSHOT_KEY = 'courseflix_subcourse_snapshot_v1';
const PLAYER_SNAPSHOT_KEY = 'courseflix_player_snapshot_v1';
const SERVER_UNAVAILABLE_KEY = 'courseflix_server_unavailable_v1';

/**
 * Returns true if the local Tailscale/Vite API server is known to be unavailable
 * in this session (e.g. static deployment returning 404 for /api/*).
 */
export function isServerKnownUnavailable() {
    if (typeof window === 'undefined') return false;
    if (window.__courseflixServerAvailable === false) return true;
    try {
        if (window.sessionStorage && window.sessionStorage.getItem(SERVER_UNAVAILABLE_KEY) === '1') {
            window.__courseflixServerAvailable = false;
            return true;
        }
    } catch {
        // Ignore storage errors
    }
    return false;
}

/**
 * Returns true only after an /api/* endpoint responded 200 OK in this session.
 */
export function isServerConfirmedAvailable() {
    return typeof window !== 'undefined' && window.__courseflixServerAvailable === true;
}

export function markServerUnavailable() {
    if (typeof window === 'undefined') return;
    const changed = window.__courseflixServerAvailable !== false;
    window.__courseflixServerAvailable = false;
    try {
        if (window.sessionStorage) {
            window.sessionStorage.setItem(SERVER_UNAVAILABLE_KEY, '1');
        }
    } catch {
        // Ignore storage errors
    }
    if (changed) {
        try {
            window.dispatchEvent(new CustomEvent('courseflix:server-status', { detail: { available: false } }));
        } catch {}
    }
}

export function markServerAvailable() {
    if (typeof window === 'undefined') return;
    const changed = window.__courseflixServerAvailable !== true;
    window.__courseflixServerAvailable = true;
    try {
        if (window.sessionStorage) {
            window.sessionStorage.removeItem(SERVER_UNAVAILABLE_KEY);
        }
    } catch {
        // Ignore storage errors
    }
    if (changed) {
        try {
            window.dispatchEvent(new CustomEvent('courseflix:server-status', { detail: { available: true } }));
        } catch {}
    }
}

/**
 * Builds the server thumbnail URL for a course if available.
 */
export function getServerThumbUrl(course) {
    if (!course || !course.thumbnailFilename) return null;
    if (isServerKnownUnavailable()) return null;
    const v = course.thumbnailVersion || course.updatedAt || '';
    return `/api/thumbnails/${encodeURIComponent(course.thumbnailFilename)}${v ? `?v=${encodeURIComponent(String(v))}` : ''}`;
}

/**
 * Resolves the safest, lightest thumbnail URL for a course.
 * - When the local media server is CONFIRMED available (200 OK), prefers `/api/thumbnails/...`
 *   to keep large PNGs outside JS heap and HTTP-cached.
 * - On static/offline hosts (or before server availability is confirmed), prefers inline
 *   `course.thumbnail` so thumbnails never 404 or disappear!
 */
export function resolveCourseThumbUrl(course, options = {}) {
    if (!course) return null;
    const { allowInlineDataUrl = true } = options;

    const serverUrl = getServerThumbUrl(course);
    const hasInline = !!(course.thumbnail && typeof course.thumbnail === 'string');

    if (hasInline) {
        if (!course.thumbnail.startsWith('data:')) {
            return course.thumbnail;
        }
        // Only prefer server file over inline base64 when server is CONFIRMED live
        if (isServerConfirmedAvailable() && serverUrl && !course._hasFreshLocalThumbnail) {
            return serverUrl;
        }
        if (allowInlineDataUrl) {
            return course.thumbnail;
        }
    }

    // No inline thumbnail — only try server file after the media server is CONFIRMED live
    // (prevents 13+ /api/thumbnails/*.png 404 console errors on static hosts!)
    if (isServerConfirmedAvailable() && serverUrl) {
        return serverUrl;
    }

    // YouTube remote thumbnail URL (tiny HTTPS URL)
    if (course.youtubeThumbnailUrl) {
        return course.youtubeThumbnailUrl;
    }

    return null;
}

/**
 * Extracts a minimal serializable summary for a single course.
 */
function toCourseSnapshot(course) {
    if (!course || course.id === undefined || course.id === null) return null;

    const stats = course.stats && typeof course.stats === 'object'
        ? {
            completed: statsNum(course.stats.completed),
            total: statsNum(course.stats.total),
            percentage: statsNum(course.stats.percentage),
            remainingDuration: statsNum(course.stats.remainingDuration),
            totalDuration: statsNum(course.stats.totalDuration),
            activeCompleted: course.stats.activeCompleted !== undefined ? statsNum(course.stats.activeCompleted) : undefined,
            activeTotal: course.stats.activeTotal !== undefined ? statsNum(course.stats.activeTotal) : undefined,
            activePercentage: course.stats.activePercentage !== undefined ? statsNum(course.stats.activePercentage) : undefined,
            activeRemainingDuration: course.stats.activeRemainingDuration !== undefined ? statsNum(course.stats.activeRemainingDuration) : undefined,
            activeTotalDuration: course.stats.activeTotalDuration !== undefined ? statsNum(course.stats.activeTotalDuration) : undefined
        }
        : null;

    // Extract first YouTube video ID if it's a YouTube course without a custom thumbnail
    let youtubeThumbnailUrl = null;
    const isYt = !!(course.isYouTubeCourse || course.courseType === 'youtube');
    if (isYt && !course.thumbnailFilename && (!course.thumbnail || !course.thumbnail.startsWith('http'))) {
        const firstVid = Array.isArray(course.lectures)
            ? course.lectures.find(l => l && l.videoId)
            : null;
        if (firstVid && firstVid.videoId) {
            youtubeThumbnailUrl = `https://i.ytimg.com/vi/${firstVid.videoId}/hqdefault.jpg`;
        }
    } else if (course.thumbnail && typeof course.thumbnail === 'string' && course.thumbnail.startsWith('http')) {
        youtubeThumbnailUrl = course.thumbnail;
    }

    const totalVideos = stats?.total || course.videoCount || (Array.isArray(course.lectures) ? course.lectures.length : 0);

    return {
        id: course.id,
        title: course.title || 'Untitled Course',
        facultyName: course.facultyName || '',
        order: course.order ?? 0,
        rating: course.rating || 0,
        isIgnored: !!course.isIgnored,
        isSplitView: !!course.isSplitView,
        isLinked: course.isLinked !== false,
        isCustomCourse: !!course.isCustomCourse,
        isServerBacked: !!course.isServerBacked,
        isYouTubeCourse: !!course.isYouTubeCourse,
        courseType: course.courseType || undefined,
        thumbnailFilename: course.thumbnailFilename || undefined,
        thumbnailVersion: course.thumbnailVersion || course.updatedAt || undefined,
        youtubeThumbnailUrl: youtubeThumbnailUrl || undefined,
        videoCount: totalVideos,
        totalDuration: stats?.totalDuration || course.totalDuration || 0,
        stats: stats || undefined,
        isSnapshotShell: true
    };
}

function statsNum(val) {
    const n = Number(val);
    return Number.isFinite(n) ? n : 0;
}

/**
 * Loads the cached dashboard course shells synchronously (0ms on F5).
 * @returns {Array<Object>}
 */
export function loadDashboardSnapshot() {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') return [];
    try {
        const raw = localStorage.getItem(SNAPSHOT_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!parsed || parsed.v !== SNAPSHOT_VERSION || !Array.isArray(parsed.courses)) {
            return [];
        }
        return parsed.courses.map(c => ({ ...c, isSnapshotShell: true }));
    } catch {
        return [];
    }
}

/**
 * Saves a tiny lightweight snapshot of courses to localStorage (debounced/idle safe).
 * Safely ignores QuotaExceededError and never stores base64 images or lectures arrays.
 */
let pendingSaveTimer = null;

export function saveDashboardSnapshot(courses) {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
    if (!Array.isArray(courses)) return;

    if (pendingSaveTimer) {
        clearTimeout(pendingSaveTimer);
    }

    const doSave = () => {
        pendingSaveTimer = null;
        try {
            const minimal = courses
                .filter(c => c && c.id !== undefined)
                .map(toCourseSnapshot)
                .filter(Boolean);

            const payload = JSON.stringify({
                v: SNAPSHOT_VERSION,
                savedAt: Date.now(),
                courses: minimal
            });
            localStorage.setItem(SNAPSHOT_KEY, payload);
        } catch {
            // Silently ignore quota or storage errors; IndexedDB remains authoritative
        }
    };

    pendingSaveTimer = setTimeout(doSave, 120);
}

/**
 * Strips heavy inline base64 thumbnails from a course object in memory ONLY when the
 * local media server is confirmed available and a server-backed `thumbnailFilename`
 * exists. Never mutates courses on static/offline hosts.
 */
export function stripRedundantBase64InMemory(course) {
    if (!course || typeof course !== 'object') return course;
    if (!isServerConfirmedAvailable()) return course;
    if (
        course.thumbnail &&
        typeof course.thumbnail === 'string' &&
        course.thumbnail.startsWith('data:') &&
        course.thumbnailFilename &&
        !course._hasFreshLocalThumbnail
    ) {
        delete course.thumbnail;
    }
    if (course.subCourseData && typeof course.subCourseData === 'object') {
        for (const subVal of Object.values(course.subCourseData)) {
            if (
                subVal &&
                typeof subVal === 'object' &&
                subVal.thumbnail &&
                typeof subVal.thumbnail === 'string' &&
                subVal.thumbnail.startsWith('data:') &&
                subVal.thumbnailFilename &&
                !subVal._hasFreshLocalThumbnail
            ) {
                delete subVal.thumbnail;
            }
        }
    }
    return course;
}

/**
 * Strips base64 thumbnail blobs from a shallow clone of subCourseData so subfolder
 * snapshots remain tiny (~1-3 KB) in localStorage.
 */
function stripSubCourseDataBlobs(subCourseData) {
    if (!subCourseData || typeof subCourseData !== 'object') return {};
    const out = {};
    for (const [k, v] of Object.entries(subCourseData)) {
        if (!v || typeof v !== 'object') continue;
        const copy = { ...v };
        if (copy.thumbnail && typeof copy.thumbnail === 'string' && copy.thumbnail.startsWith('data:')) {
            delete copy.thumbnail;
        }
        delete copy.handle;
        out[k] = copy;
    }
    return out;
}

/**
 * Saves a lightweight snapshot of the currently viewed course/subfolder for 0ms F5 rendering.
 */
export function saveSubcourseSnapshot(course, basePath = '') {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
    if (!course || course.id === undefined || course.isSnapshotShell || course.isSubcourseSnapshot) return;
    if (!Array.isArray(course.chapters)) return;

    try {
        const snapshot = {
            v: SNAPSHOT_VERSION,
            savedAt: Date.now(),
            courseId: String(course.id),
            basePath: String(basePath || ''),
            course: {
                id: course.id,
                title: course.title || 'Untitled Course',
                facultyName: course.facultyName || '',
                rating: course.rating || 0,
                isIgnored: !!course.isIgnored,
                isSplitView: !!course.isSplitView,
                isLinked: course.isLinked !== false,
                isCustomCourse: !!course.isCustomCourse,
                isServerBacked: !!course.isServerBacked,
                isYouTubeCourse: !!course.isYouTubeCourse,
                courseType: course.courseType || undefined,
                thumbnailFilename: course.thumbnailFilename || undefined,
                thumbnailVersion: course.thumbnailVersion || course.updatedAt || undefined,
                videoCount: course.videoCount || (Array.isArray(course.lectures) ? course.lectures.length : 0),
                totalDuration: course.totalDuration || 0,
                chapters: course.chapters.map(ch => ({ name: ch?.name || '' })),
                subCourseData: stripSubCourseDataBlobs(course.subCourseData),
                subCourseStats: course.subCourseStats && typeof course.subCourseStats === 'object'
                    ? course.subCourseStats
                    : {},
                isSubcourseSnapshot: true
            }
        };
        localStorage.setItem(SUBCOURSE_SNAPSHOT_KEY, JSON.stringify(snapshot));
    } catch {
        // Ignore storage quota errors
    }
}

/**
 * Loads the cached subfolder snapshot synchronously on F5 if it matches the active courseId.
 */
export function loadSubcourseSnapshot(courseId) {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined' || !courseId) return null;
    try {
        const raw = localStorage.getItem(SUBCOURSE_SNAPSHOT_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || parsed.v !== SNAPSHOT_VERSION || !parsed.course) return null;
        if (String(parsed.courseId) !== String(courseId)) return null;
        return { ...parsed.course, isSubcourseSnapshot: true };
    } catch {
        return null;
    }
}

/**
 * Clears the cached player sidebar snapshot when intentionally leaving the player.
 */
export function clearPlayerSnapshot() {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
    try {
        localStorage.removeItem(PLAYER_SNAPSHOT_KEY);
    } catch {
        // Ignore
    }
}
