/**
 * Home View Live Analytics Utility
 * Pure calculation layer computing real-time metrics from IndexedDB courses,
 * progress records, study logs, history, DPPs, doubts, and user settings.
 * Zero hardcoded mock data, zero DOM mutations.
 */

import { calculateStreakStats, toDateKey, formatMinutesToHoursAndMinutes } from './studyStreak.js';
import { calculateTotalProgressStats, estimateCompletion } from './completionEstimator.js';

const SUBJECT_COLOR_PALETTE = [
    '#10b981', '#06b6d4', '#3b82f6', '#8b5cf6',
    '#ec4899', '#f59e0b', '#14b8a6', '#f43f5e',
    '#6366f1', '#22c55e'
];

export function getCourseAccentColor(seed = '') {
    let hash = 0;
    const str = String(seed || '');
    for (let i = 0; i < str.length; i++) {
        hash = str.charCodeAt(i) + ((hash << 5) - hash);
    }
    return SUBJECT_COLOR_PALETTE[Math.abs(hash) % SUBJECT_COLOR_PALETTE.length];
}

export function formatDurationShort(totalSeconds = 0) {
    const sec = Math.max(0, Math.round(totalSeconds || 0));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (h > 0 && m > 0) return `${h}h ${m}m`;
    if (h > 0) return `${h}h`;
    if (m > 0) return `${m}m`;
    return '0m';
}

export function formatTimestamp(totalSeconds = 0) {
    const sec = Math.max(0, Math.floor(totalSeconds || 0));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) {
        return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatRelativeTime(timestamp) {
    if (!timestamp) return '';
    const ms = typeof timestamp === 'number' ? timestamp : Date.parse(timestamp);
    if (Number.isNaN(ms)) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diffSec < 60) return 'Just now';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    const days = Math.floor(diffSec / 86400);
    if (days === 1) return 'Yesterday';
    if (days < 30) return `${days}d ago`;
    return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function getGreeting(now = new Date()) {
    const hr = now.getHours();
    if (hr < 12) return 'Good morning';
    if (hr < 17) return 'Good afternoon';
    if (hr < 22) return 'Good evening';
    return 'Late-night grind';
}

export function readPlannerSettings() {
    const safeGet = (key, fallback) => {
        try {
            const val = localStorage.getItem(key);
            return val === null || val === '' ? fallback : val;
        } catch {
            return fallback;
        }
    };

    const dDayDate = safeGet('dDayDate', '');
    let daysToTarget = null;
    if (dDayDate) {
        const target = new Date(`${dDayDate}T23:59:59`);
        if (!Number.isNaN(target.getTime())) {
            const diffMs = target.getTime() - Date.now();
            daysToTarget = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
        }
    }

    const dailyHours = Math.max(0.5, parseFloat(safeGet('calcDailyHours', '4')) || 4);
    const dailyLectures = Math.max(1, parseFloat(safeGet('calcDailyLectures', '3')) || 3);
    const speed = Math.max(0.5, parseFloat(safeGet('calcPlaybackSpeed', '1.5')) || 1.5);
    const mode = safeGet('calcTargetMode', 'hours') === 'lectures' ? 'lectures' : 'hours';

    return { dDayDate, daysToTarget, dailyHours, dailyLectures, speed, mode };
}

export function safeReadJsonLS(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch {
        return fallback;
    }
}

export function buildLast7DaysActivity(studyLogs = [], referenceDate = new Date()) {
    const dailyMap = new Map();
    (studyLogs || []).forEach(log => {
        if (!log || !log.date) return;
        const key = toDateKey(log.date);
        if (!key) return;
        const mins = (Number(log.duration) || 0) / 60;
        dailyMap.set(key, (dailyMap.get(key) || 0) + mins);
    });

    const todayKey = toDateKey(referenceDate);
    const days = [];
    let weekMinutes = 0;

    for (let i = 6; i >= 0; i--) {
        const d = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate() - i);
        const key = toDateKey(d);
        const minutes = Math.round(dailyMap.get(key) || 0);
        weekMinutes += minutes;
        days.push({
            dateKey: key,
            label: d.toLocaleDateString(undefined, { weekday: 'short' }),
            dayNum: d.getDate(),
            minutes,
            hours: Math.round((minutes / 60) * 10) / 10,
            formatted: formatMinutesToHoursAndMinutes(minutes),
            isToday: key === todayKey
        });
    }

    const maxMinutes = Math.max(60, ...days.map(d => d.minutes));
    const todayMinutes = days[days.length - 1]?.minutes || 0;

    return {
        days,
        maxMinutes,
        weekMinutes,
        weekFormatted: formatMinutesToHoursAndMinutes(weekMinutes),
        todayMinutes,
        todayFormatted: formatMinutesToHoursAndMinutes(todayMinutes)
    };
}

function resolveFacultyAlias(name, aliases = {}) {
    let finalName = String(name || '').trim();
    const visited = new Set([finalName]);
    while (aliases[finalName]) {
        const next = aliases[finalName];
        if (!next || visited.has(next)) break;
        visited.add(next);
        finalName = next;
    }
    return finalName;
}

function isValidFacultyName(name, hiddenSet) {
    if (!name || typeof name !== 'string') return false;
    const clean = name.trim();
    if (!clean) return false;
    const lower = clean.toLowerCase();
    if (
        lower === 'unknown' ||
        lower === 'unknown faculty' ||
        lower === 'n/a' ||
        lower === 'n/a faculty' ||
        lower.includes('multiple') ||
        lower.includes('various') ||
        lower.includes('several') ||
        lower.includes('mixed')
    ) {
        return false;
    }
    return !hiddenSet.has(clean);
}

export function buildFacultyLeaderboard(courses = [], getLectureProgressFn = null) {
    const aliases = safeReadJsonLS('courseflix_faculty_aliases', {});
    const hiddenList = safeReadJsonLS('courseflix_hidden_faculties', []);
    const facultyMeta = safeReadJsonLS('courseflix_faculty_meta', {});
    const hiddenSet = new Set(Array.isArray(hiddenList) ? hiddenList : []);

    const facultyMap = new Map();

    const addStats = (rawName, totalLecs, totalDurSec, watchedLecs, watchedDurSec, courseTitle) => {
        if (!isValidFacultyName(rawName, hiddenSet)) return;
        const name = resolveFacultyAlias(rawName, aliases);
        if (!isValidFacultyName(name, hiddenSet)) return;

        let entry = facultyMap.get(name);
        if (!entry) {
            const meta = facultyMeta[name] || {};
            entry = {
                name,
                totalLectures: 0,
                studiedLectures: 0,
                totalDurationSec: 0,
                studiedDurationSec: 0,
                coursesSet: new Set(),
                rating: Number(meta.rating) || 0,
                photo: meta.photo || ''
            };
            facultyMap.set(name, entry);
        }

        entry.totalLectures += totalLecs;
        entry.studiedLectures += watchedLecs;
        entry.totalDurationSec += totalDurSec;
        entry.studiedDurationSec += watchedDurSec;
        if (courseTitle) entry.coursesSet.add(courseTitle);
    };

    (courses || []).forEach(course => {
        if (!course || !Array.isArray(course.lectures) || course.lectures.length === 0) return;

        const hasSubfolders =
            (course.subCourseData && Object.keys(course.subCourseData).length > 0) ||
            course.lectures.some(l => l.chapter);

        if (!hasSubfolders) {
            let totalLecs = 0;
            let totalDur = 0;
            let watchedLecs = 0;
            let watchedDur = 0;
            course.lectures.forEach(lec => {
                totalLecs++;
                const dur = Number(lec.duration) || 0;
                totalDur += dur;
                const prog = typeof getLectureProgressFn === 'function' ? getLectureProgressFn(course.id, lec.id) : null;
                if (prog && prog.completed) {
                    watchedLecs++;
                    watchedDur += dur;
                }
            });
            addStats(course.facultyName, totalLecs, totalDur, watchedLecs, watchedDur, course.title);
        } else {
            const subStats = {};
            course.lectures.forEach(lec => {
                const topLevel = lec.chapter ? String(lec.chapter).split('/')[0] : '';
                let matchedSub = null;
                if (course.subCourseData) {
                    for (const subName of Object.keys(course.subCourseData)) {
                        if (lec.chapter === subName || (lec.chapter && lec.chapter.startsWith(`${subName}/`))) {
                            matchedSub = subName;
                            break;
                        }
                    }
                }
                const effectiveSub = matchedSub || topLevel || 'Other Videos';
                if (!subStats[effectiveSub]) {
                    const subFac = course.subCourseData?.[effectiveSub]?.facultyName || course.facultyName || '';
                    subStats[effectiveSub] = {
                        facultyName: subFac,
                        totalLecs: 0,
                        totalDur: 0,
                        watchedLecs: 0,
                        watchedDur: 0
                    };
                }
                const dur = Number(lec.duration) || 0;
                subStats[effectiveSub].totalLecs++;
                subStats[effectiveSub].totalDur += dur;
                const prog = typeof getLectureProgressFn === 'function' ? getLectureProgressFn(course.id, lec.id) : null;
                if (prog && prog.completed) {
                    subStats[effectiveSub].watchedLecs++;
                    subStats[effectiveSub].watchedDur += dur;
                }
            });

            Object.values(subStats).forEach(st => {
                addStats(st.facultyName, st.totalLecs, st.totalDur, st.watchedLecs, st.watchedDur, course.title);
            });
        }
    });

    return Array.from(facultyMap.values())
        .map(f => ({
            ...f,
            coursesCount: f.coursesSet.size,
            totalHours: Math.round((f.totalDurationSec / 3600) * 10) / 10,
            studiedHours: Math.round((f.studiedDurationSec / 3600) * 10) / 10,
            completionPct: f.totalDurationSec > 0
                ? Math.min(100, Math.round((f.studiedDurationSec / f.totalDurationSec) * 100))
                : (f.totalLectures > 0 ? Math.min(100, Math.round((f.studiedLectures / f.totalLectures) * 100)) : 0)
        }))
        .sort((a, b) => (b.studiedDurationSec - a.studiedDurationSec) || (b.totalDurationSec - a.totalDurationSec));
}

export function buildCourseCards(courses = [], getCourseProgressFn = null) {
    return (courses || [])
        .map(course => {
            if (!course) return null;
            const prog = typeof getCourseProgressFn === 'function'
                ? getCourseProgressFn(course)
                : (course.stats || {});

            const isIgnored = course.isIgnored === true || course.isIgnored === 'true';
            const fullTotalLectures = prog.total ?? course.lectures?.length ?? course.videoCount ?? 0;
            const fullCompletedLectures = prog.completed ?? 0;
            const fullTotalDurationSec = prog.totalDuration ?? course.totalDuration ?? 0;
            const fullRemainingDurationSec = prog.remainingDuration ?? Math.max(0, fullTotalDurationSec);

            const totalLectures = prog.activeTotal !== undefined ? prog.activeTotal : (isIgnored ? 0 : fullTotalLectures);
            const completedLectures = prog.activeCompleted !== undefined ? prog.activeCompleted : (isIgnored ? 0 : fullCompletedLectures);
            const totalDurationSec = prog.activeTotalDuration !== undefined ? prog.activeTotalDuration : (isIgnored ? 0 : fullTotalDurationSec);
            const remainingDurationSec = prog.activeRemainingDuration !== undefined ? prog.activeRemainingDuration : (isIgnored ? 0 : fullRemainingDurationSec);
            const completedDurationSec = Math.max(0, totalDurationSec - remainingDurationSec);
            const percentage = totalLectures > 0
                ? Math.min(100, Math.round((completedLectures / totalLectures) * 100))
                : 0;

            const subCount = course.subCourseData ? Object.keys(course.subCourseData).length : 0;
            const ignoredLecturesCount = Math.max(0, fullTotalLectures - totalLectures);
            const status = percentage >= 100 && totalLectures > 0
                ? 'completed'
                : (completedLectures > 0 || completedDurationSec > 0 ? 'in_progress' : 'not_started');

            return {
                id: course.id,
                title: course.title || 'Untitled Course',
                facultyName: course.facultyName || '',
                thumbnail: course.thumbnail || '',
                isYouTubeCourse: !!(course.isYouTubeCourse || course.courseType === 'youtube'),
                isSplitView: !!course.isSplitView,
                isLinked: !!course.isLinked,
                isIgnored,
                rating: Number(course.rating) || 0,
                totalLectures,
                completedLectures,
                fullTotalLectures,
                fullCompletedLectures,
                ignoredLecturesCount,
                pendingLectures: Math.max(0, totalLectures - completedLectures),
                totalDurationSec,
                completedDurationSec,
                remainingDurationSec,
                percentage,
                subCount,
                status,
                accentColor: getCourseAccentColor(course.title || course.id)
            };
        })
        .filter(Boolean);
}

export function buildRecentResumeItems(courses = [], historyItems = [], progressMap = {}, limit = 4) {
    const courseMap = new Map((courses || []).map(c => [String(c.id), c]));
    const seenKeys = new Set();
    const results = [];

    // 1. Prefer history records sorted newest first
    const sortedHistory = [...(historyItems || [])].sort((a, b) => {
        const tA = Number(a?.timestamp || a?.lastWatched || a?.updatedAt || (a?.date ? Date.parse(a.date) : 0)) || 0;
        const tB = Number(b?.timestamp || b?.lastWatched || b?.updatedAt || (b?.date ? Date.parse(b.date) : 0)) || 0;
        return tB - tA;
    });

    for (const h of sortedHistory) {
        if (!h || h.courseId === undefined || h.courseId === null) continue;
        const course = courseMap.get(String(h.courseId));
        if (!course) continue;
        const lecId = h.lectureId || h.lectureName || '';
        const dedupeKey = `${course.id}::${lecId}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);

        const lecture = Array.isArray(course.lectures)
            ? course.lectures.find(l => String(l.id) === String(lecId) || l.name === lecId || l.title === h.lectureTitle)
            : null;

        const displayTitle = lecture?.title || lecture?.name || h.lectureTitle || h.lectureName || 'Lecture';
        const displayChapter = lecture?.chapter || h.subfolder || '';
        const semanticKey = `${course.id}::${String(displayChapter).trim().toLowerCase()}::${String(displayTitle).trim().toLowerCase()}`;
        if (seenKeys.has(semanticKey)) continue;
        seenKeys.add(semanticKey);

        const prog = progressMap?.[`${course.id}_${lecId}`] || progressMap?.[lecId] || null;
        const duration = Number(lecture?.duration || h.duration || prog?.duration || 0);
        const currentTime = Number(prog?.currentTime ?? h.currentTime ?? h.playbackTime ?? 0);
        const completed = !!(prog?.completed || h.completed);
        const pct = completed
            ? 100
            : (duration > 0 ? Math.min(99, Math.round((currentTime / duration) * 100)) : 0);

        results.push({
            courseId: course.id,
            courseTitle: course.title || 'Untitled Course',
            thumbnail: course.thumbnail || '',
            lectureId: lecture?.id ?? lecId,
            lectureTitle: displayTitle,
            chapter: displayChapter,
            subfolder: h.subfolder || '',
            currentTime,
            duration,
            progressPct: pct,
            completed,
            timestamp: h.timestamp || h.lastWatched || h.updatedAt || h.date || null,
            accentColor: getCourseAccentColor(course.title || course.id)
        });

        if (results.length >= limit) break;
    }

    // 2. Backfill from progressMap records sorted by lastUpdated / lastStudiedAt
    if (results.length < limit && progressMap && typeof progressMap === 'object') {
        const progEntries = Object.values(progressMap)
            .filter(p => p && p.courseId !== undefined && p.lectureId !== undefined && (p.currentTime > 0 || p.completed || p.lastStudiedAt || p.lastUpdated))
            .sort((a, b) => {
                const tA = Number(a.lastUpdated || (a.lastStudiedAt ? Date.parse(a.lastStudiedAt) : 0) || (a.completedAt ? Date.parse(a.completedAt) : 0)) || 0;
                const tB = Number(b.lastUpdated || (b.lastStudiedAt ? Date.parse(b.lastStudiedAt) : 0) || (b.completedAt ? Date.parse(b.completedAt) : 0)) || 0;
                return tB - tA;
            });

        for (const p of progEntries) {
            const course = courseMap.get(String(p.courseId));
            if (!course) continue;
            const dedupeKey = `${course.id}::${p.lectureId}`;
            if (seenKeys.has(dedupeKey)) continue;
            seenKeys.add(dedupeKey);

            const lecture = Array.isArray(course.lectures)
                ? course.lectures.find(l => String(l.id) === String(p.lectureId) || l.name === p.lectureId)
                : null;

            const duration = Number(lecture?.duration || p.duration || 0);
            const currentTime = Number(p.currentTime || 0);
            const completed = !!p.completed;
            const pct = completed
                ? 100
                : (duration > 0 ? Math.min(99, Math.round((currentTime / duration) * 100)) : 0);

            results.push({
                courseId: course.id,
                courseTitle: course.title || 'Untitled Course',
                thumbnail: course.thumbnail || '',
                lectureId: lecture?.id ?? p.lectureId,
                lectureTitle: lecture?.title || lecture?.name || String(p.lectureId).replace(/\.[^/.]+$/, ''),
                chapter: lecture?.chapter || p.subfolder || '',
                subfolder: p.subfolder || '',
                currentTime,
                duration,
                progressPct: pct,
                completed,
                timestamp: p.lastUpdated || p.lastStudiedAt || p.completedAt || null,
                accentColor: getCourseAccentColor(course.title || course.id)
            });

            if (results.length >= limit) break;
        }
    }

    return results;
}

export function buildHomeSnapshot({
    courses = [],
    getCourseProgress = null,
    getLectureProgress = null,
    progressMap = {},
    studyLogs = [],
    historyItems = [],
    dpps = [],
    now = new Date()
}) {
    const settings = readPlannerSettings();
    const courseCards = buildCourseCards(courses, getCourseProgress);
    const activeCourses = courseCards.filter(c => !c.isIgnored);
    const ignoredCount = courseCards.length - activeCourses.length;

    const totals = calculateTotalProgressStats(courses, getCourseProgress);
    const estimate = estimateCompletion({
        totalSecondsLeft: totals.totalSecondsLeft,
        pendingLectures: totals.pendingLectures,
        mode: settings.mode,
        dailyHours: settings.dailyHours,
        dailyLectures: settings.dailyLectures,
        speed: settings.speed
    });

    const streak = calculateStreakStats(studyLogs, now);
    const activity7d = buildLast7DaysActivity(studyLogs, now);
    const faculties = buildFacultyLeaderboard(courses, getLectureProgress);
    const recentItems = buildRecentResumeItems(courses, historyItems, progressMap, 4);

    // Doubts from localStorage (progress app store)
    const doubtsList = safeReadJsonLS('doubtsDashboard', []);
    const totalDoubts = Array.isArray(doubtsList) ? doubtsList.length : 0;
    const unsolvedDoubts = Array.isArray(doubtsList)
        ? doubtsList.filter(d => d && String(d.status || '').toLowerCase() !== 'solved').length
        : 0;

    // DPPs from IndexedDB
    const totalDpps = Array.isArray(dpps) ? dpps.length : 0;
    const completedDpps = Array.isArray(dpps)
        ? dpps.filter(d => d && (d.completed || String(d.status || '').toLowerCase() === 'solved')).length
        : 0;

    // Bookmarks / Starred / Review queue from progressMap
    let starredCount = 0;
    let bookmarkCount = 0;
    if (progressMap && typeof progressMap === 'object') {
        Object.values(progressMap).forEach(p => {
            if (!p) return;
            if (p.starred || p.markedForReview || p.needsReview) starredCount++;
            if (Array.isArray(p.bookmarks)) bookmarkCount += p.bookmarks.length;
        });
    }

    const totalSubjectsCount = activeCourses.reduce((sum, c) => sum + (c.subCount > 0 ? c.subCount : 1), 0);
    const dailyGoalMinutes = Math.round(settings.dailyHours * 60);
    const dailyGoalPct = dailyGoalMinutes > 0
        ? Math.min(100, Math.round((activity7d.todayMinutes / dailyGoalMinutes) * 100))
        : 0;

    return {
        hasCourses: courseCards.length > 0,
        activeCoursesCount: activeCourses.length,
        totalCoursesCount: courseCards.length,
        ignoredCount,
        totalSubjectsCount,
        completedCoursesCount: activeCourses.filter(c => c.status === 'completed').length,
        inProgressCoursesCount: activeCourses.filter(c => c.status === 'in_progress').length,
        totalLectures: totals.totalLecturesCount,
        completedLectures: totals.totalCompletedLectures,
        pendingLectures: totals.pendingLectures,
        totalHours: Math.round((totals.totalSecondsCount / 3600) * 10) / 10,
        completedHours: Math.round((totals.totalCompletedSeconds / 3600) * 10) / 10,
        remainingHours: Math.round((totals.totalSecondsLeft / 3600) * 10) / 10,
        overallPct: totals.pct,
        estimate,
        settings,
        streak,
        activity7d,
        dailyGoalMinutes,
        dailyGoalPct,
        faculties,
        courseCards,
        recentItems,
        signals: {
            totalDoubts,
            unsolvedDoubts,
            totalDpps,
            completedDpps,
            starredCount,
            bookmarkCount
        }
    };
}
