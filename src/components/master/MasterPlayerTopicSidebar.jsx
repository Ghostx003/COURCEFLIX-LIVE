import React, { useState, useEffect, useMemo } from 'react';
import { useCourses } from '../../hooks/useCourses.js';
import {
    loadMasterSubjectTopics,
    resolveMasterSubjectTopics,
    MASTER_UPDATED_EVENT
} from '../../services/masterSubjectService.js';

export default function MasterPlayerTopicSidebar() {
    const { courses } = useCourses();
    const [playerState, setPlayerState] = useState(() => {
        if (typeof window !== 'undefined' && window.__masterSubjectPlayerState) {
            return window.__masterSubjectPlayerState;
        }
        return { mode: null, courseId: null, topicPath: '' };
    });
    const [savedTopics, setSavedTopics] = useState(() => loadMasterSubjectTopics());
    const [progressTick, setProgressTick] = useState(0);
    const [isCollapsed, setIsCollapsed] = useState(true);
    const [topicQuery, setTopicQuery] = useState('');

    // Start minimized whenever entering or switching topics so the topic video playlist stays expanded & prominent
    useEffect(() => {
        if (playerState?.mode === 'topic') {
            setIsCollapsed(true);
            setTopicQuery('');
        }
    }, [playerState?.mode, playerState?.courseId, playerState?.topicPath]);

    useEffect(() => {
        const handlePlayerState = (e) => {
            if (e && e.detail) {
                setPlayerState(e.detail);
            }
        };
        const handleTopicsUpdated = () => {
            setSavedTopics(loadMasterSubjectTopics());
        };
        const handleProgressUpdated = () => {
            setProgressTick(t => t + 1);
        };

        window.addEventListener('master-subject:player-state', handlePlayerState);
        window.addEventListener(MASTER_UPDATED_EVENT, handleTopicsUpdated);
        window.addEventListener('courseflix:progress-updated', handleProgressUpdated);
        window.addEventListener('courseflix:data-updated', handleProgressUpdated);

        return () => {
            window.removeEventListener('master-subject:player-state', handlePlayerState);
            window.removeEventListener(MASTER_UPDATED_EVENT, handleTopicsUpdated);
            window.removeEventListener('courseflix:progress-updated', handleProgressUpdated);
            window.removeEventListener('courseflix:data-updated', handleProgressUpdated);
        };
    }, []);

    const resolvedTopics = useMemo(() => {
        if (playerState?.mode !== 'topic') return [];
        const liveCourses = (courses && courses.length > 0)
            ? courses
            : (typeof window !== 'undefined' && Array.isArray(window.courses) ? window.courses : []);
        return resolveMasterSubjectTopics(savedTopics, liveCourses);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [playerState?.mode, savedTopics, courses, progressTick]);

    // Group resolved topics by Subject Name preserving order
    const subjectGroups = useMemo(() => {
        const q = topicQuery.trim().toLowerCase();
        const groups = [];
        const map = new Map();
        resolvedTopics.forEach(topic => {
            if (q) {
                const match =
                    (topic.topicName || '').toLowerCase().includes(q) ||
                    (topic.subjectName || '').toLowerCase().includes(q) ||
                    (topic.teacherName || '').toLowerCase().includes(q);
                if (!match) return;
            }
            const key = topic.subjectName || 'Subject';
            if (!map.has(key)) {
                const group = { subjectName: key, topics: [] };
                map.set(key, group);
                groups.push(group);
            }
            map.get(key).topics.push(topic);
        });
        return groups;
    }, [resolvedTopics, topicQuery]);

    if (playerState?.mode !== 'topic' || resolvedTopics.length === 0) {
        return null;
    }

    const handleSwitchTopic = (topic) => {
        if (typeof window.renderMasterTopicPlayer === 'function') {
            window.renderMasterTopicPlayer(topic.courseId, topic.topicPath || '');
        }
    };

    return (
        <div className={`master-player-topics-panel ${isCollapsed ? 'collapsed' : 'expanded'}`}>
            <button
                type="button"
                className="master-player-topics-header"
                onClick={() => setIsCollapsed(prev => !prev)}
                title={isCollapsed ? 'Expand Master Subject Topics' : 'Minimize Master Subject Topics'}
            >
                <div className="master-player-topics-title">
                    <span className="master-player-master-badge">
                        <i className="fas fa-layer-group"></i> MASTER
                    </span>
                    <span className="master-player-topics-label">All Topics</span>
                    <span className="master-count-pill">{resolvedTopics.length}</span>
                </div>
                <span className="master-player-toggle-hint">
                    <span>{isCollapsed ? 'Switch Topic' : 'Hide'}</span>
                    <i className={`fas fa-chevron-${isCollapsed ? 'up' : 'down'}`}></i>
                </span>
            </button>

            {!isCollapsed && (
                <>
                    {resolvedTopics.length > 5 && (
                        <div className="master-player-topics-search-wrap">
                            <div className="master-mini-search compact">
                                <i className="fas fa-search"></i>
                                <input
                                    type="text"
                                    placeholder="Jump to topic or subject..."
                                    value={topicQuery}
                                    onChange={(e) => setTopicQuery(e.target.value)}
                                />
                            </div>
                        </div>
                    )}

                    <div className="master-player-topics-list">
                        {subjectGroups.length === 0 ? (
                            <p style={{ margin: '10px 6px', fontSize: '0.78rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
                                No matching topics found.
                            </p>
                        ) : (
                            subjectGroups.map(group => (
                                <div key={group.subjectName} className="master-player-subject-group">
                                    <div className="master-player-subject-label">
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                            <i className="fas fa-book-open"></i>
                                            <span>{group.subjectName}</span>
                                        </span>
                                        <span className="master-player-subject-count">{group.topics.length}</span>
                                    </div>
                                    <div className="master-player-topic-items">
                                        {group.topics.map(topic => {
                                            const isActive =
                                                String(playerState.courseId) === String(topic.courseId) &&
                                                String(playerState.topicPath || '') === String(topic.topicPath || '');
                                            const pct = Math.round(topic.stats?.percentage || 0);
                                            return (
                                                <button
                                                    key={topic.id}
                                                    type="button"
                                                    className={`master-player-topic-btn ${isActive ? 'active' : ''}`}
                                                    onClick={() => handleSwitchTopic(topic)}
                                                >
                                                    <div className="master-player-topic-row-top">
                                                        <div className="master-player-topic-main">
                                                            <span className="master-player-topic-name" title={topic.topicName}>
                                                                {topic.topicName}
                                                            </span>
                                                            <span className="master-player-topic-teacher">
                                                                {topic.teacherName}
                                                            </span>
                                                        </div>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                                                            {isActive && <span className="master-active-dot-pill">PLAYING</span>}
                                                            <span className="master-player-topic-progress">
                                                                {topic.stats?.completed || 0}/{topic.stats?.total || 0} ({pct}%)
                                                            </span>
                                                        </div>
                                                    </div>
                                                    <div className="master-player-topic-mini-bar">
                                                        <div style={{ width: `${pct}%` }}></div>
                                                    </div>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            ))
                        )}
                    </div>
                </>
            )}
        </div>
    );
}
