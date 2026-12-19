/**
 * Mind Matrix Service
 * Persistent interactive study-planning workspace state, duration calculations,
 * playback speed breakdown, and live deadline countdown helpers.
 *
 * IMPORTANT:
 * - Mind Matrix topic completion (`bucket === 'completed'`) is strictly separate
 *   from CourseFlex video-level playback completion (`PROGRESS_STORE`).
 * - Existing CourseFlex topics dynamically compute remaining hours from unchecked
 *   videos via `computeTopicStats` from `masterSubjectService.js`.
 * - Custom topics with empty estimated hours are stored as `estimatedHours: null`
 *   and are never assigned an invented duration.
 */

import { buildTopicId, computeTopicStats, resolveMasterSubjectTopics } from './masterSubjectService.js';
import { pushAppStateKeys } from './tailscaleSyncService.js';

export const MIND_MATRIX_STORAGE_KEY = 'courseflix_mind_matrix_state';
export const MIND_MATRIX_UPDATED_EVENT = 'courseflix:mind-matrix-updated';

export const MIND_MATRIX_BUCKETS = {
    ACTIVE: 'active',
    COMPLETED: 'completed',
    LOW_PRIORITY: 'low_priority'
};

export const DEFAULT_PLAYBACK_SPEEDS = [1, 1.5, 2, 2.5, 3];

export function createDefaultMindMatrixState() {
    return {
        version: 1,
        updatedAt: 0,
        items: [],
        deadlineIso: null,
        showCountdown: true
    };
}

/**
 * Safely normalizes an optional HTTP/HTTPS resource or video URL.
 * Returns null if blank or not a valid http/https URL (prevents javascript: links).
 */
export function sanitizeResourceUrl(raw) {
    if (!raw || typeof raw !== 'string') return null;
    let trimmed = raw.trim();
    if (!trimmed) return null;
    if (!/^https?:\/\//i.test(trimmed)) {
        if (/^(www\.|m\.|music\.)?(youtube\.com|youtube-nocookie\.com|youtu\.be)\//i.test(trimmed) || /^[a-z0-9-]+(\.[a-z0-9-]+)+\//i.test(trimmed)) {
            trimmed = `https://${trimmed}`;
        } else {
            return null;
        }
    }
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        return parsed.toString();
    } catch {
        return null;
    }
}

function normalizeItem(raw, idx = 0) {
    if (!raw || typeof raw !== 'object') return null;
    const type = raw.type === 'custom' ? 'custom' : 'course';
    const validBuckets = new Set(['active', 'completed', 'low_priority']);
    const bucket = validBuckets.has(raw.bucket) ? raw.bucket : 'active';

    if (type === 'custom') {
        const est = raw.estimatedHours;
        const parsedEst = (est === null || est === undefined || est === '')
            ? null
            : (Number.isFinite(Number(est)) && Number(est) > 0 ? Number(est) : null);

        return {
            id: raw.id || `mm_custom_${Date.now()}_${idx}`,
            type: 'custom',
            courseId: raw.courseId !== undefined && raw.courseId !== null ? raw.courseId : null,
            topicPath: '',
            subjectName: (raw.subjectName || '').trim() || 'General',
            teacherName: (raw.teacherName || '').trim(),
            topicName: (raw.topicName || '').trim() || 'Untitled Custom Topic',
            url: sanitizeResourceUrl(raw.url),
            estimatedHours: parsedEst,
            bucket,
            addedAt: Number(raw.addedAt) || Date.now(),
            completedAt: bucket === 'completed' ? (Number(raw.completedAt) || Date.now()) : null,
            order: Number.isFinite(raw.order) ? raw.order : idx
        };
    }

    const topicPath = raw.topicPath || '';
    const id = raw.id || buildTopicId(raw.courseId, topicPath);
    return {
        id,
        type: 'course',
        courseId: raw.courseId,
        topicPath,
        subjectName: (raw.subjectName || '').trim(),
        teacherName: (raw.teacherName || '').trim(),
        topicName: (raw.topicName || '').trim(),
        estimatedHours: null,
        bucket,
        addedAt: Number(raw.addedAt) || Date.now(),
        completedAt: bucket === 'completed' ? (Number(raw.completedAt) || Date.now()) : null,
        order: Number.isFinite(raw.order) ? raw.order : idx
    };
}

/**
 * Loads persisted Mind Matrix state from localStorage.
 */
export function loadMindMatrixState() {
    try {
        const raw = localStorage.getItem(MIND_MATRIX_STORAGE_KEY);
        if (!raw) return createDefaultMindMatrixState();
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return createDefaultMindMatrixState();

        const items = Array.isArray(parsed.items)
            ? parsed.items.map((item, idx) => normalizeItem(item, idx)).filter(Boolean)
            : [];

        return {
            version: 1,
            updatedAt: Number(parsed.updatedAt) || 0,
            items,
            deadlineIso: typeof parsed.deadlineIso === 'string' && parsed.deadlineIso.trim()
                ? parsed.deadlineIso
                : null,
            showCountdown: parsed.showCountdown !== false
        };
    } catch {
        return createDefaultMindMatrixState();
    }
}

/**
 * Saves Mind Matrix state persistently to localStorage + Tailscale `/api/state`
 * and broadcasts `courseflix:mind-matrix-updated`.
 */
export function saveMindMatrixState(state) {
    const cleanItems = (Array.isArray(state?.items) ? state.items : [])
        .map((item, idx) => normalizeItem(item, idx))
        .filter(Boolean);

    const payload = {
        version: 1,
        updatedAt: Date.now(),
        items: cleanItems,
        deadlineIso: state?.deadlineIso || null,
        showCountdown: state?.showCountdown !== false
    };

    try {
        localStorage.setItem(MIND_MATRIX_STORAGE_KEY, JSON.stringify(payload));
    } catch (e) {
        console.warn('[mindMatrixService] Failed to save Mind Matrix state:', e);
    }

    pushAppStateKeys([MIND_MATRIX_STORAGE_KEY]).catch(() => {});

    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(MIND_MATRIX_UPDATED_EVENT, { detail: { state: payload } }));
    }

    return payload;
}

/**
 * Generates a unique ID for a new custom topic.
 */
export function generateCustomTopicId() {
    return `mm_custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Hydrates Mind Matrix items against live CourseFlex `courses` and `courseProgress`.
 * Remaining video duration is always computed from unchecked/incomplete videos.
 */
export function resolveMindMatrixItems(items = [], courses = []) {
    if (!Array.isArray(items) || items.length === 0) return [];

    const courseItems = items.filter(it => it.type === 'course');
    const resolvedCourseTopics = courseItems.length > 0
        ? resolveMasterSubjectTopics(courseItems, courses)
        : [];
    const courseTopicMap = new Map(resolvedCourseTopics.map(t => [t.id, t]));

    return items.map((item) => {
        if (item.type === 'custom') {
            const hasDuration = typeof item.estimatedHours === 'number' && item.estimatedHours > 0;
            const remainingSeconds = hasDuration ? item.estimatedHours * 3600 : null;
            return {
                ...item,
                hasDuration,
                remainingSeconds,
                totalDurationSeconds: remainingSeconds,
                totalVideos: null,
                completedVideos: null,
                remainingVideos: null,
                isMissingCourse: false
            };
        }

        const resolved = courseTopicMap.get(item.id);
        if (!resolved || resolved.isMissingCourse) {
            return {
                ...item,
                hasDuration: false,
                remainingSeconds: null,
                totalDurationSeconds: null,
                totalVideos: 0,
                completedVideos: 0,
                remainingVideos: 0,
                isMissingCourse: !!(resolved && resolved.isMissingCourse)
            };
        }

        const stats = resolved.stats || computeTopicStats(resolved.courseId, resolved.lectures || []);
        const totalDurationSeconds = stats.totalDuration || 0;
        const remainingSeconds = stats.remainingDuration || 0;
        const totalVideos = stats.total || 0;
        const completedVideos = stats.completed || 0;
        const remainingVideos = Math.max(0, totalVideos - completedVideos);

        return {
            ...item,
            subjectName: resolved.subjectName || item.subjectName,
            teacherName: resolved.teacherName || item.teacherName,
            topicName: resolved.topicName || item.topicName,
            hasDuration: totalDurationSeconds > 0,
            remainingSeconds,
            totalDurationSeconds,
            totalVideos,
            completedVideos,
            remainingVideos,
            lectures: resolved.lectures || [],
            thumbnail: resolved.thumbnail || null,
            isMissingCourse: false
        };
    });
}

/**
 * Computes aggregate progress & hour statistics across all Mind Matrix items.
 * Never invents or assumes durations for custom topics with unspecified hours.
 */
export function computeMindMatrixStats(resolvedItems = []) {
    const safe = Array.isArray(resolvedItems) ? resolvedItems : [];

    let activeTopics = 0;
    let completedTopics = 0;
    let lowPriorityTopics = 0;

    let totalKnownSeconds = 0;
    let completedKnownSeconds = 0;
    let remainingKnownSeconds = 0;
    let unspecifiedCount = 0;

    for (const item of safe) {
        if (item.bucket === MIND_MATRIX_BUCKETS.COMPLETED) {
            completedTopics++;
        } else if (item.bucket === MIND_MATRIX_BUCKETS.LOW_PRIORITY) {
            lowPriorityTopics++;
        } else {
            activeTopics++;
        }

        if (item.hasDuration && typeof item.remainingSeconds === 'number' && Number.isFinite(item.remainingSeconds)) {
            totalKnownSeconds += item.remainingSeconds;
            if (item.bucket === MIND_MATRIX_BUCKETS.COMPLETED) {
                completedKnownSeconds += item.remainingSeconds;
            } else {
                remainingKnownSeconds += item.remainingSeconds;
            }
        } else if (item.type === 'custom' && !item.hasDuration) {
            unspecifiedCount++;
        }
    }

    const totalTopics = safe.length;
    const remainingTopics = Math.max(0, totalTopics - completedTopics);
    const completionPercentage = totalTopics > 0
        ? Math.round((completedTopics / totalTopics) * 10000) / 100
        : 0;

    return {
        totalTopics,
        activeTopics,
        completedTopics,
        lowPriorityTopics,
        remainingTopics,
        completionPercentage,
        totalKnownSeconds,
        completedKnownSeconds,
        remainingKnownSeconds,
        unspecifiedCount
    };
}

/**
 * Calculates watching time at different playback speeds:
 * Actual Watching Time = Remaining Video Duration ÷ Playback Speed
 */
export function computeSpeedBreakdown(remainingSeconds, speeds = DEFAULT_PLAYBACK_SPEEDS) {
    if (typeof remainingSeconds !== 'number' || !Number.isFinite(remainingSeconds) || remainingSeconds <= 0) {
        return [];
    }
    return speeds.map(speed => ({
        speed,
        seconds: remainingSeconds / speed
    }));
}

/**
 * Formats seconds into readable hours & minutes matching the Mind Matrix UI:
 * e.g. 36000 -> "10 hours", 24000 -> "6 hours 40 minutes", 2700 -> "45 minutes"
 */
export function formatHoursMinutes(seconds) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
        return 'Unspecified';
    }
    const totalMinutes = Math.round(seconds / 60);
    if (totalMinutes === 0) return '0 minutes';

    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;

    const parts = [];
    if (hours > 0) parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`);
    if (minutes > 0) parts.push(`${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`);
    return parts.join(' ');
}

/**
 * Compact formatting for cards & summary chips (e.g. "6h 40m", "10h", "45m").
 */
export function formatCompactDuration(seconds) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
        return 'Unspecified';
    }
    const totalMinutes = Math.round(seconds / 60);
    if (totalMinutes === 0) return '0m';
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours > 0 && minutes > 0) return `${hours}h ${minutes}m`;
    if (hours > 0) return `${hours}h`;
    return `${minutes}m`;
}

/**
 * Computes real-time deadline countdown directly from deadlineIso vs current timestamp.
 */
export function computeCountdown(deadlineIso, nowMs = Date.now()) {
    if (!deadlineIso) {
        return {
            isSet: false,
            isPast: false,
            days: 0,
            hours: 0,
            minutes: 0,
            seconds: 0,
            label: 'Set Deadline',
            shortLabel: 'No deadline'
        };
    }

    const targetMs = Date.parse(deadlineIso);
    if (!Number.isFinite(targetMs)) {
        return {
            isSet: false,
            isPast: false,
            days: 0,
            hours: 0,
            minutes: 0,
            seconds: 0,
            label: 'Set Deadline',
            shortLabel: 'No deadline'
        };
    }

    const diffMs = targetMs - nowMs;
    const isPast = diffMs <= 0;
    const absSeconds = Math.floor(Math.abs(diffMs) / 1000);
    const days = Math.floor(absSeconds / 86400);
    const hours = Math.floor((absSeconds % 86400) / 3600);
    const minutes = Math.floor((absSeconds % 3600) / 60);
    const seconds = absSeconds % 60;

    if (isPast) {
        return {
            isSet: true,
            isPast: true,
            days,
            hours,
            minutes,
            seconds,
            label: days > 0 ? `Deadline passed (${days}d ${hours}h ago)` : 'Deadline reached',
            shortLabel: 'Overdue'
        };
    }

    let label = '';
    if (days > 0) {
        label = `${days} ${days === 1 ? 'Day' : 'Days'}, ${hours} ${hours === 1 ? 'Hour' : 'Hours'} Remaining`;
    } else if (hours > 0) {
        label = `${hours} ${hours === 1 ? 'Hour' : 'Hours'}, ${minutes}m Remaining`;
    } else {
        label = `${minutes}m ${seconds}s Remaining`;
    }

    const shortLabel = days > 0 ? `${days}d ${hours}h left` : (hours > 0 ? `${hours}h ${minutes}m left` : `${minutes}m ${seconds}s left`);

    return {
        isSet: true,
        isPast: false,
        days,
        hours,
        minutes,
        seconds,
        label,
        shortLabel
    };
}

/**
 * Converts a Date or ISO string to an `<input type="datetime-local">` value string.
 */
export function isoToLocalInputValue(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
