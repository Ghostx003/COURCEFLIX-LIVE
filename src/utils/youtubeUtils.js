// YouTube Course Utilities & Data Model Helpers
// Zero DOM mutations; pure helpers + optional oEmbed metadata fetch.

const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

/**
 * Generates a short random suffix for stable unique IDs.
 */
function shortRandom() {
    return Math.random().toString(36).slice(2, 8);
}

/**
 * Generates a stable ID with a given prefix.
 * @param {string} prefix
 * @returns {string}
 */
export function generateYouTubeId(prefix = 'yt') {
    return `${prefix}_${Date.now().toString(36)}_${shortRandom()}`;
}

/**
 * Reliably extracts an 11-character YouTube video ID from common YouTube URL formats
 * or a raw 11-character video ID.
 * Returns null if the input is not a valid YouTube video URL/ID.
 *
 * Supported formats:
 * - https://www.youtube.com/watch?v=VIDEO_ID
 * - https://youtube.com/watch?v=VIDEO_ID&t=120&list=...
 * - https://m.youtube.com/watch?v=VIDEO_ID
 * - https://music.youtube.com/watch?v=VIDEO_ID
 * - https://youtu.be/VIDEO_ID
 * - https://www.youtube.com/embed/VIDEO_ID
 * - https://www.youtube-nocookie.com/embed/VIDEO_ID
 * - https://www.youtube.com/shorts/VIDEO_ID
 * - https://www.youtube.com/live/VIDEO_ID
 * - https://www.youtube.com/v/VIDEO_ID
 * - Raw 11-character video ID
 *
 * @param {string} input
 * @returns {string|null}
 */
export function extractYouTubeVideoId(input) {
    if (!input || typeof input !== 'string') return null;
    const raw = input.trim();
    if (!raw) return null;

    // Raw 11-char video ID
    if (VIDEO_ID_REGEX.test(raw)) {
        return raw;
    }

    // Ensure protocol for URL parser if user omitted https://
    let candidate = raw;
    if (!/^https?:\/\//i.test(candidate)) {
        if (/^(www\.|m\.|music\.)?(youtube\.com|youtube-nocookie\.com|youtu\.be)\//i.test(candidate)) {
            candidate = `https://${candidate}`;
        } else {
            return null;
        }
    }

    let parsed;
    try {
        parsed = new URL(candidate);
    } catch {
        return null;
    }

    const hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const isYouTubeHost =
        hostname === 'youtube.com' ||
        hostname === 'm.youtube.com' ||
        hostname === 'music.youtube.com' ||
        hostname === 'youtube-nocookie.com';
    const isShortHost = hostname === 'youtu.be';

    if (!isYouTubeHost && !isShortHost) {
        return null;
    }

    if (isShortHost) {
        const seg = parsed.pathname.split('/').filter(Boolean)[0];
        return seg && VIDEO_ID_REGEX.test(seg) ? seg : null;
    }

    // watch?v=VIDEO_ID
    const vParam = parsed.searchParams.get('v');
    if (vParam && VIDEO_ID_REGEX.test(vParam)) {
        return vParam;
    }

    // /embed/ID, /shorts/ID, /live/ID, /v/ID
    const pathMatch = parsed.pathname.match(/^\/(?:embed|shorts|live|v)\/([a-zA-Z0-9_-]{11})(?:\/|$|\?)/);
    if (pathMatch && VIDEO_ID_REGEX.test(pathMatch[1])) {
        return pathMatch[1];
    }

    return null;
}

/**
 * Normalizes a YouTube video ID into a canonical watch URL.
 * @param {string} videoId
 * @returns {string}
 */
export function getYouTubeWatchUrl(videoId) {
    return `https://www.youtube.com/watch?v=${videoId}`;
}

/**
 * Builds a YouTube embed URL suitable for iframe fallback.
 * @param {string} videoId
 * @returns {string}
 */
export function getYouTubeEmbedUrl(videoId) {
    return `https://www.youtube.com/embed/${videoId}?rel=0&modestbranding=1&enablejsapi=1`;
}

/**
 * Returns the YouTube thumbnail URL for a video ID.
 * @param {string} videoId
 * @param {'mqdefault'|'hqdefault'|'sddefault'|'maxresdefault'} [quality='hqdefault']
 * @returns {string}
 */
export function getYouTubeThumbnailUrl(videoId, quality = 'hqdefault') {
    if (!videoId) return '';
    return `https://i.ytimg.com/vi/${videoId}/${quality}.jpg`;
}

/**
 * Splits a multi-line / whitespace / comma separated string into valid & invalid YouTube entries.
 * @param {string} text
 * @returns {{ valid: string[], invalid: string[] }}
 */
export function parseYouTubeUrlsFromText(text) {
    if (!text || typeof text !== 'string') {
        return { valid: [], invalid: [] };
    }
    const tokens = text
        .split(/[\r\n\s,]+/)
        .map(t => t.trim())
        .filter(Boolean);

    const valid = [];
    const invalid = [];

    for (const token of tokens) {
        const videoId = extractYouTubeVideoId(token);
        if (videoId) {
            valid.push(videoId);
        } else {
            invalid.push(token);
        }
    }

    return { valid, invalid };
}

/**
 * Fetches YouTube video title and channel name via YouTube's public oEmbed endpoint.
 * Gracefully returns null if offline, blocked, or unembeddable.
 * @param {string} videoId
 * @param {number} [timeoutMs=4500]
 * @returns {Promise<{ title: string, authorName: string, thumbnailUrl: string } | null>}
 */
export async function fetchYouTubeDurations(videoIds = [], timeoutMs = 15000) {
    const cleanIds = Array.from(new Set(
        (Array.isArray(videoIds) ? videoIds : [])
            .map(id => String(id || '').trim())
            .filter(id => VIDEO_ID_REGEX.test(id))
    ));
    if (cleanIds.length === 0) return {};

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
        const res = await fetch('/api/youtube/durations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ videoIds: cleanIds }),
            signal: controller ? controller.signal : undefined
        });
        if (!res.ok) return {};
        const data = await res.json();
        return (data && typeof data.durations === 'object') ? data.durations : {};
    } catch {
        return {};
    } finally {
        if (timer) clearTimeout(timer);
    }
}

export async function fetchYouTubeVideoMeta(videoId, timeoutMs = 4500) {
    if (!videoId || !VIDEO_ID_REGEX.test(videoId)) return null;
    const watchUrl = getYouTubeWatchUrl(videoId);
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
        const res = await fetch(oembedUrl, controller ? { signal: controller.signal } : undefined);
        if (!res.ok) return null;
        const data = await res.json();
        if (!data || !data.title) return null;
        return {
            title: String(data.title).trim(),
            authorName: data.author_name ? String(data.author_name).trim() : '',
            thumbnailUrl: data.thumbnail_url || getYouTubeThumbnailUrl(videoId, 'hqdefault')
        };
    } catch {
        return null;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/**
 * Creates a normalized YouTube video item with a stable unique ID.
 * If existingIds already contains `yt_${videoId}`, generates a unique suffix so
 * duplicate entries never collide on progress tracking.
 *
 * @param {string} videoId
 * @param {Object} [opts]
 * @param {string} [opts.title]
 * @param {string|null} [opts.folderId]
 * @param {number} [opts.duration]
 * @param {Set<string>} [opts.existingIds]
 * @returns {Object}
 */
export function createYouTubeVideoItem(videoId, opts = {}) {
    const existingIds = opts.existingIds instanceof Set ? opts.existingIds : new Set();
    let stableId = `yt_${videoId}`;
    if (existingIds.has(stableId)) {
        stableId = `yt_${videoId}_${shortRandom()}`;
        while (existingIds.has(stableId)) {
            stableId = `yt_${videoId}_${shortRandom()}`;
        }
    }

    const title = (opts.title || '').trim() || `YouTube Video (${videoId})`;
    return {
        id: stableId,
        videoId,
        url: getYouTubeWatchUrl(videoId),
        customUrl: getYouTubeEmbedUrl(videoId),
        displayName: title,
        title,
        folderId: opts.folderId || null,
        duration: Number(opts.duration) > 0 ? Number(opts.duration) : 0,
        thumbnail: getYouTubeThumbnailUrl(videoId, 'hqdefault'),
        isYouTube: true,
        customTitle: !!(opts.customTitle)
    };
}

/**
 * Returns the canonical thumbnail for a YouTube course:
 * user-uploaded thumbnail first, else first video's YouTube thumbnail, else null.
 * @param {Object} course
 * @returns {string|null}
 */
export function getYouTubeCourseThumbnail(course) {
    if (!course) return null;
    if (course.thumbnail) return course.thumbnail;
    const firstVideo = (course.lectures || []).find(l => l && (l.videoId || l.url));
    if (firstVideo) {
        const vid = firstVideo.videoId || extractYouTubeVideoId(firstVideo.url || firstVideo.customUrl || '');
        if (vid) return getYouTubeThumbnailUrl(vid, 'hqdefault');
    }
    return null;
}

/**
 * Builds the CourseFlix `chapters` array from a YouTube course's canonical folder & video lists.
 *
 * When splitByFolder is true:
 *   - Direct/root videos (folderId == null) are grouped under "Main Course" (only if non-empty).
 *   - Each folder becomes its own expandable chapter section in the user's exact order.
 *
 * When splitByFolder is false:
 *   - All videos are returned in a single continuous playlist section (without deleting or modifying
 *     the underlying folder metadata!).
 *
 * @param {Array<{ id: string, name: string }>} ytFolders
 * @param {Array<Object>} lectures
 * @param {boolean} splitByFolder
 * @returns {Array<{ id: string, name: string, isRootSection?: boolean, isFlatPlaylist?: boolean, lectures: Array<Object> }>}
 */
export function buildYouTubeChapters(ytFolders = [], lectures = [], splitByFolder = true) {
    const safeFolders = Array.isArray(ytFolders) ? ytFolders : [];
    const safeLectures = Array.isArray(lectures) ? lectures : [];
    const folderIdSet = new Set(safeFolders.map(f => f.id));

    if (!splitByFolder) {
        // Ordered flat continuous playlist: root videos first (in order), then videos in folder order
        const rootVideos = safeLectures.filter(l => !l.folderId || !folderIdSet.has(l.folderId));
        const folderVideos = safeFolders.flatMap(f => safeLectures.filter(l => l.folderId === f.id));
        const combined = [...rootVideos, ...folderVideos];
        if (combined.length === 0) return [];
        return [{
            id: '__yt_flat__',
            name: 'All Videos',
            isFlatPlaylist: true,
            lectures: combined
        }];
    }

    const chapters = [];
    const rootVideos = safeLectures.filter(l => !l.folderId || !folderIdSet.has(l.folderId));
    if (rootVideos.length > 0) {
        chapters.push({
            id: '__root__',
            name: 'Main Course',
            isRootSection: true,
            lectures: rootVideos
        });
    }

    for (const folder of safeFolders) {
        const folderLecs = safeLectures.filter(l => l.folderId === folder.id);
        chapters.push({
            id: folder.id,
            name: folder.name || 'Untitled Folder',
            lectures: folderLecs
        });
    }

    return chapters;
}

/**
 * Extracts editor state from an existing YouTube course object so users can edit it permanently.
 * @param {Object} course
 * @returns {{ title: string, facultyName: string, isSplitView: boolean, ytFolders: Array, ytVideos: Array }}
 */
export function extractYouTubeEditorState(course) {
    if (!course) {
        return {
            title: '',
            facultyName: '',
            isSplitView: true,
            ytFolders: [],
            ytVideos: []
        };
    }

    let ytFolders = Array.isArray(course.ytFolders)
        ? course.ytFolders.map(f => ({ id: f.id || generateYouTubeId('ytf'), name: f.name || 'Untitled Folder' }))
        : [];

    // Fallback reconstruction if folders only exist in chapters
    if (ytFolders.length === 0 && Array.isArray(course.chapters)) {
        const reconstructed = [];
        for (const ch of course.chapters) {
            if (!ch.isRootSection && !ch.isFlatPlaylist && ch.name && ch.name !== 'Main Course') {
                reconstructed.push({
                    id: ch.id || generateYouTubeId('ytf'),
                    name: ch.name
                });
            }
        }
        ytFolders = reconstructed;
    }

    const folderByName = new Map(ytFolders.map(f => [f.name, f.id]));
    const folderIdSet = new Set(ytFolders.map(f => f.id));

    const ytVideos = (course.lectures || []).map((l, idx) => {
        const videoId = l.videoId || extractYouTubeVideoId(l.url || l.customUrl || '') || '';
        let folderId = l.folderId || null;
        if (folderId && !folderIdSet.has(folderId)) {
            folderId = null;
        }
        if (!folderId && l.chapter && l.chapter !== 'Main Course' && folderByName.has(l.chapter)) {
            folderId = folderByName.get(l.chapter);
        }
        return {
            id: l.id || `yt_${videoId}_${idx}`,
            videoId,
            url: l.url || (videoId ? getYouTubeWatchUrl(videoId) : ''),
            customUrl: videoId ? getYouTubeEmbedUrl(videoId) : (l.customUrl || l.url || ''),
            displayName: l.displayName || l.title || (videoId ? `YouTube Video (${videoId})` : `Video ${idx + 1}`),
            title: l.title || l.displayName || (videoId ? `YouTube Video (${videoId})` : `Video ${idx + 1}`),
            folderId,
            duration: Number(l.duration) || 0,
            thumbnail: l.thumbnail || (videoId ? getYouTubeThumbnailUrl(videoId, 'hqdefault') : ''),
            isYouTube: true,
            customTitle: !!l.customTitle
        };
    }).filter(v => !!v.videoId);

    // Default split view: true if folders exist and isSplitView wasn't explicitly set false
    const isSplitView = course.isSplitView !== undefined ? !!course.isSplitView : ytFolders.length > 0;

    return {
        title: course.title || '',
        facultyName: course.facultyName || '',
        isSplitView,
        ytFolders,
        ytVideos
    };
}

/**
 * Builds the complete, normalized CourseFlix course object ready for IndexedDB persistence.
 * Preserves existing metadata (id, thumbnail, rating, order, isIgnored, lastPlayedLecture, etc.)
 * when updating an existing YouTube course.
 *
 * @param {Object} params
 * @param {Object|null} [params.existingCourse]
 * @param {string} params.title
 * @param {string} [params.facultyName]
 * @param {boolean} [params.isSplitView]
 * @param {Array<{ id: string, name: string }>} params.ytFolders
 * @param {Array<Object>} params.ytVideos
 * @param {number} [params.defaultOrder]
 * @returns {Object}
 */
export function buildYouTubeCoursePayload({
    existingCourse = null,
    title,
    facultyName = '',
    isSplitView = false,
    ytFolders = [],
    ytVideos = [],
    defaultOrder = 0
}) {
    const now = Date.now();
    const cleanedTitle = (title || '').trim();
    const cleanedFolders = (Array.isArray(ytFolders) ? ytFolders : []).map(f => ({
        id: f.id || generateYouTubeId('ytf'),
        name: (f.name || '').trim() || 'Untitled Folder'
    }));
    const folderMap = new Map(cleanedFolders.map(f => [f.id, f.name]));

    // Ensure unique lecture IDs while strictly preserving existing stable IDs
    const seenIds = new Set();
    const normalizedVideos = (Array.isArray(ytVideos) ? ytVideos : []).map((v, idx) => {
        const videoId = v.videoId || extractYouTubeVideoId(v.url || v.customUrl || '');
        if (!videoId) return null;

        let id = v.id || `yt_${videoId}`;
        if (seenIds.has(id)) {
            id = `yt_${videoId}_${shortRandom()}`;
            while (seenIds.has(id)) {
                id = `yt_${videoId}_${shortRandom()}`;
            }
        }
        seenIds.add(id);

        const folderId = v.folderId && folderMap.has(v.folderId) ? v.folderId : null;
        const displayName = (v.displayName || v.title || '').trim() || `YouTube Video (${videoId})`;
        return {
            id,
            videoId,
            url: getYouTubeWatchUrl(videoId),
            customUrl: getYouTubeEmbedUrl(videoId),
            displayName,
            title: displayName,
            folderId,
            chapter: folderId ? folderMap.get(folderId) : 'Main Course',
            duration: Number(v.duration) > 0 ? Number(v.duration) : 0,
            thumbnail: getYouTubeThumbnailUrl(videoId, 'hqdefault'),
            isYouTube: true,
            customTitle: !!v.customTitle,
            order: idx
        };
    }).filter(Boolean);

    // Order flat lectures consistently: root videos first, then each folder's videos in folder order
    const rootLecs = normalizedVideos.filter(l => !l.folderId);
    const orderedLectures = [
        ...rootLecs,
        ...cleanedFolders.flatMap(f => normalizedVideos.filter(l => l.folderId === f.id))
    ].map((l, idx) => ({ ...l, order: idx }));

    // Build chapters matching the user's current Split by Folder preference
    const chapters = buildYouTubeChapters(cleanedFolders, orderedLectures, !!isSplitView);
    const totalDuration = orderedLectures.reduce((sum, l) => sum + (l.duration || 0), 0);

    const base = existingCourse ? { ...existingCourse } : {};
    // Remove stale cached stats so dashboard recalculates cleanly
    delete base.stats;
    delete base.subCourseStats;

    // Validate lastPlayedLecture still points to an existing video
    let lastPlayedLecture = base.lastPlayedLecture || null;
    if (lastPlayedLecture && !orderedLectures.some(l => String(l.id) === String(lastPlayedLecture.lectureId))) {
        lastPlayedLecture = null;
    }

    return {
        ...base,
        id: base.id !== undefined ? base.id : now,
        title: cleanedTitle,
        facultyName: (facultyName || '').trim() || 'YouTube',
        courseType: 'youtube',
        isYouTubeCourse: true,
        isCustomCourse: true,
        isLinked: true,
        isSplitView: !!isSplitView,
        ytFolders: cleanedFolders,
        lectures: orderedLectures,
        chapters,
        videoCount: orderedLectures.length,
        totalDuration,
        lastPlayedLecture,
        order: base.order !== undefined ? base.order : defaultOrder,
        createdAt: base.createdAt || now,
        updatedAt: now
    };
}

// Expose helpers on window for public/legacy.js integration
if (typeof window !== 'undefined') {
    window.__youtubeUtils = {
        extractYouTubeVideoId,
        getYouTubeWatchUrl,
        getYouTubeEmbedUrl,
        getYouTubeThumbnailUrl,
        getYouTubeCourseThumbnail,
        fetchYouTubeDurations,
        buildYouTubeChapters,
        extractYouTubeEditorState,
        buildYouTubeCoursePayload
    };
}
