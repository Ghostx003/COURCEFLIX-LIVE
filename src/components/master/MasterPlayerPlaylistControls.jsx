import React, { useState, useEffect } from 'react';
import {
    MASTER_PLAYLIST_SORT_OPTIONS,
    toggleSubjectFilter
} from '../../services/masterSubjectService.js';

/**
 * Rendered inside #lecture-menu above #chapter-list whenever a Master Subject
 * Playlist is playing. Features a clear MASTER PLAYLIST distinction header,
 * quick expand/collapse controls, sort selector, and multi-subject filter chips.
 */
export default function MasterPlayerPlaylistControls() {
    const [playerState, setPlayerState] = useState(() => {
        if (typeof window !== 'undefined' && window.__masterSubjectPlayerState) {
            return window.__masterSubjectPlayerState;
        }
        return { mode: null, subjects: [], sortMode: 'default', selectedSubjects: [], totalTopics: 0, visibleTopics: 0 };
    });
    const [allExpanded, setAllExpanded] = useState(false);

    useEffect(() => {
        if (typeof window !== 'undefined' && window.__masterSubjectPlayerState) {
            setPlayerState(window.__masterSubjectPlayerState);
        }
        const handlePlayerState = (e) => {
            if (e && e.detail) {
                setPlayerState(e.detail);
                if (e.detail.mode === 'playlist') {
                    setAllExpanded(false);
                }
            }
        };
        window.addEventListener('master-subject:player-state', handlePlayerState);
        return () => window.removeEventListener('master-subject:player-state', handlePlayerState);
    }, []);

    if (playerState?.mode !== 'playlist') {
        return null;
    }

    const subjects = Array.isArray(playerState.subjects) ? playerState.subjects : [];
    const selectedSubjects = Array.isArray(playerState.selectedSubjects) ? playerState.selectedSubjects : [];
    const sortMode = playerState.sortMode || 'default';
    const hasFilter = selectedSubjects.length > 0;
    const totalTopics = playerState.totalTopics || 0;
    const visibleTopics = playerState.visibleTopics ?? totalTopics;

    const handleSortChange = (nextSort) => {
        if (typeof window.updateMasterPlaylistViewOptions === 'function') {
            window.updateMasterPlaylistViewOptions({ sortMode: nextSort });
        }
    };

    const handleToggleSubject = (sub) => {
        const nextSubjects = toggleSubjectFilter(selectedSubjects, sub);
        if (typeof window.updateMasterPlaylistViewOptions === 'function') {
            window.updateMasterPlaylistViewOptions({ selectedSubjects: nextSubjects });
        }
    };

    const handleClearSubjects = () => {
        if (typeof window.updateMasterPlaylistViewOptions === 'function') {
            window.updateMasterPlaylistViewOptions({ selectedSubjects: [] });
        }
    };

    const handleToggleAllChapters = () => {
        const next = !allExpanded;
        setAllExpanded(next);
        if (typeof window.toggleAllMasterPlaylistChapters === 'function') {
            window.toggleAllMasterPlaylistChapters(next);
        }
    };

    return (
        <div className="master-player-playlist-controls" id="master-player-playlist-controls">
            <div className="master-player-playlist-banner">
                <div className="master-player-banner-left">
                    <span className="master-player-master-badge">
                        <i className="fas fa-layer-group"></i> MASTER PLAYLIST
                    </span>
                    {totalTopics > 0 && (
                        <span className="master-count-pill">
                            {hasFilter ? `${visibleTopics}/${totalTopics} topics` : `${totalTopics} topic${totalTopics === 1 ? '' : 's'}`}
                        </span>
                    )}
                </div>
                {totalTopics > 1 && (
                    <button
                        type="button"
                        className="master-sidebar-mini-btn"
                        onClick={handleToggleAllChapters}
                        title={allExpanded ? 'Collapse all topic chapters' : 'Expand all topic chapters'}
                    >
                        <i className={`fas fa-${allExpanded ? 'compress-alt' : 'expand-alt'}`}></i>
                        <span>{allExpanded ? 'Collapse' : 'Expand'}</span>
                    </button>
                )}
            </div>

            <div className="master-player-playlist-sort-row">
                <label className="master-player-control-label" htmlFor="master-player-playlist-sort">
                    <i className="fas fa-sort-amount-down"></i> Sort
                </label>
                <select
                    id="master-player-playlist-sort"
                    className="master-player-playlist-select"
                    value={sortMode}
                    onChange={(e) => handleSortChange(e.target.value)}
                >
                    {MASTER_PLAYLIST_SORT_OPTIONS.map(opt => (
                        <option key={opt.value} value={opt.value}>
                            {opt.label}
                        </option>
                    ))}
                </select>
            </div>

            {subjects.length > 1 && (
                <div className="master-player-playlist-chips" role="group" aria-label="Filter playlist by subjects">
                    <button
                        type="button"
                        className={`master-filter-chip compact ${!hasFilter ? 'active' : ''}`}
                        onClick={handleClearSubjects}
                    >
                        All ({subjects.length})
                    </button>
                    {subjects.map(sub => {
                        const isActive = selectedSubjects.includes(sub);
                        return (
                            <button
                                key={sub}
                                type="button"
                                className={`master-filter-chip compact ${isActive ? 'active' : ''}`}
                                onClick={() => handleToggleSubject(sub)}
                                title={isActive ? `Remove ${sub} filter` : `Include ${sub}`}
                            >
                                {isActive && <i className="fas fa-check"></i>}
                                <span>{sub}</span>
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
