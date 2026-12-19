import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { showToast } from '../../services/utils.js';
import {
    MIND_MATRIX_BUCKETS,
    MIND_MATRIX_STORAGE_KEY,
    MIND_MATRIX_UPDATED_EVENT,
    loadMindMatrixState,
    saveMindMatrixState,
    generateCustomTopicId,
    resolveMindMatrixItems,
    computeMindMatrixStats,
    computeSpeedBreakdown,
    formatHoursMinutes,
    formatCompactDuration,
    computeCountdown,
    isoToLocalInputValue,
    sanitizeResourceUrl
} from '../../services/mindMatrixService.js';
import {
    extractYouTubeVideoId,
    fetchYouTubeDurations,
    fetchYouTubeVideoMeta
} from '../../utils/youtubeUtils.js';
import './MindMatrixWorkspace.css';

const SUBJECT_ACCENT_COLORS = [
    '#10b981', // emerald
    '#3b82f6', // blue
    '#a855f7', // purple
    '#f59e0b', // amber
    '#06b6d4', // cyan
    '#ec4899', // pink
    '#84cc16', // lime
    '#f97316'  // orange
];

function getSubjectColor(subjectName = '') {
    let hash = 0;
    const str = String(subjectName).toLowerCase();
    for (let i = 0; i < str.length; i++) {
        hash = ((hash << 5) - hash) + str.charCodeAt(i);
        hash |= 0;
    }
    return SUBJECT_ACCENT_COLORS[Math.abs(hash) % SUBJECT_ACCENT_COLORS.length];
}

export default function MindMatrixWorkspace({ catalog = [], courses = [], progressTick = 0 }) {
    const [matrixState, setMatrixState] = useState(() => loadMindMatrixState());
    const [activeCourseId, setActiveCourseId] = useState(null);
    const [activeTeacherByCourse, setActiveTeacherByCourse] = useState({});
    const [subjectSearch, setSubjectSearch] = useState('');
    const [topicSearch, setTopicSearch] = useState('');
    const [workspaceFilterSubject, setWorkspaceFilterSubject] = useState('');

    // Drag-and-drop state
    const [draggingId, setDraggingId] = useState(null);
    const [dragOverBucket, setDragOverBucket] = useState(null);
    const didDragRef = useRef(false);

    // Popups
    const [selectedCardId, setSelectedCardId] = useState(null);
    const [isCustomModalOpen, setIsCustomModalOpen] = useState(false);
    const [editingCustomItem, setEditingCustomItem] = useState(null);
    const [customForm, setCustomForm] = useState({
        topicName: '',
        subjectName: '',
        teacherName: '',
        url: '',
        estimatedHours: ''
    });

    // Deadline countdown popover + live clock
    const [isDeadlineOpen, setIsDeadlineOpen] = useState(false);
    const [deadlineInput, setDeadlineInput] = useState('');
    const [nowMs, setNowMs] = useState(() => Date.now());
    const deadlineWidgetRef = useRef(null);

    // Collapsible left picker panels (Subjects + Topics)
    const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => {
        try {
            return localStorage.getItem('courseflix_mind_matrix_sidebar_collapsed') === 'true';
        } catch {
            return false;
        }
    });

    const toggleSidebarCollapsed = useCallback(() => {
        setIsSidebarCollapsed(prev => {
            const next = !prev;
            try {
                localStorage.setItem('courseflix_mind_matrix_sidebar_collapsed', String(next));
            } catch {}
            return next;
        });
    }, []);

    // Sync state from external updates / storage events
    useEffect(() => {
        const handleUpdate = () => setMatrixState(loadMindMatrixState());
        const handleStorage = (e) => {
            if (e.key === MIND_MATRIX_STORAGE_KEY) {
                setMatrixState(loadMindMatrixState());
            }
        };
        window.addEventListener(MIND_MATRIX_UPDATED_EVENT, handleUpdate);
        window.addEventListener('storage', handleStorage);
        return () => {
            window.removeEventListener(MIND_MATRIX_UPDATED_EVENT, handleUpdate);
            window.removeEventListener('storage', handleStorage);
        };
    }, []);

    // Live countdown ticker (updates every second when deadline is set & visible)
    useEffect(() => {
        if (!matrixState.deadlineIso) return;
        const interval = setInterval(() => {
            setNowMs(Date.now());
        }, 1000);
        return () => clearInterval(interval);
    }, [matrixState.deadlineIso]);

    // Close deadline popover on outside click
    useEffect(() => {
        if (!isDeadlineOpen) return;
        const onDocClick = (e) => {
            if (deadlineWidgetRef.current && !deadlineWidgetRef.current.contains(e.target)) {
                setIsDeadlineOpen(false);
            }
        };
        document.addEventListener('mousedown', onDocClick);
        return () => document.removeEventListener('mousedown', onDocClick);
    }, [isDeadlineOpen]);

    // Default to first subject once catalog is loaded
    useEffect(() => {
        if (catalog.length === 0) return;
        setActiveCourseId(prev => {
            if (prev && catalog.some(s => String(s.courseId) === String(prev))) return prev;
            return catalog[0].courseId;
        });
    }, [catalog]);

    const persistState = useCallback((updater) => {
        setMatrixState(prev => {
            const next = typeof updater === 'function' ? updater(prev) : updater;
            return saveMindMatrixState(next);
        });
    }, []);

    // Hydrate items dynamically against live course data & video completion progress
    const resolvedItems = useMemo(() => {
        return resolveMindMatrixItems(matrixState.items, courses);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [matrixState.items, courses, progressTick]);

    const stats = useMemo(() => computeMindMatrixStats(resolvedItems), [resolvedItems]);
    const countdown = useMemo(() => computeCountdown(matrixState.deadlineIso, nowMs), [matrixState.deadlineIso, nowMs]);

    const addedItemMap = useMemo(() => {
        const map = new Map();
        resolvedItems.forEach(item => map.set(item.id, item));
        return map;
    }, [resolvedItems]);

    // Subject & Teacher selection
    const activeSubject = useMemo(() => {
        if (!catalog.length) return null;
        return catalog.find(s => String(s.courseId) === String(activeCourseId)) || catalog[0];
    }, [catalog, activeCourseId]);

    const activeTeacherKey = useMemo(() => {
        if (!activeSubject || !activeSubject.teachers.length) return null;
        const stored = activeTeacherByCourse[String(activeSubject.courseId)];
        if (stored && activeSubject.teachers.some(t => t.teacherKey === stored)) return stored;
        return activeSubject.teachers[0].teacherKey;
    }, [activeSubject, activeTeacherByCourse]);

    const activeTeacher = useMemo(() => {
        if (!activeSubject || !activeTeacherKey) return null;
        return activeSubject.teachers.find(t => t.teacherKey === activeTeacherKey) || null;
    }, [activeSubject, activeTeacherKey]);

    const filteredSubjects = useMemo(() => {
        const q = subjectSearch.trim().toLowerCase();
        if (!q) return catalog;
        return catalog.filter(s => s.subjectName.toLowerCase().includes(q));
    }, [catalog, subjectSearch]);

    const filteredPickerTopics = useMemo(() => {
        if (!activeTeacher) return [];
        const q = topicSearch.trim().toLowerCase();
        if (!q) return activeTeacher.topics;
        return activeTeacher.topics.filter(t => t.topicName.toLowerCase().includes(q));
    }, [activeTeacher, topicSearch]);

    const selectedCountByCourse = useMemo(() => {
        const map = new Map();
        resolvedItems.forEach(item => {
            if (item.courseId !== null && item.courseId !== undefined) {
                const k = String(item.courseId);
                map.set(k, (map.get(k) || 0) + 1);
            }
        });
        return map;
    }, [resolvedItems]);

    const selectedCountByTeacher = useMemo(() => {
        const map = new Map();
        if (!activeSubject) return map;
        activeSubject.teachers.forEach(t => {
            let count = 0;
            t.topics.forEach(topic => {
                if (addedItemMap.has(topic.id)) count++;
            });
            map.set(t.teacherKey, count);
        });
        return map;
    }, [activeSubject, addedItemMap]);

    // Bucketed workspace items
    const workspaceSubjects = useMemo(() => {
        const set = new Set();
        resolvedItems.forEach(item => {
            if (item.subjectName) set.add(item.subjectName);
        });
        return Array.from(set).sort((a, b) => a.localeCompare(b));
    }, [resolvedItems]);

    const matchesFilter = useCallback((item) => {
        if (!workspaceFilterSubject) return true;
        return item.subjectName === workspaceFilterSubject;
    }, [workspaceFilterSubject]);

    const activeItems = useMemo(
        () => resolvedItems.filter(i => i.bucket === MIND_MATRIX_BUCKETS.ACTIVE && matchesFilter(i)),
        [resolvedItems, matchesFilter]
    );
    const completedItems = useMemo(
        () => resolvedItems.filter(i => i.bucket === MIND_MATRIX_BUCKETS.COMPLETED && matchesFilter(i)),
        [resolvedItems, matchesFilter]
    );
    const lowPriorityItems = useMemo(
        () => resolvedItems.filter(i => i.bucket === MIND_MATRIX_BUCKETS.LOW_PRIORITY && matchesFilter(i)),
        [resolvedItems, matchesFilter]
    );

    const selectedCard = useMemo(
        () => (selectedCardId ? resolvedItems.find(i => i.id === selectedCardId) || null : null),
        [selectedCardId, resolvedItems]
    );

    const selectedSpeedRows = useMemo(() => {
        if (!selectedCard || !selectedCard.hasDuration) return [];
        return computeSpeedBreakdown(selectedCard.remainingSeconds);
    }, [selectedCard]);

    // Toggle adding/removing a CourseFlex topic from Mind Matrix
    const handleToggleCourseTopic = (topic) => {
        if (!topic) return;
        const alreadyAdded = addedItemMap.has(topic.id);
        if (alreadyAdded) {
            persistState(prev => ({
                ...prev,
                items: prev.items.filter(i => i.id !== topic.id)
            }));
            if (selectedCardId === topic.id) setSelectedCardId(null);
            showToast(`Removed "${topic.topicName}" from Mind Matrix`);
        } else {
            persistState(prev => ({
                ...prev,
                items: [
                    ...prev.items,
                    {
                        id: topic.id,
                        type: 'course',
                        courseId: topic.courseId,
                        topicPath: topic.topicPath || '',
                        subjectName: topic.subjectName || '',
                        teacherName: topic.teacherName || '',
                        topicName: topic.topicName || '',
                        bucket: MIND_MATRIX_BUCKETS.ACTIVE,
                        addedAt: Date.now(),
                        completedAt: null,
                        order: prev.items.length
                    }
                ]
            }));
            showToast(`Added "${topic.topicName}" to Mind Matrix`);
        }
    };

    // Move topic between Active / Completed Checklist / Low Priority
    // IMPORTANT: Strictly Mind Matrix status only — never modifies video playback completion!
    const handleMoveToBucket = useCallback((itemId, targetBucket) => {
        persistState(prev => {
            const target = prev.items.find(i => i.id === itemId);
            if (!target || target.bucket === targetBucket) return prev;
            const nextItems = prev.items.map(i => {
                if (i.id !== itemId) return i;
                return {
                    ...i,
                    bucket: targetBucket,
                    completedAt: targetBucket === MIND_MATRIX_BUCKETS.COMPLETED ? Date.now() : null
                };
            });
            return { ...prev, items: nextItems };
        });

        const item = addedItemMap.get(itemId);
        if (item && item.bucket !== targetBucket) {
            if (targetBucket === MIND_MATRIX_BUCKETS.COMPLETED) {
                showToast(`"${item.topicName}" moved to Completed Checklist`);
            } else if (targetBucket === MIND_MATRIX_BUCKETS.LOW_PRIORITY) {
                showToast(`"${item.topicName}" moved to Low Priority`);
            } else {
                showToast(`"${item.topicName}" moved back to Active Topics`);
            }
        }
    }, [persistState, addedItemMap]);

    const handleRemoveItem = (itemId) => {
        persistState(prev => ({
            ...prev,
            items: prev.items.filter(i => i.id !== itemId)
        }));
        if (selectedCardId === itemId) setSelectedCardId(null);
        showToast('Topic removed from Mind Matrix');
    };

    // Custom Topic Creation / Editing
    const openNewCustomTopicModal = () => {
        setEditingCustomItem(null);
        setCustomForm({
            topicName: '',
            subjectName: activeSubject?.subjectName || (catalog[0]?.subjectName || ''),
            teacherName: activeTeacher?.teacherName || '',
            url: '',
            estimatedHours: ''
        });
        setIsCustomModalOpen(true);
    };

    const openEditCustomTopicModal = (item) => {
        setEditingCustomItem(item);
        setCustomForm({
            topicName: item.topicName || '',
            subjectName: item.subjectName || '',
            teacherName: item.teacherName || '',
            url: item.url || '',
            estimatedHours: item.estimatedHours !== null && item.estimatedHours !== undefined ? String(item.estimatedHours) : ''
        });
        setSelectedCardId(null);
        setIsCustomModalOpen(true);
    };

    const handleSaveCustomTopic = (e) => {
        e.preventDefault();
        const rawUrl = (customForm.url || '').trim();
        let cleanUrl = null;
        if (rawUrl) {
            cleanUrl = sanitizeResourceUrl(rawUrl);
            if (!cleanUrl) {
                showToast('Please enter a valid URL (http:// or https://), or leave it blank.', true);
                return;
            }
        }

        const ytVideoId = cleanUrl ? extractYouTubeVideoId(cleanUrl) : null;
        const name = customForm.topicName.trim() || (ytVideoId ? `YouTube Video (${ytVideoId})` : '');
        if (!name) {
            showToast('Please enter a topic name or paste a valid YouTube URL.', true);
            return;
        }
        const hadManualTitle = !!customForm.topicName.trim();
        const subjectName = customForm.subjectName.trim() || 'General';
        const teacherName = customForm.teacherName.trim();
        const matchedSubject = catalog.find(s => s.subjectName.toLowerCase() === subjectName.toLowerCase());

        const rawHours = customForm.estimatedHours.trim();
        let estimatedHours = null;
        if (rawHours !== '') {
            const num = parseFloat(rawHours);
            if (!Number.isFinite(num) || num < 0) {
                showToast('Please enter a valid number of hours or leave it blank.', true);
                return;
            }
            estimatedHours = num > 0 ? num : null;
        }

        let targetItemId = null;
        if (editingCustomItem) {
            targetItemId = editingCustomItem.id;
            persistState(prev => ({
                ...prev,
                items: prev.items.map(i => i.id !== editingCustomItem.id ? i : {
                    ...i,
                    topicName: name,
                    subjectName,
                    courseId: matchedSubject ? matchedSubject.courseId : null,
                    teacherName,
                    url: cleanUrl,
                    estimatedHours
                })
            }));
            showToast(`Updated custom topic "${name}"`);
        } else {
            targetItemId = generateCustomTopicId();
            const newItem = {
                id: targetItemId,
                type: 'custom',
                courseId: matchedSubject ? matchedSubject.courseId : null,
                topicPath: '',
                subjectName,
                teacherName,
                topicName: name,
                url: cleanUrl,
                estimatedHours,
                bucket: MIND_MATRIX_BUCKETS.ACTIVE,
                addedAt: Date.now(),
                completedAt: null,
                order: matrixState.items.length
            };
            persistState(prev => ({
                ...prev,
                items: [...prev.items, newItem]
            }));
            showToast(`Added custom topic "${name}"`);
        }

        // If a YouTube URL was provided, auto-fetch title (if blank) and real duration (if hours blank)
        if (ytVideoId && targetItemId) {
            if (!hadManualTitle) {
                fetchYouTubeVideoMeta(ytVideoId).then(meta => {
                    if (!meta || !meta.title) return;
                    persistState(prev => ({
                        ...prev,
                        items: prev.items.map(i => i.id === targetItemId ? { ...i, topicName: meta.title } : i)
                    }));
                });
            }
            if (estimatedHours === null) {
                fetchYouTubeDurations([ytVideoId]).then(durations => {
                    const secs = Number(durations?.[ytVideoId]) || 0;
                    if (secs <= 0) return;
                    const hrs = Math.round((secs / 3600) * 100) / 100;
                    persistState(prev => ({
                        ...prev,
                        items: prev.items.map(i => (i.id === targetItemId && i.estimatedHours === null) ? { ...i, estimatedHours: hrs } : i)
                    }));
                });
            }
        }

        setIsCustomModalOpen(false);
        setEditingCustomItem(null);
    };

    // Deadline controls
    const openDeadlinePopover = () => {
        setDeadlineInput(isoToLocalInputValue(matrixState.deadlineIso));
        setIsDeadlineOpen(prev => !prev);
    };

    const handleSaveDeadline = (isoString) => {
        persistState(prev => ({
            ...prev,
            deadlineIso: isoString || null,
            showCountdown: isoString ? true : prev.showCountdown
        }));
        setNowMs(Date.now());
        setIsDeadlineOpen(false);
        if (isoString) {
            showToast('Mind Matrix deadline updated!');
        } else {
            showToast('Deadline cleared');
        }
    };

    const handleApplyPresetDays = (days) => {
        const target = new Date(Date.now() + days * 86400 * 1000);
        target.setHours(23, 59, 0, 0);
        handleSaveDeadline(target.toISOString());
    };

    const handleToggleCountdownVisibility = () => {
        persistState(prev => ({
            ...prev,
            showCountdown: !prev.showCountdown
        }));
    };

    // Drag-and-drop handlers
    const handleCardDragStart = (e, itemId) => {
        didDragRef.current = true;
        setDraggingId(itemId);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', itemId);
    };

    const handleCardDragEnd = () => {
        setDraggingId(null);
        setDragOverBucket(null);
        // Reset click guard right after drag cycle completes
        setTimeout(() => {
            didDragRef.current = false;
        }, 60);
    };

    const makeDropZoneHandlers = (bucket) => ({
        onDragOver: (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (dragOverBucket !== bucket) setDragOverBucket(bucket);
        },
        onDragLeave: (e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) {
                setDragOverBucket(prev => prev === bucket ? null : prev);
            }
        },
        onDrop: (e) => {
            e.preventDefault();
            const droppedId = draggingId || e.dataTransfer.getData('text/plain');
            setDragOverBucket(null);
            setDraggingId(null);
            if (droppedId) {
                handleMoveToBucket(droppedId, bucket);
            }
        }
    });

    const handleOpenTopicVideos = (item) => {
        if (!item || item.type !== 'course') return;
        setSelectedCardId(null);
        if (typeof window.renderMasterTopicPlayer === 'function') {
            window.renderMasterTopicPlayer(item.courseId, item.topicPath || '');
        }
    };

    const renderTopicCard = (item) => {
        const subjectColor = getSubjectColor(item.subjectName);
        const isCompleted = item.bucket === MIND_MATRIX_BUCKETS.COMPLETED;
        const isLow = item.bucket === MIND_MATRIX_BUCKETS.LOW_PRIORITY;

        return (
            <div
                key={item.id}
                className={`mm-topic-card ${draggingId === item.id ? 'is-dragging' : ''} ${isCompleted ? 'is-completed' : ''} ${isLow ? 'is-low-priority' : ''}`}
                style={{ '--mm-subject-color': subjectColor }}
                draggable
                onDragStart={(e) => handleCardDragStart(e, item.id)}
                onDragEnd={handleCardDragEnd}
                onClick={() => {
                    if (didDragRef.current) return;
                    setSelectedCardId(item.id);
                }}
                title="Click for details & playback speed calculator, or drag between sections"
            >
                <div className="mm-card-top">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '5px', minWidth: 0 }}>
                        <span className="mm-subject-badge">{item.subjectName || 'General'}</span>
                        {item.type === 'custom' && <span className="mm-custom-badge">Custom</span>}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '3px', flexShrink: 0 }}>
                        {item.url && (
                            <a
                                href={item.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="mm-card-remove"
                                onClick={(e) => e.stopPropagation()}
                                title={`Open link: ${item.url}`}
                                style={{ color: extractYouTubeVideoId(item.url) ? '#ef4444' : '#60a5fa', textDecoration: 'none' }}
                            >
                                <i className={extractYouTubeVideoId(item.url) ? 'fab fa-youtube' : 'fas fa-external-link-alt'}></i>
                            </a>
                        )}
                        <button
                            type="button"
                            className="mm-card-remove"
                            onClick={(e) => {
                                e.stopPropagation();
                                handleRemoveItem(item.id);
                            }}
                            title="Remove from Mind Matrix"
                        >
                            <i className="fas fa-times"></i>
                        </button>
                    </div>
                </div>

                <h4 className="mm-card-title">{item.topicName}</h4>

                {item.teacherName && (
                    <div className="mm-card-teacher">
                        <i className="fas fa-chalkboard-teacher" style={{ color: subjectColor, fontSize: '0.68rem' }}></i>
                        <span>{item.teacherName}</span>
                    </div>
                )}

                <div className="mm-card-footer">
                    <span>
                        {item.type === 'course'
                            ? `${item.remainingVideos ?? 0}/${item.totalVideos ?? 0} left`
                            : 'Custom topic'}
                    </span>
                    <span className={`mm-card-hours ${!item.hasDuration ? 'unspecified' : ''}`}>
                        <i className="far fa-clock"></i>
                        {item.hasDuration ? formatCompactDuration(item.remainingSeconds) : 'Unspecified'}
                    </span>
                </div>
            </div>
        );
    };

    const pctLabel = Number.isInteger(stats.completionPercentage)
        ? `${stats.completionPercentage}%`
        : `${stats.completionPercentage.toFixed(2)}%`;

    return (
        <div className="mm-root">
            {/* Top Progress Statistics & Deadline Countdown Strip */}
            <div className="mm-top-strip">
                <div className="mm-stats-row">
                    <div className="mm-stat-pill">
                        <i className="fas fa-layer-group"></i>
                        <span>Total: <strong>{stats.totalTopics}</strong></span>
                    </div>
                    <div className="mm-stat-pill accent">
                        <i className="fas fa-check-circle"></i>
                        <span>Completed: <strong>{stats.completedTopics}</strong></span>
                    </div>
                    <div className="mm-stat-pill">
                        <i className="fas fa-hourglass-half"></i>
                        <span>Remaining: <strong>{stats.remainingTopics}</strong></span>
                    </div>
                    {stats.lowPriorityTopics > 0 && (
                        <div className="mm-stat-pill amber">
                            <i className="fas fa-arrow-down"></i>
                            <span>Low Priority: <strong>{stats.lowPriorityTopics}</strong></span>
                        </div>
                    )}
                    <div className="mm-stat-pill progress-pill">
                        <div className="mm-progress-mini">
                            <div style={{ width: `${Math.min(100, stats.completionPercentage)}%` }}></div>
                        </div>
                        <strong>{pctLabel}</strong>
                    </div>
                    <div
                        className="mm-stat-pill"
                        title={stats.unspecifiedCount > 0 ? `${stats.unspecifiedCount} custom topic(s) have unspecified hours and are excluded from hour totals.` : 'Total remaining hours across topics with known durations'}
                    >
                        <i className="far fa-clock"></i>
                        <span>
                            <strong>{formatCompactDuration(stats.remainingKnownSeconds)}</strong> left
                            {stats.totalKnownSeconds > 0 ? ` / ${formatCompactDuration(stats.totalKnownSeconds)}` : ''}
                            {stats.completedKnownSeconds > 0 ? ` (${formatCompactDuration(stats.completedKnownSeconds)} done)` : ''}
                            {stats.unspecifiedCount > 0 ? ` + ${stats.unspecifiedCount} unspec.` : ''}
                        </span>
                    </div>
                </div>

                {/* Upper-Right Deadline Countdown Indicator */}
                <div className="mm-deadline-widget" ref={deadlineWidgetRef}>
                    {matrixState.showCountdown && (
                        <button
                            type="button"
                            className={`mm-countdown-badge ${!countdown.isSet ? 'is-unset' : countdown.isPast ? 'is-past' : ''}`}
                            onClick={openDeadlinePopover}
                            title="Click to set or edit deadline"
                        >
                            <i className={countdown.isSet ? 'fas fa-hourglass-end' : 'far fa-calendar-plus'}></i>
                            <span>{countdown.label}</span>
                        </button>
                    )}

                    <button
                        type="button"
                        className="mm-icon-btn"
                        onClick={openDeadlinePopover}
                        title="Set or change deadline"
                    >
                        <i className="far fa-calendar-alt"></i>
                    </button>

                    <button
                        type="button"
                        className="mm-icon-btn"
                        onClick={handleToggleCountdownVisibility}
                        title={matrixState.showCountdown ? 'Hide countdown indicator' : 'Show countdown indicator'}
                    >
                        <i className={`fas ${matrixState.showCountdown ? 'fa-eye' : 'fa-eye-slash'}`}></i>
                    </button>

                    {isDeadlineOpen && (
                        <div className="mm-deadline-popover">
                            <h4>
                                <i className="fas fa-flag-checkered" style={{ color: 'var(--accent-primary)' }}></i>
                                Study Deadline (D-Day)
                            </h4>
                            <input
                                type="datetime-local"
                                className="mm-input"
                                value={deadlineInput}
                                onChange={(e) => setDeadlineInput(e.target.value)}
                            />
                            <div className="mm-preset-row">
                                {[7, 10, 14, 30].map(days => (
                                    <button
                                        key={days}
                                        type="button"
                                        className="mm-preset-btn"
                                        onClick={() => handleApplyPresetDays(days)}
                                    >
                                        +{days} Days
                                    </button>
                                ))}
                            </div>
                            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '2px' }}>
                                {matrixState.deadlineIso && (
                                    <button
                                        type="button"
                                        className="mm-preset-btn"
                                        style={{ color: '#f87171', borderColor: 'rgba(239,68,68,0.35)', marginRight: 'auto' }}
                                        onClick={() => handleSaveDeadline(null)}
                                    >
                                        Clear
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className="mm-preset-btn"
                                    onClick={() => setIsDeadlineOpen(false)}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    className="primary-btn"
                                    style={{ width: 'auto', margin: 0, padding: '6px 12px', fontSize: '0.78rem', borderRadius: '8px' }}
                                    onClick={() => {
                                        if (!deadlineInput) return;
                                        const dt = new Date(deadlineInput);
                                        if (Number.isNaN(dt.getTime())) {
                                            showToast('Please select a valid date and time.', true);
                                            return;
                                        }
                                        handleSaveDeadline(dt.toISOString());
                                    }}
                                >
                                    Save Deadline
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* Main 3-Column Interactive Workspace */}
            <div className={`mm-workspace-grid ${isSidebarCollapsed ? 'is-sidebar-collapsed' : ''}`}>
                {isSidebarCollapsed ? (
                    <aside className="mm-collapsed-rail" aria-label="Collapsed Subjects and Topics panel">
                        <button
                            type="button"
                            className="mm-icon-btn"
                            onClick={toggleSidebarCollapsed}
                            title="Expand Subjects & Topics"
                        >
                            <i className="fas fa-angles-right"></i>
                        </button>
                        <button
                            type="button"
                            className="mm-icon-btn"
                            onClick={openNewCustomTopicModal}
                            title="Add Custom Topic"
                            style={{ color: '#c084fc', borderColor: 'rgba(168, 85, 247, 0.35)' }}
                        >
                            <i className="fas fa-plus"></i>
                        </button>
                        <span
                            className="mm-rail-label"
                            onClick={toggleSidebarCollapsed}
                            title="Click to expand Subjects & Topics"
                        >
                            Subjects &amp; Topics
                        </span>
                    </aside>
                ) : (
                    <>
                        {/* COLUMN 1: SUBJECTS */}
                        <aside className="mm-panel">
                            <div className="mm-panel-header">
                                <h3 className="mm-panel-title">
                                    <i className="fas fa-book"></i> Subjects
                                </h3>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <span className="mm-count-chip">{catalog.length}</span>
                                    <button
                                        type="button"
                                        className="mm-icon-btn"
                                        style={{ width: '26px', height: '26px', fontSize: '0.72rem' }}
                                        onClick={toggleSidebarCollapsed}
                                        title="Minimize Subjects & Topics to side"
                                    >
                                        <i className="fas fa-angles-left"></i>
                                    </button>
                                </div>
                            </div>
                    <div className="mm-panel-search">
                        <input
                            type="text"
                            className="mm-input"
                            value={subjectSearch}
                            onChange={(e) => setSubjectSearch(e.target.value)}
                            placeholder="Filter subjects..."
                        />
                    </div>
                    <div className="mm-scroll-list">
                        {filteredSubjects.length === 0 ? (
                            <div style={{ padding: '18px 10px', textAlign: 'center', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                No subjects found.
                            </div>
                        ) : (
                            filteredSubjects.map(sub => {
                                const isActive = activeSubject && String(sub.courseId) === String(activeSubject.courseId);
                                const selCount = selectedCountByCourse.get(String(sub.courseId)) || 0;
                                return (
                                    <button
                                        key={sub.courseId}
                                        type="button"
                                        className={`mm-subject-item ${isActive ? 'active' : ''}`}
                                        onClick={() => {
                                            setActiveCourseId(sub.courseId);
                                            setTopicSearch('');
                                        }}
                                    >
                                        <span className="mm-subject-item-name" title={sub.subjectName}>
                                            {sub.subjectName}
                                        </span>
                                        <span className={`mm-count-chip ${selCount > 0 ? 'selected' : ''}`}>
                                            {selCount > 0 ? selCount : sub.totalTopics}
                                        </span>
                                    </button>
                                );
                            })
                        )}
                    </div>
                </aside>

                {/* COLUMN 2: TEACHERS & TOPICS */}
                <aside className="mm-panel">
                    <div className="mm-panel-header">
                        <h3 className="mm-panel-title" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            <i className="fas fa-list-check"></i>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {activeSubject ? activeSubject.subjectName : 'Topics'}
                            </span>
                        </h3>
                        <button
                            type="button"
                            className="mm-add-custom-btn"
                            onClick={openNewCustomTopicModal}
                            title="Add a custom study topic"
                        >
                            <i className="fas fa-plus"></i> Custom
                        </button>
                    </div>

                    {activeSubject && activeSubject.teachers.length > 0 && (
                        <div className="mm-teacher-strip">
                            {activeSubject.teachers.map(teacher => {
                                const isSelected = teacher.teacherKey === activeTeacherKey;
                                const tCount = selectedCountByTeacher.get(teacher.teacherKey) || 0;
                                return (
                                    <button
                                        key={teacher.teacherKey}
                                        type="button"
                                        className={`mm-teacher-chip ${isSelected ? 'active' : ''}`}
                                        onClick={() => setActiveTeacherByCourse(prev => ({
                                            ...prev,
                                            [String(activeSubject.courseId)]: teacher.teacherKey
                                        }))}
                                    >
                                        <i className="fas fa-chalkboard-teacher"></i>
                                        <span>{teacher.teacherName}</span>
                                        {tCount > 0 && <span className="mm-count-chip selected" style={{ padding: '1px 5px', fontSize: '0.64rem' }}>{tCount}</span>}
                                    </button>
                                );
                            })}
                        </div>
                    )}

                    <div className="mm-panel-search">
                        <input
                            type="text"
                            className="mm-input"
                            value={topicSearch}
                            onChange={(e) => setTopicSearch(e.target.value)}
                            placeholder="Search topics..."
                        />
                    </div>

                    <div className="mm-scroll-list">
                        {!activeTeacher ? (
                            <div style={{ padding: '18px 10px', textAlign: 'center', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                Select a subject on the left to pick topics, or click <strong>+ Custom</strong> to add your own.
                            </div>
                        ) : filteredPickerTopics.length === 0 ? (
                            <div style={{ padding: '18px 10px', textAlign: 'center', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                No matching topics for {activeTeacher.teacherName}.
                            </div>
                        ) : (
                            filteredPickerTopics.map(topic => {
                                const existing = addedItemMap.get(topic.id);
                                const isAdded = !!existing;
                                const remSec = topic.stats?.remainingDuration || 0;
                                const totalVids = topic.stats?.total || 0;
                                const doneVids = topic.stats?.completed || 0;
                                const remVids = Math.max(0, totalVids - doneVids);

                                return (
                                    <button
                                        key={topic.id}
                                        type="button"
                                        className={`mm-picker-topic ${isAdded ? 'is-added' : ''}`}
                                        onClick={() => handleToggleCourseTopic(topic)}
                                        title={isAdded ? 'Click to remove from Mind Matrix' : 'Click to add to Mind Matrix'}
                                    >
                                        <span className="mm-picker-check">
                                            <i className="fas fa-check"></i>
                                        </span>
                                        <span className="mm-picker-meta">
                                            <span className="mm-picker-name">{topic.topicName}</span>
                                            <span className="mm-picker-sub">
                                                <span>{remVids}/{totalVids} videos left</span>
                                                <span>&bull;</span>
                                                <span>{formatCompactDuration(remSec)}</span>
                                                {existing?.bucket === MIND_MATRIX_BUCKETS.COMPLETED && (
                                                    <span style={{ color: '#34d399', fontWeight: 700 }}>&bull; Done</span>
                                                )}
                                                {existing?.bucket === MIND_MATRIX_BUCKETS.LOW_PRIORITY && (
                                                    <span style={{ color: '#fbbf24', fontWeight: 700 }}>&bull; Low</span>
                                                )}
                                            </span>
                                        </span>
                                    </button>
                                );
                            })
                        )}
                    </div>
                </aside>
                    </>
                )}

                {/* COLUMN 3: CENTRAL WORKSPACE + COMPLETED CHECKLIST + LOW PRIORITY */}
                <div className="mm-board-column">
                    {/* Active Topics Drop Zone */}
                    <section
                        className={`mm-drop-zone active-zone ${dragOverBucket === MIND_MATRIX_BUCKETS.ACTIVE ? 'is-drag-over' : ''}`}
                        {...makeDropZoneHandlers(MIND_MATRIX_BUCKETS.ACTIVE)}
                    >
                        <div className="mm-zone-header">
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                                <button
                                    type="button"
                                    className="mm-collapse-toggle-btn"
                                    onClick={toggleSidebarCollapsed}
                                    title={isSidebarCollapsed ? 'Show Subjects & Topics' : 'Minimize Subjects & Topics to side'}
                                >
                                    <i className={`fas ${isSidebarCollapsed ? 'fa-angles-right' : 'fa-angles-left'}`}></i>
                                    {isSidebarCollapsed ? 'Show Subjects' : 'Minimize Side'}
                                </button>
                                <h3 className="mm-zone-title">
                                    <i className="fas fa-brain" style={{ color: 'var(--accent-primary)' }}></i>
                                    Active Topics
                                </h3>
                                <span className="mm-count-chip">{activeItems.length}</span>
                                <span className="mm-zone-subtitle">
                                    Drag cards to Completed Checklist or Low Priority
                                </span>
                            </div>

                            {workspaceSubjects.length > 1 && (
                                <select
                                    className="mm-input"
                                    style={{ width: 'auto', minWidth: '140px', padding: '5px 8px', fontSize: '0.76rem' }}
                                    value={workspaceFilterSubject}
                                    onChange={(e) => setWorkspaceFilterSubject(e.target.value)}
                                >
                                    <option value="">All Subjects</option>
                                    {workspaceSubjects.map(sub => (
                                        <option key={sub} value={sub}>{sub}</option>
                                    ))}
                                </select>
                            )}
                        </div>

                        <div className="mm-cards-grid">
                            {activeItems.length === 0 ? (
                                <div className="mm-empty-drop-hint">
                                    <i className="fas fa-project-diagram"></i>
                                    <div>
                                        {matrixState.items.length === 0
                                            ? 'Your Mind Matrix workspace is clean and ready. Pick a subject & teacher on the left to add topics, or create a custom topic.'
                                            : 'No active topics here. Drag a card back from Completed or Low Priority, or add more topics.'}
                                    </div>
                                </div>
                            ) : (
                                activeItems.map(renderTopicCard)
                            )}
                        </div>
                    </section>

                    {/* Bottom Split Playground: Completed Checklist & Low Priority */}
                    <div className="mm-bottom-playground">
                        {/* Completed Checklist Drop Zone */}
                        <section
                            className={`mm-drop-zone completed-zone ${dragOverBucket === MIND_MATRIX_BUCKETS.COMPLETED ? 'is-drag-over' : ''}`}
                            {...makeDropZoneHandlers(MIND_MATRIX_BUCKETS.COMPLETED)}
                        >
                            <div className="mm-zone-header">
                                <h3 className="mm-zone-title" style={{ color: '#34d399' }}>
                                    <i className="fas fa-check-double" style={{ color: '#10b981' }}></i>
                                    Completed Checklist
                                </h3>
                                <span className="mm-zone-subtitle">
                                    <strong>{completedItems.length}</strong> done &bull; {formatCompactDuration(stats.completedKnownSeconds)}
                                </span>
                            </div>
                            <div className="mm-cards-grid">
                                {completedItems.length === 0 ? (
                                    <div className="mm-empty-drop-hint">
                                        <i className="fas fa-check-circle" style={{ color: '#10b981' }}></i>
                                        <span>Drag finished topics here to mark them completed in Mind Matrix.</span>
                                        <span style={{ fontSize: '0.73rem', opacity: 0.78 }}>
                                            (Does not overwrite individual video playback checkboxes.)
                                        </span>
                                    </div>
                                ) : (
                                    completedItems.map(renderTopicCard)
                                )}
                            </div>
                        </section>

                        {/* Low Priority Drop Zone */}
                        <section
                            className={`mm-drop-zone low-priority-zone ${dragOverBucket === MIND_MATRIX_BUCKETS.LOW_PRIORITY ? 'is-drag-over' : ''}`}
                            {...makeDropZoneHandlers(MIND_MATRIX_BUCKETS.LOW_PRIORITY)}
                        >
                            <div className="mm-zone-header">
                                <h3 className="mm-zone-title" style={{ color: '#fbbf24' }}>
                                    <i className="fas fa-clock" style={{ color: '#f59e0b' }}></i>
                                    Low Priority
                                </h3>
                                <span className="mm-zone-subtitle">
                                    <strong>{lowPriorityItems.length}</strong> deferred
                                </span>
                            </div>
                            <div className="mm-cards-grid">
                                {lowPriorityItems.length === 0 ? (
                                    <div className="mm-empty-drop-hint">
                                        <i className="fas fa-layer-group" style={{ color: '#f59e0b' }}></i>
                                        <span>Drag less urgent topics here to revisit later.</span>
                                    </div>
                                ) : (
                                    lowPriorityItems.map(renderTopicCard)
                                )}
                            </div>
                        </section>
                    </div>
                </div>
            </div>

            {/* Topic Metadata Popup + Playback Speed Calculator */}
            {selectedCard && createPortal(
                <div
                    className="mm-modal-overlay"
                    onMouseDown={(e) => {
                        if (e.target === e.currentTarget) setSelectedCardId(null);
                    }}
                >
                    <div className="mm-modal-card" role="dialog" aria-modal="true">
                        <div className="mm-modal-header">
                            <div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '5px' }}>
                                    <span
                                        className="mm-subject-badge"
                                        style={{ '--mm-subject-color': getSubjectColor(selectedCard.subjectName) }}
                                    >
                                        {selectedCard.subjectName || 'General'}
                                    </span>
                                    {selectedCard.type === 'custom' && (
                                        <span className="mm-custom-badge">Custom Topic</span>
                                    )}
                                </div>
                                <h3>{selectedCard.topicName}</h3>
                            </div>
                            <button
                                type="button"
                                className="mm-icon-btn"
                                onClick={() => setSelectedCardId(null)}
                                title="Close popup"
                            >
                                &times;
                            </button>
                        </div>

                        <div className="mm-modal-body">
                            <div className="mm-meta-grid">
                                <div className="mm-meta-box">
                                    <span>Subject</span>
                                    <strong>{selectedCard.subjectName || 'General'}</strong>
                                </div>
                                <div className="mm-meta-box">
                                    <span>Teacher</span>
                                    <strong>{selectedCard.teacherName || 'Not specified'}</strong>
                                </div>
                                <div className="mm-meta-box">
                                    <span>Total Videos</span>
                                    <strong>
                                        {selectedCard.type === 'course'
                                            ? `${selectedCard.totalVideos} (${selectedCard.remainingVideos} remaining)`
                                            : 'N/A (Custom)'}
                                    </strong>
                                </div>
                                <div className="mm-meta-box">
                                    <span>Remaining Hours</span>
                                    <strong style={{ color: selectedCard.hasDuration ? 'var(--accent-primary)' : 'var(--text-secondary)' }}>
                                        {selectedCard.hasDuration
                                            ? formatHoursMinutes(selectedCard.remainingSeconds)
                                            : 'Unspecified'}
                                    </strong>
                                </div>
                            </div>

                            {/* Playback Speed Calculator */}
                            <div>
                                <div style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--text-secondary)', marginBottom: '7px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <i className="fas fa-tachometer-alt" style={{ color: 'var(--accent-primary)' }}></i>
                                    Playback Speed Calculator
                                </div>
                                {selectedSpeedRows.length > 0 ? (
                                    <table className="mm-speed-table">
                                        <thead>
                                            <tr>
                                                <th>Playback Speed</th>
                                                <th>Estimated Completion Time</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {selectedSpeedRows.map(row => (
                                                <tr key={row.speed}>
                                                    <td>{row.speed}x</td>
                                                    <td>{formatHoursMinutes(row.seconds)}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                ) : (
                                    <div style={{ padding: '12px', borderRadius: '10px', background: 'var(--bg-tertiary)', fontSize: '0.8rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
                                        {selectedCard.type === 'custom'
                                            ? 'No estimated hours entered for this custom topic. Edit it to add hours if you want speed estimates.'
                                            : 'All videos are completed or no video duration metadata is available yet.'}
                                    </div>
                                )}
                            </div>

                            {/* Quick Move Controls */}
                            <div>
                                <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '6px' }}>
                                    Status / Section
                                </div>
                                <div className="mm-bucket-actions">
                                    <button
                                        type="button"
                                        className={`mm-bucket-btn ${selectedCard.bucket === MIND_MATRIX_BUCKETS.ACTIVE ? 'active' : ''}`}
                                        onClick={() => handleMoveToBucket(selectedCard.id, MIND_MATRIX_BUCKETS.ACTIVE)}
                                    >
                                        <i className="fas fa-brain"></i> Active
                                    </button>
                                    <button
                                        type="button"
                                        className={`mm-bucket-btn ${selectedCard.bucket === MIND_MATRIX_BUCKETS.COMPLETED ? 'active' : ''}`}
                                        onClick={() => handleMoveToBucket(selectedCard.id, MIND_MATRIX_BUCKETS.COMPLETED)}
                                    >
                                        <i className="fas fa-check-circle"></i> Completed
                                    </button>
                                    <button
                                        type="button"
                                        className={`mm-bucket-btn low ${selectedCard.bucket === MIND_MATRIX_BUCKETS.LOW_PRIORITY ? 'active' : ''}`}
                                        onClick={() => handleMoveToBucket(selectedCard.id, MIND_MATRIX_BUCKETS.LOW_PRIORITY)}
                                    >
                                        <i className="fas fa-clock"></i> Low Priority
                                    </button>
                                </div>
                            </div>
                        </div>

                        <div className="mm-modal-footer">
                            <button
                                type="button"
                                className="mm-preset-btn"
                                style={{ color: '#f87171', borderColor: 'rgba(239,68,68,0.35)' }}
                                onClick={() => handleRemoveItem(selectedCard.id)}
                            >
                                <i className="fas fa-trash"></i> Remove
                            </button>
                            <div style={{ display: 'flex', gap: '8px' }}>
                                {selectedCard.type === 'custom' ? (
                                    <>
                                        {selectedCard.url && (
                                            <a
                                                href={selectedCard.url}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="mm-preset-btn"
                                                style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '5px', color: extractYouTubeVideoId(selectedCard.url) ? '#f87171' : '#60a5fa' }}
                                            >
                                                <i className={extractYouTubeVideoId(selectedCard.url) ? 'fab fa-youtube' : 'fas fa-external-link-alt'}></i>
                                                {extractYouTubeVideoId(selectedCard.url) ? 'Open Video' : 'Open Link'}
                                            </a>
                                        )}
                                        <button
                                            type="button"
                                            className="mm-preset-btn"
                                            onClick={() => openEditCustomTopicModal(selectedCard)}
                                        >
                                            <i className="fas fa-pen"></i> Edit
                                        </button>
                                    </>
                                ) : (
                                    <button
                                        type="button"
                                        className="mm-preset-btn"
                                        onClick={() => handleOpenTopicVideos(selectedCard)}
                                    >
                                        <i className="fas fa-play"></i> Open Videos
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className="primary-btn"
                                    style={{ width: 'auto', margin: 0, padding: '7px 14px', fontSize: '0.82rem', borderRadius: '8px' }}
                                    onClick={() => setSelectedCardId(null)}
                                >
                                    Close
                                </button>
                            </div>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* Add / Edit Custom Topic Modal */}
            {isCustomModalOpen && createPortal(
                <div
                    className="mm-modal-overlay"
                    onMouseDown={(e) => {
                        if (e.target === e.currentTarget) setIsCustomModalOpen(false);
                    }}
                >
                    <div className="mm-modal-card" role="dialog" aria-modal="true">
                        <div className="mm-modal-header">
                            <h3>
                                <i className="fas fa-plus-circle" style={{ color: '#c084fc', marginRight: '8px' }}></i>
                                {editingCustomItem ? 'Edit Custom Topic' : 'Add Custom Topic'}
                            </h3>
                            <button
                                type="button"
                                className="mm-icon-btn"
                                onClick={() => setIsCustomModalOpen(false)}
                            >
                                &times;
                            </button>
                        </div>
                        <form onSubmit={handleSaveCustomTopic}>
                            <div className="mm-modal-body">
                                <div className="mm-field">
                                    <label htmlFor="mm-custom-name">Topic Name {customForm.url.trim() ? '(Optional for YouTube links)' : '*'}</label>
                                    <input
                                        id="mm-custom-name"
                                        type="text"
                                        className="mm-input"
                                        value={customForm.topicName}
                                        onChange={(e) => setCustomForm(prev => ({ ...prev, topicName: e.target.value }))}
                                        placeholder="e.g. DBMS – Previous Year Questions"
                                        autoFocus
                                        required={!customForm.url.trim()}
                                    />
                                </div>

                                <div className="mm-field">
                                    <label htmlFor="mm-custom-url">Video / Resource URL (Optional)</label>
                                    <input
                                        id="mm-custom-url"
                                        type="text"
                                        className="mm-input"
                                        value={customForm.url}
                                        onChange={(e) => setCustomForm(prev => ({ ...prev, url: e.target.value }))}
                                        placeholder="https://youtube.com/watch?v=... or any study link"
                                    />
                                    <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
                                        For YouTube links, title &amp; duration auto-fill if left blank.
                                    </span>
                                </div>

                                <div className="mm-field">
                                    <label htmlFor="mm-custom-subject">Subject</label>
                                    <input
                                        id="mm-custom-subject"
                                        type="text"
                                        list="mm-subject-suggestions"
                                        className="mm-input"
                                        value={customForm.subjectName}
                                        onChange={(e) => setCustomForm(prev => ({ ...prev, subjectName: e.target.value }))}
                                        placeholder="e.g. DBMS"
                                    />
                                    <datalist id="mm-subject-suggestions">
                                        {catalog.map(s => (
                                            <option key={s.courseId} value={s.subjectName} />
                                        ))}
                                    </datalist>
                                </div>

                                <div className="mm-field">
                                    <label htmlFor="mm-custom-teacher">Teacher (Optional)</label>
                                    <input
                                        id="mm-custom-teacher"
                                        type="text"
                                        className="mm-input"
                                        value={customForm.teacherName}
                                        onChange={(e) => setCustomForm(prev => ({ ...prev, teacherName: e.target.value }))}
                                        placeholder="e.g. Teacher A (optional)"
                                    />
                                </div>

                                <div className="mm-field">
                                    <label htmlFor="mm-custom-hours">Estimated Hours (Optional)</label>
                                    <input
                                        id="mm-custom-hours"
                                        type="number"
                                        step="0.25"
                                        min="0"
                                        className="mm-input"
                                        value={customForm.estimatedHours}
                                        onChange={(e) => setCustomForm(prev => ({ ...prev, estimatedHours: e.target.value }))}
                                        placeholder="Leave blank if unspecified"
                                    />
                                </div>
                            </div>

                            <div className="mm-modal-footer" style={{ justifyContent: 'flex-end' }}>
                                <button
                                    type="button"
                                    className="mm-preset-btn"
                                    onClick={() => setIsCustomModalOpen(false)}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="primary-btn"
                                    style={{ width: 'auto', margin: 0, padding: '8px 16px', fontSize: '0.84rem', borderRadius: '9px' }}
                                >
                                    {editingCustomItem ? 'Save Changes' : 'Add Topic'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
}
