import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { formatDuration } from '../../services/utils.js';
import {
    buildMasterPlaylistItems,
    loadMasterPlaylist,
    saveMasterPlaylist
} from '../../services/masterSubjectService.js';

export default function MakePlaylistModal({
    isOpen,
    topics = [],
    onStartPlaylist,
    onClose
}) {
    const [orderedTopicIds, setOrderedTopicIds] = useState([]);
    const [includedIds, setIncludedIds] = useState(new Set());
    const [uncompletedOnly, setUncompletedOnly] = useState(true);
    const [maxPerTopic, setMaxPerTopic] = useState('');
    const [step, setStep] = useState('configure'); // 'configure' | 'preview'
    const [generatedItems, setGeneratedItems] = useState([]);
    const [draggedId, setDraggedId] = useState(null);
    const [existingSavedCount, setExistingSavedCount] = useState(0);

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
        setStep('configure');
        setGeneratedItems([]);

        const existing = loadMasterPlaylist();
        setExistingSavedCount(existing.length);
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
        saveMasterPlaylist(livePreviewItems);
        setGeneratedItems(livePreviewItems);
        setExistingSavedCount(livePreviewItems.length);
        setStep('preview');
    };

    const handleStartNow = () => {
        const playlist = step === 'preview' ? generatedItems : livePreviewItems;
        if (!playlist || playlist.length === 0) return;
        saveMasterPlaylist(playlist);
        if (onStartPlaylist) {
            onStartPlaylist(playlist);
        }
    };

    const handleResumeSaved = () => {
        const existing = loadMasterPlaylist();
        if (existing.length > 0 && onStartPlaylist) {
            onStartPlaylist(existing);
        }
    };

    // Group generated items sequentially for clean preview display
    const groupedPreview = [];
    generatedItems.forEach(item => {
        const lastGroup = groupedPreview[groupedPreview.length - 1];
        if (lastGroup && lastGroup.groupKey === item.groupKey) {
            lastGroup.items.push(item);
        } else {
            groupedPreview.push({
                groupKey: item.groupKey,
                title: item.courseTitle,
                teacherName: item.facultyName,
                items: [item]
            });
        }
    });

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
                            {step === 'configure' ? 'Make a Custom Playlist' : 'Your Custom Playlist'}
                        </h2>
                        <p className="master-selector-subtitle">
                            {step === 'configure'
                                ? 'Choose topics from your Master Subject and arrange their playback order.'
                                : 'Videos will play sequentially across subjects and teachers just like Goals.'}
                        </p>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        {step === 'configure' && existingSavedCount > 0 && (
                            <button
                                type="button"
                                className="master-btn-outline"
                                onClick={handleResumeSaved}
                                title="Resume previously generated Master Subject playlist"
                            >
                                <i className="fas fa-play"></i> Resume Saved ({existingSavedCount})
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
                    /* Step 2: Generated Playlist Preview */
                    <div className="master-playlist-body">
                        <div className="master-playlist-preview-list">
                            {groupedPreview.map((group, gIdx) => (
                                <div key={`${group.groupKey}_${gIdx}`} className="master-preview-group">
                                    <div className="master-preview-group-header">
                                        <div>
                                            <span className="master-order-num">{gIdx + 1}</span>
                                            <strong>{group.title}</strong>
                                            <span className="master-preview-teacher"> &bull; {group.teacherName}</span>
                                        </div>
                                        <span className="master-count-pill">
                                            {group.items.length} video{group.items.length === 1 ? '' : 's'}
                                        </span>
                                    </div>
                                    <div className="master-preview-items">
                                        {group.items.map((item, vIdx) => (
                                            <div key={`${item.courseId}_${item.lectureId}_${vIdx}`} className="master-preview-video">
                                                <span className="master-preview-idx">{vIdx + 1}.</span>
                                                <span className="master-preview-name">{item.title}</span>
                                                <span className="master-preview-dur">{formatDuration(item.duration || 0)}</span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            ))}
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
