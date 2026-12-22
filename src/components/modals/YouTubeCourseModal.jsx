import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { getCourse, getCourses, saveCourse } from '../../services/courseService.js';
import { calculateCourseProgress, getLectureProgress, invalidateCourseProgressCache } from '../../services/progressService.js';
import { showToast } from '../../services/utils.js';
import {
    parseYouTubeUrlsFromText,
    extractYouTubePlaylistId,
    fetchYouTubePlaylist,
    generateYouTubeId,
    createYouTubeVideoItem,
    fetchYouTubeVideoMeta,
    fetchYouTubeDurations,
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
                    className="yt-input"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder={placeholder || 'Paste YouTube URL(s) — watch, youtu.be, shorts, live...'}
                />
                <input
                    type="text"
                    className="yt-input"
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
                <div className="yt-inline-error" style={{ marginTop: '7px' }}>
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
    const [parentContext, setParentContext] = useState(null); // { courseId, subPath, displayLabel } when creating inside a subcourse
    const [returnToManage, setReturnToManage] = useState(false);

    const [title, setTitle] = useState('');
    const [facultyName, setFacultyName] = useState('');
    const [isSplitView, setIsSplitView] = useState(true);
    const [ytFolders, setYtFolders] = useState([]);
    const [ytVideos, setYtVideos] = useState([]);
    const [collapsedFolders, setCollapsedFolders] = useState({});
    const [activeSection, setActiveSection] = useState('__all__'); // '__all__' | '__root__' | folderId
    const [newFolderName, setNewFolderName] = useState('');
    const [pendingDeleteFolderId, setPendingDeleteFolderId] = useState(null);
    const [errorsByTarget, setErrorsByTarget] = useState({});
    const [titleError, setTitleError] = useState('');
    const [fetchingIds, setFetchingIds] = useState({});
    const [isSaving, setIsSaving] = useState(false);
    const [isDirty, setIsDirty] = useState(false);

    // Drag-and-drop state
    const [dragItem, setDragItem] = useState(null); // { type: 'video'|'folder', id: string }
    const [dragOverFolderTarget, setDragOverFolderTarget] = useState(null);
    const [dragOverVideo, setDragOverVideo] = useState(null);
    const [dragOverFolderCard, setDragOverFolderCard] = useState(null);

    // YouTube Playlist Auto-Detect & Video Selector state
    const [playlistUrlInput, setPlaylistUrlInput] = useState('');
    const [playlistLoading, setPlaylistLoading] = useState(false);
    const [playlistError, setPlaylistError] = useState('');
    const [fetchedPlaylist, setFetchedPlaylist] = useState(null); // { playlistId, title, author, videos }
    const [selectedPlaylistIds, setSelectedPlaylistIds] = useState(() => new Set());
    const [playlistSearch, setPlaylistSearch] = useState('');
    const [playlistCustomPrefix, setPlaylistCustomPrefix] = useState('');
    const [playlistTargetFolderId, setPlaylistTargetFolderId] = useState('__root__');
    const lastAutoFetchedRef = useRef('');

    const isMountedRef = useRef(true);
    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
        };
    }, []);

    const resetState = useCallback(() => {
        setEditingCourse(null);
        setParentContext(null);
        setTitle('');
        setFacultyName('');
        setIsSplitView(true);
        setYtFolders([]);
        setYtVideos([]);
        setCollapsedFolders({});
        setActiveSection('__all__');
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
        setPlaylistUrlInput('');
        setPlaylistLoading(false);
        setPlaylistError('');
        setFetchedPlaylist(null);
        setSelectedPlaylistIds(new Set());
        setPlaylistSearch('');
        setPlaylistCustomPrefix('');
        setPlaylistTargetFolderId('__root__');
        lastAutoFetchedRef.current = '';
    }, []);

    useEffect(() => {
        const handleOpenCreator = async (e) => {
            const manageModal = document.getElementById('modal-overlay');
            const wasManageOpen = manageModal && !manageModal.classList.contains('hidden');
            if (manageModal) manageModal.classList.add('hidden');
            resetState();

            const rawParentId = e?.detail?.parentCourseId;
            const rawParentSub = e?.detail?.parentSubPath || '';
            if (rawParentId) {
                let parentCourse = await getCourse(rawParentId);
                if (!parentCourse && Array.isArray(window.courses)) {
                    parentCourse = window.courses.find(c => String(c.id) === String(rawParentId));
                }
                if (parentCourse) {
                    const subLabel = rawParentSub ? ` › ${rawParentSub.split('/').pop()}` : '';
                    setParentContext({
                        courseId: parentCourse.id,
                        subPath: String(rawParentSub).replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''),
                        displayLabel: `${parentCourse.title}${subLabel}`
                    });
                }
            }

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

    const getVideosForFolder = useCallback((folderId) => {
        return ytVideos.filter(v => (folderId ? v.folderId === folderId : !v.folderId));
    }, [ytVideos]);

    const handleFetchPlaylist = useCallback(async (rawUrl, targetFolderId = null) => {
        const clean = String(rawUrl || '').trim();
        const pid = extractYouTubePlaylistId(clean);
        if (!pid) {
            setPlaylistError('Paste a valid public YouTube playlist link (e.g. youtube.com/playlist?list=PL...).');
            return false;
        }
        setPlaylistError('');
        setPlaylistLoading(true);
        setPlaylistTargetFolderId(targetFolderId || '__root__');
        try {
            const data = await fetchYouTubePlaylist(pid);
            if (!isMountedRef.current) return false;
            setFetchedPlaylist(data);
            setSelectedPlaylistIds(new Set(data.videos.map(v => v.videoId)));
            setPlaylistSearch('');
            setPlaylistCustomPrefix('');
            setTitleError('');
            showToast(`Found ${data.videos.length} videos in "${data.title}"`, false);
            return true;
        } catch (err) {
            if (!isMountedRef.current) return false;
            setPlaylistError(err?.message || 'Could not fetch playlist. Make sure it is Public or Unlisted.');
            return false;
        } finally {
            if (isMountedRef.current) setPlaylistLoading(false);
        }
    }, []);

    // Auto-detect playlist link as soon as the user pastes it into the Playlist Importer
    const handlePlaylistInputChange = (val) => {
        setPlaylistUrlInput(val);
        setPlaylistError('');
        const pid = extractYouTubePlaylistId(val);
        if (pid && pid !== lastAutoFetchedRef.current && !playlistLoading) {
            lastAutoFetchedRef.current = pid;
            handleFetchPlaylist(val, playlistTargetFolderId === '__root__' ? null : playlistTargetFolderId);
        }
    };

    const buildPendingPlaylistItems = useCallback((existingList = []) => {
        if (!fetchedPlaylist || selectedPlaylistIds.size === 0) return [];
        const chosen = fetchedPlaylist.videos.filter(v => selectedPlaylistIds.has(v.videoId));
        if (chosen.length === 0) return [];

        const targetFolder = playlistTargetFolderId === '__root__' ? null : playlistTargetFolderId;
        const existingIds = new Set(existingList.map(v => v.id));
        const customPrefix = playlistCustomPrefix.trim();

        return chosen.map((v, idx) => {
            const resolvedTitle = customPrefix ? `${customPrefix} ${idx + 1}` : v.title;
            const item = createYouTubeVideoItem(v.videoId, {
                title: resolvedTitle,
                duration: v.duration || 0,
                folderId: targetFolder,
                existingIds,
                customTitle: !!customPrefix
            });
            existingIds.add(item.id);
            return item;
        });
    }, [fetchedPlaylist, selectedPlaylistIds, playlistTargetFolderId, playlistCustomPrefix]);

    const handleConfirmAddPlaylistVideos = () => {
        const addedItems = buildPendingPlaylistItems(ytVideos);
        if (addedItems.length === 0) return;

        const targetFolder = playlistTargetFolderId === '__root__' ? null : playlistTargetFolderId;
        const customPrefix = playlistCustomPrefix.trim();

        setYtVideos(prev => [...prev, ...addedItems]);
        if (targetFolder) {
            setCollapsedFolders(prev => ({ ...prev, [targetFolder]: false }));
        }
        // Auto-fill course title & faculty if blank
        if (!title.trim() && (customPrefix || fetchedPlaylist?.title)) {
            setTitle(customPrefix || fetchedPlaylist.title);
            setTitleError('');
        }
        if (!facultyName.trim() && fetchedPlaylist?.author) {
            setFacultyName(fetchedPlaylist.author);
        }
        setIsDirty(true);

        // Fetch durations only for videos where playlist didn't return one
        const missingDurIds = addedItems.filter(i => !i.duration || i.duration <= 0).map(i => i.videoId);
        if (missingDurIds.length > 0) {
            fetchYouTubeDurations(missingDurIds).then(durations => {
                if (!isMountedRef.current || !durations || Object.keys(durations).length === 0) return;
                setYtVideos(prev => prev.map(v => {
                    const dur = Number(durations[v.videoId]) || 0;
                    return (dur > 0 && (!v.duration || v.duration <= 0)) ? { ...v, duration: dur } : v;
                }));
            });
        }

        showToast(`Added ${addedItems.length} video(s) from playlist. Click Save to finish!`, false);
        setFetchedPlaylist(null);
        setSelectedPlaylistIds(new Set());
        setPlaylistUrlInput('');
        setPlaylistSearch('');
        setPlaylistCustomPrefix('');
        lastAutoFetchedRef.current = '';
    };

    const handleAddUrls = useCallback((targetFolderId, rawText, customTitleRaw) => {
        const targetKey = targetFolderId || '__root__';

        // Auto-detect full YouTube playlist URLs pasted right into the Add Video bar!
        const detectedPlaylistId = extractYouTubePlaylistId(rawText);
        if (detectedPlaylistId && !/\n/.test(rawText.trim())) {
            setPlaylistUrlInput(rawText.trim());
            lastAutoFetchedRef.current = detectedPlaylistId;
            setErrorsByTarget(prev => {
                const next = { ...prev };
                delete next[targetKey];
                return next;
            });
            handleFetchPlaylist(rawText.trim(), targetFolderId || null);
            return true;
        }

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
        if (targetFolderId) {
            setCollapsedFolders(prev => ({ ...prev, [targetFolderId]: false }));
        }
        setIsDirty(true);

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

        // Background fetch real durations for newly added videos via server endpoint
        fetchYouTubeDurations(addedItems.map(i => i.videoId)).then(durations => {
            if (!isMountedRef.current || !durations) return;
            const hasAny = Object.keys(durations).length > 0;
            if (!hasAny) return;
            setYtVideos(prev => prev.map(v => {
                const dur = Number(durations[v.videoId]) || 0;
                if (dur > 0 && (!v.duration || v.duration <= 0)) {
                    return { ...v, duration: dur };
                }
                return v;
            }));
        });

        return true;
    }, [ytVideos, handleFetchPlaylist]);

    const handleUpdateVideoTitle = (videoItemId, newTitle) => {
        setYtVideos(prev => prev.map(v =>
            v.id === videoItemId
                ? { ...v, displayName: newTitle, title: newTitle, customTitle: true }
                : v
        ));
        setIsDirty(true);
    };

    const handleReverseVideos = useCallback((targetFolderId = null) => {
        setYtVideos(prev => {
            const matches = prev.filter(v => (targetFolderId ? v.folderId === targetFolderId : !v.folderId));
            if (matches.length < 2) return prev;
            const reversed = [...matches].reverse();
            let ptr = 0;
            return prev.map(v => {
                const isTarget = targetFolderId ? v.folderId === targetFolderId : !v.folderId;
                return isTarget ? reversed[ptr++] : v;
            });
        });
        setIsDirty(true);
        showToast('Playlist order reversed!', false);
    }, []);

    const handleRemoveVideo = (videoItemId) => {
        setYtVideos(prev => prev.filter(v => v.id !== videoItemId));
        setIsDirty(true);
    };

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

            let gIdx = 0;
            return prev.map(v => ((v.folderId || null) === folderKey ? updatedGroup[gIdx++] : v));
        });
        setIsDirty(true);
    };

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

            return [...withoutSource, movedItem];
        });
        setIsDirty(true);
    };

    const handleAddFolder = () => {
        const name = newFolderName.trim() || `Folder ${ytFolders.length + 1}`;
        const folder = { id: generateYouTubeId('ytf'), name };
        setYtFolders(prev => [...prev, folder]);
        setNewFolderName('');
        setActiveSection(folder.id);
        setCollapsedFolders(prev => ({ ...prev, [folder.id]: false }));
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
            if (activeSection === folderId) setActiveSection('__all__');
            setIsDirty(true);
        } else {
            setActiveSection(prev => (prev === '__all__' || prev === folderId ? prev : folderId));
            setCollapsedFolders(prev => ({ ...prev, [folderId]: false }));
            setPendingDeleteFolderId(folderId);
        }
    };

    const handleConfirmDeleteFolder = (folderId, deleteVideosToo) => {
        setYtFolders(prev => prev.filter(f => f.id !== folderId));
        if (deleteVideosToo) {
            setYtVideos(prev => prev.filter(v => v.folderId !== folderId));
        } else {
            setYtVideos(prev => prev.map(v => v.folderId === folderId ? { ...v, folderId: null } : v));
        }
        setPendingDeleteFolderId(null);
        if (activeSection === folderId) setActiveSection('__all__');
        setIsDirty(true);
    };

    const toggleFolderCollapse = (folderId) => {
        setCollapsedFolders(prev => ({ ...prev, [folderId]: !prev[folderId] }));
    };

    const handleExpandAll = () => {
        setCollapsedFolders({});
    };

    const handleCollapseAll = () => {
        const next = {};
        ytFolders.forEach(f => { next[f.id] = true; });
        setCollapsedFolders(next);
    };

    const handleSave = async () => {
        // Automatically include any currently checked videos from the Playlist Video Selector
        // so users can click Save Course directly without having to press a separate Add button!
        const pendingPlaylistItems = buildPendingPlaylistItems(ytVideos);
        const effectiveVideos = pendingPlaylistItems.length > 0
            ? [...ytVideos, ...pendingPlaylistItems]
            : ytVideos;
        const effectiveTitle = title.trim() || playlistCustomPrefix.trim() || fetchedPlaylist?.title || '';
        const effectiveFaculty = facultyName.trim() || fetchedPlaylist?.author || '';

        if (!effectiveTitle) {
            setTitleError('Please enter a course title before saving.');
            return;
        }
        if (effectiveVideos.length === 0) {
            setTitleError('Please add at least 1 video before saving (empty courses cannot be saved).');
            return;
        }
        const trimmedTitle = effectiveTitle;
        setTitleError('');
        setIsSaving(true);

        try {
            // If created INSIDE an existing course / sub-course, merge as a subfolder inside that parent!
            if (mode === 'create' && parentContext && parentContext.courseId !== undefined) {
                let parentCourse = await getCourse(parentContext.courseId);
                if (!parentCourse && Array.isArray(window.courses)) {
                    parentCourse = window.courses.find(c => String(c.id) === String(parentContext.courseId));
                }
                if (!parentCourse) {
                    showToast('Parent course not found.', true);
                    setIsSaving(false);
                    return;
                }

                const cleanBase = (parentContext.subPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
                const subRootPath = cleanBase ? `${cleanBase}/${trimmedTitle}` : trimmedTitle;
                const folderNameById = new Map(ytFolders.map(f => [f.id, (f.name || '').trim() || 'Untitled Folder']));

                const existingIds = new Set((parentCourse.lectures || []).map(l => String(l.id)));
                const newLectures = effectiveVideos.map((v, idx) => {
                    const folderName = v.folderId ? folderNameById.get(v.folderId) : null;
                    const chapterName = folderName ? `${subRootPath}/${folderName}` : subRootPath;
                    let id = v.id || `yt_${v.videoId}`;
                    let counter = 1;
                    while (existingIds.has(String(id))) {
                        id = `yt_${v.videoId}_${Date.now()}_${counter++}`;
                    }
                    existingIds.add(String(id));
                    const displayName = (v.displayName || v.title || '').trim() || `YouTube Video (${v.videoId})`;
                    return {
                        id,
                        videoId: v.videoId,
                        url: v.url || `https://www.youtube.com/watch?v=${v.videoId}`,
                        customUrl: v.customUrl || `https://www.youtube.com/embed/${v.videoId}`,
                        displayName,
                        title: displayName,
                        name: displayName,
                        chapter: chapterName,
                        duration: Number(v.duration) > 0 ? Number(v.duration) : 0,
                        thumbnail: v.thumbnail || getYouTubeThumbnailUrl(v.videoId, 'hqdefault'),
                        isYouTube: true,
                        customTitle: !!v.customTitle,
                        order: (parentCourse.lectures || []).length + idx
                    };
                });

                parentCourse.lectures = [...(parentCourse.lectures || []), ...newLectures];
                parentCourse.chapters = Array.isArray(parentCourse.chapters) ? [...parentCourse.chapters] : [];

                const chapterMap = new Map(parentCourse.chapters.map(ch => [ch.name, ch]));
                for (const lec of newLectures) {
                    let ch = chapterMap.get(lec.chapter);
                    if (!ch) {
                        ch = { name: lec.chapter, lectures: [] };
                        parentCourse.chapters.push(ch);
                        chapterMap.set(lec.chapter, ch);
                    }
                    ch.lectures = [...(ch.lectures || []), lec];
                }

                parentCourse.subCourseData = parentCourse.subCourseData || {};
                parentCourse.subCourseData[subRootPath] = {
                    ...(parentCourse.subCourseData[subRootPath] || {}),
                    facultyName: effectiveFaculty || 'YouTube',
                    isYouTubeSubcourse: true,
                    isSplitView: ytFolders.length > 0,
                    thumbnail: newLectures[0]?.thumbnail || undefined
                };
                if (cleanBase) {
                    parentCourse.subCourseData[cleanBase] = {
                        ...(parentCourse.subCourseData[cleanBase] || {}),
                        isSplitView: true
                    };
                } else {
                    parentCourse.isSplitView = true;
                }

                parentCourse.videoCount = parentCourse.lectures.length;
                parentCourse.totalDuration = parentCourse.lectures.reduce((sum, l) => sum + (Number(l.duration) || 0), 0);
                delete parentCourse.stats;
                delete parentCourse.subCourseStats;
                invalidateCourseProgressCache(parentCourse.id);
                calculateCourseProgress(parentCourse, true);

                await saveCourse(parentCourse);

                if (typeof window !== 'undefined') {
                    if (Array.isArray(window.courses)) {
                        const idx = window.courses.findIndex(c => String(c.id) === String(parentCourse.id));
                        if (idx !== -1) window.courses[idx] = parentCourse;
                    }
                    window.dispatchEvent(new CustomEvent('courseflix:courses-loaded', { detail: window.courses || [parentCourse] }));
                    window.dispatchEvent(new CustomEvent('courseflix:data-updated', { detail: { courseId: parentCourse.id } }));
                }

                showToast(`Added "${trimmedTitle}" (${newLectures.length} videos) inside ${parentContext.displayLabel}!`, false);
                closeModal(false);
                return;
            }

            const currentCourses = await getCourses();
            const coursePayload = buildYouTubeCoursePayload({
                existingCourse: mode === 'edit' ? editingCourse : null,
                title: trimmedTitle,
                facultyName: effectiveFaculty,
                isSplitView,
                ytFolders,
                ytVideos: effectiveVideos,
                defaultOrder: (currentCourses || []).length
            });

            invalidateCourseProgressCache(coursePayload.id);
            calculateCourseProgress(coursePayload, true);
            await saveCourse(coursePayload);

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
    const pendingSelectedCount = fetchedPlaylist ? selectedPlaylistIds.size : 0;
    const totalVideos = ytVideos.length;
    const effectiveTotalVideos = totalVideos + pendingSelectedCount;
    const totalFolders = ytFolders.length;
    const completedCount = (mode === 'edit' && editingCourse)
        ? ytVideos.filter(v => !!getLectureProgress(editingCourse.id, v.id)?.completed).length
        : 0;

    const showRootSection = activeSection === '__all__' || activeSection === '__root__';
    const visibleFolders = activeSection === '__all__'
        ? ytFolders
        : ytFolders.filter(f => f.id === activeSection);

    const activeSectionLabel = activeSection === '__all__'
        ? 'All Sections'
        : activeSection === '__root__'
            ? 'Main Course (Direct Videos)'
            : (ytFolders.find(f => f.id === activeSection)?.name || 'Folder');

    return createPortal(
        <div
            className="yt-modal-overlay"
            onMouseDown={(e) => {
                if (e.target === e.currentTarget) handleCancel();
            }}
        >
            <div className="yt-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="yt-modal-heading">
                {/* Header */}
                <div className="yt-modal-header">
                    <div className="yt-modal-title-wrap">
                        <div className="yt-modal-badge-icon">
                            <i className="fab fa-youtube"></i>
                        </div>
                        <div>
                            <h2 id="yt-modal-heading">
                                {mode === 'edit'
                                    ? 'Edit YouTube Course'
                                    : parentContext
                                        ? `Add YouTube Sub-Course in "${parentContext.displayLabel}"`
                                        : 'YouTube Course Studio'}
                            </h2>
                            <p className="yt-modal-subtitle">
                                Build your course with unlimited links, folders, drag-and-drop sorting, and persistent editing.
                            </p>
                        </div>
                    </div>
                    <div className="yt-header-right">
                        <span className="yt-header-stats-pill">
                            <span><i className="fas fa-video" style={{ marginRight: '5px', color: '#f87171' }}></i>{effectiveTotalVideos} videos</span>
                            <span style={{ opacity: 0.4 }}>•</span>
                            <span><i className="fas fa-folder" style={{ marginRight: '5px', color: '#34d399' }}></i>{totalFolders} folders</span>
                            {completedCount > 0 && (
                                <>
                                    <span style={{ opacity: 0.4 }}>•</span>
                                    <span style={{ color: '#34d399' }}><i className="fas fa-check-circle" style={{ marginRight: '4px' }}></i>{completedCount} done</span>
                                </>
                            )}
                        </span>
                        <button type="button" className="yt-modal-close-btn" onClick={handleCancel} title="Close">
                            &times;
                        </button>
                    </div>
                </div>

                {/* Two-Pane Workspace Body */}
                <div className="yt-workspace-shell">
                    {/* Left Sidebar: Course Info + Folder Navigation */}
                    <aside className="yt-sidebar">
                        <div className="yt-sidebar-scroll">
                            <div className="yt-sidebar-section">
                                <div className="yt-sidebar-label">Course Details</div>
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
                                        <div className="yt-inline-error">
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

                                <label className="yt-split-toggle-row">
                                    <div>
                                        <strong>
                                            <i className="fas fa-folder-tree" style={{ color: '#34d399' }}></i>
                                            Split by Folder
                                        </strong>
                                        <span>
                                            {isSplitView
                                                ? 'Sidebar grouped by folders.'
                                                : 'Continuous playlist view.'}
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
                            </div>

                            <div className="yt-sidebar-section">
                                <div className="yt-sidebar-label">
                                    <span>Course Structure</span>
                                    <span>{totalFolders} {totalFolders === 1 ? 'folder' : 'folders'}</span>
                                </div>

                                <div className="yt-nav-list">
                                    <button
                                        type="button"
                                        className={`yt-nav-item ${activeSection === '__all__' ? 'active' : ''}`}
                                        onClick={() => setActiveSection('__all__')}
                                    >
                                        <i className="fas fa-th-list" style={{ color: '#94a3b8' }}></i>
                                        <span className="yt-nav-item-label">All Sections</span>
                                        <span className="yt-nav-count">{effectiveTotalVideos}</span>
                                    </button>

                                    <button
                                        type="button"
                                        className={`yt-nav-item ${activeSection === '__root__' ? 'active' : ''} ${dragItem?.type === 'video' && dragOverFolderTarget === '__root__' ? 'is-drag-over' : ''}`}
                                        onClick={() => setActiveSection('__root__')}
                                        onDragOver={(e) => {
                                            if (dragItem?.type !== 'video') return;
                                            e.preventDefault();
                                            setDragOverFolderTarget('__root__');
                                        }}
                                        onDragLeave={() => setDragOverFolderTarget(prev => prev === '__root__' ? null : prev)}
                                        onDrop={(e) => {
                                            if (dragItem?.type !== 'video') return;
                                            e.preventDefault();
                                            moveVideoRelative(dragItem.id, null);
                                            setDragItem(null);
                                            setDragOverFolderTarget(null);
                                        }}
                                    >
                                        <i className="fas fa-list" style={{ color: '#60a5fa' }}></i>
                                        <span className="yt-nav-item-label">Main Course</span>
                                        <span className="yt-nav-count">{rootVideos.length}</span>
                                    </button>

                                    {ytFolders.map((folder, fIdx) => {
                                        const count = getVideosForFolder(folder.id).length;
                                        const isVideoDrop = dragItem?.type === 'video' && dragOverFolderTarget === folder.id;
                                        const isFolderDrop = dragItem?.type === 'folder' && dragOverFolderCard === folder.id && dragItem.id !== folder.id;
                                        return (
                                            <button
                                                key={folder.id}
                                                type="button"
                                                className={`yt-nav-item ${activeSection === folder.id ? 'active' : ''} ${isVideoDrop || isFolderDrop ? 'is-drag-over' : ''}`}
                                                draggable
                                                onClick={() => {
                                                    setActiveSection(folder.id);
                                                    setCollapsedFolders(prev => ({ ...prev, [folder.id]: false }));
                                                }}
                                                onDragStart={(e) => {
                                                    setDragItem({ type: 'folder', id: folder.id });
                                                    e.dataTransfer.effectAllowed = 'move';
                                                    e.dataTransfer.setData('text/plain', `folder:${folder.id}`);
                                                }}
                                                onDragEnd={() => {
                                                    setDragItem(null);
                                                    setDragOverFolderCard(null);
                                                    setDragOverFolderTarget(null);
                                                }}
                                                onDragOver={(e) => {
                                                    if (dragItem?.type === 'video') {
                                                        e.preventDefault();
                                                        setDragOverFolderTarget(folder.id);
                                                    } else if (dragItem?.type === 'folder' && dragItem.id !== folder.id) {
                                                        e.preventDefault();
                                                        setDragOverFolderCard(folder.id);
                                                    }
                                                }}
                                                onDragLeave={() => {
                                                    setDragOverFolderTarget(prev => prev === folder.id ? null : prev);
                                                    setDragOverFolderCard(prev => prev === folder.id ? null : prev);
                                                }}
                                                onDrop={(e) => {
                                                    if (dragItem?.type === 'video') {
                                                        e.preventDefault();
                                                        moveVideoRelative(dragItem.id, folder.id);
                                                        setDragItem(null);
                                                        setDragOverFolderTarget(null);
                                                    } else if (dragItem?.type === 'folder') {
                                                        e.preventDefault();
                                                        handleReorderFolder(dragItem.id, folder.id);
                                                        setDragItem(null);
                                                        setDragOverFolderCard(null);
                                                    }
                                                }}
                                                title={`Folder ${fIdx + 1}: ${folder.name} — Click to focus or drop videos here`}
                                            >
                                                <i className="fas fa-folder" style={{ color: '#34d399' }}></i>
                                                <span className="yt-nav-item-label">{folder.name || `Folder ${fIdx + 1}`}</span>
                                                <span className="yt-nav-count">{count}</span>
                                            </button>
                                        );
                                    })}
                                </div>

                                <div className="yt-add-folder-stack">
                                    <input
                                        type="text"
                                        className="yt-input"
                                        style={{ padding: '8px 10px', fontSize: '0.82rem' }}
                                        value={newFolderName}
                                        onChange={(e) => setNewFolderName(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                handleAddFolder();
                                            }
                                        }}
                                        placeholder="New folder name..."
                                    />
                                    <button type="button" className="yt-add-folder-btn" onClick={handleAddFolder}>
                                        <i className="fas fa-folder-plus"></i> Add
                                    </button>
                                </div>
                            </div>
                        </div>
                    </aside>

                    {/* Right Main Content Pane */}
                    <main className="yt-main-pane">
                        <div className="yt-main-toolbar">
                            <div className="yt-main-toolbar-title">
                                <h3>{activeSectionLabel}</h3>
                                {activeSection !== '__all__' && (
                                    <button
                                        type="button"
                                        className="yt-subtle-btn"
                                        onClick={() => setActiveSection('__all__')}
                                    >
                                        <i className="fas fa-th-list"></i> Show All
                                    </button>
                                )}
                            </div>
                            <div className="yt-main-toolbar-actions">
                                {activeSection === '__all__' && ytFolders.length > 0 && (
                                    <>
                                        <button type="button" className="yt-subtle-btn" onClick={handleExpandAll}>
                                            <i className="fas fa-expand-alt"></i> Expand All
                                        </button>
                                        <button type="button" className="yt-subtle-btn" onClick={handleCollapseAll}>
                                            <i className="fas fa-compress-alt"></i> Collapse All
                                        </button>
                                    </>
                                )}
                            </div>
                        </div>

                        <div className="yt-main-scroll">
                            {/* YouTube Playlist Auto-Detect Importer */}
                            <section className="yt-playlist-importer">
                                <div className="yt-playlist-importer-top">
                                    <div className="yt-playlist-badge">
                                        <i className="fab fa-youtube"></i> Import Entire Playlist
                                    </div>
                                    <span className="yt-playlist-hint">Paste a playlist link — auto-detects &amp; lets you pick which videos to save</span>
                                </div>
                                <div className="yt-playlist-input-row">
                                    <input
                                        type="text"
                                        className="yt-input"
                                        value={playlistUrlInput}
                                        onChange={(e) => handlePlaylistInputChange(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                handleFetchPlaylist(
                                                    playlistUrlInput,
                                                    playlistTargetFolderId === '__root__' ? null : playlistTargetFolderId
                                                );
                                            }
                                        }}
                                        placeholder="https://www.youtube.com/playlist?list=PL... (auto-detects on paste)"
                                    />
                                    <button
                                        type="button"
                                        className="yt-playlist-fetch-btn"
                                        disabled={playlistLoading || !playlistUrlInput.trim()}
                                        onClick={() => handleFetchPlaylist(
                                            playlistUrlInput,
                                            playlistTargetFolderId === '__root__' ? null : playlistTargetFolderId
                                        )}
                                    >
                                        {playlistLoading
                                            ? <><i className="fas fa-spinner fa-spin"></i> Fetching...</>
                                            : <><i className="fas fa-download"></i> Fetch Playlist</>}
                                    </button>
                                </div>
                                {playlistError && (
                                    <div className="yt-inline-error" style={{ marginTop: '8px' }}>
                                        <i className="fas fa-exclamation-circle"></i>
                                        <span>{playlistError}</span>
                                    </div>
                                )}

                                {fetchedPlaylist && (() => {
                                    const q = playlistSearch.trim().toLowerCase();
                                    const filteredList = fetchedPlaylist.videos.filter((v, idx) => {
                                        if (!q) return true;
                                        return v.title.toLowerCase().includes(q) || String(idx + 1) === q;
                                    });
                                    const formatSecs = (secs) => {
                                        const s = Math.max(0, Math.floor(secs || 0));
                                        if (!s) return '';
                                        const h = Math.floor(s / 3600);
                                        const m = Math.floor((s % 3600) / 60);
                                        const sec = s % 60;
                                        return h > 0
                                            ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
                                            : `${m}:${String(sec).padStart(2, '0')}`;
                                    };
                                    return (
                                        <div className="yt-playlist-picker">
                                            <div className="yt-playlist-picker-header">
                                                <div className="yt-playlist-picker-meta">
                                                    <h4>{fetchedPlaylist.title}</h4>
                                                    <span>
                                                        {fetchedPlaylist.author ? `${fetchedPlaylist.author} • ` : ''}
                                                        {fetchedPlaylist.videos.length} videos found
                                                    </span>
                                                </div>
                                                <span className="yt-playlist-selected-pill">
                                                    Selected: {selectedPlaylistIds.size} / {fetchedPlaylist.videos.length}
                                                </span>
                                            </div>

                                            <div className="yt-playlist-picker-controls">
                                                <input
                                                    type="text"
                                                    className="yt-input yt-playlist-search"
                                                    value={playlistSearch}
                                                    onChange={(e) => setPlaylistSearch(e.target.value)}
                                                    placeholder="Filter playlist videos..."
                                                />
                                                {ytFolders.length > 0 && (
                                                    <select
                                                        className="yt-move-select"
                                                        value={playlistTargetFolderId}
                                                        onChange={(e) => setPlaylistTargetFolderId(e.target.value)}
                                                        title="Target folder"
                                                    >
                                                        <option value="__root__">Main Course</option>
                                                        {ytFolders.map(f => (
                                                            <option key={f.id} value={f.id}>{f.name}</option>
                                                        ))}
                                                    </select>
                                                )}
                                                <button
                                                    type="button"
                                                    className="yt-subtle-btn"
                                                    onClick={() => setSelectedPlaylistIds(prev => {
                                                        const next = new Set(prev);
                                                        filteredList.forEach(v => next.add(v.videoId));
                                                        return next;
                                                    })}
                                                >
                                                    Select All
                                                </button>
                                                <button
                                                    type="button"
                                                    className="yt-subtle-btn"
                                                    onClick={() => setSelectedPlaylistIds(prev => {
                                                        const next = new Set(prev);
                                                        filteredList.forEach(v => next.delete(v.videoId));
                                                        return next;
                                                    })}
                                                >
                                                    Deselect All
                                                </button>
                                                <button
                                                    type="button"
                                                    className="yt-subtle-btn"
                                                    onClick={() => setSelectedPlaylistIds(prev => {
                                                        const next = new Set(prev);
                                                        filteredList.forEach(v => {
                                                            if (next.has(v.videoId)) next.delete(v.videoId);
                                                            else next.add(v.videoId);
                                                        });
                                                        return next;
                                                    })}
                                                >
                                                    Invert
                                                </button>
                                                <button
                                                    type="button"
                                                    className="yt-subtle-btn"
                                                    title="Reverse the order of fetched playlist videos"
                                                    onClick={() => {
                                                        setFetchedPlaylist(prev => prev ? { ...prev, videos: [...prev.videos].reverse() } : prev);
                                                        showToast('Playlist order reversed!', false);
                                                    }}
                                                >
                                                    <i className="fas fa-arrow-down-up-across-line"></i> Reverse Order
                                                </button>
                                            </div>

                                            <div className="yt-playlist-prefix-row">
                                                <label className="yt-playlist-prefix-label">
                                                    <i className="fas fa-pen-to-square"></i> Custom Name
                                                </label>
                                                <input
                                                    type="text"
                                                    className="yt-input yt-playlist-prefix-input"
                                                    value={playlistCustomPrefix}
                                                    onChange={(e) => setPlaylistCustomPrefix(e.target.value)}
                                                    placeholder="e.g. DAA Reddy Sir → saves as DAA Reddy Sir 1, 2, 3..."
                                                />
                                                {playlistCustomPrefix.trim() && (
                                                    <span className="yt-playlist-prefix-preview">
                                                        Preview: <strong>{playlistCustomPrefix.trim()} 1</strong>, <strong>{playlistCustomPrefix.trim()} 2</strong>&hellip;
                                                    </span>
                                                )}
                                            </div>

                                            <div className="yt-playlist-picker-list">
                                                {filteredList.length === 0 ? (
                                                    <div className="yt-empty-zone">No videos match &ldquo;{playlistSearch}&rdquo;</div>
                                                ) : (
                                                    (() => {
                                                        const trimmedPrefix = playlistCustomPrefix.trim();
                                                        const selectedOrderMap = new Map();
                                                        if (trimmedPrefix) {
                                                            let seq = 1;
                                                            fetchedPlaylist.videos.forEach(item => {
                                                                if (selectedPlaylistIds.has(item.videoId)) {
                                                                    selectedOrderMap.set(item.videoId, seq++);
                                                                }
                                                            });
                                                        }
                                                        return filteredList.map((v) => {
                                                            const realIdx = fetchedPlaylist.videos.indexOf(v);
                                                            const checked = selectedPlaylistIds.has(v.videoId);
                                                            const durLabel = formatSecs(v.duration);
                                                            const seqNum = selectedOrderMap.get(v.videoId);
                                                            const displayTitle = (trimmedPrefix && seqNum)
                                                                ? `${trimmedPrefix} ${seqNum}`
                                                                : v.title;
                                                            return (
                                                                <label
                                                                    key={v.videoId}
                                                                    className={`yt-playlist-pick-row ${checked ? 'is-selected' : ''}`}
                                                                >
                                                                    <input
                                                                        type="checkbox"
                                                                        checked={checked}
                                                                        onChange={() => setSelectedPlaylistIds(prev => {
                                                                            const next = new Set(prev);
                                                                            if (next.has(v.videoId)) next.delete(v.videoId);
                                                                            else next.add(v.videoId);
                                                                            return next;
                                                                        })}
                                                                    />
                                                                    <span className="yt-pick-index">{realIdx + 1}</span>
                                                                    <img
                                                                        src={v.thumbnailUrl || getYouTubeThumbnailUrl(v.videoId, 'mqdefault')}
                                                                        alt=""
                                                                        className="yt-pick-thumb"
                                                                        loading="lazy"
                                                                        decoding="async"
                                                                    />
                                                                    <span className="yt-pick-title">
                                                                        {displayTitle}
                                                                        {trimmedPrefix && seqNum && (
                                                                            <span className="yt-pick-orig-sub">{v.title}</span>
                                                                        )}
                                                                    </span>
                                                                    {durLabel && <span className="yt-pick-duration">{durLabel}</span>}
                                                                </label>
                                                            );
                                                        });
                                                    })()
                                                )}
                                            </div>

                                            <div className="yt-playlist-picker-footer">
                                                <button
                                                    type="button"
                                                    className="yt-subtle-btn"
                                                    onClick={() => {
                                                        setFetchedPlaylist(null);
                                                        setSelectedPlaylistIds(new Set());
                                                        setPlaylistSearch('');
                                                        setPlaylistCustomPrefix('');
                                                        lastAutoFetchedRef.current = '';
                                                    }}
                                                >
                                                    Cancel
                                                </button>
                                                <button
                                                    type="button"
                                                    className="yt-playlist-confirm-btn"
                                                    disabled={selectedPlaylistIds.size === 0}
                                                    onClick={handleConfirmAddPlaylistVideos}
                                                >
                                                    <i className="fas fa-check"></i> Add {selectedPlaylistIds.size} Selected {selectedPlaylistIds.size === 1 ? 'Video' : 'Videos'}
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })()}
                            </section>

                            {/* Main Course Direct Videos */}
                            {showRootSection && (
                                <section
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
                                        <span style={{ fontSize: '0.88rem', fontWeight: 700, color: '#e2e8f0' }}>
                                            Direct Videos (Outside Folders)
                                        </span>
                                        <span className="yt-count-badge" style={{ marginLeft: 'auto' }}>
                                            {rootVideos.length} {rootVideos.length === 1 ? 'video' : 'videos'}
                                        </span>
                                        {rootVideos.length >= 2 && (
                                            <button
                                                type="button"
                                                className="yt-subtle-btn"
                                                title="Reverse video order in Main Course"
                                                onClick={() => handleReverseVideos(null)}
                                            >
                                                <i className="fas fa-exchange-alt" style={{ transform: 'rotate(90deg)' }}></i> Reverse
                                            </button>
                                        )}
                                    </div>
                                    <div className="yt-section-body">
                                        <AddVideoBar
                                            targetFolderId={null}
                                            placeholder="Paste YouTube video link(s) to add directly to Main Course..."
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
                                </section>
                            )}

                            {/* Folder Cards */}
                            {visibleFolders.map((folder) => {
                                const fIdx = ytFolders.findIndex(f => f.id === folder.id);
                                const folderVideos = getVideosForFolder(folder.id);
                                const isCollapsed = activeSection === '__all__' && !!collapsedFolders[folder.id];
                                const isConfirmingDelete = pendingDeleteFolderId === folder.id;
                                const isVideoDropOver = dragItem?.type === 'video' && dragOverFolderTarget === folder.id;
                                const isFolderDropOver = dragItem?.type === 'folder' && dragOverFolderCard === folder.id && dragItem.id !== folder.id;

                                return (
                                    <section
                                        key={folder.id}
                                        className={`yt-section-card ${isCollapsed ? 'is-collapsed' : ''} ${dragItem?.type === 'folder' && dragItem.id === folder.id ? 'is-dragging-folder' : ''} ${isVideoDropOver || isFolderDropOver ? 'is-drag-over' : ''}`}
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
                                            {activeSection === '__all__' && (
                                                <button
                                                    type="button"
                                                    className="yt-icon-btn"
                                                    onClick={() => toggleFolderCollapse(folder.id)}
                                                    title={isCollapsed ? 'Expand folder' : 'Collapse folder'}
                                                >
                                                    <i className={`fas ${isCollapsed ? 'fa-chevron-right' : 'fa-chevron-down'}`}></i>
                                                </button>
                                            )}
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
                                    </section>
                                );
                            })}

                            {activeSection === '__all__' && ytFolders.length === 0 && (
                                <div className="yt-empty-zone" style={{ padding: '24px', flexShrink: 0 }}>
                                    No folders created yet. You can save as a simple playlist, or add a folder from the left sidebar to organize videos into sections.
                                </div>
                            )}
                        </div>
                    </main>
                </div>

                {/* Footer */}
                <div className="yt-modal-footer">
                    <div className="yt-footer-stats">
                        <i className="fab fa-youtube" style={{ color: '#ef4444' }}></i>
                        <span>
                            {effectiveTotalVideos} {effectiveTotalVideos === 1 ? 'video' : 'videos'}
                            {pendingSelectedCount > 0 ? ` (${pendingSelectedCount} selected)` : ''}
                            {' '}&bull; {totalFolders} {totalFolders === 1 ? 'folder' : 'folders'}
                        </span>
                    </div>
                    <div className="yt-footer-actions">
                        <button type="button" className="yt-btn-cancel" onClick={handleCancel} disabled={isSaving}>
                            Cancel
                        </button>
                        <button type="button" className="yt-btn-save" onClick={handleSave} disabled={isSaving}>
                            {isSaving ? (
                                <><i className="fas fa-spinner fa-spin"></i> Saving...</>
                            ) : (
                                <><i className="fas fa-save"></i> {mode === 'edit' ? 'Save Changes' : (effectiveTotalVideos > 0 ? `Save Course (${effectiveTotalVideos})` : 'Save Course')}</>
                            )}
                        </button>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
}
