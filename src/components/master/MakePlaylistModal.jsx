import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { formatDuration, showToast } from '../../services/utils.js';
import { getLectureProgress } from '../../services/progressService.js';
import {
    buildMasterPlaylistItems,
    buildDefaultMasterPlaylistName,
    createMasterPlaylistEntry,
    getMasterPlaylistHash,
    getMasterPlaylistUrl,
    loadMasterPlaylist,
    loadSavedMasterPlaylists,
    MASTER_PLAYLIST_SORT_OPTIONS,
    saveMasterPlaylist,
    sortMasterTopics,
    toggleSubjectFilter,
    updateMasterPlaylistEntry
} from '../../services/masterSubjectService.js';
import SubjectFilterChips from './SubjectFilterChips.jsx';

export default function MakePlaylistModal({
    isOpen,
    topics = [],
    editingPlaylist = null,
    onStartPlaylist,
    onViewAllPlaylists,
    onClose
}) {
    const [orderedTopicIds, setOrderedTopicIds] = useState([]);
    const [includedIds, setIncludedIds] = useState(new Set());
    const [uncompletedOnly, setUncompletedOnly] = useState(true);
    const [maxPerTopic, setMaxPerTopic] = useState('');
    const [playlistName, setPlaylistName] = useState('');
    const [step, setStep] = useState('configure'); // 'configure' | 'preview'
    const [generatedItems, setGeneratedItems] = useState([]);
    const [generatedEntry, setGeneratedEntry] = useState(null);
    const [expandedGroups, setExpandedGroups] = useState(() => new Set());
    const [draggedId, setDraggedId] = useState(null);
    const [savedPlaylistsCount, setSavedPlaylistsCount] = useState(0);
    const [selectedSubjects, setSelectedSubjects] = useState([]);
    const [sortMode, setSortMode] = useState('default');
    const [previewSelectedSubjects, setPreviewSelectedSubjects] = useState([]);
    const [previewSortMode, setPreviewSortMode] = useState('default');

    const topicMap = useMemo(() => {
        const m = new Map();
        (topics || []).forEach(t => m.set(t.id, t));
        return m;
    }, [topics]);

    const availableSubjects = useMemo(() => {
        const set = new Set();
        (topics || []).forEach(t => {
            if (t.subjectName) set.add(t.subjectName);
        });
        return Array.from(set);
    }, [topics]);

    useEffect(() => {
        if (!isOpen) return;
        const sortedIds = sortMasterTopics(topics || [], 'default').map(t => t.id);
        const validIdSet = new Set(sortedIds);

        const hasAnyUncompleted = (topics || []).some(
            t => (t.stats?.total || 0) > (t.stats?.completed || 0)
        );

        if (editingPlaylist) {
            const existingOrder = [];
            const seenKeys = new Set();
            (editingPlaylist.items || []).forEach(it => {
                if (it.groupKey && validIdSet.has(it.groupKey) && !seenKeys.has(it.groupKey)) {
                    seenKeys.add(it.groupKey);
                    existingOrder.push(it.groupKey);
                }
            });
            const mergedOrder = [...existingOrder, ...sortedIds.filter(id => !seenKeys.has(id))];
            const hasCompletedItem = (editingPlaylist.items || []).some(
                it => !!(getLectureProgress(it.courseId, it.lectureId)?.completed)
            );
            setOrderedTopicIds(mergedOrder);
            setIncludedIds(seenKeys);
            setUncompletedOnly(hasCompletedItem ? false : hasAnyUncompleted);
            setPlaylistName(editingPlaylist.name || '');
            setGeneratedEntry(editingPlaylist);
            setGeneratedItems(Array.isArray(editingPlaylist.items) ? editingPlaylist.items : []);
            setSortMode('playlist_order');
        } else {
            setOrderedTopicIds(sortedIds);
            setIncludedIds(new Set(sortedIds));
            setUncompletedOnly(hasAnyUncompleted);
            setPlaylistName('');
            setGeneratedEntry(null);
            setGeneratedItems([]);
            setSortMode('default');
        }

        setSelectedSubjects([]);
        setMaxPerTopic('');
        setStep('configure');
        setExpandedGroups(new Set());
        setPreviewSelectedSubjects([]);
        setPreviewSortMode('default');

        setSavedPlaylistsCount(loadSavedMasterPlaylists().length);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, editingPlaylist?.id]);

    const handleSortModeChange = (nextMode) => {
        setSortMode(nextMode);
        const orderedSet = sortMasterTopics(topics || [], nextMode).map(t => t.id);
        setOrderedTopicIds(orderedSet);
    };

    const visibleTopicIds = useMemo(() => {
        if (selectedSubjects.length === 0) return orderedTopicIds;
        return orderedTopicIds.filter(id => {
            const t = topicMap.get(id);
            return t && selectedSubjects.includes(t.subjectName);
        });
    }, [orderedTopicIds, selectedSubjects, topicMap]);

    const orderedIncludedTopics = useMemo(() => {
        return visibleTopicIds
            .filter(id => includedIds.has(id))
            .map(id => topicMap.get(id))
            .filter(Boolean);
    }, [visibleTopicIds, includedIds, topicMap]);

    const livePreviewItems = useMemo(() => {
        const cap = parseInt(maxPerTopic, 10);
        return buildMasterPlaylistItems(orderedIncludedTopics, {
            uncompletedOnly,
            maxPerTopic: !isNaN(cap) && cap > 0 ? cap : null
        });
    }, [orderedIncludedTopics, uncompletedOnly, maxPerTopic]);

    const defaultPlaylistPlaceholder = useMemo(() => {
        return buildDefaultMasterPlaylistName(livePreviewItems, savedPlaylistsCount);
    }, [livePreviewItems, savedPlaylistsCount]);

    const previewStats = useMemo(() => {
        const items = step === 'preview' ? generatedItems : livePreviewItems;
        let remainingDuration = 0;
        let remainingCount = 0;
        items.forEach(item => {
            const prog = getLectureProgress(item.courseId, item.lectureId);
            if (!prog || !prog.completed) {
                remainingCount++;
                remainingDuration += item.duration || 0;
            }
        });
        return {
            count: items.length,
            remainingCount,
            remainingDuration
        };
    }, [step, generatedItems, livePreviewItems]);

    // Group generated items sequentially (only computed while preview step is open & active)
    const { groupedPreviewRaw, previewSubjects, groupedPreview } = useMemo(() => {
        if (!isOpen || step !== 'preview') {
            return { groupedPreviewRaw: [], previewSubjects: [], groupedPreview: [] };
        }
        const raw = [];
        generatedItems.forEach(item => {
            const prog = getLectureProgress(item.courseId, item.lectureId);
            const isDone = !!(prog && prog.completed);
            const itemRemainingDur = isDone ? 0 : (item.duration || 0);
            const subjectLabel = (
                item.subjectName
                || (typeof item.courseTitle === 'string' && item.courseTitle.includes(' — ')
                    ? item.courseTitle.split(' — ')[0]
                    : 'Subject')
            ).trim();
            const lastGroup = raw[raw.length - 1];
            if (lastGroup && lastGroup.groupKey === item.groupKey) {
                lastGroup.items.push({ ...item, isDone });
                lastGroup.remainingDuration += itemRemainingDur;
                if (!isDone) lastGroup.remainingCount += 1;
                else lastGroup.completedCount += 1;
            } else {
                raw.push({
                    instanceKey: `${item.groupKey}_${raw.length}`,
                    groupKey: item.groupKey,
                    subjectName: subjectLabel,
                    teacherName: item.facultyName,
                    topicName: item.topicName || item.courseTitle,
                    title: item.courseTitle,
                    _originalIndex: raw.length,
                    remainingDuration: itemRemainingDur,
                    remainingCount: isDone ? 0 : 1,
                    completedCount: isDone ? 1 : 0,
                    items: [{ ...item, isDone }]
                });
            }
        });

        const subjects = Array.from(new Set(raw.map(g => g.subjectName).filter(Boolean))).sort((a, b) => a.localeCompare(b));
        const filtered = raw
            .map(g => {
                const sourceStats = topicMap.get(g.groupKey)?.stats;
                const totalCount = sourceStats?.total ?? g.items.length;
                const completedCount = sourceStats?.completed ?? g.completedCount;
                const pct = sourceStats?.percentage ?? (totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0);
                return {
                    ...g,
                    stats: {
                        remainingDuration: g.remainingDuration,
                        completed: completedCount,
                        percentage: pct
                    }
                };
            })
            .filter(g => previewSelectedSubjects.length === 0 || previewSelectedSubjects.includes(g.subjectName));

        const sorted = previewSortMode === 'playlist_order'
            ? filtered
            : sortMasterTopics(filtered, previewSortMode);

        return { groupedPreviewRaw: raw, previewSubjects: subjects, groupedPreview: sorted };
    }, [isOpen, step, generatedItems, topicMap, previewSelectedSubjects, previewSortMode]);

    if (!isOpen) return null;

    const toggleInclude = (id) => {
        setIncludedIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const moveVisibleTopic = (visIndex, direction) => {
        const targetVis = visIndex + direction;
        if (targetVis < 0 || targetVis >= visibleTopicIds.length) return;
        const srcId = visibleTopicIds[visIndex];
        const tgtId = visibleTopicIds[targetVis];
        setOrderedTopicIds(prev => {
            const srcIdx = prev.indexOf(srcId);
            const tgtIdx = prev.indexOf(tgtId);
            if (srcIdx === -1 || tgtIdx === -1) return prev;
            const next = [...prev];
            next[srcIdx] = tgtId;
            next[tgtIdx] = srcId;
            return next;
        });
    };

    const handleDragStart = (e, id) => {
        setDraggedId(id);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', id);
    };

    const handleDragOver = (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
    };

    const handleDrop = (e, targetId) => {
        e.preventDefault();
        if (!draggedId || draggedId === targetId) return;
        setOrderedTopicIds(prev => {
            const srcIdx = prev.indexOf(draggedId);
            const tgtIdx = prev.indexOf(targetId);
            if (srcIdx === -1 || tgtIdx === -1) return prev;
            const next = [...prev];
            const [moved] = next.splice(srcIdx, 1);
            next.splice(tgtIdx, 0, moved);
            return next;
        });
        setDraggedId(null);
    };

    const persistPlaylistDraft = (itemsToSave) => {
        const targetId = generatedEntry?.id || editingPlaylist?.id;
        if (targetId) {
            const updated = updateMasterPlaylistEntry(targetId, {
                name: playlistName,
                items: itemsToSave
            });
            if (updated) return updated;
        }
        return createMasterPlaylistEntry({
            name: playlistName,
            items: itemsToSave
        });
    };

    const handleGeneratePlaylist = () => {
        if (livePreviewItems.length === 0) return;
        const wasEditing = !!(generatedEntry?.id || editingPlaylist?.id);
        const entry = persistPlaylistDraft(livePreviewItems);
        setGeneratedEntry(entry);
        setGeneratedItems(entry.items);
        setSavedPlaylistsCount(loadSavedMasterPlaylists().length);
        // All topics start minimized after playlist creation
        setExpandedGroups(new Set());
        setPreviewSelectedSubjects([]);
        setPreviewSortMode('default');
        setStep('preview');
        showToast(wasEditing ? `Playlist "${entry.name}" updated!` : `Playlist "${entry.name}" saved!`);
    };

    const handleStartNow = () => {
        let itemsToPlay = generatedItems;
        let activePlaylistId = generatedEntry?.id || editingPlaylist?.id || null;
        if (step === 'configure') {
            if (livePreviewItems.length === 0) return;
            const entry = persistPlaylistDraft(livePreviewItems);
            setGeneratedEntry(entry);
            setSavedPlaylistsCount(loadSavedMasterPlaylists().length);
            itemsToPlay = entry.items;
            activePlaylistId = entry.id;
        } else {
            if (!itemsToPlay || itemsToPlay.length === 0) return;
            if (activePlaylistId && playlistName.trim() && playlistName.trim() !== generatedEntry?.name) {
                updateMasterPlaylistEntry(activePlaylistId, {
                    name: playlistName,
                    items: itemsToPlay
                });
            } else {
                saveMasterPlaylist(itemsToPlay);
            }
        }

        if (onStartPlaylist) {
            onStartPlaylist({ items: itemsToPlay, playlistId: activePlaylistId });
        }
    };

    const handleRemoveGroupFromPreview = (groupKey) => {
        const nextItems = generatedItems.filter(it => it.groupKey !== groupKey);
        setGeneratedItems(nextItems);
        setIncludedIds(prev => {
            const next = new Set(prev);
            next.delete(groupKey);
            return next;
        });
        if (generatedEntry?.id) {
            const updated = updateMasterPlaylistEntry(generatedEntry.id, {
                name: playlistName || generatedEntry.name,
                items: nextItems
            });
            if (updated) setGeneratedEntry(updated);
        }
        showToast('Removed topic from playlist');
    };

    const handleResumeSaved = () => {
        const existing = loadMasterPlaylist();
        if (existing.length > 0 && onStartPlaylist) {
            onStartPlaylist({ items: existing, playlistId: null });
        }
    };

    const copyGeneratedPlaylistUrl = () => {
        if (!generatedEntry?.id) return;
        const url = getMasterPlaylistUrl(generatedEntry.id);
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url)
                .then(() => showToast('Playlist URL copied! You can bookmark it directly.'))
                .catch(() => showToast(url));
        } else {
            showToast(url);
        }
    };

    const toggleGroupExpanded = (groupInstanceKey) => {
        setExpandedGroups(prev => {
            const next = new Set(prev);
            if (next.has(groupInstanceKey)) next.delete(groupInstanceKey);
            else next.add(groupInstanceKey);
            return next;
        });
    };

    const existingActivePlaylist = loadMasterPlaylist();

    return createPortal(
        <div
            className="modal-overlay master-modal-overlay"
            onClick={(e) => {
                if (e.target === e.currentTarget && onClose) onClose();
            }}
        >
            <div
                className="modal-content master-playlist-modal"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div className="master-selector-header">
                    <div>
                        <h2 style={{ display: 'flex', alignItems: 'center', gap: '10px', margin: 0 }}>
                            <span className="master-header-icon playlist">
                                <i className="fas fa-list-ol"></i>
                            </span>
                            {step === 'configure'
                                ? ((editingPlaylist || generatedEntry) ? 'Edit Playlist Topics' : 'Make a Custom Playlist')
                                : (generatedEntry?.name || 'Your Custom Playlist')}
                        </h2>
                        <p className="master-selector-subtitle">
                            {step === 'configure'
                                ? ((editingPlaylist || generatedEntry)
                                    ? 'Add, remove, or reorder topics below, then save changes or start watching.'
                                    : 'Choose topics from your Master Subject (filtered subjects apply to the playlist).')
                                : 'All topics start minimized — click any topic to expand, remove topics, or start watching.'}
                        </p>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        {onViewAllPlaylists && (
                            <button
                                type="button"
                                className="master-btn-outline"
                                onClick={onViewAllPlaylists}
                                title="View all saved playlists"
                            >
                                <i className="fas fa-list-ul"></i> View All Playlists ({savedPlaylistsCount})
                            </button>
                        )}
                        {step === 'configure' && existingActivePlaylist.length > 0 && (
                            <button
                                type="button"
                                className="master-btn-secondary"
                                onClick={handleResumeSaved}
                                title="Resume last active Master Subject playlist"
                            >
                                <i className="fas fa-play"></i> Resume ({existingActivePlaylist.length})
                            </button>
                        )}
                        <button
                            type="button"
                            className="close-modal-btn"
                            onClick={onClose}
                            title="Close"
                            style={{ position: 'static' }}
                        >
                            &times;
                        </button>
                    </div>
                </div>

                {step === 'configure' ? (
                    <div className="master-playlist-body">
                        {/* Playlist Name Input */}
                        <div className="master-playlist-name-bar">
                            <label htmlFor="master-playlist-name-input">
                                <i className="fas fa-tag"></i> Playlist Name
                            </label>
                            <input
                                id="master-playlist-name-input"
                                type="text"
                                placeholder={defaultPlaylistPlaceholder}
                                value={playlistName}
                                onChange={(e) => setPlaylistName(e.target.value)}
                            />
                        </div>

                        {/* Filter & Allocation Bar */}
                        <div className="master-playlist-controls-bar">
                            <div className="master-segmented-toggle">
                                <button
                                    type="button"
                                    className={uncompletedOnly ? 'active' : ''}
                                    onClick={() => setUncompletedOnly(true)}
                                >
                                    <i className="fas fa-bolt"></i> Uncompleted Only
                                </button>
                                <button
                                    type="button"
                                    className={!uncompletedOnly ? 'active' : ''}
                                    onClick={() => setUncompletedOnly(false)}
                                >
                                    <i className="fas fa-film"></i> All Videos
                                </button>
                            </div>

                            <div className="master-cap-input">
                                <label htmlFor="master-max-per-topic">Max lectures / topic:</label>
                                <input
                                    id="master-max-per-topic"
                                    type="number"
                                    min="1"
                                    placeholder="All"
                                    value={maxPerTopic}
                                    onChange={(e) => setMaxPerTopic(e.target.value)}
                                />
                            </div>

                            <div style={{ marginLeft: 'auto', display: 'flex', gap: '8px' }}>
                                <button
                                    type="button"
                                    className="master-text-btn"
                                    onClick={() => {
                                        const allVisibleSelected = visibleTopicIds.length > 0 && visibleTopicIds.every(id => includedIds.has(id));
                                        setIncludedIds(prev => {
                                            const next = new Set(prev);
                                            if (allVisibleSelected) {
                                                visibleTopicIds.forEach(id => next.delete(id));
                                            } else {
                                                visibleTopicIds.forEach(id => next.add(id));
                                            }
                                            return next;
                                        });
                                    }}
                                >
                                    {visibleTopicIds.length > 0 && visibleTopicIds.every(id => includedIds.has(id)) ? 'Deselect All' : 'Select All'}
                                </button>
                            </div>
                        </div>

                        {topics.length > 0 && (
                            <SubjectFilterChips
                                subjects={availableSubjects}
                                selectedSubjects={selectedSubjects}
                                onToggleSubject={(sub) => setSelectedSubjects(prev => toggleSubjectFilter(prev, sub))}
                                onClearAll={() => setSelectedSubjects([])}
                                sortMode={sortMode}
                                onSortChange={handleSortModeChange}
                                compact
                            />
                        )}

                        {/* Draggable & Orderable Topic List */}
                        <div className="master-playlist-topic-list">
                            {orderedTopicIds.length === 0 ? (
                                <div className="master-empty-panel compact">
                                    <i className="fas fa-folder-open"></i>
                                    <h3>No Topics in Master Subject</h3>
                                    <p>Add topics to your Master Subject first to build a playlist.</p>
                                </div>
                            ) : visibleTopicIds.length === 0 ? (
                                <div className="master-empty-panel compact">
                                    <i className="fas fa-filter"></i>
                                    <h3>No Topics Match Selected Subjects</h3>
                                    <p>Select different subjects or click &ldquo;All&rdquo; to show all topics.</p>
                                </div>
                            ) : (
                                visibleTopicIds.map((id, visIdx) => {
                                    const topic = topicMap.get(id);
                                    if (!topic) return null;
                                    const isChecked = includedIds.has(id);
                                    const totalVids = topic.stats?.total || 0;
                                    const uncompletedVids = Math.max(0, totalVids - (topic.stats?.completed || 0));
                                    const matchingVids = uncompletedOnly ? uncompletedVids : totalVids;
                                    const remainingDur = topic.stats?.remainingDuration || 0;

                                    return (
                                        <div
                                            key={id}
                                            className={`master-playlist-topic-row ${isChecked ? 'included' : 'excluded'} ${draggedId === id ? 'dragging' : ''}`}
                                            draggable
                                            onDragStart={(e) => handleDragStart(e, id)}
                                            onDragOver={handleDragOver}
                                            onDrop={(e) => handleDrop(e, id)}
                                            onDragEnd={() => setDraggedId(null)}
                                        >
                                            <span className="master-drag-grip" title="Drag to reorder">
                                                <i className="fas fa-grip-vertical"></i>
                                            </span>
                                            <label className="master-playlist-check-wrap">
                                                <input
                                                    type="checkbox"
                                                    checked={isChecked}
                                                    onChange={() => toggleInclude(id)}
                                                />
                                                <span className="master-custom-checkbox">
                                                    <i className="fas fa-check"></i>
                                                </span>
                                            </label>
                                            <div className="master-playlist-topic-info" onClick={() => toggleInclude(id)}>
                                                <div className="master-playlist-topic-title">
                                                    <span className="master-order-num">#{visIdx + 1}</span>
                                                    <span>{topic.topicName}</span>
                                                </div>
                                                <div className="master-playlist-topic-sub">
                                                    <span className="master-subject-chip">{topic.subjectName}</span>
                                                    <span><i className="fas fa-chalkboard-teacher"></i> {topic.teacherName}</span>
                                                    <span>&bull;</span>
                                                    <span>{matchingVids} video{matchingVids === 1 ? '' : 's'}</span>
                                                    <span>&bull;</span>
                                                    <span><i className="far fa-clock"></i> {formatDuration(remainingDur)} left</span>
                                                </div>
                                            </div>
                                            <div className="master-reorder-btns">
                                                <button
                                                    type="button"
                                                    disabled={visIdx === 0}
                                                    onClick={() => moveVisibleTopic(visIdx, -1)}
                                                    title="Move Up"
                                                >
                                                    <i className="fas fa-chevron-up"></i>
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={visIdx === visibleTopicIds.length - 1}
                                                    onClick={() => moveVisibleTopic(visIdx, 1)}
                                                    title="Move Down"
                                                >
                                                    <i className="fas fa-chevron-down"></i>
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>
                ) : (
                    /* Step 2: Generated Playlist Preview (All topics minimized by default) */
                    <div className="master-playlist-body">
                        <div className="master-preview-toolbar">
                            <span className="master-preview-hint">
                                <i className="fas fa-compress-alt"></i> Topics start minimized. Click any topic below to expand its videos.
                            </span>
                            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                                {generatedEntry?.id && (
                                    <button
                                        type="button"
                                        className="master-url-pill"
                                        onClick={copyGeneratedPlaylistUrl}
                                        title={`Click to copy bookmarkable URL: ${getMasterPlaylistUrl(generatedEntry.id)}`}
                                    >
                                        <i className="fas fa-link"></i>
                                        <span>{getMasterPlaylistHash(generatedEntry.id)}</span>
                                        <i className="fas fa-copy"></i>
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className="master-text-btn"
                                    onClick={() => {
                                        if (expandedGroups.size === groupedPreview.length) {
                                            setExpandedGroups(new Set());
                                        } else {
                                            setExpandedGroups(new Set(groupedPreview.map(g => g.instanceKey)));
                                        }
                                    }}
                                >
                                    {expandedGroups.size === groupedPreview.length ? 'Minimize All' : 'Expand All'}
                                </button>
                            </div>
                        </div>

                        {groupedPreviewRaw.length > 0 && (
                            <SubjectFilterChips
                                subjects={previewSubjects}
                                selectedSubjects={previewSelectedSubjects}
                                onToggleSubject={(sub) => setPreviewSelectedSubjects(prev => toggleSubjectFilter(prev, sub))}
                                onClearAll={() => setPreviewSelectedSubjects([])}
                                sortMode={previewSortMode}
                                onSortChange={setPreviewSortMode}
                                sortOptions={MASTER_PLAYLIST_SORT_OPTIONS}
                                compact
                            />
                        )}

                        <div className="master-playlist-preview-list">
                            {groupedPreview.map((group, gIdx) => {
                                const isExpanded = expandedGroups.has(group.instanceKey);
                                return (
                                    <div key={group.instanceKey} className={`master-preview-group ${isExpanded ? 'expanded' : 'collapsed'}`}>
                                        <div
                                            role="button"
                                            tabIndex={0}
                                            className="master-preview-group-header clickable"
                                            onClick={() => toggleGroupExpanded(group.instanceKey)}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter' || e.key === ' ') {
                                                    e.preventDefault();
                                                    toggleGroupExpanded(group.instanceKey);
                                                }
                                            }}
                                        >
                                            <div className="master-preview-group-left">
                                                <i className={`fas fa-chevron-${isExpanded ? 'down' : 'right'} master-preview-chevron`}></i>
                                                <span className="master-order-num">{gIdx + 1}</span>
                                                <strong>{group.title}</strong>
                                                <span className="master-preview-teacher">&bull; {group.teacherName}</span>
                                            </div>
                                            <div className="master-preview-group-right">
                                                <span className="master-count-pill">
                                                    {group.remainingCount}/{group.items.length} left
                                                </span>
                                                <span className="master-preview-dur">
                                                    {formatDuration(group.remainingDuration)} left
                                                </span>
                                                <button
                                                    type="button"
                                                    className="master-preview-remove-btn"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleRemoveGroupFromPreview(group.groupKey);
                                                    }}
                                                    title={`Remove ${group.title} from playlist`}
                                                >
                                                    <i className="fas fa-times"></i>
                                                </button>
                                            </div>
                                        </div>
                                        {isExpanded && (
                                            <div className="master-preview-items">
                                                {group.items.map((item, vIdx) => (
                                                    <div key={`${item.courseId}_${item.lectureId}_${vIdx}`} className="master-preview-video">
                                                        <span className="master-preview-idx">{vIdx + 1}.</span>
                                                        <span className="master-preview-name">{item.title}</span>
                                                        <span className="master-preview-dur">{formatDuration(item.duration || 0)}</span>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* Footer */}
                <div className="master-selector-footer">
                    <div className="master-selection-summary">
                        <span className="master-summary-pill">
                            <i className="fas fa-play-circle"></i>
                            <strong>{previewStats.remainingCount}</strong>/{previewStats.count} video{previewStats.count === 1 ? '' : 's'} left &bull; {formatDuration(previewStats.remainingDuration)} left
                        </span>
                        {step === 'configure' && includedIds.size > 0 && previewStats.count === 0 && uncompletedOnly && (
                            <span className="master-warn-hint">
                                Selected topics have 0 uncompleted videos. Switch to &ldquo;All Videos&rdquo; to include watched lectures.
                            </span>
                        )}
                    </div>
                    <div className="master-footer-buttons">
                        {step === 'configure' ? (
                            <>
                                <button type="button" className="master-btn-secondary" onClick={onClose}>
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    className="master-btn-outline"
                                    disabled={livePreviewItems.length === 0}
                                    onClick={handleGeneratePlaylist}
                                >
                                    <i className="fas fa-magic"></i> {(editingPlaylist || generatedEntry) ? 'Save & Preview' : 'Generate Playlist'}
                                </button>
                                <button
                                    type="button"
                                    className="primary-btn"
                                    disabled={livePreviewItems.length === 0}
                                    onClick={handleStartNow}
                                >
                                    <i className="fas fa-play"></i> {(editingPlaylist || generatedEntry) ? 'Save & Start Playlist' : 'Start Playlist'}
                                </button>
                            </>
                        ) : (
                            <>
                                <button
                                    type="button"
                                    className="master-btn-secondary"
                                    onClick={() => setStep('configure')}
                                >
                                    <i className="fas fa-sliders-h"></i> Add / Remove Topics
                                </button>
                                {onViewAllPlaylists && (
                                    <button
                                        type="button"
                                        className="master-btn-outline"
                                        onClick={onViewAllPlaylists}
                                    >
                                        <i className="fas fa-list-ul"></i> View All Playlists
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className="primary-btn"
                                    disabled={generatedItems.length === 0}
                                    onClick={handleStartNow}
                                >
                                    <i className="fas fa-play"></i> Start Playlist
                                </button>
                            </>
                        )}
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
}
