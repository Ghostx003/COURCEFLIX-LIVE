import React from 'react';
import { formatDuration } from '../../services/utils.js';

export default function MasterTopicCard({
    topic,
    onEnterTopic,
    onRemoveTopic,
    onUploadThumbnail
}) {
    const stats = topic.stats || {
        total: 0,
        completed: 0,
        percentage: 0,
        totalDuration: 0,
        completedDuration: 0,
        remainingDuration: 0
    };

    const pct = Math.min(100, Math.round(stats.percentage || 0));

    return (
        <div
            className="course-card master-topic-card"
            data-id={topic.courseId}
            data-subfolder={topic.topicPath || ''}
        >
            {/* Thumbnail Box */}
            <div
                className={`thumbnail-placeholder ${topic.thumbnail ? 'has-thumbnail' : ''}`}
                data-id={topic.courseId}
                data-subfolder={topic.topicPath || ''}
                style={topic.thumbnail ? { backgroundImage: `url('${topic.thumbnail}')` } : {}}
                onClick={(e) => {
                    e.stopPropagation();
                    if (e.target.closest('button')) return;
                    if (onUploadThumbnail) onUploadThumbnail(topic);
                }}
                title="Click to set thumbnail"
            >
                <i className="fas fa-book-open"></i>

                {/* Subject Badge Overlay */}
                <span className="master-card-subject-badge" title={`Subject: ${topic.subjectName}`}>
                    {topic.subjectName}
                </span>

                <button
                    type="button"
                    className="remove-course-btn"
                    title="Remove topic from Master Subject"
                    onClick={(e) => {
                        e.stopPropagation();
                        if (onRemoveTopic) onRemoveTopic(topic.id);
                    }}
                >
                    <i className="fas fa-times"></i>
                </button>
            </div>

            {/* Topic Info */}
            <div className="course-info">
                <div>
                    <h3 title={topic.topicName} style={{ cursor: 'default' }}>
                        {topic.topicName}
                    </h3>

                    <div className="course-extra-info">
                        <div className="course-faculty" style={{ cursor: 'default' }} title={`Teacher: ${topic.teacherName}`}>
                            <i className="fas fa-chalkboard-teacher" style={{ marginRight: '5px', color: 'var(--accent-primary)', fontSize: '0.78rem' }}></i>
                            {topic.teacherName || 'General Faculty'}
                        </div>
                        <span className="master-card-pct-pill">{pct}%</span>
                    </div>

                    <p className="course-meta">
                        <span className="master-card-video-pill">{stats.total} video{stats.total === 1 ? '' : 's'}</span>
                    </p>

                    <div className="course-duration-wrapper master-duration-row">
                        <span className="master-remaining-pill" title="Remaining duration left">
                            <i className="far fa-clock"></i> {formatDuration(stats.remainingDuration)} left
                        </span>
                        <span className="master-total-muted">
                            / {formatDuration(stats.totalDuration)} total
                        </span>
                    </div>
                </div>

                <div className="course-progress-container">
                    <div className="course-progress-bar">
                        <div className="course-progress-fill" style={{ width: `${pct}%` }}></div>
                    </div>
                    <div className="course-progress-text">
                        {stats.completed} / {stats.total} lectures completed
                    </div>
                </div>

                <button
                    type="button"
                    className="enter-course-btn"
                    onClick={(e) => {
                        e.stopPropagation();
                        if (onEnterTopic) onEnterTopic(topic);
                    }}
                >
                    Open Topic Videos
                </button>
            </div>
        </div>
    );
}
