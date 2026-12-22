import React, { useMemo, useState, useEffect, useCallback } from 'react';
import CourseCard from './CourseCard.jsx';
import { calculateCourseProgress } from '../../services/progressService.js';

export default function CourseGrid({
    courses = [],
    coursesHydrated = true,
    durationsReady = true,
    loading = false,
    hideIgnored = false,
    sortPref = 'custom',
    searchQuery = '',
    onEnterCourse,
    onEditCourse,
    onRefreshCourse,
    onRelocateCourse,
    onRemoveCourse,
    onRemoveThumbnail,
    onUploadThumbnail,
    onToggleIgnore,
    onToggleSplitView,
    onSetRating,
    onUpdateTitle,
    onUpdateFaculty,
    onReorderCourses
}) {
    const [draggedCourseId, setDraggedCourseId] = useState(null);
    // Defer thumbnail loading until right after courses are painted & enterable on frame 0
    const [enableThumbnails, setEnableThumbnails] = useState(false);
    const hasCourses = courses.length > 0;

    useEffect(() => {
        if (!hasCourses) return;
        let raf1 = 0;
        let raf2 = 0;
        let timer = 0;
        raf1 = requestAnimationFrame(() => {
            raf2 = requestAnimationFrame(() => {
                timer = setTimeout(() => setEnableThumbnails(true), 20);
            });
        });
        return () => {
            if (raf1) cancelAnimationFrame(raf1);
            if (raf2) cancelAnimationFrame(raf2);
            if (timer) clearTimeout(timer);
        };
    }, [hasCourses]);

    // Pre-calculate progress map once using cache (progressService invalidates when data changes)
    const progressMap = useMemo(() => {
        const map = new Map();
        courses.forEach(c => {
            map.set(c.id, calculateCourseProgress(c, false));
        });
        return map;
    }, [courses, durationsReady]);

    // Filter and sort courses
    const visibleCourses = useMemo(() => {
        let list = [...courses];

        // Hide ignored filter
        if (hideIgnored) {
            list = list.filter(c => !c.isIgnored);
        }

        // Search query filter
        if (searchQuery && searchQuery.trim()) {
            const query = searchQuery.toLowerCase().trim();
            list = list.filter(c => {
                const titleMatch = (c.title || '').toLowerCase().includes(query);
                const facultyMatch = (c.facultyName || '').toLowerCase().includes(query);
                return titleMatch || facultyMatch;
            });
        }

        // Group sorting
        if (sortPref.startsWith('group_')) {
            const targetGroupId = sortPref.replace('group_', '');
            let groups = [];
            try {
                const raw = localStorage.getItem('courseflix_completion_groups');
                if (raw) groups = JSON.parse(raw);
            } catch (e) {}
            const targetGroup = groups.find(g => String(g.id) === String(targetGroupId));
            if (targetGroup && Array.isArray(targetGroup.selectedCourseIds)) {
                list = list.filter(c => targetGroup.selectedCourseIds.includes(c.id));
            }
        } else if (sortPref !== 'custom') {
            const getSortTotalDuration = (c, prog) => c.isIgnored
                ? (prog.totalDuration || 0)
                : (prog.activeTotalDuration !== undefined ? prog.activeTotalDuration : (prog.totalDuration || 0));
            const getSortRemainingDuration = (c, prog) => c.isIgnored
                ? (prog.remainingDuration || 0)
                : (prog.activeRemainingDuration !== undefined ? prog.activeRemainingDuration : (prog.remainingDuration || 0));

            list.sort((a, b) => {
                const progA = progressMap.get(a.id) || { percentage: 0, totalDuration: 0, remainingDuration: 0 };
                const progB = progressMap.get(b.id) || { percentage: 0, totalDuration: 0, remainingDuration: 0 };
                if (sortPref === 'completion_asc') return progA.percentage - progB.percentage;
                if (sortPref === 'completion_desc') return progB.percentage - progA.percentage;
                if (sortPref === 'duration_desc') return getSortTotalDuration(b, progB) - getSortTotalDuration(a, progA);
                if (sortPref === 'duration_asc') return getSortTotalDuration(a, progA) - getSortTotalDuration(b, progB);
                if (sortPref === 'duration_left_desc') return getSortRemainingDuration(b, progB) - getSortRemainingDuration(a, progA);
                if (sortPref === 'duration_left_asc') return getSortRemainingDuration(a, progA) - getSortRemainingDuration(b, progB);
                return 0;
            });
        } else {
            list.sort((a, b) => (a.order || 0) - (b.order || 0));
        }

        return list;
    }, [courses, hideIgnored, sortPref, searchQuery, progressMap]);

    // Drag and Drop handlers for custom reordering
    const handleDragStart = useCallback((e, courseId) => {
        setDraggedCourseId(courseId);
        e.dataTransfer.setData('text/plain', String(courseId));
        e.currentTarget.style.opacity = '0.5';
        e.currentTarget.classList.add('dragging');
    }, []);

    const handleDragEnd = useCallback((e) => {
        setDraggedCourseId(null);
        e.currentTarget.style.opacity = '1';
        e.currentTarget.classList.remove('dragging');
    }, []);

    const handleDragOver = useCallback((e) => {
        e.preventDefault();
    }, []);

    const handleDrop = useCallback((e, targetCourseId) => {
        e.preventDefault();
        if (!draggedCourseId || String(draggedCourseId) === String(targetCourseId)) return;

        const currentOrderedIds = visibleCourses.map(c => c.id);
        const sourceIndex = currentOrderedIds.findIndex(id => String(id) === String(draggedCourseId));
        const targetIndex = currentOrderedIds.findIndex(id => String(id) === String(targetCourseId));

        if (sourceIndex === -1 || targetIndex === -1) return;

        const newOrder = [...currentOrderedIds];
        const [moved] = newOrder.splice(sourceIndex, 1);
        newOrder.splice(targetIndex, 0, moved);

        if (onReorderCourses) {
            onReorderCourses(newOrder);
        }
    }, [draggedCourseId, visibleCourses, onReorderCourses]);

    if (courses.length === 0) {
        if (loading && !coursesHydrated) {
            return (
                <main id="course-grid" className="grid-container">
                    <p id="no-content-message">Loading courses...</p>
                </main>
            );
        }
        return (
            <main id="course-grid" className="grid-container">
                <p id="no-content-message">No courses added. Click &apos;Add Course&apos; to begin.</p>
            </main>
        );
    }

    if (visibleCourses.length === 0) {
        return (
            <main id="course-grid" className="grid-container">
                <p id="no-content-message">No matching courses found.</p>
            </main>
        );
    }

    return (
        <main id="course-grid" className="grid-container">
            {visibleCourses.map(course => (
                <CourseCard
                    key={course.id}
                    course={course}
                    progress={progressMap.get(course.id)}
                    sortPref={sortPref}
                    enableThumbnails={enableThumbnails}
                    durationsReady={durationsReady}
                    onEnterCourse={onEnterCourse}
                    onEditCourse={onEditCourse}
                    onRefreshCourse={onRefreshCourse}
                    onRelocateCourse={onRelocateCourse}
                    onRemoveCourse={onRemoveCourse}
                    onRemoveThumbnail={onRemoveThumbnail}
                    onUploadThumbnail={onUploadThumbnail}
                    onToggleIgnore={onToggleIgnore}
                    onToggleSplitView={onToggleSplitView}
                    onSetRating={onSetRating}
                    onUpdateTitle={onUpdateTitle}
                    onUpdateFaculty={onUpdateFaculty}
                    onDragStart={handleDragStart}
                    onDragEnd={handleDragEnd}
                    onDragOver={handleDragOver}
                    onDrop={handleDrop}
                />
            ))}
        </main>
    );
}
