// Progress Business Logic Service
// Owns lecture progress tracking, completion calculations, timestamp management, and cache invalidation.
// Interacts with IndexedDB strictly via progressRepository.

import {
    getAllProgress as repoGetAllProgress,
    getProgressById as repoGetProgressById,
    putProgress as repoPutProgress,
    deleteProgress as repoDeleteProgress,
    deleteProgressForCourse as repoDeleteProgressForCourse
} from '../db/progressRepository.js';
import { putCourse as repoPutCourse } from '../db/coursesRepository.js';
import { parseCourseId } from '../db/database.js';

// In-memory runtime map of lecture progress objects: { [progressId]: ProgressRecord }
export let courseProgress = {};

// In-memory cache for pre-calculated course summary statistics: Map<courseId, StatsObject>
export const courseProgressCache = new Map();

/**
 * Invalidates the cached progress calculation for a specific course or all courses.
 * @param {string|number|null} [courseId=null]
 */
export function invalidateCourseProgressCache(courseId = null) {
    if (courseId !== undefined && courseId !== null) {
        courseProgressCache.delete(String(courseId));
        courseProgressCache.delete(Number(courseId));
        if (typeof window !== 'undefined' && Array.isArray(window.courses)) {
            const c = window.courses.find(x => String(x.id) === String(courseId));
            if (c) {
                delete c.stats;
                delete c.subCourseStats;
            }
        }
    } else {
        courseProgressCache.clear();
        if (typeof window !== 'undefined' && Array.isArray(window.courses)) {
            window.courses.forEach(c => {
                delete c.stats;
                delete c.subCourseStats;
            });
        }
    }
}

let inFlightLoadPromise = null;
let isLoaded = false;

/**
 * Checks if the full progress map has been loaded into memory.
 * @returns {boolean}
 */
export function isProgressLoaded() {
    return isLoaded || Object.keys(courseProgress).length > 0;
}

/**
 * Loads all progress records from IndexedDB into memory, clears calculation caches,
 * and maintains backward compatibility with window.courseProgress.
 * Deduplicates simultaneous calls using a shared in-flight promise.
 * @param {boolean} [force=false]
 * @returns {Promise<Object>} Map of progress records
 */
async function syncProgressWithServer() {
    if (typeof window !== 'undefined' && window.__courseflixServerAvailable === false) return false;
    let changed = false;
    try {
        const fetchOpts = (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function')
            ? { signal: AbortSignal.timeout(3500) }
            : undefined;
        const res = await fetch('/api/progress', fetchOpts);
        if (res.status === 404) {
            if (typeof window !== 'undefined') window.__courseflixServerAvailable = false;
            return false;
        }
        if (!res.ok) return false;

        if (typeof window !== 'undefined') window.__courseflixServerAvailable = true;
        const srvProgress = await res.json();
        if (srvProgress && typeof srvProgress === 'object') {
            const toPush = {};
            for (const [pid, srvItem] of Object.entries(srvProgress)) {
                if (!srvItem || !pid) continue;
                const localItem = courseProgress[pid];
                const srvTs = srvItem.lastUpdated || (srvItem.lastStudiedAt ? Date.parse(srvItem.lastStudiedAt) : 0) || 0;
                const localTs = localItem?.lastUpdated || (localItem?.lastStudiedAt ? Date.parse(localItem.lastStudiedAt) : 0) || 0;
                if (!localItem || srvTs > localTs) {
                    const merged = { ...(localItem || {}), ...srvItem, id: pid };
                    courseProgress[pid] = merged;
                    await repoPutProgress(merged);
                    changed = true;
                }
            }
            for (const [pid, localItem] of Object.entries(courseProgress)) {
                const srvItem = srvProgress[pid];
                const srvTs = srvItem?.lastUpdated || (srvItem?.lastStudiedAt ? Date.parse(srvItem.lastStudiedAt) : 0) || 0;
                const localTs = localItem?.lastUpdated || (localItem?.lastStudiedAt ? Date.parse(localItem.lastStudiedAt) : 0) || 0;
                if (!srvItem || localTs > srvTs) {
                    toPush[pid] = localItem;
                }
            }
            if (Object.keys(toPush).length > 0) {
                fetch('/api/progress', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ bulk: toPush })
                }).catch(() => {});
            }
        }
    } catch {
        // Server sync is optional if offline
    }
    return changed;
}

export async function loadAllProgress(force = false) {
    if (!force && inFlightLoadPromise) {
        return inFlightLoadPromise;
    }

    inFlightLoadPromise = (async () => {
        try {
            const allProgressList = await repoGetAllProgress();
            courseProgress = {};
            (allProgressList || []).forEach(item => {
                if (item && item.id) {
                    courseProgress[item.id] = item;
                }
            });

            if (!allProgressList || allProgressList.length === 0) {
                await syncProgressWithServer();
            } else {
                // Return local IndexedDB progress immediately; sync optional Tailscale progress in background
                syncProgressWithServer().then(changed => {
                    if (changed) {
                        courseProgressCache.clear();
                        if (typeof window !== 'undefined') {
                            window.courseProgress = courseProgress;
                            if (Array.isArray(window.courses)) {
                                window.courses.forEach(c => calculateCourseProgress(c, true));
                            }
                            window.dispatchEvent(new CustomEvent('courseflix:progress-updated'));
                        }
                    }
                }).catch(() => {});
            }

            courseProgressCache.clear();
            isLoaded = true;

            // Maintain window.courseProgress compatibility for legacy consumers
            if (typeof window !== 'undefined') {
                window.courseProgress = courseProgress;
                window.invalidateCourseProgressCache = invalidateCourseProgressCache;
                if (Array.isArray(window.courses)) {
                    window.courses.forEach(c => calculateCourseProgress(c, true));
                }
                window.dispatchEvent(new CustomEvent('courseflix:progress-updated'));
            }

            return courseProgress;
        } finally {
            inFlightLoadPromise = null;
        }
    })();

    return inFlightLoadPromise;
}

/**
 * Retrieves all in-memory progress records.
 * @returns {Object}
 */
export function getAllProgress() {
    return courseProgress;
}

/**
 * Retrieves progress for a specific course and lecture.
 * Falls back to an empty progress structure if not yet recorded.
 * @param {string|number} courseId
 * @param {string|number} lectureId
 * @returns {Object}
 */
export function getLectureProgress(courseId, lectureId) {
    const progressId = `${courseId}_${lectureId}`;
    if (courseProgress[progressId]) {
        return courseProgress[progressId];
    }
    if (typeof window !== 'undefined' && window.courseProgress && window.courseProgress[progressId]) {
        return window.courseProgress[progressId];
    }
    return {
        courseId,
        lectureId,
        completed: false,
        currentTime: 0,
        duration: 0,
        bookmarks: []
    };
}

/**
 * Calculates progress statistics (completion %, total duration, remaining duration)
 * for a course or a specific subfolder within a course.
 * Uses cached course.stats / course.subCourseStats unless forceRecalculate is true.
 * @param {Object} course
 * @param {boolean} [forceRecalculate=false]
 * @param {string|null} [targetSubfolder=null]
 * @returns {Object} { completed, total, percentage, remainingDuration, totalDuration }
 */
export function calculateCourseProgress(course, forceRecalculate = false, targetSubfolder = null) {
    if (!course) {
        return { completed: 0, total: 0, percentage: 0, remainingDuration: 0, totalDuration: 0 };
    }

    // Fast-path for frame-0 lightweight snapshot shells (no lectures array loaded yet)
    if (course.isSnapshotShell && (!Array.isArray(course.lectures) || course.lectures.length === 0)) {
        if (course.stats && typeof course.stats === 'object') {
            return course.stats;
        }
        const totalDur = course.totalDuration || 0;
        const isCourseIgnored = course.isIgnored === true || course.isIgnored === 'true';
        return {
            completed: 0,
            total: course.videoCount || 0,
            percentage: 0,
            remainingDuration: totalDur,
            totalDuration: totalDur,
            activeCompleted: 0,
            activeTotal: isCourseIgnored ? 0 : (course.videoCount || 0),
            activePercentage: 0,
            activeRemainingDuration: isCourseIgnored ? 0 : totalDur,
            activeTotalDuration: isCourseIgnored ? 0 : totalDur
        };
    }

    const cId = String(course.id);

    // Fast-path: return cached subfolder stats if valid
    if (targetSubfolder) {
        if (!forceRecalculate && course.subCourseStats && course.subCourseStats[targetSubfolder] && course.subCourseStats[targetSubfolder].activeTotalDuration !== undefined) {
            return course.subCourseStats[targetSubfolder];
        }
    } else {
        // Fast-path: return memory-cached stats
        if (!forceRecalculate && courseProgressCache.has(cId)) {
            const cached = courseProgressCache.get(cId);
            if (cached && cached.activeTotalDuration !== undefined) {
                return cached;
            }
        }
        if (!forceRecalculate && course.stats && course.stats.activeTotalDuration !== undefined) {
            courseProgressCache.set(cId, course.stats);
            return course.stats;
        }
    }

    const isCourseIgnored = course.isIgnored === true || course.isIgnored === 'true';

    // Default structure for empty courses
    if (!course.lectures || course.lectures.length === 0) {
        const totalDur = course.totalDuration || 0;
        const res = { 
            completed: 0, 
            total: course.videoCount || 0, 
            percentage: 0, 
            remainingDuration: totalDur, 
            totalDuration: totalDur,
            activeCompleted: 0,
            activeTotal: isCourseIgnored ? 0 : (course.videoCount || 0),
            activePercentage: 0,
            activeRemainingDuration: isCourseIgnored ? 0 : totalDur,
            activeTotalDuration: isCourseIgnored ? 0 : totalDur
        };
        if (!targetSubfolder) {
            course.stats = res;
            courseProgressCache.set(cId, res);
        }
        return res;
    }

    const lecs = course.lectures;
    const len = lecs.length;

    // Calculate average lecture duration for unmeasured lectures
    let totalKnownDur = 0;
    let knownDurCount = 0;
    for (let i = 0; i < len; i++) {
        const d = lecs[i].duration || 0;
        if (d > 0) {
            totalKnownDur += d;
            knownDurCount++;
        }
    }

    let avgLectureDuration = 0;
    if (knownDurCount > 0) {
        avgLectureDuration = totalKnownDur / knownDurCount;
    } else if ((course.totalDuration || 0) > 0 && len > 0) {
        avgLectureDuration = course.totalDuration / len;
    }

    // Course-wide full totals (all lectures, regardless of ignore status, for card display)
    let fullCompleted = 0;
    let fullTimeCompleted = 0;
    let fullTotalDuration = 0;

    // Course-wide active totals (non-ignored lectures, for global remaining time calculation)
    let activeCompleted = 0;
    let activeTimeCompleted = 0;
    let activeTotalLectures = 0;
    let activeTotalDuration = 0;

    const hasIgnoredSubs = !!(course.subCourseData && Object.values(course.subCourseData).some(s => s && (s.isIgnored === true || s.isIgnored === 'true')));
    const subCourseStatsMap = {};

    for (let i = 0; i < len; i++) {
        const lecture = lecs[i];
        let isSubfolderIgnored = false;

        if (hasIgnoredSubs) {
            const lectureChapter = (lecture.chapter || 'Main Content').replace(/\\/g, '/').trim().toLowerCase();
            for (const sub in course.subCourseData) {
                const subItem = course.subCourseData[sub];
                if (subItem && (subItem.isIgnored === true || subItem.isIgnored === 'true')) {
                    const normSub = String(sub).replace(/\\/g, '/').trim().toLowerCase();
                    if (lectureChapter === normSub || lectureChapter.startsWith(normSub + '/')) {
                        isSubfolderIgnored = true;
                        break;
                    }
                }
            }
        }

        const dur = (lecture.duration && lecture.duration > 0) ? lecture.duration : avgLectureDuration;
        const actualCourseId = lecture.overrideCourseId || course.id;
        const prog = getLectureProgress(actualCourseId, lecture.id);
        const isLecCompleted = !!(prog && prog.completed);

        // Full course totals (all lectures)
        fullTotalDuration += dur;
        if (isLecCompleted) {
            fullCompleted++;
            fullTimeCompleted += dur;
        }

        // Active course totals (non-ignored lectures)
        if (!isSubfolderIgnored) {
            activeTotalLectures++;
            activeTotalDuration += dur;
            if (isLecCompleted) {
                activeCompleted++;
                activeTimeCompleted += dur;
            }
        }

        // Subfolder tally: count ALL lectures in that subfolder for card display,
        // while tracking active non-ignored stats for global remaining time subtraction
        if (lecture.chapter) {
            const ch = lecture.chapter;
            const parts = ch.split('/');
            for (let p = 1; p <= parts.length; p++) {
                const subPath = parts.slice(0, p).join('/');
                if (!subCourseStatsMap[subPath]) {
                    subCourseStatsMap[subPath] = { 
                        total: 0, 
                        completed: 0, 
                        totalDuration: 0, 
                        timeCompleted: 0,
                        activeTotal: 0,
                        activeCompleted: 0,
                        activeTotalDuration: 0,
                        activeTimeCompleted: 0
                    };
                }
                const subSt = subCourseStatsMap[subPath];
                subSt.total++;
                subSt.totalDuration += dur;
                if (isLecCompleted) {
                    subSt.completed++;
                    subSt.timeCompleted += dur;
                }
                if (!isSubfolderIgnored) {
                    subSt.activeTotal++;
                    subSt.activeTotalDuration += dur;
                    if (isLecCompleted) {
                        subSt.activeCompleted++;
                        subSt.activeTimeCompleted += dur;
                    }
                }
            }
        }
    }

    const fullRemainingDuration = Math.max(0, fullTotalDuration - fullTimeCompleted);
    const fullPercentage = len > 0 ? (fullCompleted / len) * 100 : 0;

    const activeRemainingDuration = Math.max(0, activeTotalDuration - activeTimeCompleted);
    const activePercentage = activeTotalLectures > 0 ? (activeCompleted / activeTotalLectures) * 100 : 0;

    const courseResult = {
        completed: fullCompleted,
        total: len,
        percentage: fullPercentage,
        remainingDuration: fullRemainingDuration,
        totalDuration: fullTotalDuration,
        activeCompleted: isCourseIgnored ? 0 : activeCompleted,
        activeTotal: isCourseIgnored ? 0 : activeTotalLectures,
        activePercentage: isCourseIgnored ? 0 : activePercentage,
        activeRemainingDuration: isCourseIgnored ? 0 : activeRemainingDuration,
        activeTotalDuration: isCourseIgnored ? 0 : activeTotalDuration
    };

    // Finalize subCourseStats
    course.subCourseStats = {};
    for (const subPath in subCourseStatsMap) {
        const s = subCourseStatsMap[subPath];
        const subRem = Math.max(0, s.totalDuration - s.timeCompleted);
        const subPct = s.total > 0 ? (s.completed / s.total) * 100 : 0;
        const subActiveRem = Math.max(0, s.activeTotalDuration - s.activeTimeCompleted);
        const subActivePct = s.activeTotal > 0 ? (s.activeCompleted / s.activeTotal) * 100 : 0;
        const subData = course.subCourseData?.[subPath];
        const isThisSubIgnored = !!(subData && (subData.isIgnored === true || subData.isIgnored === 'true'));

        course.subCourseStats[subPath] = {
            total: s.total,
            completed: s.completed,
            percentage: subPct,
            totalDuration: s.totalDuration,
            remainingDuration: subRem,
            isIgnored: isThisSubIgnored,
            activeTotal: isThisSubIgnored ? 0 : s.activeTotal,
            activeCompleted: isThisSubIgnored ? 0 : s.activeCompleted,
            activePercentage: isThisSubIgnored ? 0 : subActivePct,
            activeTotalDuration: isThisSubIgnored ? 0 : s.activeTotalDuration,
            activeRemainingDuration: isThisSubIgnored ? 0 : subActiveRem
        };
    }

    course.stats = courseResult;
    courseProgressCache.set(cId, courseResult);

    if (targetSubfolder) {
        return course.subCourseStats[targetSubfolder] || { completed: 0, total: 0, percentage: 0, remainingDuration: 0, totalDuration: 0 };
    }

    return courseResult;
}

/**
 * Saves or updates a lecture progress record in IndexedDB and memory.
 * Recomputes course stats and maintains legacy sync.
 * @param {Object} data
 * @returns {Promise<Object>} The saved progress record
 */
export async function saveLectureProgress(data) {
    if (!data || data.courseId === undefined || data.lectureId === undefined) {
        throw new Error('[progressService] saveLectureProgress requires courseId and lectureId');
    }

    const progressId = data.id || `${data.courseId}_${data.lectureId}`;
    const existing = courseProgress[progressId] || getLectureProgress(data.courseId, data.lectureId);

    // Manage completion timestamps
    if (data.completed && !existing.completed) {
        data.completedAt = new Date().toISOString();
    } else if (data.completed === false) {
        data.completedAt = null;
    } else if (data.completed && existing.completed) {
        data.completedAt = existing.completedAt || existing.lastStudiedAt || new Date().toISOString();
    }

    data.lastStudiedAt = new Date().toISOString();

    const progressRecord = { ...existing, ...data, id: progressId, lastUpdated: Date.now() };
    await repoPutProgress(progressRecord);

    // Sync to Tailscale server if available
    if (typeof window === 'undefined' || window.__courseflixServerAvailable !== false) {
        try {
            fetch('/api/progress', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(progressRecord)
            }).catch(() => {});
        } catch (e) {}
    }

    // Update in-memory stores
    courseProgress[progressId] = progressRecord;
    if (typeof window !== 'undefined') {
        window.courseProgress = courseProgress;
    }

    // Invalidate and recompute course stats
    invalidateCourseProgressCache(data.courseId);

    if (typeof window !== 'undefined' && Array.isArray(window.courses)) {
        const targetCourse = window.courses.find(c => String(c.id) === String(data.courseId));
        if (targetCourse) {
            calculateCourseProgress(targetCourse, true);
            try {
                await repoPutCourse(targetCourse);
            } catch (err) {
                console.warn('[progressService] Error persisting course stats:', err);
            }
        }
    }

    // Sync study logs in localStorage for performance/progress view
    if (data.completed !== undefined) {
        try {
            let cfLogs = JSON.parse(localStorage.getItem('courseflix_logs') || '[]');
            const logIndex = cfLogs.findIndex(log => log.lectureId === progressId);

            if (data.completed) {
                if (logIndex === -1) {
                    let faculty = data.faculty || 'Unknown';
                    let chapter = data.chapter || 'Unknown';

                    if (typeof window !== 'undefined' && window.currentCourse && window.currentCourse.id === data.courseId) {
                        if (window.currentCourse.subCourseData && window.currentSubfolder && window.currentCourse.subCourseData[window.currentSubfolder]?.facultyName) {
                            faculty = window.currentCourse.subCourseData[window.currentSubfolder].facultyName;
                        } else if (window.currentCourse.facultyName) {
                            faculty = window.currentCourse.facultyName;
                        }

                        if (window.currentCourse.lectures) {
                            const lec = window.currentCourse.lectures.find(l => l.id === data.lectureId);
                            if (lec && lec.chapter) chapter = lec.chapter;
                        }
                    }

                    cfLogs.push({
                        date: data.completedAt || new Date().toISOString(),
                        course: data.courseTitle || 'Unknown Course',
                        subject: data.courseTitle || 'Unknown Subject',
                        teacher: faculty,
                        chapter: chapter,
                        duration: data.lectureDuration || 0,
                        lectureId: progressId
                    });
                }
            } else {
                if (logIndex !== -1) {
                    cfLogs.splice(logIndex, 1);
                }
            }
            localStorage.setItem('courseflix_logs', JSON.stringify(cfLogs));
        } catch (e) {
            console.warn('[progressService] Error updating courseflix_logs:', e);
        }
    }

    // Dispatch progress updated custom event
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('courseflix:progress-updated', {
            detail: {
                courseId: data.courseId,
                lectureId: data.lectureId,
                progress: progressRecord
            }
        }));

        window.dispatchEvent(new CustomEvent('courseflix:data-updated'));

        if (typeof window.syncCourseflixSubjects === 'function') {
            window.syncCourseflixSubjects();
        }
    }

    return progressRecord;
}

/**
 * Marks a lecture as completed or uncompleted.
 * @param {string|number} courseId
 * @param {string|number} lectureId
 * @param {boolean} isCompleted
 * @param {Object} [metadata={}]
 * @returns {Promise<Object>}
 */
export async function markLectureCompleted(courseId, lectureId, isCompleted, metadata = {}) {
    return saveLectureProgress({
        courseId,
        lectureId,
        completed: !!isCompleted,
        ...metadata
    });
}

/**
 * Updates playback position (currentTime, duration) for a lecture.
 * @param {string|number} courseId
 * @param {string|number} lectureId
 * @param {number} currentTime
 * @param {number} [duration=0]
 * @returns {Promise<Object>}
 */
export async function updatePlaybackPosition(courseId, lectureId, currentTime, duration = 0) {
    const existing = getLectureProgress(courseId, lectureId);
    return saveLectureProgress({
        ...existing,
        courseId,
        lectureId,
        currentTime: Math.max(0, currentTime),
        duration: duration || existing.duration || 0,
        lastPlayed: new Date().toISOString()
    });
}

/**
 * Deletes all progress records belonging to a course.
 * @param {string|number} courseId
 * @returns {Promise<void>}
 */
export async function deleteProgressForCourse(courseId) {
    const parsedId = String(parseCourseId(courseId));
    await repoDeleteProgressForCourse(parsedId);

    // Update in-memory map
    const prefix = `${parsedId}_`;
    for (const key in courseProgress) {
        if (key.startsWith(prefix) || String(courseProgress[key].courseId) === parsedId) {
            delete courseProgress[key];
        }
    }
    invalidateCourseProgressCache(courseId);

    if (typeof window !== 'undefined') {
        window.courseProgress = courseProgress;
    }
}

// Bind to window for backward compatibility with unmigrated legacy code
if (typeof window !== 'undefined') {
    window.__progressService = {
        calculateCourseProgress,
        invalidateCourseProgressCache
    };
    window.progressService = {
        loadAllProgress,
        getAllProgress,
        getLectureProgress,
        saveLectureProgress,
        markLectureCompleted,
        updatePlaybackPosition,
        calculateCourseProgress,
        invalidateCourseProgressCache,
        deleteProgressForCourse
    };
    window.loadAllProgress = loadAllProgress;
    window.getLectureProgress = getLectureProgress;
    window.saveLectureProgress = saveLectureProgress;
    window.calculateCourseProgress = calculateCourseProgress;
    window.invalidateCourseProgressCache = invalidateCourseProgressCache;
}
