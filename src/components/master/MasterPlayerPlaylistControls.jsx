import React, { useState, useEffect } from 'react';
import {
    MASTER_PLAYLIST_SORT_OPTIONS,
    toggleSubjectFilter
} from '../../services/masterSubjectService.js';

/**
 * Rendered inside #lecture-menu above #chapter-list whenever a Master Subject
 * Playlist is playing. Lets users sort chapters (Subject-wise, Saved Order,
 * Remaining Length, Completed %) and multi-filter by 1+ subjects right inside
 * the playlist player sidebar without interrupting playback.
 */
export default function MasterPlayerPlaylistControls() {
    const [playerState, setPlayerState] = useState(() => {
        if (typeof window !== 'undefined' && window.__masterSubjectPlayerState) {
            return window.__masterSubjectPlayerState;
        }
        return { mode: null, subjects: [], sortMode: 'default', selectedSubjects: [] };
    });

    useEffect(() => {
        if (typeof window !== 'undefined' && window.__masterSubjectPlayerState) {
            setPlayerState(window.__masterSubjectPlayerState);
        }
        const handlePlayerState = (e) => {
            if (e && e.detail) {
                setPlayerState(e.detail);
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

    return (
        <div className="master-player-playlist-controls" id="master-player-playlist-controls">
            <div className="master-player-playlist-sort-row">
                <label className="master-player-control-label" htmlFor="master-player-playlist-sort">
                    <i className="fas fa-sort-amount-down"></i> Sort Topics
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
