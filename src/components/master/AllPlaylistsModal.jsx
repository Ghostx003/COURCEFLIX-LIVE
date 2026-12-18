import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { formatDuration, showToast } from '../../services/utils.js';
import {
    loadSavedMasterPlaylists,
    renameMasterPlaylistEntry,
    deleteMasterPlaylistEntry,
    saveMasterPlaylist,
    computePlaylistProgress,
    getMasterPlaylistHash,
    getMasterPlaylistUrl,
    sortSavedPlaylists,
    toggleSubjectFilter,
    MASTER_PLAYLISTS_UPDATED_EVENT
} from '../../services/masterSubjectService.js';
import SubjectFilterChips from './SubjectFilterChips.jsx';

function formatCreatedDate(isoStr) {
    if (!isoStr) return 'Unknown date';
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return 'Unknown date';
    const datePart = d.toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
        year: 'numeric'
    });
    const timePart = d.toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit'
    });
    return `${datePart} • ${timePart}`;
}

export default function AllPlaylistsModal({
    isOpen,
    onPlayPlaylist,
    onEditPlaylist,
    onCreateNew,
    onClose
}) {
    const [playlists, setPlaylists] = useState(() => loadSavedMasterPlaylists());
    const [editingId, setEditingId] = useState(null);
    const [nameInput, setNameInput] = useState('');
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedSubjects, setSelectedSubjects] = useState([]);
    const [sortMode, setSortMode] = useState('default');
    const [progressTick, setProgressTick] = useState(0);
    const editInputRef = useRef(null);

    useEffect(() => {
        if (!isOpen) return;
        setPlaylists(loadSavedMasterPlaylists());
        setEditingId(null);
        setSearchQuery('');
        setSelectedSubjects([]);
        setSortMode('default');
    }, [isOpen]);

    useEffect(() => {
        const syncLists = () => setPlaylists(loadSavedMasterPlaylists());
        const syncProgress = () => setProgressTick(t => t + 1);

        window.addEventListener(MASTER_PLAYLISTS_UPDATED_EVENT, syncLists);
        window.addEventListener('courseflix:progress-updated', syncProgress);
        window.addEventListener('courseflix:data-updated', syncProgress);

        return () => {
            window.removeEventListener(MASTER_PLAYLISTS_UPDATED_EVENT, syncLists);
            window.removeEventListener('courseflix:progress-updated', syncProgress);
            window.removeEventListener('courseflix:data-updated', syncProgress);
        };
    }, []);

    useEffect(() => {
        if (editingId && editInputRef.current) {
            editInputRef.current.focus();
            editInputRef.current.select();
        }
    }, [editingId]);

    const playlistsWithStats = useMemo(() => {
        if (!isOpen) return [];
        return playlists.map(playlist => ({
            playlist,
            stats: computePlaylistProgress(playlist.items)
        }));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, playlists, progressTick]);

    const availableSubjects = useMemo(() => {
        const set = new Set();
        playlistsWithStats.forEach(({ stats }) => {
            (stats.subjects || []).forEach(sub => set.add(sub));
        });
        return Array.from(set).sort((a, b) => a.localeCompare(b));
    }, [playlistsWithStats]);

    const activeSelectedSubjects = useMemo(() => {
        return selectedSubjects.filter(sub => availableSubjects.includes(sub));
    }, [selectedSubjects, availableSubjects]);

    const visiblePlaylists = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        const filtered = playlistsWithStats.filter(({ playlist, stats }) => {
            if (activeSelectedSubjects.length > 0) {
                const playlistSubjects = stats.subjects || [];
                const matchesSubject = activeSelectedSubjects.some(sub => playlistSubjects.includes(sub));
                if (!matchesSubject) return false;
            }
            if (q && !(playlist.name || '').toLowerCase().includes(q)) {
                return false;
            }
            return true;
        });
        return sortSavedPlaylists(filtered, sortMode);
    }, [playlistsWithStats, activeSelectedSubjects, searchQuery, sortMode]);

    if (!isOpen) return null;

    const startRename = (playlist) => {
        setEditingId(playlist.id);
        setNameInput(playlist.name || '');
    };

    const commitRename = (playlist) => {
        const trimmed = nameInput.trim();
        setEditingId(null);
        if (trimmed && trimmed !== playlist.name) {
            const updated = renameMasterPlaylistEntry(playlist.id, trimmed);
            setPlaylists(updated);
            showToast('Playlist renamed');
        }
    };

    const handleDelete = (playlist) => {
        const updated = deleteMasterPlaylistEntry(playlist.id);
        setPlaylists(updated);
        showToast(`Deleted "${playlist.name}"`);
    };

    const handlePlay = (playlist) => {
        if (!playlist || !Array.isArray(playlist.items) || playlist.items.length === 0) {
            showToast('This playlist has no videos.', true);
            return;
        }
        saveMasterPlaylist(playlist.items);
        if (onPlayPlaylist) {
            onPlayPlaylist({ items: playlist.items, playlistId: playlist.id });
        }
    };

    const handleCopyUrl = (playlist) => {
        const url = getMasterPlaylistUrl(playlist.id);
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url)
                .then(() => showToast('Playlist URL copied! You can bookmark it or open it directly.'))
                .catch(() => showToast(url));
        } else {
            showToast(url);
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
                className="modal-content master-playlist-modal"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div className="master-selector-header">
                    <div>
                        <h2 style={{ display: 'flex', alignItems: 'center', gap: '10px', margin: 0 }}>
                            <span className="master-header-icon playlist">
                                <i className="fas fa-list-ul"></i>
                            </span>
                            All Saved Playlists
                        </h2>
                        <p className="master-selector-subtitle">
                            Double-click any playlist name to rename it, or click Play to start watching.
                        </p>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        {onCreateNew && (
                            <button
                                type="button"
                                className="master-btn-outline"
                                onClick={onCreateNew}
                            >
                                <i className="fas fa-plus"></i> New Playlist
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

                {/* Body */}
                <div className="master-playlist-body">
                    {playlists.length > 0 && (
                        <>
                            <div className="master-mini-search" style={{ width: '100%' }}>
                                <i className="fas fa-search"></i>
                                <input
                                    type="text"
                                    placeholder="Search saved playlists..."
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                />
                            </div>
                            <SubjectFilterChips
                                subjects={availableSubjects}
                                selectedSubjects={activeSelectedSubjects}
                                onToggleSubject={(sub) => setSelectedSubjects(prev => toggleSubjectFilter(prev, sub))}
                                onClearAll={() => setSelectedSubjects([])}
                                sortMode={sortMode}
                                onSortChange={setSortMode}
                                compact
                            />
                        </>
                    )}

                    {visiblePlaylists.length === 0 ? (
                        <div className="master-empty-panel compact">
                            <i className="fas fa-list-alt"></i>
                            <h3>{playlists.length === 0 ? 'No Saved Playlists Yet' : 'No Matching Playlists'}</h3>
                            <p>
                                {playlists.length === 0
                                    ? 'Create a custom playlist from your Master Subject topics to see it saved here.'
                                    : 'Try adjusting your subject filter or search term.'}
                            </p>
                            {playlists.length === 0 && onCreateNew && (
                                <button
                                    type="button"
                                    className="primary-btn"
                                    style={{ marginTop: '12px' }}
                                    onClick={onCreateNew}
                                >
                                    <i className="fas fa-plus"></i> Make a Playlist
                                </button>
                            )}
                        </div>
                    ) : (
                        <div className="master-saved-playlists-list">
                            {visiblePlaylists.map(({ playlist, stats }, idx) => {
                                const isEditing = editingId === playlist.id;
                                const playlistHash = getMasterPlaylistHash(playlist.id);

                                return (
                                    <div key={playlist.id} className="master-saved-playlist-row">
                                        <div className="master-saved-playlist-index">
                                            #{idx + 1}
                                        </div>

                                        <div className="master-saved-playlist-main">
                                            {isEditing ? (
                                                <input
                                                    ref={editInputRef}
                                                    type="text"
                                                    className="master-playlist-rename-input"
                                                    value={nameInput}
                                                    onChange={(e) => setNameInput(e.target.value)}
                                                    onBlur={() => commitRename(playlist)}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter') commitRename(playlist);
                                                        if (e.key === 'Escape') setEditingId(null);
                                                    }}
                                                />
                                            ) : (
                                                <div
                                                    className="master-saved-playlist-name"
                                                    onDoubleClick={() => startRename(playlist)}
                                                    title="Double-click to rename"
                                                >
                                                    <span>{playlist.name}</span>
                                                    <span className="master-rename-hint">
                                                        <i className="fas fa-pen"></i> double-click to rename
                                                    </span>
                                                </div>
                                            )}

                                            <div
                                                className={`master-saved-playlist-meta ${onEditPlaylist ? 'clickable' : ''}`}
                                                onClick={() => {
                                                    if (onEditPlaylist) onEditPlaylist(playlist);
                                                }}
                                                title={onEditPlaylist ? 'Click to add, remove, or reorder topics before playing' : undefined}
                                            >
                                                {(stats.subjects || []).slice(0, 3).map(sub => (
                                                    <span key={sub} className="master-subject-chip">{sub}</span>
                                                ))}
                                                <span>
                                                    <i className="far fa-calendar-alt"></i> {formatCreatedDate(playlist.createdAt)}
                                                </span>
                                                <span>&bull;</span>
                                                <span>
                                                    <i className="fas fa-layer-group"></i> {stats.topicCount} topic{stats.topicCount === 1 ? '' : 's'}
                                                </span>
                                                <span>&bull;</span>
                                                <span>
                                                    <i className="fas fa-video"></i> {stats.remainingLectures} left / {stats.totalLectures}
                                                </span>
                                                <span>&bull;</span>
                                                <span className="master-remaining-pill" title="Remaining duration of uncompleted videos">
                                                    <i className="far fa-clock"></i> {formatDuration(stats.remainingDuration)} left
                                                </span>
                                                <span style={{ color: 'var(--accent-primary)', fontWeight: 700 }}>
                                                    {stats.percentage}%
                                                </span>
                                            </div>

                                            <div className="master-playlist-row-progress">
                                                <div style={{ width: `${Math.min(100, stats.percentage || 0)}%` }}></div>
                                            </div>

                                            <div className="master-playlist-link-row">
                                                <a
                                                    href={playlistHash}
                                                    className="master-playlist-url-link"
                                                    onClick={(e) => {
                                                        e.preventDefault();
                                                        handlePlay(playlist);
                                                    }}
                                                    title="Direct bookmarkable URL (click to open or right-click to bookmark)"
                                                >
                                                    <i className="fas fa-link"></i> {playlistHash}
                                                </a>
                                                <button
                                                    type="button"
                                                    className="master-copy-url-btn"
                                                    onClick={() => handleCopyUrl(playlist)}
                                                    title="Copy full playlist URL"
                                                >
                                                    <i className="fas fa-copy"></i> Copy URL
                                                </button>
                                            </div>
                                        </div>

                                        <div className="master-saved-playlist-actions">
                                            {onEditPlaylist && (
                                                <button
                                                    type="button"
                                                    className="master-btn-outline master-edit-list-btn"
                                                    onClick={() => onEditPlaylist(playlist)}
                                                    title="Add, remove, or reorder topics before playing"
                                                >
                                                    <i className="fas fa-sliders-h"></i> Edit
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                className="primary-btn master-play-list-btn"
                                                onClick={() => handlePlay(playlist)}
                                                title="Play this playlist"
                                            >
                                                <i className="fas fa-play"></i> Play
                                            </button>
                                            <button
                                                type="button"
                                                className="master-delete-list-btn"
                                                onClick={() => handleDelete(playlist)}
                                                title="Delete playlist"
                                            >
                                                <i className="fas fa-trash-alt"></i>
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="master-selector-footer">
                    <div className="master-selection-summary">
                        <span className="master-summary-pill">
                            <i className="fas fa-folder-open"></i>
                            <strong>{playlists.length}</strong> saved playlist{playlists.length === 1 ? '' : 's'}
                        </span>
                    </div>
                    <div className="master-footer-buttons">
                        <button type="button" className="master-btn-secondary" onClick={onClose}>
                            Close
                        </button>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
}
