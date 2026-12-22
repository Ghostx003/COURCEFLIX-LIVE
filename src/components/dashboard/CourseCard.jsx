import React, { useState, useRef, useEffect, memo } from 'react';
import { formatDuration } from '../../services/utils.js';
import { calculateCourseProgress } from '../../services/progressService.js';
import { getYouTubeCourseThumbnail } from '../../utils/youtubeUtils.js';
import { resolveCourseThumbUrl } from '../../utils/dashboardCache.js';

function CourseCard({
    course,
    progress,
    progressMap,
    sortPref = 'custom',
    enableThumbnails = false,
    durationsReady = true,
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
    onDragStart,
    onDragEnd,
    onDragOver,
    onDrop
}) {
    const [isEditingTitle, setIsEditingTitle] = useState(false);
    const [titleInput, setTitleInput] = useState(course.title || '');
    const [isEditingFaculty, setIsEditingFaculty] = useState(false);
    const [facultyInput, setFacultyInput] = useState(course.facultyName || '');
    const [isInView, setIsInView] = useState(false);
    const [loadedSrc, setLoadedSrc] = useState(null);
    const [failedPrimary, setFailedPrimary] = useState(null);
    const [failedFallback, setFailedFallback] = useState(null);

    const cardRef = useRef(null);
    const imgRef = useRef(null);
    const titleInputRef = useRef(null);
    const facultyInputRef = useRef(null);

    // Retrieve pre-calculated progress stats (avoid forcing recalculation inside every card)
    const resolvedProgress = progress || (progressMap && progressMap.get(course.id)) || calculateCourseProgress(course, false);
    const displayTotalDuration = course.isIgnored
        ? (resolvedProgress.totalDuration || 0)
        : (resolvedProgress.activeTotalDuration !== undefined ? resolvedProgress.activeTotalDuration : (resolvedProgress.totalDuration || 0));
    const displayRemainingDuration = course.isIgnored
        ? (resolvedProgress.remainingDuration || 0)
        : (resolvedProgress.activeRemainingDuration !== undefined ? resolvedProgress.activeRemainingDuration : (resolvedProgress.remainingDuration || 0));

    // Only mount thumbnails when card enters (or is near) the viewport to keep RAM low
    useEffect(() => {
        if (!enableThumbnails) return;
        const el = cardRef.current;
        if (!el || typeof IntersectionObserver === 'undefined') {
            setIsInView(true);
            return;
        }
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some(entry => entry.isIntersecting)) {
                    setIsInView(true);
                    observer.disconnect();
                }
            },
            { rootMargin: '220px 0px' }
        );
        observer.observe(el);
        return () => observer.disconnect();
    }, [enableThumbnails]);

    useEffect(() => {
        setTitleInput(course.title || '');
    }, [course.title]);

    useEffect(() => {
        setFacultyInput(course.facultyName || '');
    }, [course.facultyName]);

    useEffect(() => {
        if (isEditingTitle && titleInputRef.current) {
            titleInputRef.current.focus();
            titleInputRef.current.select();
        }
    }, [isEditingTitle]);

    useEffect(() => {
        if (isEditingFaculty && facultyInputRef.current) {
            facultyInputRef.current.focus();
            facultyInputRef.current.select();
        }
    }, [isEditingFaculty]);

    const handleSaveTitle = () => {
        const trimmed = titleInput.trim();
        setIsEditingTitle(false);
        if (trimmed && trimmed !== course.title) {
            onUpdateTitle ? onUpdateTitle(course.id, trimmed) : null;
        } else {
            setTitleInput(course.title || '');
        }
    };

    const handleSaveFaculty = () => {
        const trimmed = facultyInput.trim();
        setIsEditingFaculty(false);
        if (trimmed !== (course.facultyName || '')) {
            onUpdateFaculty ? onUpdateFaculty(course.id, trimmed) : null;
        } else {
            setFacultyInput(course.facultyName || '');
        }
    };

    const [, setServerTick] = useState(0);
    useEffect(() => {
        const onServerStatus = () => setServerTick(t => t + 1);
        window.addEventListener('courseflix:server-status', onServerStatus);
        return () => window.removeEventListener('courseflix:server-status', onServerStatus);
    }, []);

    const isDraggable = sortPref === 'custom';
    const isYouTube = !!(course.isYouTubeCourse || course.courseType === 'youtube');
    const primaryThumbUrl = isYouTube
        ? (resolveCourseThumbUrl(course) || getYouTubeCourseThumbnail(course))
        : resolveCourseThumbUrl(course);
    const fallbackThumbUrl =
        primaryThumbUrl &&
        primaryThumbUrl.startsWith('/api/thumbnails/') &&
        course.thumbnail &&
        typeof course.thumbnail === 'string'
            ? course.thumbnail
            : null;
    const useFallbackThumb = !!(primaryThumbUrl && failedPrimary === primaryThumbUrl && fallbackThumbUrl);
    const thumbUrl = useFallbackThumb ? fallbackThumbUrl : primaryThumbUrl;
    const thumbFailed = !!(
        thumbUrl && (useFallbackThumb ? failedFallback === fallbackThumbUrl : failedPrimary === primaryThumbUrl)
    );
    const isDataUrl = !!(thumbUrl && thumbUrl.startsWith('data:'));
    const thumbLoaded = !!(thumbUrl && !thumbFailed && (isDataUrl || loadedSrc === thumbUrl));
    const shouldRenderImg = !!(enableThumbnails && isInView && thumbUrl && !thumbFailed);

    useEffect(() => {
        const el = imgRef.current;
        if (shouldRenderImg && el && el.complete && el.naturalWidth > 0) {
            setLoadedSrc(thumbUrl);
        }
    }, [shouldRenderImg, thumbUrl]);

    return (
        <div
            ref={cardRef}
            className="course-card"
            data-id={course.id}
            draggable={isDraggable}
            onDragStart={onDragStart ? (e) => onDragStart(e, course.id) : undefined}
            onDragEnd={onDragEnd}
            onDragOver={onDragOver}
            onDrop={onDrop ? (e) => onDrop(e, course.id) : undefined}
        >
            <div
                className={`thumbnail-placeholder ${shouldRenderImg && thumbLoaded ? 'has-thumbnail' : ''}`}
                data-id={course.id}
                onClick={(e) => {
                    if (e.target.closest('button')) return;
                    if (onUploadThumbnail) onUploadThumbnail(course.id);
                }}
            >
                {shouldRenderImg && (
                    <img
                        ref={imgRef}
                        src={thumbUrl}
                        alt=""
                        className={`course-card-thumb-img ${thumbLoaded ? 'is-loaded' : ''}`}
                        loading={isDataUrl ? 'eager' : 'lazy'}
                        decoding="async"
                        fetchPriority="low"
                        draggable={false}
                        onLoad={() => setLoadedSrc(thumbUrl)}
                        onError={() => {
                            if (!useFallbackThumb && primaryThumbUrl) {
                                setFailedPrimary(primaryThumbUrl);
                            } else if (fallbackThumbUrl) {
                                setFailedFallback(fallbackThumbUrl);
                            }
                        }}
                    />
                )}
                <i className={isYouTube ? 'fab fa-youtube' : 'fas fa-photo-video'}></i>
                {isYouTube && (
                    <span
                        className="youtube-course-badge"
                        title="YouTube Course"
                        style={{
                            position: 'absolute',
                            top: '10px',
                            left: '10px',
                            background: 'rgba(15, 23, 42, 0.85)',
                            color: '#f87171',
                            border: '1px solid rgba(239, 68, 68, 0.45)',
                            borderRadius: '999px',
                            padding: '3px 8px',
                            fontSize: '0.68rem',
                            fontWeight: '700',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            backdropFilter: 'blur(6px)',
                            zIndex: 2,
                            pointerEvents: 'none'
                        }}
                    >
                        <i className="fab fa-youtube" style={{ color: '#ef4444' }}></i> YouTube
                    </span>
                )}
                {isYouTube ? (
                    <button
                        type="button"
                        className="refresh-custom-course-btn edit-youtube-course-btn"
                        data-id={course.id}
                        title="Edit YouTube Course"
                        onClick={(e) => {
                            e.stopPropagation();
                            if (onEditCourse) {
                                onEditCourse(course.id);
                            } else {
                                window.dispatchEvent(new CustomEvent('open-youtube-course-editor', { detail: { courseId: course.id } }));
                            }
                        }}
                    >
                        <i className="fas fa-pen"></i>
                    </button>
                ) : !course.isCustomCourse ? (
                    <>
                        <button
                            type="button"
                            className="relocate-course-btn"
                            data-id={course.id}
                            title="Relocate Main Course Folder"
                            onClick={(e) => { e.stopPropagation(); onRelocateCourse ? onRelocateCourse(course.id) : null; }}
                        >
                            <i className="fas fa-link"></i>
                        </button>
                        <button
                            type="button"
                            className="refresh-course-btn"
                            data-id={course.id}
                            title="Refresh Course Content"
                            onClick={(e) => { e.stopPropagation(); onRefreshCourse ? onRefreshCourse(course.id, e.currentTarget) : null; }}
                        >
                            <i className="fas fa-sync-alt"></i>
                        </button>
                    </>
                ) : (
                    <button
                        type="button"
                        className="refresh-custom-course-btn"
                        data-id={course.id}
                        title="Refresh HTML Links"
                        onClick={(e) => { e.stopPropagation(); onRefreshCourse ? onRefreshCourse(course.id, e.currentTarget) : null; }}
                    >
                        <i className="fas fa-sync-alt"></i>
                    </button>
                )}
                <button
                    type="button"
                    className="remove-thumbnail-btn"
                    data-id={course.id}
                    title="Remove Thumbnail"
                    onClick={(e) => { e.stopPropagation(); onRemoveThumbnail ? onRemoveThumbnail(course.id) : null; }}
                >
                    <i className="fas fa-times"></i>
                </button>
                <button
                    type="button"
                    className="remove-course-btn"
                    data-id={course.id}
                    title="Remove Course"
                    onClick={(e) => { e.stopPropagation(); onRemoveCourse ? onRemoveCourse(course.id) : null; }}
                >
                    <i className="fas fa-trash"></i>
                </button>
            </div>

            <div className="course-info">
                <div>
                    {isEditingTitle ? (
                        <h3>
                            <input
                                ref={titleInputRef}
                                type="text"
                                className="course-info-input"
                                value={titleInput}
                                onChange={(e) => setTitleInput(e.target.value)}
                                onBlur={handleSaveTitle}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleSaveTitle();
                                    if (e.key === 'Escape') {
                                        setTitleInput(course.title || '');
                                        setIsEditingTitle(false);
                                    }
                                }}
                            />
                        </h3>
                    ) : (
                        <h3
                            title={`${course.title} (Double-click to edit)`}
                            onDoubleClick={() => setIsEditingTitle(true)}
                        >
                            {course.title}
                        </h3>
                    )}

                    <div className="course-extra-info" data-id={course.id}>
                        {isEditingFaculty ? (
                            <div className="course-faculty">
                                <input
                                    ref={facultyInputRef}
                                    type="text"
                                    className="course-faculty-input"
                                    value={facultyInput}
                                    onChange={(e) => setFacultyInput(e.target.value)}
                                    onBlur={handleSaveFaculty}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') handleSaveFaculty();
                                        if (e.key === 'Escape') {
                                            setFacultyInput(course.facultyName || '');
                                            setIsEditingFaculty(false);
                                        }
                                    }}
                                />
                            </div>
                        ) : (
                            <div
                                className="course-faculty"
                                title="Double-click to edit faculty"
                                onDoubleClick={() => setIsEditingFaculty(true)}
                            >
                                {course.facultyName || 'N/A Faculty'}
                            </div>
                        )}

                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
                            <label
                                className="course-ignore-container"
                                title="Ignore this course from your global remaining time"
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => e.stopPropagation()}
                                onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
                            >
                                <input
                                    type="checkbox"
                                    className="course-ignore-cb"
                                    data-id={course.id}
                                    checked={!!course.isIgnored}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={(e) => {
                                        e.stopPropagation();
                                        if (e.nativeEvent) e.nativeEvent.stopImmediatePropagation();
                                        if (onToggleIgnore) onToggleIgnore(course.id, e.target.checked);
                                    }}
                                /> Ignore
                            </label>

                            <div className="course-rating">
                                {Array.from({ length: 5 }, (_, i) => (
                                    <i
                                        key={i}
                                        className={`fa-star ${(course.rating || 0) > i ? 'fas' : 'far'}`}
                                        data-value={i + 1}
                                        style={{ cursor: 'pointer' }}
                                        onClick={() => onSetRating ? onSetRating(course.id, i + 1) : null}
                                    ></i>
                                ))}
                            </div>
                        </div>
                    </div>

                    <p className="course-meta">{resolvedProgress.total || course.videoCount || 0} videos</p>

                    <div className="course-duration-wrapper">
                        {resolvedProgress.totalDuration ? (
                            <div className="course-duration">
                                {formatDuration(displayTotalDuration)} total • {formatDuration(displayRemainingDuration)} left
                            </div>
                        ) : !durationsReady ? (
                            <div className="course-duration-skeleton" aria-hidden="true"></div>
                        ) : (
                            <div></div>
                        )}

                        {(course.isLinked && !course.isCustomCourse) || isYouTube ? (
                            <label
                                className="split-view-label"
                                title={isYouTube ? 'Organize course sidebar by folders' : 'Show subfolders as separate courses'}
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => e.stopPropagation()}
                            >
                                <input
                                    type="checkbox"
                                    className="split-course-cb"
                                    data-id={course.id}
                                    checked={!!course.isSplitView}
                                    onChange={(e) => onToggleSplitView ? onToggleSplitView(course.id, e.target.checked) : null}
                                />
                                {isYouTube ? 'Split by Folder' : 'Split by Folders'}
                            </label>
                        ) : null}
                    </div>
                </div>

                <div className="course-progress-container">
                    <div className="course-progress-bar">
                        <div className="course-progress-fill" style={{ width: `${resolvedProgress.percentage || 0}%` }}></div>
                    </div>
                    <div className="course-progress-text">
                        {resolvedProgress.completed || 0} / {resolvedProgress.total || course.videoCount || 0} lectures completed
                    </div>
                </div>

                <button
                    type="button"
                    className="enter-course-btn"
                    data-id={course.id}
                    onClick={() => onEnterCourse ? onEnterCourse(course.id) : null}
                >
                    Enter Course
                </button>
            </div>
        </div>
    );
}

export default memo(CourseCard);
