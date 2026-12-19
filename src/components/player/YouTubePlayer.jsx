import React, { useEffect, useRef, useState, useCallback } from 'react';
import { getLectureProgress, saveLectureProgress } from '../../services/progressService.js';
import { saveCourse } from '../../services/courseService.js';
import { extractYouTubeVideoId, getYouTubeWatchUrl } from '../../utils/youtubeUtils.js';
import { formatTime, formatDuration } from '../../services/utils.js';

let ytApiPromise = null;

function loadYouTubeIframeAPI() {
    if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
    if (window.YT && typeof window.YT.Player === 'function') {
        return Promise.resolve(window.YT);
    }
    if (ytApiPromise) return ytApiPromise;

    ytApiPromise = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
            ytApiPromise = null;
            reject(new Error('Timed out loading YouTube IFrame API. Check your internet connection or ad blocker.'));
        }, 12000);

        const prevReady = window.onYouTubeIframeAPIReady;
        window.onYouTubeIframeAPIReady = () => {
            clearTimeout(timeout);
            if (typeof prevReady === 'function') {
                try { prevReady(); } catch {}
            }
            if (window.YT && typeof window.YT.Player === 'function') {
                resolve(window.YT);
            } else {
                ytApiPromise = null;
                reject(new Error('YouTube Player API unavailable.'));
            }
        };

        const existingScript = document.querySelector('script[src*="youtube.com/iframe_api"]');
        if (!existingScript) {
            const tag = document.createElement('script');
            tag.src = 'https://www.youtube.com/iframe_api';
            tag.async = true;
            tag.onerror = () => {
                clearTimeout(timeout);
                ytApiPromise = null;
                reject(new Error('Could not load YouTube player script. Check your internet connection or content blocker.'));
            };
            document.head.appendChild(tag);
        }
    });

    return ytApiPromise;
}

function getYouTubeErrorMessage(code) {
    switch (code) {
        case 2:
            return 'This YouTube URL or video ID appears to be invalid. Click Edit Course to update the link.';
        case 5:
            return 'The video could not be played in the embedded HTML5 player.';
        case 100:
            return 'This video was removed or marked as private on YouTube.';
        case 101:
        case 150:
            return 'Embedding is disabled by the video owner, so YouTube does not allow it to play inside external players.';
        default:
            return 'This video cannot be played right now due to YouTube playback or embedding restrictions.';
    }
}

const YT_SPEED_KEY = 'courseflix_yt_playback_rate';
const FALLBACK_YT_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

function readSavedYtSpeed() {
    try {
        const val = parseFloat(localStorage.getItem(YT_SPEED_KEY) || '1');
        return Number.isFinite(val) && val > 0 ? val : 1;
    } catch {
        return 1;
    }
}

export default function YouTubePlayer() {
    const mountRef = useRef(null);
    const playerRef = useRef(null);
    const readyRef = useRef(false);
    const pendingVideoRef = useRef(null);
    const progressTimerRef = useRef(null);
    const activeMetaRef = useRef({ course: null, lecture: null, videoId: null });
    const speedRef = useRef(readSavedYtSpeed());

    const [isVisible, setIsVisible] = useState(false);
    const [errorInfo, setErrorInfo] = useState(null); // { code, message, videoId }
    const [isLoading, setIsLoading] = useState(false);
    const [playbackRate, setPlaybackRateState] = useState(() => readSavedYtSpeed());
    const [availableRates, setAvailableRates] = useState(FALLBACK_YT_RATES);
    const [showSpeedBar, setShowSpeedBar] = useState(false);

    const applyPlaybackRate = useCallback((rate, savePref = true) => {
        const parsed = parseFloat(rate);
        if (!Number.isFinite(parsed) || parsed <= 0) return speedRef.current;

        const clamped = Math.min(2, Math.max(0.25, parsed));
        let finalRate = clamped;
        const player = playerRef.current;
        if (player && readyRef.current) {
            try {
                const avail = typeof player.getAvailablePlaybackRates === 'function'
                    ? player.getAvailablePlaybackRates()
                    : null;
                if (Array.isArray(avail) && avail.length > 0) {
                    setAvailableRates(avail);
                    // Snap to closest supported YouTube rate
                    finalRate = avail.reduce((best, r) =>
                        Math.abs(r - clamped) < Math.abs(best - clamped) ? r : best
                    , avail[0]);
                }
                if (typeof player.setPlaybackRate === 'function') {
                    player.setPlaybackRate(finalRate);
                }
            } catch {}
        }

        speedRef.current = finalRate;
        setPlaybackRateState(finalRate);
        if (savePref) {
            try { localStorage.setItem(YT_SPEED_KEY, String(finalRate)); } catch {}
        }
        return finalRate;
    }, []);

    const stopProgressTimer = useCallback(() => {
        if (progressTimerRef.current) {
            clearInterval(progressTimerRef.current);
            progressTimerRef.current = null;
        }
    }, []);

    const persistCurrentTime = useCallback(async (forceCompleted = undefined) => {
        const { course, lecture } = activeMetaRef.current;
        const player = playerRef.current;
        if (!course || !lecture || !player || !readyRef.current) return;

        let currentTime = 0;
        let duration = lecture.duration || 0;
        try {
            if (typeof player.getCurrentTime === 'function') {
                currentTime = Number(player.getCurrentTime()) || 0;
            }
            if (typeof player.getDuration === 'function') {
                const ytDur = Number(player.getDuration()) || 0;
                if (ytDur > 0) duration = Math.round(ytDur);
            }
        } catch {
            return;
        }

        // Update lecture duration on course if newly discovered from YouTube
        if (duration > 0 && (!lecture.duration || Math.abs(lecture.duration - duration) > 2)) {
            lecture.duration = duration;
            if (Array.isArray(course.lectures)) {
                const target = course.lectures.find(l => String(l.id) === String(lecture.id));
                if (target) target.duration = duration;
                course.totalDuration = course.lectures.reduce((sum, l) => sum + (l.duration || 0), 0);
            }
            if (Array.isArray(course.chapters)) {
                course.chapters.forEach(ch => {
                    const chLec = (ch.lectures || []).find(l => String(l.id) === String(lecture.id));
                    if (chLec) chLec.duration = duration;
                });
            }
            // Live update sidebar row & chapter duration immediately
            const li = document.querySelector(`#chapter-list li[data-lecture-id="${lecture.id}"]`);
            if (li) {
                const durEl = li.querySelector('.lecture-duration');
                if (durEl) durEl.textContent = formatTime(duration);
                const chDiv = li.closest('.chapter');
                if (chDiv) {
                    const chName = chDiv.dataset.chapterName;
                    const chObj = (course.chapters || []).find(c => c.name === chName);
                    const chSum = chObj
                        ? (chObj.lectures || []).reduce((s, l) => s + (l.duration || 0), 0)
                        : [...chDiv.querySelectorAll('li')].reduce((s, el) => {
                            const matched = (course.lectures || []).find(l => String(l.id) === String(el.dataset.lectureId));
                            return s + (matched?.duration || 0);
                        }, 0);
                    const chDurEl = chDiv.querySelector('.chapter-duration');
                    if (chDurEl) chDurEl.textContent = formatDuration(chSum);
                }
            }
            saveCourse(course).catch(() => {});
            window.dispatchEvent(new CustomEvent('courseflix:data-updated', { detail: { courseId: course.id } }));
        }

        const existing = getLectureProgress(course.id, lecture.id);
        const payload = {
            ...existing,
            courseId: course.id,
            lectureId: lecture.id,
            courseTitle: course.title,
            lectureName: lecture.displayName,
            lectureDuration: duration,
            currentTime: forceCompleted === true ? 0 : Math.max(0, currentTime),
            duration,
            lastPlayed: new Date().toISOString()
        };
        if (forceCompleted !== undefined) {
            payload.completed = !!forceCompleted;
        }

        try {
            await saveLectureProgress(payload);
            if (typeof window.updateMenuProgress === 'function') {
                window.updateMenuProgress(window.currentSubfolder || null);
            }
        } catch (err) {
            console.warn('[YouTubePlayer] Failed to persist progress:', err);
        }
    }, []);

    const startProgressTimer = useCallback(() => {
        stopProgressTimer();
        progressTimerRef.current = setInterval(() => {
            persistCurrentTime();
        }, 3000);
    }, [stopProgressTimer, persistCurrentTime]);

    const syncSidebarCheckbox = useCallback((lectureId, completed) => {
        const li = document.querySelector(`#chapter-list li[data-lecture-id="${lectureId}"]`);
        if (!li) return;
        const cb = li.querySelector('.lecture-checkbox');
        const titleEl = li.querySelector('.lecture-title');
        if (cb) cb.classList.toggle('completed', completed);
        if (titleEl) titleEl.classList.toggle('completed', completed);
    }, []);

    const ensurePlayer = useCallback(async () => {
        if (playerRef.current && readyRef.current) {
            return playerRef.current;
        }

        const YT = await loadYouTubeIframeAPI();
        if (!mountRef.current) {
            throw new Error('YouTube player container is not mounted.');
        }

        if (playerRef.current) {
            return playerRef.current;
        }

        return new Promise((resolve) => {
            const targetEl = document.createElement('div');
            targetEl.id = 'courseflix-yt-iframe-target';
            mountRef.current.innerHTML = '';
            mountRef.current.appendChild(targetEl);

            playerRef.current = new YT.Player(targetEl, {
                width: '100%',
                height: '100%',
                host: 'https://www.youtube.com',
                playerVars: {
                    autoplay: 1,
                    rel: 0,
                    modestbranding: 1,
                    playsinline: 1,
                    origin: window.location.origin
                },
                events: {
                    onReady: (ev) => {
                        readyRef.current = true;
                        setIsLoading(false);
                        try {
                            const avail = typeof ev.target.getAvailablePlaybackRates === 'function'
                                ? ev.target.getAvailablePlaybackRates()
                                : null;
                            if (Array.isArray(avail) && avail.length > 0) {
                                setAvailableRates(avail);
                            }
                            if (typeof ev.target.setPlaybackRate === 'function') {
                                ev.target.setPlaybackRate(speedRef.current);
                            }
                        } catch {}
                        if (pendingVideoRef.current) {
                            const pending = pendingVideoRef.current;
                            pendingVideoRef.current = null;
                            try {
                                ev.target.loadVideoById({
                                    videoId: pending.videoId,
                                    startSeconds: pending.startSeconds || 0
                                });
                            } catch {}
                        }
                        resolve(ev.target);
                    },
                    onPlaybackRateChange: (ev) => {
                        const next = Number(ev.data);
                        if (Number.isFinite(next) && next > 0) {
                            speedRef.current = next;
                            setPlaybackRateState(next);
                            try { localStorage.setItem(YT_SPEED_KEY, String(next)); } catch {}
                        }
                    },
                    onStateChange: async (ev) => {
                        if (!window.YT || !window.YT.PlayerState) return;
                        const state = ev.data;
                        if (state === window.YT.PlayerState.PLAYING) {
                            setIsLoading(false);
                            setErrorInfo(null);
                            try {
                                const avail = typeof ev.target.getAvailablePlaybackRates === 'function'
                                    ? ev.target.getAvailablePlaybackRates()
                                    : null;
                                if (Array.isArray(avail) && avail.length > 0) {
                                    setAvailableRates(avail);
                                }
                                if (typeof ev.target.setPlaybackRate === 'function' && ev.target.getPlaybackRate?.() !== speedRef.current) {
                                    ev.target.setPlaybackRate(speedRef.current);
                                }
                            } catch {}
                            startProgressTimer();
                        } else if (state === window.YT.PlayerState.PAUSED) {
                            stopProgressTimer();
                            await persistCurrentTime();
                        } else if (state === window.YT.PlayerState.ENDED) {
                            stopProgressTimer();
                            const { lecture } = activeMetaRef.current;
                            if (lecture) {
                                syncSidebarCheckbox(lecture.id, true);
                            }
                            await persistCurrentTime(true);
                            if (typeof window.__courseflixYtOnEnded === 'function') {
                                window.__courseflixYtOnEnded();
                            }
                        } else if (state === window.YT.PlayerState.BUFFERING) {
                            setIsLoading(true);
                        }
                    },
                    onError: (ev) => {
                        stopProgressTimer();
                        setIsLoading(false);
                        const { videoId } = activeMetaRef.current;
                        setErrorInfo({
                            code: ev.data,
                            message: getYouTubeErrorMessage(ev.data),
                            videoId
                        });
                    }
                }
            });
        });
    }, [persistCurrentTime, startProgressTimer, stopProgressTimer, syncSidebarCheckbox]);

    const loadVideo = useCallback(async (course, lecture, startTime = null) => {
        if (!course || !lecture) return;
        const videoId = lecture.videoId || extractYouTubeVideoId(lecture.url || lecture.customUrl || '');
        if (!videoId) {
            setIsVisible(true);
            setIsLoading(false);
            setErrorInfo({
                code: 2,
                message: 'Invalid YouTube URL for this lecture. Click Edit Course to fix it.',
                videoId: null
            });
            return;
        }

        // Save position of previous video before switching
        if (activeMetaRef.current.lecture && String(activeMetaRef.current.lecture.id) !== String(lecture.id)) {
            await persistCurrentTime();
        }

        activeMetaRef.current = { course, lecture, videoId };
        setIsVisible(true);
        setErrorInfo(null);
        setIsLoading(true);

        const existingProg = getLectureProgress(course.id, lecture.id);
        const startSeconds = startTime !== null && startTime !== undefined
            ? Math.max(0, Number(startTime) || 0)
            : (existingProg && !existingProg.completed && existingProg.currentTime > 3 ? Math.floor(existingProg.currentTime) : 0);

        try {
            if (playerRef.current && readyRef.current) {
                playerRef.current.loadVideoById({
                    videoId,
                    startSeconds
                });
            } else {
                pendingVideoRef.current = { videoId, startSeconds };
                await ensurePlayer();
            }
        } catch (err) {
            setIsLoading(false);
            setErrorInfo({
                code: 'api',
                message: err?.message || 'Unable to load the YouTube player.',
                videoId
            });
        }
    }, [ensurePlayer, persistCurrentTime]);

    const pause = useCallback(() => {
        stopProgressTimer();
        if (playerRef.current && readyRef.current && typeof playerRef.current.pauseVideo === 'function') {
            try { playerRef.current.pauseVideo(); } catch {}
        }
    }, [stopProgressTimer]);

    const stop = useCallback(() => {
        stopProgressTimer();
        persistCurrentTime();
        if (playerRef.current && readyRef.current && typeof playerRef.current.stopVideo === 'function') {
            try { playerRef.current.stopVideo(); } catch {}
        }
        setIsVisible(false);
        setErrorInfo(null);
        setIsLoading(false);
        pendingVideoRef.current = null;
        activeMetaRef.current = { course: null, lecture: null, videoId: null };
    }, [stopProgressTimer, persistCurrentTime]);

    const getCurrentTime = useCallback(() => {
        try {
            if (playerRef.current && readyRef.current && typeof playerRef.current.getCurrentTime === 'function') {
                return Number(playerRef.current.getCurrentTime()) || 0;
            }
        } catch {}
        return 0;
    }, []);

    const getDuration = useCallback(() => {
        try {
            if (playerRef.current && readyRef.current && typeof playerRef.current.getDuration === 'function') {
                return Number(playerRef.current.getDuration()) || 0;
            }
        } catch {}
        return 0;
    }, []);

    const stepPlaybackRate = useCallback((direction) => {
        const rates = availableRates.length > 0 ? availableRates : FALLBACK_YT_RATES;
        const currIdx = rates.reduce((bestIdx, r, idx) =>
            Math.abs(r - speedRef.current) < Math.abs(rates[bestIdx] - speedRef.current) ? idx : bestIdx
        , 0);
        const nextIdx = Math.min(rates.length - 1, Math.max(0, currIdx + direction));
        return applyPlaybackRate(rates[nextIdx], true);
    }, [availableRates, applyPlaybackRate]);

    // Expose imperative bridge for legacy.js and playerLifecycleService.js
    useEffect(() => {
        window.__courseflixYouTubePlayer = {
            loadVideo,
            pause,
            stop,
            getCurrentTime,
            getDuration,
            setPlaybackRate: applyPlaybackRate,
            getPlaybackRate: () => speedRef.current,
            stepPlaybackRate,
            isActive: () => isVisible
        };
        return () => {
            stopProgressTimer();
            if (window.__courseflixYouTubePlayer) {
                delete window.__courseflixYouTubePlayer;
            }
        };
    }, [loadVideo, pause, stop, getCurrentTime, getDuration, applyPlaybackRate, stepPlaybackRate, isVisible, stopProgressTimer]);

    const handleMarkComplete = async () => {
        const { lecture } = activeMetaRef.current;
        if (!lecture) return;
        syncSidebarCheckbox(lecture.id, true);
        await persistCurrentTime(true);
    };

    const handleEditCourse = () => {
        const { course } = activeMetaRef.current;
        if (!course) return;
        window.dispatchEvent(new CustomEvent('open-youtube-course-editor', {
            detail: { courseId: course.id }
        }));
    };

    const handleNextVideo = () => {
        if (typeof window.__courseflixYtOnEnded === 'function') {
            window.__courseflixYtOnEnded(true);
        }
    };

    return (
        <div
            id="youtube-player-container"
            className={isVisible ? '' : 'hidden'}
            style={{
                position: 'relative',
                width: '100%',
                height: '100%',
                background: '#000',
                zIndex: 12
            }}
        >
            <div
                ref={mountRef}
                style={{
                    width: '100%',
                    height: '100%'
                }}
            />

            {/* Integrated YouTube Speed Controls (official IFrame API, persisted across playlist) */}
            {!errorInfo && (
                <div
                    onMouseEnter={() => setShowSpeedBar(true)}
                    onMouseLeave={() => setShowSpeedBar(false)}
                    style={{
                        position: 'absolute',
                        top: '12px',
                        right: '14px',
                        zIndex: 18,
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '4px 6px',
                        borderRadius: '999px',
                        background: 'rgba(10, 14, 22, 0.82)',
                        border: '1px solid rgba(255, 255, 255, 0.14)',
                        backdropFilter: 'blur(8px)',
                        opacity: showSpeedBar ? 1 : 0.72,
                        transition: 'opacity 0.2s ease'
                    }}
                >
                    {showSpeedBar ? (
                        <>
                            {availableRates.filter(r => r >= 1).map(rate => (
                                <button
                                    key={rate}
                                    type="button"
                                    onClick={() => applyPlaybackRate(rate, true)}
                                    style={{
                                        border: 'none',
                                        borderRadius: '999px',
                                        padding: '3px 8px',
                                        fontSize: '0.73rem',
                                        fontWeight: 700,
                                        cursor: 'pointer',
                                        background: Math.abs(playbackRate - rate) < 0.01 ? 'var(--accent-primary, #ef4444)' : 'transparent',
                                        color: Math.abs(playbackRate - rate) < 0.01 ? '#fff' : '#cbd5e1'
                                    }}
                                >
                                    {rate}x
                                </button>
                            ))}
                            <span
                                title="YouTube's embedded iframe player caps API speed at 2x (browser Same-Origin Policy blocks parent pages from forcing >2x). For 2.5x–3x, open on YouTube or use an extension with all-frames access on youtube.com embeds."
                                style={{
                                    fontSize: '0.68rem',
                                    color: '#94a3b8',
                                    padding: '0 6px',
                                    cursor: 'help',
                                    borderLeft: '1px solid rgba(255,255,255,0.12)'
                                }}
                            >
                                max 2x API
                            </span>
                        </>
                    ) : (
                        <button
                            type="button"
                            onClick={() => setShowSpeedBar(true)}
                            title="YouTube playback speed (X / C shortcuts supported, persisted across playlist)"
                            style={{
                                border: 'none',
                                background: 'transparent',
                                color: '#f8fafc',
                                fontSize: '0.76rem',
                                fontWeight: 800,
                                cursor: 'pointer',
                                padding: '2px 7px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px'
                            }}
                        >
                            <i className="fas fa-tachometer-alt" style={{ color: 'var(--accent-primary, #ef4444)', fontSize: '0.72rem' }}></i>
                            {playbackRate}x
                        </button>
                    )}
                </div>
            )}

            {isLoading && !errorInfo && (
                <div
                    style={{
                        position: 'absolute',
                        inset: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        pointerEvents: 'none',
                        background: 'rgba(0, 0, 0, 0.25)',
                        color: 'rgba(255, 255, 255, 0.85)',
                        fontSize: '0.95rem',
                        fontWeight: 600,
                        gap: '10px',
                        zIndex: 2
                    }}
                >
                    <i className="fas fa-spinner fa-spin" style={{ color: '#ef4444', fontSize: '1.2rem' }}></i>
                    <span>Loading YouTube video...</span>
                </div>
            )}

            {errorInfo && (
                <div
                    style={{
                        position: 'absolute',
                        inset: 0,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '28px',
                        textAlign: 'center',
                        background: 'linear-gradient(135deg, #0b1120 0%, #111827 100%)',
                        color: '#f8fafc',
                        gap: '14px',
                        zIndex: 5
                    }}
                >
                    <div
                        style={{
                            width: '60px',
                            height: '60px',
                            borderRadius: '16px',
                            background: 'rgba(239, 68, 68, 0.14)',
                            border: '1px solid rgba(239, 68, 68, 0.35)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: '#ef4444',
                            fontSize: '1.65rem'
                        }}
                    >
                        <i className="fab fa-youtube"></i>
                    </div>
                    <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800 }}>
                        Unable to Play Video Inside CourseFlix
                    </h3>
                    <p style={{ margin: 0, maxWidth: '460px', fontSize: '0.9rem', color: '#94a3b8', lineHeight: 1.5 }}>
                        {errorInfo.message}
                    </p>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', justifyContent: 'center', marginTop: '4px' }}>
                        <button
                            type="button"
                            className="secondary-btn"
                            style={{ width: 'auto', margin: 0, padding: '8px 14px', fontSize: '0.84rem' }}
                            onClick={handleMarkComplete}
                        >
                            <i className="fas fa-check"></i> Mark Complete
                        </button>
                        <button
                            type="button"
                            className="primary-btn"
                            style={{ width: 'auto', margin: 0, padding: '8px 14px', fontSize: '0.84rem' }}
                            onClick={handleNextVideo}
                        >
                            <i className="fas fa-forward"></i> Next Video
                        </button>
                        <button
                            type="button"
                            className="secondary-btn"
                            style={{ width: 'auto', margin: 0, padding: '8px 14px', fontSize: '0.84rem' }}
                            onClick={handleEditCourse}
                        >
                            <i className="fas fa-pen"></i> Edit Course
                        </button>
                        {errorInfo.videoId && (
                            <a
                                href={getYouTubeWatchUrl(errorInfo.videoId)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="secondary-btn"
                                style={{
                                    width: 'auto',
                                    margin: 0,
                                    padding: '8px 14px',
                                    fontSize: '0.84rem',
                                    textDecoration: 'none',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px'
                                }}
                            >
                                <i className="fas fa-external-link-alt"></i> Watch on YouTube
                            </a>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
