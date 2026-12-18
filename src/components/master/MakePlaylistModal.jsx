import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { formatDuration, showToast } from '../../services/utils.js';
import {
    buildMasterPlaylistItems,
    buildDefaultMasterPlaylistName,
    createMasterPlaylistEntry,
    loadMasterPlaylist,
    loadSavedMasterPlaylists,
    saveMasterPlaylist
} from '../../services/masterSubjectService.js';

export default function MakePlaylistModal({
    isOpen,
    topics = [],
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

    const topicMap = useMemo(() => {
        const m = new Map();
        (topics || []).forEach(t => m.set(t.id, t));
        return m;
    }, [topics]);

    useEffect(() => {
        if (!isOpen) return;
        const ids = (topics || []).map(t => t.id);
        setOrderedTopicIds(ids);
        setIncludedIds(new Set(ids));

        // Smart default: use Uncompleted Only if any topic has uncompleted videos, otherwise All Videos
        const hasAnyUncompleted = (topics || []).some(
            t => (t.stats?.total || 0) > (t.stats?.completed || 0)
        );
        setUncompletedOnly(hasAnyUncompleted);
        setMaxPerTopic('');
        setPlaylistName('');
        setStep('configure');
        setGeneratedItems([]);
        setGeneratedEntry(null);
        setExpandedGroups(new Set());

        setSavedPlaylistsCount(loadSavedMasterPlaylists().length);
    }, [isOpen, topics]);

    const orderedIncludedTopics = useMemo(() => {
        return orderedTopicIds
            .filter(id => includedIds.has(id))
            .map(id => topicMap.get(id))
            .filter(Boolean);
    }, [orderedTopicIds, includedIds, topicMap]);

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
        const totalDuration = items.reduce((sum, item) => sum + (item.duration || 0), 0);
        return {
            count: items.length,
            totalDuration
        };
    }, [step, generatedItems, livePreviewItems]);

    if (!isOpen) return null;

    const toggleInclude = (id) => {
        setIncludedIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const moveTopic = (index, direction) => {
        const target = index + direction;
        if (target < 0 || target >= orderedTopicIds.length) return;
        setOrderedTopicIds(prev => {
            const next = [...prev];
            const [item] = next.splice(index, 1);
            next.splice(target, 0, item);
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

    const handleGeneratePlaylist = () => {
        if (livePreviewItems.length === 0) return;
        const entry = createMasterPlaylistEntry({
            name: playlistName,
            items: livePreviewItems
        });
        setGeneratedEntry(entry);
        setGeneratedItems(entry.items);
        setSavedPlaylistsCount(loadSavedMasterPlaylists().length);
        // All topics start minimized after playlist creation
        setExpandedGroups(new Set());
        setStep('preview');
        showToast(`Playlist "${entry.name}" saved!`);
    };

    const handleStartNow = () => {
        let itemsToPlay = generatedItems;
        if (step === 'configure') {
            if (livePreviewItems.length === 0) return;
            const entry = createMasterPlaylistEntry({
                name: playlistName,
                items: livePreviewItems
            });
            setGeneratedEntry(entry);
            setSavedPlaylistsCount(loadSavedMasterPlaylists().length);
            itemsToPlay = entry.items;
        } else {
            if (!itemsToPlay || itemsToPlay.length === 0) return;
            saveMasterPlaylist(itemsToPlay);
        }

        if (onStartPlaylist) {
            onStartPlaylist(itemsToPlay);
        }
    };

    const handleResumeSaved = () => {
        const existing = loadMasterPlaylist();
        if (existing.length > 0 && onStartPlaylist) {
            onStartPlaylist(existing);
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

    // Group generated items sequentially for clean preview display
    const groupedPreview = [];
    generatedItems.forEach(item => {
        const lastGroup = groupedPreview[groupedPreview.length - 1];
        if (lastGroup && lastGroup.groupKey === item.groupKey) {
            lastGroup.items.push(item);
            lastGroup.totalDuration += item.duration || 0;
        } else {
            groupedPreview.push({
                instanceKey: `${item.groupKey}_${groupedPreview.length}`,
                groupKey: item.groupKey,
                title: item.courseTitle,
                teacherName: item.facultyName,
                totalDuration: item.duration || 0,
                items: [item]
            });
        }
    });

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
                                ? 'Make a Custom Playlist'
                                : (generatedEntry?.name || 'Your Custom Playlist')}
                        </h2>
                        <p className="master-selector-subtitle">
                            {step === 'configure'
                                ? 'Choose topics from your Master Subject and arrange their playback order.'
                                : 'All topics start minimized — click any topic to expand its videos, or start watching.'}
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
                                        if (includedIds.size === orderedTopicIds.length) {
                                            setIncludedIds(new Set());
                                        } else {
                                            setIncludedIds(new Set(orderedTopicIds));
                                        }
                                    }}
                                >
                                    {includedIds.size === orderedTopicIds.length ? 'Deselect All' : 'Select All'}
                                </button>
                            </div>
                        </div>

                        {/* Draggable & Orderable Topic List */}
                        <div className="master-playlist-topic-list">
                            {orderedTopicIds.length === 0 ? (
                                <div className="master-empty-panel compact">
                                    <i className="fas fa-folder-open"></i>
                                    <h3>No Topics in Master Subject</h3>
                                    <p>Add topics to your Master Subject first to build a playlist.</p>
                                </div>
                            ) : (
                                orderedTopicIds.map((id, idx) => {
                                    const topic = topicMap.get(id);
                                    if (!topic) return null;
                                    const isChecked = includedIds.has(id);
                                    const totalVids = topic.stats?.total || 0;
                                    const uncompletedVids = Math.max(0, totalVids - (topic.stats?.completed || 0));
                                    const matchingVids = uncompletedOnly ? uncompletedVids : totalVids;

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
                                                    <span className="master-order-num">#{idx + 1}</span>
                                                    <span>{topic.topicName}</span>
                                                </div>
                                                <div className="master-playlist-topic-sub">
                                                    <span className="master-subject-chip">{topic.subjectName}</span>
                                                    <span><i className="fas fa-chalkboard-teacher"></i> {topic.teacherName}</span>
                                                    <span>&bull;</span>
                                                    <span>{matchingVids} video{matchingVids === 1 ? '' : 's'}</span>
                                                </div>
                                            </div>
                                            <div className="master-reorder-btns">
                                                <button
                                                    type="button"
                                                    disabled={idx === 0}
                                                    onClick={() => moveTopic(idx, -1)}
                                                    title="Move Up"
                                                >
                                                    <i className="fas fa-chevron-up"></i>
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={idx === orderedTopicIds.length - 1}
                                                    onClick={() => moveTopic(idx, 1)}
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
                            <div style={{ display: 'flex', gap: '8px' }}>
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

                        <div className="master-playlist-preview-list">
                            {groupedPreview.map((group, gIdx) => {
                                const isExpanded = expandedGroups.has(group.instanceKey);
                                return (
                                    <div key={group.instanceKey} className={`master-preview-group ${isExpanded ? 'expanded' : 'collapsed'}`}>
                                        <button
                                            type="button"
                                            className="master-preview-group-header clickable"
                                            onClick={() => toggleGroupExpanded(group.instanceKey)}
                                        >
                                            <div className="master-preview-group-left">
                                                <i className={`fas fa-chevron-${isExpanded ? 'down' : 'right'} master-preview-chevron`}></i>
                                                <span className="master-order-num">{gIdx + 1}</span>
                                                <strong>{group.title}</strong>
                                                <span className="master-preview-teacher">&bull; {group.teacherName}</span>
                                            </div>
                                            <div className="master-preview-group-right">
                                                <span className="master-count-pill">
                                                    {group.items.length} video{group.items.length === 1 ? '' : 's'}
                                                </span>
                                                <span className="master-preview-dur">
                                                    {formatDuration(group.totalDuration)}
                                                </span>
                                            </div>
                                        </button>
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
                            <strong>{previewStats.count}</strong> lecture{previewStats.count === 1 ? '' : 's'} &bull; {formatDuration(previewStats.totalDuration)} total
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
                                    <i className="fas fa-magic"></i> Generate Playlist
                                </button>
                                <button
                                    type="button"
                                    className="primary-btn"
                                    disabled={livePreviewItems.length === 0}
                                    onClick={handleStartNow}
                                >
                                    <i className="fas fa-play"></i> Start Playlist
                                </button>
                            </>
                        ) : (
                            <>
                                <button
                                    type="button"
                                    className="master-btn-secondary"
                                    onClick={() => setStep('configure')}
                                >
                                    <i className="fas fa-arrow-left"></i> Edit Order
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
