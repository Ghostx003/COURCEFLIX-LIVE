import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import {
    getCourses as serviceGetCourses,
    getCourse as serviceGetCourse,
    saveCourse as serviceSaveCourse,
    updateCourse as serviceUpdateCourse,
    deleteCourse as serviceDeleteCourse,
    deleteSubfolder as serviceDeleteSubfolder,
    reorderCourses as serviceReorderCourses,
    toggleCourseRating as serviceToggleCourseRating,
    toggleCourseIgnored as serviceToggleCourseIgnored,
    toggleCourseSplitView as serviceToggleCourseSplitView,
    updateCourseThumbnail as serviceUpdateCourseThumbnail,
    removeCourseThumbnail as serviceRemoveCourseThumbnail,
    updateCourseTitle as serviceUpdateCourseTitle,
    updateCourseFaculty as serviceUpdateCourseFaculty
} from '../services/courseService.js';
import { calculateCourseProgress, loadAllProgress, invalidateCourseProgressCache, isProgressLoaded } from '../services/progressService.js';
import { loadDashboardSnapshot, saveDashboardSnapshot } from '../utils/dashboardCache.js';

const CourseContext = createContext(null);

export function CourseProvider({ children }) {
    // Frame-0 instant hydration: show lightweight cached course shells immediately on F5
    const [courses, setCourses] = useState(() => {
        if (typeof window !== 'undefined' && Array.isArray(window.courses) && window.courses.length > 0) {
            return window.courses;
        }
        return loadDashboardSnapshot();
    });
    const [coursesHydrated, setCoursesHydrated] = useState(() => {
        if (typeof window !== 'undefined' && Array.isArray(window.courses) && window.courses.length > 0) {
            return window.courses.some(c => !c.isSnapshotShell);
        }
        return false;
    });
    const [durationsReady, setDurationsReady] = useState(() => isProgressLoaded());
    const [loading, setLoading] = useState(() => {
        const snap = loadDashboardSnapshot();
        return snap.length === 0;
    });
    const [error, setError] = useState(null);

    const hydratePromiseRef = useRef(null);
    const rafUpdateRef = useRef(null);
    const fullListHydratedRef = useRef(false);
    const initialPriorityDoneRef = useRef(false);
    const singleCourseRequestsRef = useRef(new Map());
    const deferredHydrateTimerRef = useRef(null);
    const reloadCoursesRef = useRef(null);

    // Keep lightweight snapshot fresh whenever the FULL real hydrated course list changes
    useEffect(() => {
        if (coursesHydrated && fullListHydratedRef.current && Array.isArray(courses) && courses.length > 0) {
            saveDashboardSnapshot(courses);
        }
    }, [courses, coursesHydrated]);

    const flushCoursesFromWindow = useCallback((recalcProgress = false) => {
        if (rafUpdateRef.current) return;
        rafUpdateRef.current = requestAnimationFrame(() => {
            rafUpdateRef.current = null;
            if (!Array.isArray(window.courses)) return;
            if (recalcProgress) {
                window.courses.forEach(c => {
                    if (c && !c.isSnapshotShell) {
                        calculateCourseProgress(c, false);
                    }
                });
            }
            setCourses(window.courses.slice());
            if (window.courses.length === 0 || window.courses.some(c => !c.isSnapshotShell)) {
                setCoursesHydrated(true);
            }
        });
    }, []);

    // Helper: detect if initial URL hash is a specific subcourse so we load JUST that 1 course first
    // instead of blocking IndexedDB with a full 10MB getAll() across all courses.
    const getInitialSubcourseCourseId = () => {
        if (typeof window === 'undefined') return null;
        const hash = window.location.hash || '';
        const clean = decodeURIComponent(hash.startsWith('#') ? hash.slice(1) : hash).trim().replace(/^\/+/, '');
        if (clean.startsWith('subcourse/')) {
            const cid = clean.slice('subcourse/'.length).split('/')[0];
            if (cid && cid !== 'master-playlist' && cid !== 'master-playlists') return cid;
        }
        return null;
    };

    const isInitialPlayerReload = () => {
        if (typeof window === 'undefined') return false;
        try {
            const raw = sessionStorage.getItem('courseflixState');
            if (!raw) return false;
            const parsed = JSON.parse(raw);
            if (!parsed || parsed.view !== 'player-view' || !parsed.courseId || !parsed.lectureId) return false;
            if (parsed.isMasterPlaylist || parsed.isMasterTopic || parsed.isGoalsPlaylist) return false;
            const navEntries = performance.getEntriesByType('navigation');
            const isReload = navEntries.length > 0 && navEntries[0].type === 'reload';
            const isFromExternal = navEntries.length > 0 && navEntries[0].type === 'navigate' && document.referrer && !document.referrer.endsWith('index.html');
            const isExplicit = !isReload && (isFromExternal || (window.location.hash && window.location.hash !== '#player-view'));
            return !isExplicit;
        } catch {
            return false;
        }
    };

    // Deduplicated single-course IndexedDB fetch so CourseContext and SubcourseView
    // share the exact same store.get(id) read with zero duplicate queries.
    const fetchSingleCourseDeduped = useCallback((courseId) => {
        const key = String(courseId);
        const existingPromise = singleCourseRequestsRef.current.get(key);
        if (existingPromise) return existingPromise;
        const req = serviceGetCourse(courseId).finally(() => {
            singleCourseRequestsRef.current.delete(key);
        });
        singleCourseRequestsRef.current.set(key, req);
        return req;
    }, []);

    // Phase 1: Pull courses from IndexedDB IMMEDIATELY (never blocked by progress/durations!)
    // On #subcourse/<id> or player-view F5, load ONLY that single course first (~10-20ms) and
    // defer the full catalog getAll() so IndexedDB has zero contention!
    const reloadCourses = useCallback(async () => {
        if (hydratePromiseRef.current) {
            return hydratePromiseRef.current;
        }
        const task = (async () => {
            try {
                // Fast single-course priority path on first mount inside a subcourse or single-course player
                if (!initialPriorityDoneRef.current) {
                    initialPriorityDoneRef.current = true;
                    const subCourseId = getInitialSubcourseCourseId();
                    if (subCourseId) {
                        const [singleCourse] = await Promise.all([
                            fetchSingleCourseDeduped(subCourseId).catch(() => null),
                            loadAllProgress().catch(() => null)
                        ]);
                        if (singleCourse) {
                            calculateCourseProgress(singleCourse, true);
                            setCourses(prev => {
                                const list = Array.isArray(prev) ? prev.slice() : [];
                                const idx = list.findIndex(c => String(c.id) === String(singleCourse.id));
                                if (idx !== -1) list[idx] = singleCourse;
                                else list.push(singleCourse);
                                if (typeof window !== 'undefined') window.courses = list;
                                return list;
                            });
                            setCoursesHydrated(true);
                            setDurationsReady(true);
                            setLoading(false);
                        }
                        // Defer full catalog scan quietly until after active subcourse is painted
                        if (deferredHydrateTimerRef.current) clearTimeout(deferredHydrateTimerRef.current);
                        deferredHydrateTimerRef.current = setTimeout(() => {
                            deferredHydrateTimerRef.current = null;
                            if (!hydratePromiseRef.current && reloadCoursesRef.current) {
                                reloadCoursesRef.current();
                            }
                        }, 300);
                        return singleCourse ? [singleCourse] : [];
                    }
                    if (isInitialPlayerReload()) {
                        // Let legacy.js fast single-course player restore run with zero IDB contention!
                        if (deferredHydrateTimerRef.current) clearTimeout(deferredHydrateTimerRef.current);
                        deferredHydrateTimerRef.current = setTimeout(() => {
                            deferredHydrateTimerRef.current = null;
                            if (!hydratePromiseRef.current && reloadCoursesRef.current) {
                                reloadCoursesRef.current();
                            }
                        }, 450);
                        return [];
                    }
                }

                // Start progress fetch in parallel, DO NOT await it before rendering courses!
                const progressPromise = loadAllProgress().catch(err => {
                    console.warn('[CourseProvider] Progress load failed:', err);
                    return null;
                });

                const fetched = await serviceGetCourses();
                const fullList = Array.isArray(fetched) ? fetched : [];
                fullListHydratedRef.current = true;

                // If progress already finished, compute stats using cache; otherwise paint courses first!
                const progDone = isProgressLoaded();
                if (progDone) {
                    fullList.forEach(c => calculateCourseProgress(c, false));
                }

                setCourses(fullList.slice());
                setCoursesHydrated(true);
                setLoading(false);
                setError(null);
                if (progDone) {
                    setDurationsReady(true);
                }

                // Defer duration/progress hydration to happen cleanly after courses are painted
                progressPromise.then(() => {
                    invalidateCourseProgressCache();
                    fullList.forEach(c => {
                        if (c && !c.isSnapshotShell) {
                            calculateCourseProgress(c, true);
                        }
                    });
                    if (typeof window !== 'undefined') {
                        window.courses = fullList;
                    }
                    setDurationsReady(true);
                    setCourses(fullList.slice());
                    saveDashboardSnapshot(fullList);
                });

                return fullList;
            } catch (err) {
                console.error('[CourseProvider] Error loading courses:', err);
                setError(err);
                setLoading(false);
                return [];
            } finally {
                hydratePromiseRef.current = null;
            }
        })();

        hydratePromiseRef.current = task;
        return task;
    }, [fetchSingleCourseDeduped]);

    useEffect(() => {
        reloadCoursesRef.current = reloadCourses;
    }, [reloadCourses]);

    // Allows entering a course immediately even if clicked before full IndexedDB hydration completes
    const ensureCourseLoaded = useCallback(async (courseId) => {
        if (typeof window !== 'undefined' && Array.isArray(window.courses)) {
            const existing = window.courses.find(c => String(c.id) === String(courseId));
            if (existing && !existing.isSnapshotShell && !existing.isSubcourseSnapshot) {
                return existing;
            }
        }
        try {
            const fullCourse = await fetchSingleCourseDeduped(courseId);
            if (fullCourse && typeof window !== 'undefined') {
                if (!Array.isArray(window.courses)) window.courses = [];
                const idx = window.courses.findIndex(c => String(c.id) === String(courseId));
                if (idx !== -1) {
                    window.courses[idx] = fullCourse;
                } else {
                    window.courses.push(fullCourse);
                }
            }
            return fullCourse || null;
        } catch (err) {
            console.warn('[CourseProvider] ensureCourseLoaded failed:', err);
            return null;
        }
    }, [fetchSingleCourseDeduped]);

    useEffect(() => {
        // Only hit IndexedDB once on mount. After that, rely on coalesced events.
        reloadCourses();

        const handleCoursesLoaded = (e) => {
            const incoming = Array.isArray(e?.detail)
                ? e.detail
                : (Array.isArray(e?.detail?.courses) ? e.detail.courses : null);
            if (incoming) {
                if (typeof window !== 'undefined') {
                    window.courses = incoming;
                }
                if (incoming.length > 0 && incoming.every(c => c && !c.isSnapshotShell)) {
                    fullListHydratedRef.current = true;
                }
                if (isProgressLoaded()) {
                    incoming.forEach(c => {
                        if (c && !c.isSnapshotShell) calculateCourseProgress(c, false);
                    });
                    setDurationsReady(true);
                }
                setCourses(incoming.slice());
                setCoursesHydrated(true);
                setLoading(false);
            }
        };

        const handleDataUpdated = () => {
            flushCoursesFromWindow(false);
        };

        const handleProgressUpdated = () => {
            setDurationsReady(true);
            flushCoursesFromWindow(true);
        };

        window.addEventListener('courseflix:courses-loaded', handleCoursesLoaded);
        window.addEventListener('courseflix:data-updated', handleDataUpdated);
        window.addEventListener('courseflix:progress-updated', handleProgressUpdated);

        return () => {
            if (rafUpdateRef.current) cancelAnimationFrame(rafUpdateRef.current);
            if (deferredHydrateTimerRef.current) {
                clearTimeout(deferredHydrateTimerRef.current);
                deferredHydrateTimerRef.current = null;
            }
            window.removeEventListener('courseflix:courses-loaded', handleCoursesLoaded);
            window.removeEventListener('courseflix:data-updated', handleDataUpdated);
            window.removeEventListener('courseflix:progress-updated', handleProgressUpdated);
        };
    }, [reloadCourses, flushCoursesFromWindow]);

    const updateCourse = useCallback(async (courseId, updates) => {
        try {
            const updated = await serviceUpdateCourse(courseId, updates);
            setCourses(prev => prev.map(c => String(c.id) === String(courseId) ? { ...c, ...updates } : c));
            return updated;
        } catch (err) {
            console.error(`[CourseProvider] Error updating course ${courseId}:`, err);
            throw err;
        }
    }, []);

    const deleteCourse = useCallback(async (courseId) => {
        try {
            await serviceDeleteCourse(courseId);
            setCourses(prev => prev.filter(c => String(c.id) !== String(courseId)));
        } catch (err) {
            console.error(`[CourseProvider] Error deleting course ${courseId}:`, err);
            throw err;
        }
    }, []);

    const deleteSubfolder = useCallback(async (courseId, subfolder) => {
        try {
            const updated = await serviceDeleteSubfolder(courseId, subfolder);
            setCourses(prev => prev.map(c => String(c.id) === String(courseId) ? { ...updated } : c));
            return updated;
        } catch (err) {
            console.error(`[CourseProvider] Error deleting subfolder ${subfolder} in course ${courseId}:`, err);
            throw err;
        }
    }, []);


    const reorderCourses = useCallback(async (orderedCourseIds) => {
        try {
            await serviceReorderCourses(orderedCourseIds);
            setCourses(prev => {
                const map = new Map();
                prev.forEach(c => map.set(String(c.id), c));
                const reordered = [];
                orderedCourseIds.forEach((id, idx) => {
                    const c = map.get(String(id));
                    if (c) {
                        reordered.push({ ...c, order: idx });
                    }
                });
                return reordered;
            });
        } catch (err) {
            console.error('[CourseProvider] Error reordering courses:', err);
            throw err;
        }
    }, []);

    const setCourseRating = useCallback(async (courseId, rating, subfolder = null) => {
        try {
            const newRating = await serviceToggleCourseRating(courseId, rating, subfolder);
            setCourses(prev => prev.map(c => {
                if (String(c.id) !== String(courseId)) return c;
                if (subfolder) {
                    const subData = { ...(c.subCourseData || {}) };
                    subData[subfolder] = { ...(subData[subfolder] || {}), rating: newRating };
                    return { ...c, subCourseData: subData };
                }
                return { ...c, rating: newRating };
            }));
            return newRating;
        } catch (err) {
            console.error(`[CourseProvider] Error setting rating for ${courseId}:`, err);
            throw err;
        }
    }, []);

    const toggleCourseIgnored = useCallback(async (courseId, isIgnored, subfolder = null) => {
        // 0. Invalidate progress calculation caches immediately
        invalidateCourseProgressCache(courseId);
        if (typeof window !== 'undefined' && typeof window.invalidateCourseProgressCache === 'function') {
            window.invalidateCourseProgressCache(courseId);
        }

        // 1. Optimistic immediate state update so UI responds instantly on first click
        setCourses(prev => prev.map(c => {
            if (String(c.id) !== String(courseId)) return c;
            let updated;
            if (subfolder) {
                const subData = { ...(c.subCourseData || {}) };
                subData[subfolder] = { ...(subData[subfolder] || {}), isIgnored: !!isIgnored };
                updated = { ...c, subCourseData: subData };
            } else {
                updated = { ...c, isIgnored: !!isIgnored };
            }
            delete updated.stats;
            delete updated.subCourseStats;
            calculateCourseProgress(updated, true);
            return updated;
        }));

        // 2. Optimistically sync window.courses
        if (typeof window !== 'undefined' && Array.isArray(window.courses)) {
            const idx = window.courses.findIndex(c => String(c.id) === String(courseId));
            if (idx !== -1) {
                const target = window.courses[idx];
                if (subfolder) {
                    target.subCourseData = target.subCourseData || {};
                    target.subCourseData[subfolder] = target.subCourseData[subfolder] || {};
                    target.subCourseData[subfolder].isIgnored = !!isIgnored;
                } else {
                    target.isIgnored = !!isIgnored;
                }
                delete target.stats;
                delete target.subCourseStats;
                calculateCourseProgress(target, true);
            }
        }

        // 3. Immediately update time left display & notify React/legacy consumers
        if (typeof window.updateTotalTimeLeftDisplay === 'function') {
            window.updateTotalTimeLeftDisplay();
        }
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('courseflix:data-updated'));
        }

        // 4. Persist to IndexedDB, THEN emit progress-updated & refresh snapshot so IndexedDB readers never see stale state!
        try {
            await serviceToggleCourseIgnored(courseId, isIgnored, subfolder);
            invalidateCourseProgressCache(courseId);
            if (typeof window !== 'undefined' && typeof window.invalidateCourseProgressCache === 'function') {
                window.invalidateCourseProgressCache(courseId);
            }
            if (typeof window !== 'undefined' && Array.isArray(window.courses)) {
                saveDashboardSnapshot(window.courses);
            }
            if (typeof window.updateTotalTimeLeftDisplay === 'function') {
                window.updateTotalTimeLeftDisplay();
            }
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('courseflix:progress-updated'));
                window.dispatchEvent(new CustomEvent('courseflix:data-updated'));
            }
        } catch (err) {
            console.error(`[CourseProvider] Error toggling ignore for ${courseId}:`, err);
            reloadCourses();
            throw err;
        }
    }, [reloadCourses]);

    const toggleCourseSplitView = useCallback(async (courseId, isSplitView, subfolder = null) => {
        try {
            await serviceToggleCourseSplitView(courseId, isSplitView, subfolder);
            setCourses(prev => prev.map(c => {
                if (String(c.id) !== String(courseId)) return c;
                if (subfolder) {
                    const subData = { ...(c.subCourseData || {}) };
                    subData[subfolder] = { ...(subData[subfolder] || {}), isSplitView: !!isSplitView };
                    return { ...c, subCourseData: subData };
                }
                return { ...c, isSplitView: !!isSplitView };
            }));
        } catch (err) {
            console.error(`[CourseProvider] Error toggling split view for ${courseId}:`, err);
            throw err;
        }
    }, []);

    const updateCourseThumbnail = useCallback(async (courseId, thumbnailDataUrl, subfolder = null) => {
        try {
            const updated = await serviceUpdateCourseThumbnail(courseId, thumbnailDataUrl, subfolder);
            setCourses(prev => prev.map(c => String(c.id) === String(courseId) ? { ...updated } : c));
        } catch (err) {
            console.error(`[CourseProvider] Error updating thumbnail for ${courseId}:`, err);
            throw err;
        }
    }, []);

    const removeCourseThumbnail = useCallback(async (courseId, subfolder = null) => {
        try {
            const updated = await serviceRemoveCourseThumbnail(courseId, subfolder);
            setCourses(prev => prev.map(c => String(c.id) === String(courseId) ? { ...updated } : c));
        } catch (err) {
            console.error(`[CourseProvider] Error removing thumbnail for ${courseId}:`, err);
            throw err;
        }
    }, []);

    const updateCourseTitle = useCallback(async (courseId, newTitle, subfolder = null) => {
        try {
            const updated = await serviceUpdateCourseTitle(courseId, newTitle, subfolder);
            setCourses(prev => prev.map(c => String(c.id) === String(courseId) ? { ...updated } : c));
        } catch (err) {
            console.error(`[CourseProvider] Error updating title for ${courseId}:`, err);
            throw err;
        }
    }, []);

    const updateCourseFaculty = useCallback(async (courseId, newFaculty, subfolder = null) => {
        try {
            const updated = await serviceUpdateCourseFaculty(courseId, newFaculty, subfolder);
            setCourses(prev => prev.map(c => String(c.id) === String(courseId) ? { ...updated } : c));
        } catch (err) {
            console.error(`[CourseProvider] Error updating faculty for ${courseId}:`, err);
            throw err;
        }
    }, []);

    const value = {
        courses,
        coursesHydrated,
        durationsReady,
        loading,
        error,
        reloadCourses,
        ensureCourseLoaded,
        updateCourse,
        deleteCourse,
        deleteSubfolder,
        reorderCourses,
        setCourseRating,
        toggleCourseIgnored,
        toggleCourseSplitView,
        updateCourseThumbnail,
        removeCourseThumbnail,
        updateCourseTitle,
        updateCourseFaculty
    };

    return (
        <CourseContext.Provider value={value}>
            {children}
        </CourseContext.Provider>
    );
}

export function useCoursesContext() {
    const context = useContext(CourseContext);
    return context;
}
