import React from 'react';
import { MASTER_SORT_OPTIONS } from '../../services/masterSubjectService.js';

/**
 * Reusable multi-subject filter chip bar + sort mode selector
 * used across Master Subject dashboard, Make Playlist, and All Playlists views.
 */
export default function SubjectFilterChips({
    subjects = [],
    selectedSubjects = [],
    onToggleSubject,
    onClearAll,
    sortMode = 'default',
    onSortChange,
    sortOptions = MASTER_SORT_OPTIONS,
    compact = false
}) {
    if (subjects.length === 0 && !onSortChange) return null;

    const hasFilter = selectedSubjects.length > 0;

    return (
        <div className={`master-filter-sort-bar ${compact ? 'compact' : ''}`}>
            {subjects.length > 0 && (
                <div className="master-subject-chips-wrap" role="group" aria-label="Filter by subjects">
                    <span className="master-filter-label">
                        <i className="fas fa-filter"></i> Filter Subjects:
                    </span>
                    <button
                        type="button"
                        className={`master-filter-chip ${!hasFilter ? 'active' : ''}`}
                        onClick={onClearAll}
                    >
                        All ({subjects.length})
                    </button>
                    {subjects.map(sub => {
                        const isActive = selectedSubjects.includes(sub);
                        return (
                            <button
                                key={sub}
                                type="button"
                                className={`master-filter-chip ${isActive ? 'active' : ''}`}
                                onClick={() => onToggleSubject(sub)}
                                title={isActive ? `Remove ${sub} filter` : `Include ${sub} in filter`}
                            >
                                {isActive && <i className="fas fa-check"></i>}
                                <span>{sub}</span>
                            </button>
                        );
                    })}
                    {hasFilter && (
                        <span className="master-filter-active-count">
                            {selectedSubjects.length} selected
                        </span>
                    )}
                </div>
            )}

            {onSortChange && (
                <div className="master-sort-wrap">
                    <label className="master-sort-label">
                        <i className="fas fa-sort-amount-down"></i>
                        <span>Sort:</span>
                    </label>
                    <select
                        className="master-subject-filter"
                        value={sortMode}
                        onChange={(e) => onSortChange(e.target.value)}
                        title="Sort items"
                    >
                        {sortOptions.map(opt => (
                            <option key={opt.value} value={opt.value}>
                                {opt.label}
                            </option>
                        ))}
                    </select>
                </div>
            )}
        </div>
    );
}
