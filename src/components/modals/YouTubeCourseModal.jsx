import React, { useState, useEffect, useCallback, useRef } from 'react';
import { getCourse, getCourses, saveCourse } from '../../services/courseService.js';
import { calculateCourseProgress, getLectureProgress, invalidateCourseProgressCache } from '../../services/progressService.js';
import { showToast } from '../../services/utils.js';
import {
    parseYouTubeUrlsFromText,
    generateYouTubeId,
    createYouTubeVideoItem,
    fetchYouTubeVideoMeta,
    getYouTubeThumbnailUrl,
    extractYouTubeEditorState,
    buildYouTubeCoursePayload
} from '../../utils/youtubeUtils.js';
import './YouTubeCourseModal.css';

function AddVideoBar({ targetFolderId, placeholder, onAddUrls, error }) {
    const [urlInput, setUrlInput] = useState('');
    const [titleInput, setTitleInput] = useState('');

    const handleAdd = () => {
        if (!urlInput.trim()) return;
        const ok = onAddUrls(targetFolderId, urlInput, titleInput);
        if (ok) {
            setUrlInput('');
            setTitleInput('');
        }
    };

    const handleKeyDown = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            handleAdd();
        }
    };

    return (
        <div>
            <div className="yt-add-video-bar">
                <input
                    type="text"
                    className="yt-input yt-url-input"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder={placeholder || 'Paste YouTube URL(s) — watch, youtu.be, shorts, live...'}
                />
                <input
                    type="text"
                    className="yt-input yt-title-input"
                    value={titleInput}
                    onChange={(e) => setTitleInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder="Optional title (auto-fetched if blank)"
                />
                <button type="button" className="yt-add-btn" onClick={handleAdd}>
                    <i className="fas fa-plus"></i> Add Video
                </button>
            </div>
            {error && (
                <div className="yt-inline-error" style={{ marginTop: '6px' }}>
                    <i className="fas fa-exclamation-circle"></i>
                    <span>{error}</span>
                </div>
            )}
        </div>
    );
}

export default function YouTubeCourseModal() {
    const [isOpen, setIsOpen] = useState(false);
    const [mode, setMode] = useState('create'); // 'create' | 'edit'
    const [editingCourse, setEditingCourse] = useState(null);
    const [returnToManage, setReturnToManage] = useState(false);

    const [title, setTitle] = useState('');
    const [facultyName, setFacultyName] = useState('');
    const [isSplitView, setIsSplitView] = useState(true);
    const [ytFolders, setYtFolders] = useState([]);
    const [ytVideos, setYtVideos] = useState([]);
    const [collapsedFolders, setCollapsedFolders] = useState({});
    const [newFolderName, setNewFolderName] = useState('');
    const [pendingDeleteFolderId, setPendingDeleteFolderId] = useState(null);
    const [errorsByTarget, setErrorsByTarget] = useState({});
    const [titleError, setTitleError] = useState('');
    const [fetchingIds, setFetchingIds] = useState({});
    const [isSaving, setIsSaving] = useState(false);
    const [isDirty, setIsDirty] = useState(false);

    // Drag-and-drop state
    const [dragItem, setDragItem] = useState(null); // { type: 'video'|'folder', id: string }
    const [dragOverFolderTarget, setDragOverFolderTarget] = useState(null); // folderId | '__root__' | null
    const [dragOverVideo, setDragOverVideo] = useState(null); // { id: string, position: 'before'|'after' }
    const [dragOverFolderCard, setDragOverFolderCard] = useState(null); // folderId | null

    const isMountedRef = useRef(true);
    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
        };
    }, []);

    const resetState = useCallback(() => {
        setEditingCourse(null);
        setTitle('');
        setFacultyName('');
        setIsSplitView(true);
        setYtFolders([]);
        setYtVideos([]);
        setCollapsedFolders({});
        setNewFolderName('');
        setPendingDeleteFolderId(null);
        setErrorsByTarget({});
        setTitleError('');
        setFetchingIds({});
        setIsSaving(false);
        setIsDirty(false);
        setDragItem(null);
        setDragOverFolderTarget(null);
        setDragOverVideo(null);
        setDragOverFolderCard(null);
    }, []);

    // Listen for open-youtube-course-creator and open-youtube-course-editor events
    useEffect(() => {
        const handleOpenCreator = () => {
            const manageModal = document.getElementById('modal-overlay');
            const wasManageOpen = manageModal && !manageModal.classList.contains('hidden');
            if (manageModal) manageModal.classList.add('hidden');
            resetState();
            setMode('create');
            setReturnToManage(!!wasManageOpen);
            setIsOpen(true);
        };

        const handleOpenEditor = async (e) => {
            const courseId = e?.detail?.courseId;
            if (courseId === undefined || courseId === null) return;
            const manageModal = document.getElementById('modal-overlay');
            if (manageModal) manageModal.classList.add('hidden');

            let course = await getCourse(courseId);
            if (!course && Array.isArray(window.courses)) {
                course = window.courses.find(c => String(c.id) === String(courseId));
            }
            if (!course) {
                showToast('Could not find that YouTube course.', true);
                return;
            }

            const editorState = extractYouTubeEditorState(course);
            resetState();
            setMode('edit');
            setEditingCourse(course);
            setReturnToManage(false);
            setTitle(editorState.title);
            setFacultyName(editorState.facultyName);
            setIsSplitView(editorState.isSplitView);
            setYtFolders(editorState.ytFolders);
            setYtVideos(editorState.ytVideos);
            setIsOpen(true);
        };

        window.addEventListener('open-youtube-course-creator', handleOpenCreator);
        window.addEventListener('open-youtube-course-editor', handleOpenEditor);
        return () => {
            window.removeEventListener('open-youtube-course-creator', handleOpenCreator);
            window.removeEventListener('open-youtube-course-editor', handleOpenEditor);
        };
    }, [resetState]);

    const closeModal = useCallback((reopenManage = false) => {
        setIsOpen(false);
        resetState();
        if (reopenManage) {
            const manageModal = document.getElementById('modal-overlay');
            if (manageModal) manageModal.classList.remove('hidden');
        }
    }, [resetState]);

    const handleCancel = useCallback(() => {
        if (isDirty) {
            const ok = window.confirm('Discard unsaved changes to this YouTube course?');
            if (!ok) return;
        }
        closeModal(returnToManage);
    }, [isDirty, closeModal, returnToManage]);

    // Escape key closes modal safely
    useEffect(() => {
        if (!isOpen) return;
        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                handleCancel();
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [isOpen, handleCancel]);

    // Helper to get videos inside a specific container (null = Main Course)
    const getVideosForFolder = useCallback((folderId) => {
        return ytVideos.filter(v => (folderId ? v.folderId === folderId : !v.folderId));
    }, [ytVideos]);

    // Add one or more YouTube videos into Main Course or a folder
    const handleAddUrls = useCallback((targetFolderId, rawText, customTitleRaw) => {
        const targetKey = targetFolderId || '__root__';
        const { valid, invalid } = parseYouTubeUrlsFromText(rawText);

        if (valid.length === 0) {
            setErrorsByTarget(prev => ({
                ...prev,
                [targetKey]: 'Please enter a valid YouTube URL (e.g. youtube.com/watch?v=... or youtu.be/...).'
            }));
            return false;
        }

        if (invalid.length > 0) {
            setErrorsByTarget(prev => ({
                ...prev,
                [targetKey]: `Added ${valid.length} video(s). Ignored invalid link(s): ${invalid.slice(0, 2).join(', ')}${invalid.length > 2 ? '...' : ''}`
            }));
        } else {
            setErrorsByTarget(prev => {
                const next = { ...prev };
                delete next[targetKey];
                return next;
            });
        }

        const existingIds = new Set(ytVideos.map(v => v.id));
        const customTitle = valid.length === 1 ? (customTitleRaw || '').trim() : '';

        const addedItems = valid.map(videoId => {
            const item = createYouTubeVideoItem(videoId, {
                title: customTitle || undefined,
                folderId: targetFolderId || null,
                existingIds,
                customTitle: !!customTitle
            });
            existingIds.add(item.id);
            return item;
        });

        setYtVideos(prev => [...prev, ...addedItems]);
        setIsDirty(true);

        // Background auto-fetch real YouTube titles for items without a custom title
        addedItems.forEach(item => {
            if (item.customTitle) return;
            setFetchingIds(prev => ({ ...prev, [item.id]: true }));
            fetchYouTubeVideoMeta(item.videoId).then(meta => {
                if (!isMountedRef.current) return;
                setFetchingIds(prev => {
                    const next = { ...prev };
                    delete next[item.id];
                    return next;
                });
                if (!meta || !meta.title) return;
                setYtVideos(prev => prev.map(v => {
                    if (v.id !== item.id || v.customTitle) return v;
                    return {
                        ...v,
                        displayName: meta.title,
                        title: meta.title
                    };
                }));
            });
        });

        return true;
    }, [ytVideos]);

    // Edit video title inline
    const handleUpdateVideoTitle = (videoItemId, newTitle) => {
        setYtVideos(prev => prev.map(v =>
            v.id === videoItemId
                ? { ...v, displayName: newTitle, title: newTitle, customTitle: true }
                : v
        ));
        setIsDirty(true);
    };

    // Remove a single video
    const handleRemoveVideo = (videoItemId) => {
        setYtVideos(prev => prev.filter(v => v.id !== videoItemId));
        setIsDirty(true);
    };

    // Move a video up or down within its own folder / Main Course
    const handleShiftVideo = (videoItemId, direction) => {
        setYtVideos(prev => {
            const item = prev.find(v => v.id === videoItemId);
            if (!item) return prev;
            const folderKey = item.folderId || null;
            const group = prev.filter(v => (v.folderId || null) === folderKey);
            const idx = group.findIndex(v => v.id === videoItemId);
            const targetIdx = idx + direction;
            if (idx === -1 || targetIdx < 0 || targetIdx >= group.length) return prev;

            const updatedGroup = [...group];
            const [moved] = updatedGroup.splice(idx, 1);
            updatedGroup.splice(targetIdx, 0, moved);

            // Re-insert group items in their updated relative order while leaving other folders untouched
            let gIdx = 0;
            return prev.map(v => ((v.folderId || null) === folderKey ? updatedGroup[gIdx++] : v));
        });
        setIsDirty(true);
    };

    // Move a video to a different folder (or null for Main Course)
    const handleMoveVideoToFolder = (videoItemId, destFolderId) => {
        const normalizedDest = destFolderId === '__root__' || !destFolderId ? null : destFolderId;
        setYtVideos(prev => {
            const target = prev.find(v => v.id === videoItemId);
            if (!target || (target.folderId || null) === normalizedDest) return prev;
            const rest = prev.filter(v => v.id !== videoItemId);
            return [...rest, { ...target, folderId: normalizedDest }];
        });
        setIsDirty(true);
    };

    // Drag & drop reorder / move video relative to another video or folder container
    const moveVideoRelative = (sourceId, targetFolderId, targetVideoId = null, position = 'after') => {
        if (!sourceId || sourceId === targetVideoId) return;
        const normalizedDest = targetFolderId === '__root__' || !targetFolderId ? null : targetFolderId;

        setYtVideos(prev => {
            const sourceItem = prev.find(v => v.id === sourceId);
            if (!sourceItem) return prev;

            const withoutSource = prev.filter(v => v.id !== sourceId);
            const movedItem = { ...sourceItem, folderId: normalizedDest };

            if (targetVideoId) {
                const targetIdx = withoutSource.findIndex(v => v.id === targetVideoId);
                if (targetIdx !== -1) {
                    const insertIdx = position === 'before' ? targetIdx : targetIdx + 1;
                    const next = [...withoutSource];
                    next.splice(insertIdx, 0, movedItem);
                    return next;
                }
            }

            // Append to end of target folder
            return [...withoutSource, movedItem];
        });
        setIsDirty(true);
    };

    // Folder management
    const handleAddFolder = () => {
        const name = newFolderName.trim() || `Folder ${ytFolders.length + 1}`;
        const folder = { id: generateYouTubeId('ytf'), name };
        setYtFolders(prev => [...prev, folder]);
        setNewFolderName('');
        setIsDirty(true);
    };

    const handleRenameFolder = (folderId, name) => {
        setYtFolders(prev => prev.map(f => f.id === folderId ? { ...f, name } : f));
        setIsDirty(true);
    };

    const handleShiftFolder = (folderId, direction) => {
        setYtFolders(prev => {
            const idx = prev.findIndex(f => f.id === folderId);
            const nextIdx = idx + direction;
            if (idx === -1 || nextIdx < 0 || nextIdx >= prev.length) return prev;
            const copy = [...prev];
            const [moved] = copy.splice(idx, 1);
            copy.splice(nextIdx, 0, moved);
            return copy;
        });
        setIsDirty(true);
    };

    const handleReorderFolder = (sourceFolderId, targetFolderId) => {
        if (!sourceFolderId || !targetFolderId || sourceFolderId === targetFolderId) return;
        setYtFolders(prev => {
            const srcIdx = prev.findIndex(f => f.id === sourceFolderId);
            const tgtIdx = prev.findIndex(f => f.id === targetFolderId);
            if (srcIdx === -1 || tgtIdx === -1) return prev;
            const copy = [...prev];
            const [moved] = copy.splice(srcIdx, 1);
            copy.splice(tgtIdx, 0, moved);
            return copy;
        });
        setIsDirty(true);
    };

    const handleRequestDeleteFolder = (folderId) => {
        const videosInFolder = getVideosForFolder(folderId);
        if (videosInFolder.length === 0) {
            setYtFolders(prev => prev.filter(f => f.id !== folderId));
            setIsDirty(true);
        } else {
            setPendingDeleteFolderId(folderId);
        }
    };

    const handleConfirmDeleteFolder = (folderId, deleteVideosToo) => {
        setYtFolders(prev => prev.filter(f => f.id !== folderId));
        if (deleteVideosToo) {
            setYtVideos(prev => prev.filter(v => v.folderId !== folderId));
        } else {
            // Safe default: move videos inside deleted folder back to Main Course
            setYtVideos(prev => prev.map(v => v.folderId === folderId ? { ...v, folderId: null } : v));
        }
        setPendingDeleteFolderId(null);
        setIsDirty(true);
    };

    const toggleFolderCollapse = (folderId) => {
        setCollapsedFolders(prev => ({ ...prev, [folderId]: !prev[folderId] }));
    };

    // Save course persistently
    const handleSave = async () => {
        const trimmedTitle = title.trim();
        if (!trimmedTitle) {
            setTitleError('Please enter a course title before saving.');
            return;
        }
        setTitleError('');
        setIsSaving(true);

        try {
            const currentCourses = await getCourses();
            const coursePayload = buildYouTubeCoursePayload({
                existingCourse: mode === 'edit' ? editingCourse : null,
                title: trimmedTitle,
                facultyName,
                isSplitView,
                ytFolders,
                ytVideos,
                defaultOrder: (currentCourses || []).length
            });

            invalidateCourseProgressCache(coursePayload.id);
            calculateCourseProgress(coursePayload, true);
            await saveCourse(coursePayload);

            // Dispatch update events so Dashboard, CourseContext, and Player refresh immediately
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('courseflix:data-updated', {
                    detail: { courseId: coursePayload.id, isYouTubeCourse: true }
                }));
                window.dispatchEvent(new CustomEvent('courseflix:youtube-course-saved', {
                    detail: { course: coursePayload, mode }
                }));
            }

            showToast(
                mode === 'edit'
                    ? `Saved changes to "${coursePayload.title}" (${coursePayload.videoCount} videos)!`
                    : `YouTube Course "${coursePayload.title}" created (${coursePayload.videoCount} videos)!`,
                false
            );
            closeModal(false);
        } catch (err) {
            console.error('[YouTubeCourseModal] Failed to save course:', err);
            showToast('Failed to save YouTube course.', true);
            setIsSaving(false);
        }
    };

    // Render a single draggable video row
    const renderVideoRow = (video, idx, totalInGroup, folderId) => {
        const isCompleted = mode === 'edit' && editingCourse
            ? !!getLectureProgress(editingCourse.id, video.id)?.completed
            : false;
        const isDropBefore = dragOverVideo?.id === video.id && dragOverVideo?.position === 'before';
        const isDropAfter = dragOverVideo?.id === video.id && dragOverVideo?.position === 'after';

        return (
            <div
                key={video.id}
                className={`yt-video-row ${dragItem?.type === 'video' && dragItem?.id === video.id ? 'is-dragging' : ''} ${isDropBefore ? 'is-drop-before' : ''} ${isDropAfter ? 'is-drop-after' : ''}`}
                draggable
                onDragStart={(e) => {
                    e.stopPropagation();
                    setDragItem({ type: 'video', id: video.id });
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', `video:${video.id}`);
                }}
                onDragEnd={() => {
                    setDragItem(null);
                    setDragOverVideo(null);
                    setDragOverFolderTarget(null);
                    setDragOverFolderCard(null);
                }}
                onDragOver={(e) => {
                    if (dragItem?.type !== 'video' || dragItem.id === video.id) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const position = (e.clientY - rect.top) < rect.height / 2 ? 'before' : 'after';
                    setDragOverVideo({ id: video.id, position });
                    setDragOverFolderTarget(folderId || '__root__');
                }}
                onDrop={(e) => {
                    if (dragItem?.type !== 'video') return;
                    e.preventDefault();
                    e.stopPropagation();
                    const position = dragOverVideo?.id === video.id ? dragOverVideo.position : 'after';
                    moveVideoRelative(dragItem.id, folderId || null, video.id, position);
                    setDragItem(null);
                    setDragOverVideo(null);
                    setDragOverFolderTarget(null);
                }}
            >
                <i className="fas fa-grip-vertical yt-drag-handle" title="Drag to reorder or move between folders"></i>
                <span className="yt-video-index">{idx + 1}</span>
                <img
                    className="yt-video-thumb"
                    src={video.thumbnail || getYouTubeThumbnailUrl(video.videoId, 'mqdefault')}
                    alt=""
                    loading="lazy"
                />
                <div className="yt-video-info">
                    <input
                        type="text"
                        className="yt-video-title-input"
                        value={video.displayName || ''}
                        onChange={(e) => handleUpdateVideoTitle(video.id, e.target.value)}
                        placeholder="Video title"
                        title="Click to edit video title"
                    />
                    <div className="yt-video-meta-row">
                        <span className="yt-video-id-chip">{video.videoId}</span>
                        {fetchingIds[video.id] && (
                            <span className="yt-fetching-chip">
                                <i className="fas fa-spinner fa-spin"></i> Fetching title...
                            </span>
                        )}
                        {isCompleted && (
                            <span className="yt-completed-chip" title="Completed progress is preserved when moving or reordering">
                                <i className="fas fa-check-circle"></i> Completed
                            </span>
                        )}
                    </div>
                </div>
                <div className="yt-row-actions">
                    <select
                        className="yt-move-select"
                        value={folderId || '__root__'}
                        onChange={(e) => handleMoveVideoToFolder(video.id, e.target.value)}
                        title="Move video to folder"
                    >
                        <option value="__root__">Main Course</option>
                        {ytFolders.map(f => (
                            <option key={f.id} value={f.id}>
                                {f.name || 'Untitled Folder'}
                            </option>
                        ))}
                    </select>
                    <button
                        type="button"
                        className="yt-icon-btn"
                        disabled={idx === 0}
                        onClick={() => handleShiftVideo(video.id, -1)}
                        title="Move up"
                    >
                        <i className="fas fa-arrow-up"></i>
                    </button>
                    <button
                        type="button"
                        className="yt-icon-btn"
                        disabled={idx === totalInGroup - 1}
                        onClick={() => handleShiftVideo(video.id, 1)}
                        title="Move down"
                    >
                        <i className="fas fa-arrow-down"></i>
                    </button>
                    <button
                        type="button"
                        className="yt-icon-btn danger"
                        onClick={() => handleRemoveVideo(video.id)}
                        title="Remove video"
                    >
                        <i className="fas fa-trash"></i>
                    </button>
                </div>
            </div>
        );
    };

    if (!isOpen) return null;

    const rootVideos = getVideosForFolder(null);
    const totalVideos = ytVideos.length;
    const totalFolders = ytFolders.length;

    return (
        <div
            className="yt-modal-overlay"
            onMouseDown={(e) => {
                if (e.target === e.currentTarget) handleCancel();
            }}
        >
            <div className="yt-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="yt-modal-heading">
                <div className="yt-modal-header">
                    <div className="yt-modal-title-wrap">
                        <div className="yt-modal-badge-icon">
                            <i className="fab fa-youtube"></i>
                        </div>
                        <div>
                            <h2 id="yt-modal-heading">
                                {mode === 'edit' ? 'Edit YouTube Course' : 'Create YouTube Course'}
                            </h2>
                            <p className="yt-modal-subtitle">
                                Add unlimited YouTube links, organize with optional folders, and drag-and-drop anytime.
                            </p>
                        </div>
                    </div>
                    <button type="button" className="yt-modal-close-btn" onClick={handleCancel} title="Close">
                        &times;
                    </button>
                </div>

                <div className="yt-modal-body">
                    {/* Course Metadata */}
                    <div className="yt-meta-grid">
                        <div className="yt-field">
                            <label htmlFor="yt-course-title-input">
                                Course Title <span style={{ color: '#ef4444' }}>*</span>
                            </label>
                            <input
                                id="yt-course-title-input"
                                type="text"
                                className="yt-input"
                                value={title}
                                onChange={(e) => {
                                    setTitle(e.target.value);
                                    if (titleError) setTitleError('');
                                    setIsDirty(true);
                                }}
                                placeholder="e.g. Operating Systems – Complete Course"
                                autoFocus
                            />
                            {titleError && (
                                <div className="yt-inline-error" style={{ marginTop: '6px' }}>
                                    <i className="fas fa-exclamation-circle"></i>
                                    <span>{titleError}</span>
                                </div>
                            )}
                        </div>
                        <div className="yt-field">
                            <label htmlFor="yt-course-faculty-input">Instructor / Channel (Optional)</label>
                            <input
                                id="yt-course-faculty-input"
                                type="text"
                                className="yt-input"
                                value={facultyName}
                                onChange={(e) => {
                                    setFacultyName(e.target.value);
                                    setIsDirty(true);
                                }}
                                placeholder="e.g. Gate Smashers"
                            />
                        </div>
                    </div>

                    {/* Split by Folder toggle */}
                    <label className="yt-split-toggle-row">
                        <div>
                            <strong>
                                <i className="fas fa-folder-tree" style={{ color: 'var(--accent-primary, #10b981)' }}></i>
                                Split by Folder
                            </strong>
                            <span>
                                {isSplitView
                                    ? 'Enabled: Sidebar displays folders as collapsible section headings.'
                                    : 'Disabled: Sidebar shows a continuous playlist (your folders stay saved internally).'}
                            </span>
                        </div>
                        <input
                            type="checkbox"
                            checked={isSplitView}
                            onChange={(e) => {
                                setIsSplitView(e.target.checked);
                                setIsDirty(true);
                            }}
                        />
                    </label>

                    {/* Main Course (Direct / Unfoldered) Videos */}
                    <div
                        className={`yt-section-card is-root ${dragOverFolderTarget === '__root__' && dragItem?.type === 'video' ? 'is-drag-over' : ''}`}
                        onDragOver={(e) => {
                            if (dragItem?.type !== 'video') return;
                            e.preventDefault();
                            setDragOverFolderTarget('__root__');
                        }}
                        onDragLeave={(e) => {
                            if (!e.currentTarget.contains(e.relatedTarget)) {
                                setDragOverFolderTarget(prev => prev === '__root__' ? null : prev);
                            }
                        }}
                        onDrop={(e) => {
                            if (dragItem?.type !== 'video') return;
                            e.preventDefault();
                            moveVideoRelative(dragItem.id, null);
                            setDragItem(null);
                            setDragOverVideo(null);
                            setDragOverFolderTarget(null);
                        }}
                    >
                        <div className="yt-section-header">
                            <span className="yt-section-pill root-pill">
                                <i className="fas fa-list" style={{ marginRight: '5px' }}></i>
                                Main Course
                            </span>
                            <span style={{ fontSize: '0.83rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                                Direct Videos (Outside Folders)
                            </span>
                            <span className="yt-count-badge" style={{ marginLeft: 'auto' }}>
                                {rootVideos.length} {rootVideos.length === 1 ? 'video' : 'videos'}
                            </span>
                        </div>
                        <div className="yt-section-body">
                            <AddVideoBar
                                targetFolderId={null}
                                placeholder="Paste YouTube video link(s) to add directly to main course..."
                                onAddUrls={handleAddUrls}
                                error={errorsByTarget.__root__}
                            />
                            <div className="yt-video-list">
                                {rootVideos.length === 0 ? (
                                    <div className="yt-empty-zone">
                                        No direct videos yet. Paste a YouTube link above or drag videos here from any folder.
                                    </div>
                                ) : (
                                    rootVideos.map((v, idx) => renderVideoRow(v, idx, rootVideos.length, null))
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Folders Header + Add Folder */}
                    <div className="yt-folders-toolbar">
                        <h3 className="yt-folders-heading">
                            <i className="fas fa-folder" style={{ color: 'var(--accent-primary, #10b981)' }}></i>
                            Folders (Optional)
                            <span className="yt-count-badge">({totalFolders})</span>
                        </h3>
                        <div className="yt-add-folder-bar">
                            <input
                                type="text"
                                className="yt-input"
                                style={{ width: '210px', padding: '8px 11px', fontSize: '0.84rem' }}
                                value={newFolderName}
                                onChange={(e) => setNewFolderName(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        handleAddFolder();
                                    }
                                }}
                                placeholder="New folder name (e.g. Introduction)"
                            />
                            <button type="button" className="yt-add-folder-btn" onClick={handleAddFolder}>
                                <i className="fas fa-folder-plus"></i> Add Folder
                            </button>
                        </div>
                    </div>

                    {/* Folder Cards */}
                    {ytFolders.length === 0 ? (
                        <div className="yt-empty-zone" style={{ padding: '18px' }}>
                            No folders created yet. You can save as a simple playlist, or click <strong>Add Folder</strong> to organize videos into sections.
                        </div>
                    ) : (
                        ytFolders.map((folder, fIdx) => {
                            const folderVideos = getVideosForFolder(folder.id);
                            const isCollapsed = !!collapsedFolders[folder.id];
                            const isConfirmingDelete = pendingDeleteFolderId === folder.id;
                            const isVideoDropOver = dragItem?.type === 'video' && dragOverFolderTarget === folder.id;
                            const isFolderDropOver = dragItem?.type === 'folder' && dragOverFolderCard === folder.id && dragItem.id !== folder.id;

                            return (
                                <div
                                    key={folder.id}
                                    className={`yt-section-card ${dragItem?.type === 'folder' && dragItem.id === folder.id ? 'is-dragging-folder' : ''} ${isVideoDropOver || isFolderDropOver ? 'is-drag-over' : ''}`}
                                    draggable
                                    onDragStart={(e) => {
                                        if (e.target.closest('.yt-video-row') || e.target.closest('input') || e.target.closest('button') || e.target.closest('select')) {
                                            return;
                                        }
                                        setDragItem({ type: 'folder', id: folder.id });
                                        e.dataTransfer.effectAllowed = 'move';
                                        e.dataTransfer.setData('text/plain', `folder:${folder.id}`);
                                    }}
                                    onDragEnd={() => {
                                        setDragItem(null);
                                        setDragOverFolderCard(null);
                                        setDragOverFolderTarget(null);
                                        setDragOverVideo(null);
                                    }}
                                    onDragOver={(e) => {
                                        if (dragItem?.type === 'folder' && dragItem.id !== folder.id) {
                                            e.preventDefault();
                                            setDragOverFolderCard(folder.id);
                                        } else if (dragItem?.type === 'video') {
                                            e.preventDefault();
                                            setDragOverFolderTarget(folder.id);
                                        }
                                    }}
                                    onDragLeave={(e) => {
                                        if (!e.currentTarget.contains(e.relatedTarget)) {
                                            setDragOverFolderCard(prev => prev === folder.id ? null : prev);
                                            setDragOverFolderTarget(prev => prev === folder.id ? null : prev);
                                        }
                                    }}
                                    onDrop={(e) => {
                                        if (dragItem?.type === 'folder') {
                                            e.preventDefault();
                                            handleReorderFolder(dragItem.id, folder.id);
                                            setDragItem(null);
                                            setDragOverFolderCard(null);
                                        } else if (dragItem?.type === 'video') {
                                            e.preventDefault();
                                            moveVideoRelative(dragItem.id, folder.id);
                                            setDragItem(null);
                                            setDragOverVideo(null);
                                            setDragOverFolderTarget(null);
                                        }
                                    }}
                                >
                                    <div className="yt-section-header">
                                        <i className="fas fa-grip-vertical yt-drag-handle" title="Drag folder to reorder"></i>
                                        <button
                                            type="button"
                                            className="yt-icon-btn"
                                            onClick={() => toggleFolderCollapse(folder.id)}
                                            title={isCollapsed ? 'Expand folder' : 'Collapse folder'}
                                        >
                                            <i className={`fas ${isCollapsed ? 'fa-chevron-right' : 'fa-chevron-down'}`}></i>
                                        </button>
                                        <span className="yt-section-pill folder-pill">
                                            Folder {fIdx + 1}
                                        </span>
                                        <input
                                            type="text"
                                            className="yt-folder-name-input"
                                            value={folder.name}
                                            onChange={(e) => handleRenameFolder(folder.id, e.target.value)}
                                            placeholder="Folder name"
                                            title="Click to rename folder"
                                        />
                                        <span className="yt-count-badge">
                                            {folderVideos.length} {folderVideos.length === 1 ? 'video' : 'videos'}
                                        </span>
                                        <button
                                            type="button"
                                            className="yt-icon-btn"
                                            disabled={fIdx === 0}
                                            onClick={() => handleShiftFolder(folder.id, -1)}
                                            title="Move folder up"
                                        >
                                            <i className="fas fa-arrow-up"></i>
                                        </button>
                                        <button
                                            type="button"
                                            className="yt-icon-btn"
                                            disabled={fIdx === ytFolders.length - 1}
                                            onClick={() => handleShiftFolder(folder.id, 1)}
                                            title="Move folder down"
                                        >
                                            <i className="fas fa-arrow-down"></i>
                                        </button>
                                        <button
                                            type="button"
                                            className="yt-icon-btn danger"
                                            onClick={() => handleRequestDeleteFolder(folder.id)}
                                            title="Delete folder"
                                        >
                                            <i className="fas fa-trash"></i>
                                        </button>
                                    </div>

                                    {isConfirmingDelete && (
                                        <div className="yt-confirm-banner">
                                            <p>
                                                <strong>&ldquo;{folder.name || 'Untitled Folder'}&rdquo;</strong> contains{' '}
                                                <strong>{folderVideos.length}</strong> {folderVideos.length === 1 ? 'video' : 'videos'}.
                                                What should happen to them?
                                            </p>
                                            <div className="yt-confirm-actions">
                                                <button
                                                    type="button"
                                                    className="yt-confirm-btn safe"
                                                    onClick={() => handleConfirmDeleteFolder(folder.id, false)}
                                                >
                                                    <i className="fas fa-arrow-up"></i> Move videos to Main Course & delete folder
                                                </button>
                                                <button
                                                    type="button"
                                                    className="yt-confirm-btn danger"
                                                    onClick={() => handleConfirmDeleteFolder(folder.id, true)}
                                                >
                                                    <i className="fas fa-trash"></i> Delete folder & videos
                                                </button>
                                                <button
                                                    type="button"
                                                    className="yt-confirm-btn"
                                                    onClick={() => setPendingDeleteFolderId(null)}
                                                >
                                                    Cancel
                                                </button>
                                            </div>
                                        </div>
                                    )}

                                    {!isCollapsed && (
                                        <div className="yt-section-body">
                                            <AddVideoBar
                                                targetFolderId={folder.id}
                                                placeholder={`Paste YouTube link(s) to add to "${folder.name || 'this folder'}"...`}
                                                onAddUrls={handleAddUrls}
                                                error={errorsByTarget[folder.id]}
                                            />
                                            <div className="yt-video-list">
                                                {folderVideos.length === 0 ? (
                                                    <div className="yt-empty-zone">
                                                        This folder is empty. Paste a YouTube link above or drag videos into it.
                                                    </div>
                                                ) : (
                                                    folderVideos.map((v, idx) => renderVideoRow(v, idx, folderVideos.length, folder.id))
                                                )}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            );
                        })
                    )}
                </div>

                <div className="yt-modal-footer">
                    <div className="yt-footer-stats">
                        <i className="fab fa-youtube" style={{ color: '#ef4444', marginRight: '6px' }}></i>
                        {totalVideos} {totalVideos === 1 ? 'video' : 'videos'} &bull; {totalFolders} {totalFolders === 1 ? 'folder' : 'folders'}
                    </div>
                    <div className="yt-footer-actions">
                        <button type="button" className="secondary-btn" onClick={handleCancel} disabled={isSaving}>
                            Cancel
                        </button>
                        <button type="button" className="primary-btn" onClick={handleSave} disabled={isSaving}>
                            {isSaving ? (
                                <><i className="fas fa-spinner fa-spin" style={{ marginRight: '6px' }}></i> Saving...</>
                            ) : (
                                <><i className="fas fa-save" style={{ marginRight: '6px' }}></i> {mode === 'edit' ? 'Save Changes' : 'Save Course'}</>
                            )}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
