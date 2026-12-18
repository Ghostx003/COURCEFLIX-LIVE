import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { formatDuration } from '../../services/utils.js';

export default function TopicSelectorModal({
    isOpen,
    catalog = [],
    initialSelectedTopics = [],
    onSaveSelection,
    onSaveChanges,
    onClose
}) {
    const [draftMap, setDraftMap] = useState(() => new Map());
    const [activeCourseId, setActiveCourseId] = useState(null);
    const [activeTeacherByCourse, setActiveTeacherByCourse] = useState({});
    const [subjectSearch, setSubjectSearch] = useState('');
    const [topicSearch, setTopicSearch] = useState('');
    const [saveFeedback, setSaveFeedback] = useState('');

    // Initialize draft selections when modal opens
    useEffect(() => {
        if (!isOpen) return;
        const map = new Map();
        (initialSelectedTopics || []).forEach(t => {
            if (t && t.id) {
                map.set(t.id, {
                    id: t.id,
                    courseId: t.courseId,
                    topicPath: t.topicPath || '',
                    subjectName: t.subjectName || '',
                    topicName: t.topicName || '',
                    teacherName: t.teacherName || ''
                });
            }
        });
        setDraftMap(map);
        setSaveFeedback('');
        setSubjectSearch('');
        setTopicSearch('');

        if (catalog.length > 0) {
            setActiveCourseId(prev => {
                if (prev && catalog.some(s => String(s.courseId) === String(prev))) return prev;
                return catalog[0].courseId;
            });
        }
    }, [isOpen, initialSelectedTopics, catalog]);

    // Ensure activeCourseId stays valid and auto-select single teacher if applicable
    const activeSubject = useMemo(() => {
        if (!catalog.length) return null;
        return catalog.find(s => String(s.courseId) === String(activeCourseId)) || catalog[0];
    }, [catalog, activeCourseId]);

    const activeTeacherKey = useMemo(() => {
        if (!activeSubject || !activeSubject.teachers.length) return null;
        const stored = activeTeacherByCourse[String(activeSubject.courseId)];
        if (stored && activeSubject.teachers.some(t => t.teacherKey === stored)) {
            return stored;
        }
        // If there is only 1 teacher for this subject, select it automatically
        if (activeSubject.teachers.length === 1) {
            return activeSubject.teachers[0].teacherKey;
        }
        return null;
    }, [activeSubject, activeTeacherByCourse]);

    const activeTeacher = useMemo(() => {
        if (!activeSubject || !activeTeacherKey) return null;
        return activeSubject.teachers.find(t => t.teacherKey === activeTeacherKey) || null;
    }, [activeSubject, activeTeacherKey]);

    // Count selected topics per subject and per teacher
    const selectedCountByCourse = useMemo(() => {
        const counts = new Map();
        draftMap.forEach(item => {
            const key = String(item.courseId);
            counts.set(key, (counts.get(key) || 0) + 1);
        });
        return counts;
    }, [draftMap]);

    const selectedCountByTeacher = useMemo(() => {
        const counts = new Map();
        if (!activeSubject) return counts;
        activeSubject.teachers.forEach(t => {
            let count = 0;
            t.topics.forEach(topic => {
                if (draftMap.has(topic.id)) count++;
            });
            counts.set(t.teacherKey, count);
        });
        return counts;
    }, [activeSubject, draftMap]);

    const filteredSubjects = useMemo(() => {
        const q = subjectSearch.trim().toLowerCase();
        if (!q) return catalog;
        return catalog.filter(s => s.subjectName.toLowerCase().includes(q));
    }, [catalog, subjectSearch]);

    const filteredTopics = useMemo(() => {
        if (!activeTeacher) return [];
        const q = topicSearch.trim().toLowerCase();
        if (!q) return activeTeacher.topics;
        return activeTeacher.topics.filter(t => t.topicName.toLowerCase().includes(q));
    }, [activeTeacher, topicSearch]);

    if (!isOpen) return null;

    const handleSelectSubject = (courseId) => {
        setActiveCourseId(courseId);
        setTopicSearch('');
    };

    const handleSelectTeacher = (teacherKey) => {
        if (!activeSubject) return;
        setActiveTeacherByCourse(prev => ({
            ...prev,
            [String(activeSubject.courseId)]: teacherKey
        }));
        setTopicSearch('');
    };

    const toggleTopic = (topic) => {
        setDraftMap(prev => {
            const next = new Map(prev);
            if (next.has(topic.id)) {
                next.delete(topic.id);
            } else {
                next.set(topic.id, {
                    id: topic.id,
                    courseId: topic.courseId,
                    topicPath: topic.topicPath || '',
                    subjectName: topic.subjectName,
                    topicName: topic.topicName,
                    teacherName: topic.teacherName
                });
            }
            return next;
        });
        setSaveFeedback('');
    };

    const handleToggleAllVisibleTopics = () => {
        if (!filteredTopics.length) return;
        const allSelected = filteredTopics.every(t => draftMap.has(t.id));
        setDraftMap(prev => {
            const next = new Map(prev);
            if (allSelected) {
                filteredTopics.forEach(t => next.delete(t.id));
            } else {
                filteredTopics.forEach(t => {
                    next.set(t.id, {
                        id: t.id,
                        courseId: t.courseId,
                        topicPath: t.topicPath || '',
                        subjectName: t.subjectName,
                        topicName: t.topicName,
                        teacherName: t.teacherName
                    });
                });
            }
            return next;
        });
        setSaveFeedback('');
    };

    const draftArray = Array.from(draftMap.values());
    const selectedSubjectsCount = selectedCountByCourse.size;

    const handleSaveSelectionClick = () => {
        if (onSaveSelection) {
            onSaveSelection(draftArray);
        }
        setSaveFeedback(`Saved ${draftArray.length} topic${draftArray.length === 1 ? '' : 's'}! You can continue selecting more.`);
    };

    const handleSaveChangesClick = () => {
        if (onSaveChanges) {
            onSaveChanges(draftArray);
        }
    };

    return createPortal(
        <div
            className="modal-overlay master-modal-overlay"
            onClick={(e) => {
                if (e.target === e.currentTarget && onClose) onClose();
            }}
        >
            <div
                className="modal-content master-selector-modal"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div className="master-selector-header">
                    <div>
                        <h2 style={{ display: 'flex', alignItems: 'center', gap: '10px', margin: 0 }}>
                            <span className="master-header-icon">
                                <i className="fas fa-layer-group"></i>
                            </span>
                            Select Topics for Master Subject
                        </h2>
                        <p className="master-selector-subtitle">
                            Step 1: Pick a subject &rarr; Step 2: Choose a teacher &rarr; Step 3: Check any topics across courses
                        </p>
                    </div>
                    <button
                        type="button"
                        className="close-modal-btn"
                        onClick={onClose}
                        title="Close without applying unsaved changes"
                        style={{ position: 'static' }}
                    >
                        &times;
                    </button>
                </div>

                {/* Split Two-Panel Workspace */}
                <div className="master-selector-body">
                    {/* LEFT PANEL – SUBJECT LIST */}
                    <aside className="master-selector-left">
                        <div className="master-panel-label">
                            <span><i className="fas fa-book"></i> Subjects</span>
                            <span className="master-count-pill">{catalog.length}</span>
                        </div>
                        <div className="master-mini-search">
                            <i className="fas fa-search"></i>
                            <input
                                type="text"
                                placeholder="Filter subjects..."
                                value={subjectSearch}
                                onChange={(e) => setSubjectSearch(e.target.value)}
                            />
                        </div>
                        <div className="master-subject-list">
                            {filteredSubjects.length === 0 ? (
                                <div className="master-empty-hint">
                                    {catalog.length === 0 ? 'No courses found in library.' : 'No matching subjects.'}
                                </div>
                            ) : (
                                filteredSubjects.map(sub => {
                                    const isActive = activeSubject && String(sub.courseId) === String(activeSubject.courseId);
                                    const selectedCount = selectedCountByCourse.get(String(sub.courseId)) || 0;
                                    return (
                                        <button
                                            key={sub.courseId}
                                            type="button"
                                            className={`master-subject-item ${isActive ? 'active' : ''} ${selectedCount > 0 ? 'has-selected' : ''}`}
                                            onClick={() => handleSelectSubject(sub.courseId)}
                                        >
                                            <div className="master-subject-item-main">
                                                <span className="master-subject-dot" />
                                                <span className="master-subject-name" title={sub.subjectName}>
                                                    {sub.subjectName}
                                                </span>
                                            </div>
                                            <div className="master-subject-badges">
                                                {selectedCount > 0 && (
                                                    <span className="master-selected-badge" title={`${selectedCount} topic(s) selected`}>
                                                        <i className="fas fa-check"></i> {selectedCount}
                                                    </span>
                                                )}
                                                <span className="master-topic-total" title={`${sub.totalTopics} total topics`}>
                                                    {sub.totalTopics}
                                                </span>
                                            </div>
                                        </button>
                                    );
                                })
                            )}
                        </div>
                    </aside>

                    {/* RIGHT PANEL – TEACHER & TOPIC SELECTION */}
                    <section className="master-selector-right">
                        {!activeSubject ? (
                            <div className="master-empty-panel">
                                <i className="fas fa-hand-pointer"></i>
                                <h3>Select a Subject</h3>
                                <p>Choose a subject from the left panel to browse its teachers and topics.</p>
                            </div>
                        ) : (
                            <>
                                {/* Step 2: Teachers */}
                                <div className="master-step-section">
                                    <div className="master-step-header">
                                        <span className="master-step-badge">Step 2</span>
                                        <h3>Select Teacher in {activeSubject.subjectName}</h3>
                                        <span className="master-step-meta">
                                            {activeSubject.teachers.length} teacher{activeSubject.teachers.length === 1 ? '' : 's'}
                                        </span>
                                    </div>
                                    <div className="master-teacher-grid">
                                        {activeSubject.teachers.map(teacher => {
                                            const isTeacherSelected = activeTeacherKey === teacher.teacherKey;
                                            const tSelectedCount = selectedCountByTeacher.get(teacher.teacherKey) || 0;
                                            return (
                                                <button
                                                    key={teacher.teacherKey}
                                                    type="button"
                                                    className={`master-teacher-card ${isTeacherSelected ? 'active' : ''} ${tSelectedCount > 0 ? 'has-selected' : ''}`}
                                                    onClick={() => handleSelectTeacher(teacher.teacherKey)}
                                                >
                                                    <div className="master-teacher-avatar">
                                                        {teacher.teacherName.charAt(0).toUpperCase()}
                                                    </div>
                                                    <div className="master-teacher-info">
                                                        <span className="master-teacher-name">{teacher.teacherName}</span>
                                                        <span className="master-teacher-sub">
                                                            {teacher.topics.length} topic{teacher.topics.length === 1 ? '' : 's'}
                                                            {tSelectedCount > 0 ? ` • ${tSelectedCount} selected` : ''}
                                                        </span>
                                                    </div>
                                                    {tSelectedCount > 0 && (
                                                        <span className="master-teacher-check">
                                                            {tSelectedCount}
                                                        </span>
                                                    )}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                {/* Step 3: Topics Checklist */}
                                <div className="master-step-section master-topics-section">
                                    {!activeTeacher ? (
                                        <div className="master-empty-panel compact">
                                            <i className="fas fa-chalkboard-teacher"></i>
                                            <h3>Choose a Teacher Above</h3>
                                            <p>Select any teacher from {activeSubject.subjectName} to view and check their available topics.</p>
                                        </div>
                                    ) : (
                                        <>
                                            <div className="master-step-header">
                                                <span className="master-step-badge">Step 3</span>
                                                <h3>Topics by {activeTeacher.teacherName}</h3>
                                                <div className="master-topic-actions">
                                                    <div className="master-mini-search inline">
                                                        <i className="fas fa-search"></i>
                                                        <input
                                                            type="text"
                                                            placeholder="Filter topics..."
                                                            value={topicSearch}
                                                            onChange={(e) => setTopicSearch(e.target.value)}
                                                        />
                                                    </div>
                                                    <button
                                                        type="button"
                                                        className="master-text-btn"
                                                        onClick={handleToggleAllVisibleTopics}
                                                    >
                                                        {filteredTopics.length > 0 && filteredTopics.every(t => draftMap.has(t.id))
                                                            ? 'Deselect All'
                                                            : 'Select All'}
                                                    </button>
                                                </div>
                                            </div>

                                            <div className="master-topics-checklist">
                                                {filteredTopics.length === 0 ? (
                                                    <div className="master-empty-hint">No matching topics found.</div>
                                                ) : (
                                                    filteredTopics.map(topic => {
                                                        const isChecked = draftMap.has(topic.id);
                                                        const pct = Math.round(topic.stats?.percentage || 0);
                                                        return (
                                                            <label
                                                                key={topic.id}
                                                                className={`master-topic-check-row ${isChecked ? 'checked' : ''}`}
                                                            >
                                                                <input
                                                                    type="checkbox"
                                                                    checked={isChecked}
                                                                    onChange={() => toggleTopic(topic)}
                                                                />
                                                                <span className="master-custom-checkbox">
                                                                    <i className="fas fa-check"></i>
                                                                </span>
                                                                <div className="master-topic-check-info">
                                                                    <span className="master-topic-check-name">{topic.topicName}</span>
                                                                    <span className="master-topic-check-meta">
                                                                        <span><i className="fas fa-video"></i> {topic.stats?.total || 0} videos</span>
                                                                        <span>&bull;</span>
                                                                        <span><i className="far fa-clock"></i> {formatDuration(topic.stats?.totalDuration || 0)}</span>
                                                                        <span>&bull;</span>
                                                                        <span>{pct}% done</span>
                                                                    </span>
                                                                </div>
                                                            </label>
                                                        );
                                                    })
                                                )}
                                            </div>
                                        </>
                                    )}
                                </div>
                            </>
                        )}
                    </section>
                </div>

                {/* Footer with Save Selection vs Save Changes */}
                <div className="master-selector-footer">
                    <div className="master-selection-summary">
                        <span className="master-summary-pill">
                            <i className="fas fa-check-double"></i>
                            <strong>{draftArray.length}</strong> topic{draftArray.length === 1 ? '' : 's'} selected across <strong>{selectedSubjectsCount}</strong> subject{selectedSubjectsCount === 1 ? '' : 's'}
                        </span>
                        {saveFeedback && (
                            <span className="master-save-feedback">
                                <i className="fas fa-check-circle"></i> {saveFeedback}
                            </span>
                        )}
                    </div>
                    <div className="master-footer-buttons">
                        <button
                            type="button"
                            className="master-btn-secondary"
                            onClick={onClose}
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            className="master-btn-outline"
                            onClick={handleSaveSelectionClick}
                            title="Save current selections and keep choosing topics from other subjects"
                        >
                            <i className="fas fa-bookmark"></i> Save Selection
                        </button>
                        <button
                            type="button"
                            className="primary-btn"
                            onClick={handleSaveChangesClick}
                            title="Finalize selections and update your Master Subject dashboard"
                        >
                            <i className="fas fa-check"></i> Save Changes
                        </button>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
}
