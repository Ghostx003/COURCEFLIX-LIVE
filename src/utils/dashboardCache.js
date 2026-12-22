// Lightweight dashboard snapshot cache for instant F5 rendering.
// Stores ONLY minimal display metadata (NO lectures arrays, NO base64 thumbnails)
// so the dashboard renders enterable course cards on frame 0 with near-zero RAM.

const SNAPSHOT_KEY = 'courseflix_dashboard_snapshot_v1';
const SNAPSHOT_VERSION = 1;

/**
 * Resolves the lightest possible thumbnail URL for a course.
 * Prefers server-streamed `/api/thumbnails/...` files over giant inline base64 strings
 * so the browser keeps decoded image bitmaps outside the JS heap and HTTP-caches them.
 */
export function resolveCourseThumbUrl(course, options = {}) {
    if (!course) return null;
    const { allowInlineDataUrl = true } = options;

    // 1. If the user explicitly uploaded a brand-new thumbnail in this session that
    // hasn't been assigned a server filename yet, honour it.
    if (course.thumbnail && typeof course.thumbnail === 'string') {
        if (!course.thumbnail.startsWith('data:')) {
            return course.thumbnail;
        }
        // If we have a server filename AND the inline data URL is NOT marked fresh,
        // prefer the lightweight HTTP-cached server file to save MBs of heap/RAM.
        if (course.thumbnailFilename && !course._hasFreshLocalThumbnail) {
            const v = course.thumbnailVersion || course.updatedAt || '';
            return `/api/thumbnails/${encodeURIComponent(course.thumbnailFilename)}${v ? `?v=${encodeURIComponent(String(v))}` : ''}`;
        }
        if (allowInlineDataUrl) {
            return course.thumbnail;
        }
    }

    // 2. Server-backed thumbnail file (best for memory & caching)
    if (course.thumbnailFilename) {
        const v = course.thumbnailVersion || course.updatedAt || '';
        return `/api/thumbnails/${encodeURIComponent(course.thumbnailFilename)}${v ? `?v=${encodeURIComponent(String(v))}` : ''}`;
    }

    // 3. YouTube remote thumbnail URL (already tiny HTTPS URL)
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
 * Strips heavy inline base64 thumbnails from a course object in memory when a
 * server-backed `thumbnailFilename` already exists on disk. This avoids keeping
 * 10+ MB of redundant base64 strings inside JS heap / React state.
 */
export function stripRedundantBase64InMemory(course) {
    if (!course || typeof course !== 'object') return course;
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
