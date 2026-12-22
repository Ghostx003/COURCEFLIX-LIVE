import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useRouter } from '../../hooks/useRouter.js';
import { useCourses } from '../../hooks/useCourses.js';
import { formatDuration, showToast } from '../../services/utils.js';
import {
    buildSubjectCatalog,
    loadMasterSubjectTopics,
    saveMasterSubjectTopics,
    resolveMasterSubjectTopics,
    loadSavedMasterPlaylists,
    sortMasterTopics,
    toggleSubjectFilter,
    MASTER_UPDATED_EVENT,
    MASTER_PLAYLISTS_UPDATED_EVENT
} from '../../services/masterSubjectService.js';
import MasterTopicCard from '../master/MasterTopicCard.jsx';
import TopicSelectorModal from '../master/TopicSelectorModal.jsx';
import MakePlaylistModal from '../master/MakePlaylistModal.jsx';
import AllPlaylistsModal from '../master/AllPlaylistsModal.jsx';
import SubjectFilterChips from '../master/SubjectFilterChips.jsx';
import MindMatrixWorkspace from '../master/MindMatrixWorkspace.jsx';
import {
    loadMindMatrixState,
    computeCountdown,
    MIND_MATRIX_UPDATED_EVENT
} from '../../services/mindMatrixService.js';

export default function MasterSubjectView() {
    const { currentView, params } = useRouter();
    const { courses } = useCourses();

    const [savedTopics, setSavedTopics] = useState(() => loadMasterSubjectTopics());
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedSubjects, setSelectedSubjects] = useState([]);
    const [sortMode, setSortMode] = useState('default');
    const [isSelectorOpen, setIsSelectorOpen] = useState(false);
    const [isPlaylistModalOpen, setIsPlaylistModalOpen] = useState(false);
    const [editingPlaylist, setEditingPlaylist] = useState(null);
    const [isAllPlaylistsOpen, setIsAllPlaylistsOpen] = useState(false);
    const [savedPlaylistsCount, setSavedPlaylistsCount] = useState(() => loadSavedMasterPlaylists().length);
    const [progressTick, setProgressTick] = useState(0);
    const [activeSubTab, setActiveSubTab] = useState('master'); // 'master' | 'mind-matrix'
    const [mmSummary, setMmSummary] = useState(() => loadMindMatrixState());
    const [mmNowMs, setMmNowMs] = useState(() => Date.now());
    const searchInputRef = React.useRef(null);

    // Refresh stats when courses, progress, or master selections change
    useEffect(() => {
        const handleMasterUpdate = () => {
            setSavedTopics(loadMasterSubjectTopics());
        };
        const handlePlaylistsUpdate = () => {
            setSavedPlaylistsCount(loadSavedMasterPlaylists().length);
        };
        const handleProgressOrData = () => {
            setProgressTick(t => t + 1);
        };
        const handleOpenPlaylists = () => {
            setIsPlaylistModalOpen(false);
            setIsAllPlaylistsOpen(true);
        };
        const handleMindMatrixUpdate = () => {
            setMmSummary(loadMindMatrixState());
        };
        const handleStorage = (e) => {
            if (e.key === 'courseflix_master_subject_topics') {
                setSavedTopics(loadMasterSubjectTopics());
            } else if (e.key === 'courseflix_master_playlists') {
                setSavedPlaylistsCount(loadSavedMasterPlaylists().length);
            } else if (e.key === 'courseflix_mind_matrix_state') {
                setMmSummary(loadMindMatrixState());
            }
        };

        window.addEventListener(MASTER_UPDATED_EVENT, handleMasterUpdate);
        window.addEventListener(MASTER_PLAYLISTS_UPDATED_EVENT, handlePlaylistsUpdate);
        window.addEventListener(MIND_MATRIX_UPDATED_EVENT, handleMindMatrixUpdate);
        window.addEventListener('courseflix:progress-updated', handleProgressOrData);
        window.addEventListener('courseflix:data-updated', handleProgressOrData);
        window.addEventListener('courseflix:courses-loaded', handleProgressOrData);
        window.addEventListener('master-subject:open-playlists', handleOpenPlaylists);
        window.addEventListener('storage', handleStorage);

        return () => {
            window.removeEventListener(MASTER_UPDATED_EVENT, handleMasterUpdate);
            window.removeEventListener(MASTER_PLAYLISTS_UPDATED_EVENT, handlePlaylistsUpdate);
            window.removeEventListener(MIND_MATRIX_UPDATED_EVENT, handleMindMatrixUpdate);
            window.removeEventListener('courseflix:progress-updated', handleProgressOrData);
            window.removeEventListener('courseflix:data-updated', handleProgressOrData);
            window.removeEventListener('courseflix:courses-loaded', handleProgressOrData);
            window.removeEventListener('master-subject:open-playlists', handleOpenPlaylists);
            window.removeEventListener('storage', handleStorage);
        };
    }, []);

    const isViewActive = currentView === 'master-subject-view';

    useEffect(() => {
        if (!isViewActive || !mmSummary.deadlineIso || !mmSummary.showCountdown) return;
        const t = setInterval(() => setMmNowMs(Date.now()), 1000);
        return () => clearInterval(t);
    }, [isViewActive, mmSummary.deadlineIso, mmSummary.showCountdown]);

    useEffect(() => {
        if (currentView === 'master-subject-view' && params?.openPlaylists) {
            setIsPlaylistModalOpen(false);
            setIsAllPlaylistsOpen(true);
        }
    }, [currentView, params]);

    const isMindMatrixOpen = activeSubTab === 'mind-matrix';

    const liveCourses = useMemo(() => {
        if (!isViewActive && !isSelectorOpen && !isPlaylistModalOpen) return [];
        if (courses && courses.length > 0) return courses;
        if (typeof window !== 'undefined' && Array.isArray(window.courses)) return window.courses;
        return [];
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isViewActive, isSelectorOpen, isPlaylistModalOpen, courses, progressTick]);

    const catalog = useMemo(() => {
        if (!isSelectorOpen && !(isViewActive && isMindMatrixOpen)) return [];
        return buildSubjectCatalog(liveCourses);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isSelectorOpen, isViewActive, isMindMatrixOpen, liveCourses, progressTick]);

    const mmCountdown = useMemo(
        () => computeCountdown(mmSummary.deadlineIso, mmNowMs),
        [mmSummary.deadlineIso, mmNowMs]
    );

    const resolvedTopics = useMemo(() => {
        if (!isViewActive && !isPlaylistModalOpen) return [];
        return resolveMasterSubjectTopics(savedTopics, liveCourses);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isViewActive, isPlaylistModalOpen, savedTopics, liveCourses, progressTick]);

    const availableSubjectsInMaster = useMemo(() => {
        const set = new Set();
        resolvedTopics.forEach(t => {
            if (t.subjectName) set.add(t.subjectName);
        });
        return Array.from(set);
    }, [resolvedTopics]);

    const activeSelectedSubjects = useMemo(() => {
        return selectedSubjects.filter(sub => availableSubjectsInMaster.includes(sub));
    }, [selectedSubjects, availableSubjectsInMaster]);

    const filteredTopics = useMemo(() => {
        let list = resolvedTopics;
        if (activeSelectedSubjects.length > 0) {
            list = list.filter(t => activeSelectedSubjects.includes(t.subjectName));
        }
        const q = searchQuery.trim().toLowerCase();
        if (q) {
            list = list.filter(t =>
                (t.topicName || '').toLowerCase().includes(q) ||
                (t.subjectName || '').toLowerCase().includes(q) ||
                (t.teacherName || '').toLowerCase().includes(q)
            );
        }
        return sortMasterTopics(list, sortMode);
    }, [resolvedTopics, activeSelectedSubjects, searchQuery, sortMode]);

    const aggregateStats = useMemo(() => {
        let totalVideos = 0;
        let completedVideos = 0;
        let totalDuration = 0;
        let completedDuration = 0;

        resolvedTopics.forEach(t => {
            const s = t.stats || {};
            totalVideos += s.total || 0;
            completedVideos += s.completed || 0;
            totalDuration += s.totalDuration || 0;
            completedDuration += s.completedDuration || 0;
        });

        const remainingDuration = Math.max(0, totalDuration - completedDuration);
        const percentage = totalVideos > 0 ? Math.round((completedVideos / totalVideos) * 100) : 0;

        return {
            topicCount: resolvedTopics.length,
            subjectCount: availableSubjectsInMaster.length,
            totalVideos,
            completedVideos,
            totalDuration,
            completedDuration,
            remainingDuration,
            percentage
        };
    }, [resolvedTopics, availableSubjectsInMaster]);

    // Persist selection while keeping selector open
    const handleSaveSelection = useCallback((selectedArray) => {
        const saved = saveMasterSubjectTopics(selectedArray);
        setSavedTopics(saved);
        showToast(`Saved ${saved.length} topic${saved.length === 1 ? '' : 's'}. Keep adding or click Save Changes.`);
    }, []);

    // Persist selection, close selector, update dashboard
    const handleSaveChanges = useCallback((selectedArray) => {
        const saved = saveMasterSubjectTopics(selectedArray);
        setSavedTopics(saved);
        setIsSelectorOpen(false);
        showToast(`Master Subject updated with ${saved.length} topic${saved.length === 1 ? '' : 's'}!`);
    }, []);

    const handleRemoveTopic = useCallback((topicId) => {
        const next = savedTopics.filter(t => t.id !== topicId);
        const saved = saveMasterSubjectTopics(next);
        setSavedTopics(saved);
        showToast('Topic removed from Master Subject');
    }, [savedTopics]);

    const handleEnterTopic = useCallback((topic) => {
        if (!topic) return;
        if (typeof window.renderMasterTopicPlayer === 'function') {
            window.renderMasterTopicPlayer(topic.courseId, topic.topicPath || '');
        } else {
            window.postMessage({
                action: 'playMasterTopic',
                courseId: topic.courseId,
                topicPath: topic.topicPath || ''
            }, '*');
        }
    }, []);

    const handleUploadThumbnail = useCallback((topic) => {
        const uploader = document.getElementById('thumbnail-uploader');
        if (uploader && topic) {
            uploader.dataset.courseId = String(topic.courseId);
            uploader.dataset.subfolder = topic.topicPath || '';
            uploader.click();
        }
    }, []);

    const handleStartPlaylist = useCallback((payload) => {
        const items = Array.isArray(payload) ? payload : payload?.items;
        const playlistId = Array.isArray(payload) ? null : (payload?.playlistId || null);
        if (!items || items.length === 0) return;
        setIsPlaylistModalOpen(false);
        setIsAllPlaylistsOpen(false);
        const first = items[0];
        if (typeof window.renderMasterPlaylistPlayer === 'function') {
            window.renderMasterPlaylistPlayer(first.courseId, first.lectureId, playlistId);
        } else {
            window.postMessage({
                action: 'playMasterPlaylist',
                courseId: first.courseId,
                lectureId: first.lectureId,
                playlistId
            }, '*');
        }
    }, []);

    return (
        <div
            id="master-subject-view"
            className={`view ${currentView === 'master-subject-view' ? 'active' : ''}`}
        >
            {/* Header Control Bar (Consistent with DashboardViewElView) */}
            <div className="master-dashboard-toolbar">
                <div className="master-toolbar-left">
                    <div className="master-title-block">
                        <span className="master-title-badge">
                            <i className={isMindMatrixOpen ? 'fas fa-brain' : 'fas fa-layer-group'}></i>
                        </span>
                        <div>
                            <h2 className="master-view-title">{isMindMatrixOpen ? 'Mind Matrix' : 'Master Subject'}</h2>
                            <p className="master-view-subtitle">
                                {isMindMatrixOpen
                                    ? 'Interactive study-planning workspace • Organize topics, track hours, and plan deadlines'
                                    : aggregateStats.topicCount === 0
                                        ? 'Combine individual topics from any subject & teacher into one unified workspace'
                                        : `${aggregateStats.topicCount} topic${aggregateStats.topicCount === 1 ? '' : 's'} across ${aggregateStats.subjectCount} subject${aggregateStats.subjectCount === 1 ? '' : 's'} • ${formatDuration(aggregateStats.completedDuration)} / ${formatDuration(aggregateStats.totalDuration)} (${aggregateStats.percentage}%)`
                                }
                            </p>
                        </div>
                    </div>

                    <div className="master-subnav-tabs" role="tablist" aria-label="Master Subject Sections">
                        <button
                            type="button"
                            role="tab"
                            aria-selected={!isMindMatrixOpen}
                            className={`master-subnav-tab ${!isMindMatrixOpen ? 'active' : ''}`}
                            onClick={() => setActiveSubTab('master')}
                        >
                            <i className="fas fa-layer-group"></i> Master Subject
                        </button>
                        <button
                            type="button"
                            className="master-subnav-tab"
                            onClick={() => {
                                if (isMindMatrixOpen) {
                                    setActiveSubTab('master');
                                    setTimeout(() => searchInputRef.current?.focus(), 60);
                                } else if (searchInputRef.current) {
                                    searchInputRef.current.focus();
                                } else {
                                    setIsSelectorOpen(true);
                                }
                            }}
                        >
                            <i className="fas fa-search"></i> Search Topics
                        </button>
                        <button
                            type="button"
                            id="master-mind-matrix-tab-btn"
                            role="tab"
                            aria-selected={isMindMatrixOpen}
                            className={`master-subnav-tab mm-tab ${isMindMatrixOpen ? 'active' : ''}`}
                            onClick={() => setActiveSubTab('mind-matrix')}
                        >
                            <i className="fas fa-brain"></i> Mind Matrix
                        </button>
                    </div>

                    {!isMindMatrixOpen && resolvedTopics.length > 0 && (
                        <div className="master-search-box">
                            <i className="fas fa-search"></i>
                            <input
                                ref={searchInputRef}
                                type="text"
                                placeholder="Search topics, subjects, teachers..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                autoComplete="off"
                            />
                        </div>
                    )}
                </div>

                <div className="master-toolbar-actions">
                    {!isMindMatrixOpen && mmSummary.deadlineIso && mmSummary.showCountdown && (
                        <button
                            type="button"
                            className={`mm-countdown-badge ${mmCountdown.isPast ? 'is-past' : ''}`}
                            onClick={() => setActiveSubTab('mind-matrix')}
                            title="Open Mind Matrix deadline countdown"
                        >
                            <i className="fas fa-hourglass-end"></i>
                            <span>{mmCountdown.shortLabel}</span>
                        </button>
                    )}

                    {!isMindMatrixOpen && (
                        <>
                            <button
                                type="button"
                                id="master-add-topics-btn"
                                className="master-btn-outline"
                                onClick={() => setIsSelectorOpen(true)}
                            >
                                <i className="fas fa-plus-circle"></i> Add Topics
                            </button>

                            <button
                                type="button"
                                id="master-view-playlists-btn"
                                className="master-btn-secondary"
                                onClick={() => setIsAllPlaylistsOpen(true)}
                                title="View, rename, and play all saved playlists"
                            >
                                <i className="fas fa-list-ul"></i> View All Playlists{savedPlaylistsCount > 0 ? ` (${savedPlaylistsCount})` : ''}
                            </button>

                            <button
                                type="button"
                                id="master-make-playlist-btn"
                                className="primary-btn"
                                disabled={resolvedTopics.length === 0}
                                onClick={() => {
                                    setEditingPlaylist(null);
                                    setIsPlaylistModalOpen(true);
                                }}
                                title={resolvedTopics.length === 0 ? 'Add topics first to create a playlist' : 'Create a custom cross-subject playlist'}
                            >
                                <i className="fas fa-play-circle"></i> Make a Playlist
                            </button>
                        </>
                    )}
                </div>
            </div>

            {isMindMatrixOpen ? (
                <MindMatrixWorkspace
                    catalog={catalog}
                    courses={liveCourses}
                    progressTick={progressTick}
                />
            ) : (
                <>
                    {/* Summary Metrics Strip */}
                    {resolvedTopics.length > 0 && (
                        <div className="master-stats-strip">
                            <div className="master-stat-chip">
                                <i className="fas fa-book-open"></i>
                                <span><strong>{aggregateStats.topicCount}</strong> Topics</span>
                            </div>
                            <div className="master-stat-chip">
                                <i className="fas fa-video"></i>
                                <span><strong>{aggregateStats.completedVideos}</strong> / {aggregateStats.totalVideos} Lectures</span>
                            </div>
                            <div className="master-stat-chip">
                                <i className="far fa-clock"></i>
                                <span><strong>{formatDuration(aggregateStats.totalDuration)}</strong> Total &bull; <strong>{formatDuration(aggregateStats.remainingDuration)}</strong> Left</span>
                            </div>
                            <div className="master-stat-chip progress">
                                <div className="master-mini-bar">
                                    <div className="master-mini-fill" style={{ width: `${aggregateStats.percentage}%` }}></div>
                                </div>
                                <strong>{aggregateStats.percentage}%</strong>
                            </div>
                        </div>
                    )}

                    {/* Multi-Subject Filter & Sort Bar */}
                    {resolvedTopics.length > 0 && (
                        <SubjectFilterChips
                            subjects={availableSubjectsInMaster}
                            selectedSubjects={activeSelectedSubjects}
                            onToggleSubject={(sub) => setSelectedSubjects(prev => toggleSubjectFilter(prev, sub))}
                            onClearAll={() => setSelectedSubjects([])}
                            sortMode={sortMode}
                            onSortChange={setSortMode}
                        />
                    )}

                    {/* Main Grid or Empty State */}
                    {resolvedTopics.length === 0 ? (
                        <div className="master-empty-dashboard">
                            <div className="master-empty-card">
                                <div className="master-empty-icon">
                                    <i className="fas fa-layer-group"></i>
                                </div>
                                <h2>Build Your Custom Master Subject</h2>
                                <p>
                                    Select individual topics from multiple subjects and multiple teachers — like Linear Algebra from Mathematics, Set Theory from Discrete Mathematics, and Cache Memory from COA — all in one focused dashboard.
                                </p>
                                <button
                                    type="button"
                                    className="primary-btn"
                                    style={{ padding: '12px 24px', fontSize: '0.95rem' }}
                                    onClick={() => setIsSelectorOpen(true)}
                                >
                                    <i className="fas fa-plus"></i> Add Topics
                                </button>
                            </div>
                        </div>
                    ) : filteredTopics.length === 0 ? (
                        <main className="grid-container">
                            <p id="no-content-message" style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '40px' }}>
                                No matching topics found in your Master Subject.
                            </p>
                        </main>
                    ) : (
                        <main id="master-subject-grid" className="grid-container">
                            {filteredTopics.map(topic => (
                                <MasterTopicCard
                                    key={topic.id}
                                    topic={topic}
                                    onEnterTopic={handleEnterTopic}
                                    onRemoveTopic={handleRemoveTopic}
                                    onUploadThumbnail={handleUploadThumbnail}
                                />
                            ))}
                        </main>
                    )}
                </>
            )}

            {/* Topic Selection Interface Modal */}
            <TopicSelectorModal
                isOpen={isSelectorOpen}
                catalog={catalog}
                initialSelectedTopics={savedTopics}
                onSaveSelection={handleSaveSelection}
                onSaveChanges={handleSaveChanges}
                onClose={() => setIsSelectorOpen(false)}
            />

            {/* Make a Playlist Modal */}
            <MakePlaylistModal
                isOpen={isPlaylistModalOpen}
                topics={resolvedTopics}
                editingPlaylist={editingPlaylist}
                onStartPlaylist={handleStartPlaylist}
                onViewAllPlaylists={() => {
                    setIsPlaylistModalOpen(false);
                    setEditingPlaylist(null);
                    setIsAllPlaylistsOpen(true);
                }}
                onClose={() => {
                    setIsPlaylistModalOpen(false);
                    setEditingPlaylist(null);
                }}
            />

            {/* View All Playlists Modal */}
            <AllPlaylistsModal
                isOpen={isAllPlaylistsOpen}
                onPlayPlaylist={handleStartPlaylist}
                onEditPlaylist={(playlist) => {
                    setIsAllPlaylistsOpen(false);
                    setEditingPlaylist(playlist);
                    setIsPlaylistModalOpen(true);
                }}
                onCreateNew={() => {
                    setIsAllPlaylistsOpen(false);
                    setEditingPlaylist(null);
                    setIsPlaylistModalOpen(true);
                }}
                onClose={() => setIsAllPlaylistsOpen(false)}
            />
        </div>
    );
}
