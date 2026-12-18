/**
 * Master Subject Service
 * Manages custom topic selections across multiple subjects & teachers,
 * topic-level progress computation, and Goals-compatible cross-subject playlists.
 */

import {
    isSubfolderPathHidden,
    resolveSubfolderThumbnail,
    naturalSortByNameOnly
} from '../utils/subcourseUtils.js';
import { getLectureProgress } from './progressService.js';
import { pushAppStateKeys } from './tailscaleSyncService.js';

export const MASTER_TOPICS_STORAGE_KEY = 'courseflix_master_subject_topics';
export const MASTER_PLAYLIST_STORAGE_KEY = 'courseflix_master_playlist';
export const MASTER_PLAYLISTS_STORAGE_KEY = 'courseflix_master_playlists';
export const MASTER_UPDATED_EVENT = 'courseflix:master-subject-updated';
export const MASTER_PLAYLISTS_UPDATED_EVENT = 'courseflix:master-playlists-updated';

const GENERIC_FACULTY_NAMES = new Set([
    '',
    'n/a',
    'n/a faculty',
    'unknown',
    'unknown faculty',
    'multiple faculty',
    'multiple'
]);

function isGenericFaculty(name) {
    if (!name || typeof name !== 'string') return true;
    return GENERIC_FACULTY_NAMES.has(name.trim().toLowerCase());
}

function getFacultyAliases() {
    try {
        const raw = localStorage.getItem('courseflix_faculty_aliases');
        return raw ? JSON.parse(raw) : {};
    } catch {
        return {};
    }
}

function resolveFacultyAlias(name, aliases) {
    if (!name) return '';
    let current = name.trim();
    const visited = new Set([current]);
    while (aliases && aliases[current]) {
        const next = String(aliases[current]).trim();
        if (!next || visited.has(next)) break;
        visited.add(next);
        current = next;
    }
    return current;
}

function getSubCourseEntry(course, path) {
    if (!course?.subCourseData || !path) return null;
    if (course.subCourseData[path]) return course.subCourseData[path];
    const lower = path.toLowerCase();
    for (const key of Object.keys(course.subCourseData)) {
        if (key.toLowerCase() === lower) {
            return course.subCourseData[key];
        }
    }
    return null;
}

function resolveTopicTeacher(course, chapterPath, aliases) {
    if (!course) return 'General Faculty';
    if (chapterPath) {
        const parts = chapterPath.split('/');
        for (let i = parts.length; i > 0; i--) {
            const candidatePath = parts.slice(0, i).join('/');
            const entry = getSubCourseEntry(course, candidatePath);
            if (entry?.facultyName && !isGenericFaculty(entry.facultyName)) {
                return resolveFacultyAlias(entry.facultyName, aliases);
            }
        }
        if (parts.length >= 2 && isGenericFaculty(course.facultyName)) {
            return resolveFacultyAlias(parts[0], aliases);
        }
    }
    if (course.facultyName && !isGenericFaculty(course.facultyName)) {
        return resolveFacultyAlias(course.facultyName, aliases);
    }
    if (chapterPath && chapterPath.includes('/')) {
        return resolveFacultyAlias(chapterPath.split('/')[0], aliases);
    }
    return 'General Faculty';
}

function resolveTopicDisplayName(course, chapterPath, subjectName) {
    if (!chapterPath) {
        return `${subjectName} Course`;
    }
    const entry = getSubCourseEntry(course, chapterPath);
    if (entry?.customName && entry.customName.trim()) {
        const custom = entry.customName.trim();
        if (custom.toLowerCase() !== subjectName.trim().toLowerCase()) {
            return custom;
        }
    }
    if (chapterPath === 'Main Content') {
        return `${subjectName} Course`;
    }
    const parts = chapterPath.split('/');
    if (parts.length >= 2) {
        return parts.slice(1).join(' / ');
    }
    return chapterPath;
}

/**
 * Computes progress statistics for an arbitrary list of lectures in a course,
 * matching CourseFlix's calculateCourseProgress rules.
 */
export function computeTopicStats(courseId, lectures = []) {
    if (!Array.isArray(lectures) || lectures.length === 0) {
        return {
            total: 0,
            completed: 0,
            percentage: 0,
            totalDuration: 0,
            completedDuration: 0,
            remainingDuration: 0
        };
    }

    let knownDur = 0;
    let knownCount = 0;
    for (let i = 0; i < lectures.length; i++) {
        const d = lectures[i]?.duration || 0;
        if (d > 0) {
            knownDur += d;
            knownCount++;
        }
    }
    const avgDuration = knownCount > 0 ? knownDur / knownCount : 0;

    let completed = 0;
    let totalDuration = 0;
    let completedDuration = 0;

    for (let i = 0; i < lectures.length; i++) {
        const lec = lectures[i];
        const dur = (lec.duration && lec.duration > 0) ? lec.duration : avgDuration;
        const actualCourseId = lec.overrideCourseId || courseId;
        const prog = getLectureProgress(actualCourseId, lec.id);
        const isCompleted = !!(prog && prog.completed);

        totalDuration += dur;
        if (isCompleted) {
            completed++;
            completedDuration += dur;
        }
    }

    const total = lectures.length;
    const remainingDuration = Math.max(0, totalDuration - completedDuration);
    const percentage = total > 0 ? (completed / total) * 100 : 0;

    return {
        total,
        completed,
        percentage,
        totalDuration,
        completedDuration,
        remainingDuration
    };
}

export function buildTopicId(courseId, topicPath = '') {
    return `${String(courseId)}::${String(topicPath || '')}`;
}

/**
 * Builds the Subject -> Teacher -> Topics hierarchy from all available courses.
 * Includes all non-deleted topics regardless of dashboard `isIgnored` status so users
 * can combine topics from any teacher into their Master Subject.
 */
export function buildSubjectCatalog(courses = []) {
    if (!Array.isArray(courses)) return [];
    const aliases = getFacultyAliases();
    const sortedCourses = [...courses].sort((a, b) => (a.order || 0) - (b.order || 0));

    const subjects = [];

    for (const course of sortedCourses) {
        if (!course || course.id === undefined || course.id === null) continue;
        const subjectName = course.title || course.name || course.folderName || 'Untitled Subject';
        const teacherMap = new Map(); // normalizedTeacher -> { teacherName, topics: [] }

        const addTopicToTeacher = (topicPath, lectures) => {
            if (!Array.isArray(lectures) || lectures.length === 0) return;
            const teacherName = resolveTopicTeacher(course, topicPath, aliases);
            const teacherKey = teacherName.trim().toLowerCase();
            const topicName = resolveTopicDisplayName(course, topicPath, subjectName);
            const stats = computeTopicStats(course.id, lectures);

            if (!teacherMap.has(teacherKey)) {
                teacherMap.set(teacherKey, {
                    teacherKey,
                    teacherName,
                    topics: []
                });
            }

            teacherMap.get(teacherKey).topics.push({
                id: buildTopicId(course.id, topicPath),
                courseId: course.id,
                subjectName,
                teacherName,
                topicPath,
                topicName,
                lectures,
                stats,
                thumbnail: resolveSubfolderThumbnail(course, topicPath)
            });
        };

        const chapters = Array.isArray(course.chapters) ? course.chapters : [];
        if (chapters.length > 0) {
            for (const ch of chapters) {
                if (!ch || !ch.name) continue;
                if (isSubfolderPathHidden(course, ch.name)) continue;
                const chEntry = getSubCourseEntry(course, ch.name);
                if (chEntry?.hidden) continue;
                const lectures = Array.isArray(ch.lectures) ? ch.lectures : [];
                addTopicToTeacher(ch.name, lectures);
            }
        }

        // Fallback for courses that store lectures directly without chapters
        if (teacherMap.size === 0 && Array.isArray(course.lectures) && course.lectures.length > 0) {
            addTopicToTeacher('', course.lectures);
        }

        if (teacherMap.size === 0) continue;

        // Unify "Name" and "Name Sir" within the same subject (e.g. "PUNEET" + "PUNEET SIR")
        const keys = Array.from(teacherMap.keys());
        for (const key of keys) {
            if (!teacherMap.has(key)) continue;
            const sirKey = `${key} sir`;
            if (teacherMap.has(sirKey)) {
                const baseGroup = teacherMap.get(key);
                const sirGroup = teacherMap.get(sirKey);
                sirGroup.topics.push(...baseGroup.topics);
                sirGroup.topics.forEach(t => {
                    t.teacherName = sirGroup.teacherName;
                });
                teacherMap.delete(key);
            }
        }

        const teachers = Array.from(teacherMap.values()).map(t => ({
            ...t,
            topics: [...t.topics].sort((a, b) => naturalSortByNameOnly(a.topicName, b.topicName))
        })).sort((a, b) => naturalSortByNameOnly(a.teacherName, b.teacherName));

        const totalTopics = teachers.reduce((sum, t) => sum + t.topics.length, 0);

        subjects.push({
            courseId: course.id,
            subjectName,
            thumbnail: course.thumbnail || (course.thumbnailFilename ? `/api/thumbnails/${course.thumbnailFilename}` : null),
            teachers,
            totalTopics
        });
    }

    return subjects;
}

/**
 * Loads saved Master Subject topic selections from localStorage.
 */
export function loadMasterSubjectTopics() {
    try {
        const raw = localStorage.getItem(MASTER_TOPICS_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

/**
 * Persists Master Subject topic selections to localStorage & Tailscale state sync.
 */
export function saveMasterSubjectTopics(topics = []) {
    const clean = (Array.isArray(topics) ? topics : []).map(t => ({
        id: t.id || buildTopicId(t.courseId, t.topicPath),
        courseId: t.courseId,
        topicPath: t.topicPath || '',
        subjectName: t.subjectName || '',
        topicName: t.topicName || '',
        teacherName: t.teacherName || ''
    }));

    try {
        localStorage.setItem(MASTER_TOPICS_STORAGE_KEY, JSON.stringify(clean));
    } catch (e) {
        console.warn('[masterSubjectService] Failed to save master topics:', e);
    }

    pushAppStateKeys([MASTER_TOPICS_STORAGE_KEY]).catch(() => {});

    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(MASTER_UPDATED_EVENT, { detail: { topics: clean } }));
    }
    return clean;
}

/**
 * Hydrates saved Master Subject topics against live `courses` and `courseProgress`.
 */
export function resolveMasterSubjectTopics(savedTopics = [], courses = []) {
    if (!Array.isArray(savedTopics) || savedTopics.length === 0) return [];
    const aliases = getFacultyAliases();
    const courseMap = new Map((courses || []).map(c => [String(c.id), c]));

    return savedTopics.map(saved => {
        const topicPath = saved.topicPath || '';
        const id = saved.id || buildTopicId(saved.courseId, topicPath);
        const course = courseMap.get(String(saved.courseId));

        if (!course) {
            return {
                ...saved,
                id,
                topicPath,
                lectures: [],
                stats: {
                    total: 0,
                    completed: 0,
                    percentage: 0,
                    totalDuration: 0,
                    completedDuration: 0,
                    remainingDuration: 0
                },
                thumbnail: null,
                isMissingCourse: (courses || []).length > 0
            };
        }

        const subjectName = course.title || course.name || saved.subjectName || 'Subject';
        const topicName = resolveTopicDisplayName(course, topicPath, subjectName);
        const teacherName = resolveTopicTeacher(course, topicPath, aliases) || saved.teacherName || 'General Faculty';

        let lectures = [];
        if (topicPath) {
            const matchingChapters = (course.chapters || []).filter(
                ch => ch.name === topicPath || ch.name.startsWith(topicPath + '/')
            );
            if (matchingChapters.length > 0) {
                lectures = matchingChapters.flatMap(ch => ch.lectures || []);
            } else if (Array.isArray(course.lectures)) {
                lectures = course.lectures.filter(
                    l => l.chapter === topicPath || (l.chapter || '').startsWith(topicPath + '/')
                );
            }
        } else {
            lectures = Array.isArray(course.lectures) ? course.lectures : [];
        }

        const stats = computeTopicStats(course.id, lectures);
        const thumbnail = resolveSubfolderThumbnail(course, topicPath);

        return {
            id,
            courseId: course.id,
            topicPath,
            subjectName,
            topicName,
            teacherName,
            lectures,
            stats,
            thumbnail,
            course,
            isMissingCourse: false
        };
    });
}

/**
 * Generates a Goals-compatible sequential playlist from an ordered list of resolved Master Subject topics.
 */
export function buildMasterPlaylistItems(orderedTopics = [], options = {}) {
    const {
        uncompletedOnly = true,
        maxPerTopic = null
    } = options;

    const playlist = [];

    for (const topic of orderedTopics) {
        if (!topic || !Array.isArray(topic.lectures)) continue;
        let addedForTopic = 0;

        for (let i = 0; i < topic.lectures.length; i++) {
            if (maxPerTopic && maxPerTopic > 0 && addedForTopic >= maxPerTopic) break;
            const lec = topic.lectures[i];
            const prog = getLectureProgress(topic.courseId, lec.id);
            const isCompleted = !!(prog && prog.completed);
            if (uncompletedOnly && isCompleted) continue;

            playlist.push({
                courseId: topic.courseId,
                courseTitle: `${topic.subjectName} — ${topic.topicName}`,
                subjectName: topic.subjectName,
                topicName: topic.topicName,
                groupKey: topic.id,
                lectureId: lec.id,
                title: lec.displayName || lec.title || lec.name || `Lecture ${i + 1}`,
                duration: lec.duration || 0,
                chName: lec.chapter || topic.topicPath || '',
                facultyName: topic.teacherName
            });
            addedForTopic++;
        }
    }

    return playlist;
}

export function loadMasterPlaylist() {
    try {
        const raw = localStorage.getItem(MASTER_PLAYLIST_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export function saveMasterPlaylist(playlist = []) {
    try {
        localStorage.setItem(MASTER_PLAYLIST_STORAGE_KEY, JSON.stringify(playlist));
    } catch (e) {
        console.warn('[masterSubjectService] Failed to save master playlist:', e);
    }
    pushAppStateKeys([MASTER_PLAYLIST_STORAGE_KEY]).catch(() => {});
}

export function loadSavedMasterPlaylists() {
    try {
        const raw = localStorage.getItem(MASTER_PLAYLISTS_STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) return parsed;
        }
        // Migrate legacy single active playlist if present
        const legacy = loadMasterPlaylist();
        if (legacy.length > 0) {
            const migrated = [{
                id: `mpl_${Date.now()}`,
                name: 'Master Playlist 1',
                createdAt: new Date().toISOString(),
                items: legacy
            }];
            localStorage.setItem(MASTER_PLAYLISTS_STORAGE_KEY, JSON.stringify(migrated));
            return migrated;
        }
        return [];
    } catch {
        return [];
    }
}

export function saveSavedMasterPlaylists(playlists = []) {
    const clean = Array.isArray(playlists) ? playlists : [];
    try {
        localStorage.setItem(MASTER_PLAYLISTS_STORAGE_KEY, JSON.stringify(clean));
    } catch (e) {
        console.warn('[masterSubjectService] Failed to save master playlists:', e);
    }
    pushAppStateKeys([MASTER_PLAYLISTS_STORAGE_KEY]).catch(() => {});
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(MASTER_PLAYLISTS_UPDATED_EVENT, { detail: { playlists: clean } }));
    }
    return clean;
}

export function buildDefaultMasterPlaylistName(items = [], existingCount = 0) {
    const uniqueTopics = [];
    for (const item of items) {
        const label = item?.topicName || item?.courseTitle || '';
        if (label && !uniqueTopics.includes(label)) {
            uniqueTopics.push(label);
        }
        if (uniqueTopics.length >= 2) break;
    }
    if (uniqueTopics.length > 0) {
        const totalUnique = new Set(items.map(i => i?.groupKey || i?.courseTitle).filter(Boolean)).size;
        const extra = totalUnique > 2 ? ` +${totalUnique - 2} more` : '';
        return `${uniqueTopics.join(' • ')}${extra}`;
    }
    return `Master Playlist #${existingCount + 1}`;
}

export function createMasterPlaylistEntry({ name, items = [] }) {
    const existing = loadSavedMasterPlaylists();
    const resolvedName = (name || '').trim() || buildDefaultMasterPlaylistName(items, existing.length);
    const entry = {
        id: `mpl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: resolvedName,
        createdAt: new Date().toISOString(),
        items: Array.isArray(items) ? items : []
    };
    const next = [entry, ...existing];
    saveSavedMasterPlaylists(next);
    saveMasterPlaylist(entry.items);
    return entry;
}

export function renameMasterPlaylistEntry(playlistId, newName) {
    const trimmed = (newName || '').trim();
    if (!trimmed) return loadSavedMasterPlaylists();
    const existing = loadSavedMasterPlaylists();
    const next = existing.map(p => String(p.id) === String(playlistId) ? { ...p, name: trimmed } : p);
    return saveSavedMasterPlaylists(next);
}

export function deleteMasterPlaylistEntry(playlistId) {
    const existing = loadSavedMasterPlaylists();
    const next = existing.filter(p => String(p.id) !== String(playlistId));
    return saveSavedMasterPlaylists(next);
}

export function updateMasterPlaylistEntry(playlistId, { name, items } = {}) {
    const existing = loadSavedMasterPlaylists();
    let updatedEntry = null;
    const next = existing.map(p => {
        if (String(p.id) !== String(playlistId)) return p;
        const nextItems = Array.isArray(items) ? items : (p.items || []);
        const trimmedName = typeof name === 'string' ? name.trim() : '';
        const resolvedName = trimmedName || p.name || buildDefaultMasterPlaylistName(nextItems, existing.length);
        updatedEntry = {
            ...p,
            name: resolvedName,
            items: nextItems,
            updatedAt: new Date().toISOString()
        };
        return updatedEntry;
    });
    saveSavedMasterPlaylists(next);
    if (updatedEntry) {
        saveMasterPlaylist(updatedEntry.items);
    }
    return updatedEntry;
}

export function getSavedMasterPlaylistById(playlistId) {
    if (!playlistId) return null;
    const existing = loadSavedMasterPlaylists();
    return existing.find(p => String(p.id) === String(playlistId)) || null;
}

export function getMasterPlaylistHash(playlistId) {
    if (!playlistId) return '#master-playlists';
    return `#master-playlist/${encodeURIComponent(String(playlistId))}`;
}

export function getMasterPlaylistUrl(playlistId) {
    const hash = getMasterPlaylistHash(playlistId);
    if (typeof window === 'undefined') return hash;
    return `${window.location.origin}${window.location.pathname}${hash}`;
}

export const MASTER_SORT_OPTIONS = [
    { value: 'default', label: 'Default (Subject-wise)' },
    { value: 'length_desc', label: 'Remaining Length: High to Low' },
    { value: 'length_asc', label: 'Remaining Length: Low to High' },
    { value: 'completed_desc', label: 'Most Completed First' },
    { value: 'completed_asc', label: 'Least Completed First' }
];

export const MASTER_PLAYLIST_SORT_OPTIONS = [
    { value: 'default', label: 'Default (Subject-wise)' },
    { value: 'playlist_order', label: 'Saved Playlist Order' },
    { value: 'length_desc', label: 'Remaining Length: High to Low' },
    { value: 'length_asc', label: 'Remaining Length: Low to High' },
    { value: 'completed_desc', label: 'Most Completed First' },
    { value: 'completed_asc', label: 'Least Completed First' }
];

export function computePlaylistProgress(items = []) {
    const totalLectures = Array.isArray(items) ? items.length : 0;
    let completedLectures = 0;
    let totalDuration = 0;
    let completedDuration = 0;
    const topicKeys = new Set();
    const subjectSet = new Set();

    (items || []).forEach(item => {
        const dur = item.duration || 0;
        totalDuration += dur;
        if (item.groupKey || item.courseTitle) {
            topicKeys.add(item.groupKey || item.courseTitle);
        }
        const subjectLabel = (
            item.subjectName
            || (typeof item.courseTitle === 'string' && item.courseTitle.includes(' — ')
                ? item.courseTitle.split(' — ')[0]
                : '')
        ).trim();
        if (subjectLabel) {
            subjectSet.add(subjectLabel);
        }
        const prog = getLectureProgress(item.courseId, item.lectureId);
        if (prog && prog.completed) {
            completedLectures++;
            completedDuration += dur;
        }
    });

    const percentage = totalLectures > 0 ? Math.round((completedLectures / totalLectures) * 100) : 0;
    const subjects = Array.from(subjectSet);
    const remainingDuration = Math.max(0, totalDuration - completedDuration);

    return {
        topicCount: topicKeys.size,
        totalLectures,
        completedLectures,
        remainingLectures: Math.max(0, totalLectures - completedLectures),
        totalDuration,
        completedDuration,
        remainingDuration,
        percentage,
        subjects,
        primarySubject: subjects[0] || ''
    };
}

function getTopicRemainingDuration(topic) {
    const s = topic?.stats || topic;
    if (typeof s?.remainingDuration === 'number') {
        return Math.max(0, s.remainingDuration);
    }
    return Math.max(0, (s?.totalDuration || 0) - (s?.completedDuration || 0));
}

function getTopicPercentage(topic) {
    const s = topic?.stats || topic;
    return s?.percentage || 0;
}

function getTopicCompletedCount(topic) {
    const s = topic?.stats || topic;
    return s?.completed ?? s?.completedVideos ?? 0;
}

export function sortMasterTopics(topics = [], sortMode = 'default') {
    const list = Array.isArray(topics) ? [...topics] : [];
    const bySubject = (a, b) => {
        const subCmp = (a.subjectName || '').localeCompare(b.subjectName || '');
        if (subCmp !== 0) return subCmp;
        const teacherCmp = (a.teacherName || '').localeCompare(b.teacherName || '');
        if (teacherCmp !== 0) return teacherCmp;
        return (a.topicName || '').localeCompare(b.topicName || '');
    };

    switch (sortMode) {
        case 'length_desc':
            return list.sort((a, b) => {
                const diff = getTopicRemainingDuration(b) - getTopicRemainingDuration(a);
                return diff !== 0 ? diff : bySubject(a, b);
            });
        case 'length_asc':
            return list.sort((a, b) => {
                const diff = getTopicRemainingDuration(a) - getTopicRemainingDuration(b);
                return diff !== 0 ? diff : bySubject(a, b);
            });
        case 'completed_desc':
            return list.sort((a, b) => {
                const pctDiff = getTopicPercentage(b) - getTopicPercentage(a);
                if (pctDiff !== 0) return pctDiff;
                const countDiff = getTopicCompletedCount(b) - getTopicCompletedCount(a);
                return countDiff !== 0 ? countDiff : bySubject(a, b);
            });
        case 'completed_asc':
            return list.sort((a, b) => {
                const pctDiff = getTopicPercentage(a) - getTopicPercentage(b);
                if (pctDiff !== 0) return pctDiff;
                const remDiff = getTopicRemainingDuration(b) - getTopicRemainingDuration(a);
                return remDiff !== 0 ? remDiff : bySubject(a, b);
            });
        case 'default':
        default:
            return list.sort(bySubject);
    }
}

export function sortSavedPlaylists(playlistsWithStats = [], sortMode = 'default') {
    const list = Array.isArray(playlistsWithStats) ? [...playlistsWithStats] : [];
    const bySubjectAndDate = (a, b) => {
        const subA = a.stats?.primarySubject || '';
        const subB = b.stats?.primarySubject || '';
        const subCmp = subA.localeCompare(subB);
        if (subCmp !== 0) return subCmp;
        const dateCmp = String(b.playlist?.createdAt || '').localeCompare(String(a.playlist?.createdAt || ''));
        if (dateCmp !== 0) return dateCmp;
        return String(a.playlist?.name || '').localeCompare(String(b.playlist?.name || ''));
    };

    switch (sortMode) {
        case 'length_desc':
            return list.sort((a, b) => {
                const diff = (b.stats?.remainingDuration || 0) - (a.stats?.remainingDuration || 0);
                return diff !== 0 ? diff : bySubjectAndDate(a, b);
            });
        case 'length_asc':
            return list.sort((a, b) => {
                const diff = (a.stats?.remainingDuration || 0) - (b.stats?.remainingDuration || 0);
                return diff !== 0 ? diff : bySubjectAndDate(a, b);
            });
        case 'completed_desc':
            return list.sort((a, b) => {
                const pctDiff = (b.stats?.percentage || 0) - (a.stats?.percentage || 0);
                if (pctDiff !== 0) return pctDiff;
                const countDiff = (b.stats?.completedLectures || 0) - (a.stats?.completedLectures || 0);
                return countDiff !== 0 ? countDiff : bySubjectAndDate(a, b);
            });
        case 'completed_asc':
            return list.sort((a, b) => {
                const pctDiff = (a.stats?.percentage || 0) - (b.stats?.percentage || 0);
                if (pctDiff !== 0) return pctDiff;
                const remDiff = (b.stats?.remainingDuration || 0) - (a.stats?.remainingDuration || 0);
                return remDiff !== 0 ? remDiff : bySubjectAndDate(a, b);
            });
        case 'default':
        default:
            return list.sort(bySubjectAndDate);
    }
}

export function toggleSubjectFilter(prevList = [], subject) {
    if (!subject) return [];
    const current = Array.isArray(prevList) ? prevList : [];
    return current.includes(subject)
        ? current.filter(item => item !== subject)
        : [...current, subject];
}
