import React, { memo } from 'react';

const DoubtsView = memo(function DoubtsView() {
  return (
    <div id="doubts-view" className="view">
        <div id="doubts-list-container">
            <div className="doubts-overview-header">
                <div className="doubts-overview-title-group">
                    <div className="doubts-overview-icon">
                        <i className="fas fa-circle-question"></i>
                    </div>
                    <div>
                        <h2 className="doubts-overview-title">Doubts Library</h2>
                        <p className="doubts-overview-subtitle">Review captured lecture snapshots, notes, and tags across your courses</p>
                    </div>
                </div>
                <span id="doubts-total-badge" className="doubts-count-pill">0 doubts</span>
            </div>
            <main id="doubts-course-grid" className="grid-container"></main>
        </div>

        <div id="doubts-detail-container" className="hidden">
            <div className="view-header doubts-detail-header">
                <a className="back-link doubts-back-pill" id="back-to-doubts-grid">
                    <i className="fas fa-arrow-left"></i> Back to Doubts
                </a>
                <h2 id="doubts-detail-title" className="doubts-detail-title">Course Doubts</h2>
                <span id="doubts-detail-count" className="doubts-count-pill">0</span>
                <div className="doubts-mode-toggle" role="tablist" aria-label="Doubts view mode">
                    <button type="button" id="doubts-mode-grid-btn" className="doubts-mode-btn" title="Grid View">
                        <i className="fas fa-grip"></i> Grid
                    </button>
                    <button type="button" id="doubts-mode-playlist-btn" className="doubts-mode-btn active" title="Playlist Mode">
                        <i className="fas fa-list-ul"></i> Playlist
                    </button>
                </div>
            </div>

            <main id="doubts-specific-grid" className="grid-container"></main>

            <div id="doubts-playlist-workspace" className="hidden">
                <aside id="doubts-playlist-sidebar" aria-label="Doubts Playlist">
                    <div className="doubts-playlist-sidebar-header">
                        <span><i className="fas fa-layer-group"></i> Doubts Playlist</span>
                        <span id="doubts-playlist-sidebar-count" className="doubts-sidebar-count">0</span>
                    </div>
                    <div id="doubts-playlist-list"></div>
                </aside>

                <section id="doubts-playlist-stage" aria-label="Active Doubt Preview">
                    <div className="doubts-stage-toolbar">
                        <div className="doubts-stage-nav">
                            <button type="button" id="doubts-stage-prev-btn" className="doubts-stage-btn" title="Previous Doubt (Left Arrow)">
                                <i className="fas fa-chevron-left"></i> Prev
                            </button>
                            <span id="doubts-stage-counter" className="doubts-stage-counter">0 / 0</span>
                            <button type="button" id="doubts-stage-next-btn" className="doubts-stage-btn" title="Next Doubt (Right Arrow)">
                                Next <i className="fas fa-chevron-right"></i>
                            </button>
                        </div>
                        <div className="doubts-stage-actions">
                            <button type="button" id="doubts-stage-jump-btn" className="doubts-stage-btn accent" title="Jump to this moment in lecture">
                                <i className="fas fa-play-circle"></i> <span id="doubts-stage-time">0:00</span>
                            </button>
                            <button type="button" id="doubts-stage-edit-btn" className="doubts-stage-btn" title="Open fullscreen details & edit notes/tags">
                                <i className="fas fa-expand"></i> Details
                            </button>
                            <button type="button" id="doubts-stage-delete-btn" className="doubts-stage-btn danger" title="Delete Doubt">
                                <i className="fas fa-trash"></i>
                            </button>
                        </div>
                    </div>

                    <div className="doubts-stage-canvas" id="doubts-stage-canvas">
                        <img id="doubts-stage-img" src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=" alt="Selected Doubt Snapshot" />
                    </div>

                    <div className="doubts-stage-meta" id="doubts-stage-meta">
                        <p id="doubts-stage-comment" className="doubts-stage-comment">Click any doubt on the left or use ← → arrow keys to browse.</p>
                        <div id="doubts-stage-tags" className="doubts-stage-tags"></div>
                    </div>
                </section>
            </div>
        </div>
    </div>
  );
});

export default DoubtsView;
