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
const YT_SUPPORTED_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.5, 4];
const YT_MIN_SPEED = 0.25;
const YT_MAX_TARGET_SPEED = 4.0;

function readSavedYtSpeed() {
    try {
        const val = parseFloat(localStorage.getItem(YT_SPEED_KEY) || '1');
        return Number.isFinite(val) && val > 0 ? Math.min(YT_MAX_TARGET_SPEED, Math.max(YT_MIN_SPEED, val)) : 1;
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
    const lastRequestedRef = useRef(speedRef.current);

    const [isVisible, setIsVisible] = useState(false);
    const [errorInfo, setErrorInfo] = useState(null); // { code, message, videoId }
    const [isLoading, setIsLoading] = useState(false);

    const applyPlaybackRate = useCallback((rate, savePref = true) => {
        const parsed = parseFloat(rate);
        if (!Number.isFinite(parsed) || parsed <= 0) return speedRef.current;

        const target = parseFloat(Math.min(YT_MAX_TARGET_SPEED, Math.max(YT_MIN_SPEED, parsed)).toFixed(2));
        lastRequestedRef.current = target;
        const player = playerRef.current;
        if (player && readyRef.current && typeof player.setPlaybackRate === 'function') {
            try {
                player.setPlaybackRate(target);
                // Verify whether YouTube's embedded player actually honored > 2x
                if (target > 2 && typeof player.getPlaybackRate === 'function') {
                    setTimeout(() => {
                        try {
                            const actual = Number(player.getPlaybackRate()) || 0;
                            if (actual > 0 && actual + 0.05 < target && lastRequestedRef.current === target) {
                                speedRef.current = actual;
                                if (typeof window.showToast === 'function') {
                                    window.showToast(`YouTube embed capped speed at ${actual}x (open on YouTube for 3x/4x)`, true);
                                }
                            }
                        } catch {}
                    }, 220);
                }
            } catch {}
        }

        speedRef.current = target;
        if (savePref) {
            try { localStorage.setItem(YT_SPEED_KEY, String(target)); } catch {}
        }
        return target;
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
        // Merge any rates reported by YouTube with our discrete ladder up to 4x
        // so pressing C never gets stuck at 1.0x (1.1x gets snapped back to 1.0x by YouTube!).
        let ladder = [...YT_SUPPORTED_STEPS];
        const player = playerRef.current;
        if (player && readyRef.current && typeof player.getAvailablePlaybackRates === 'function') {
            try {
                const avail = player.getAvailablePlaybackRates();
                if (Array.isArray(avail) && avail.length > 0) {
                    ladder = Array.from(new Set([...avail, ...YT_SUPPORTED_STEPS])).sort((a, b) => a - b);
                }
            } catch {}
        }
        const curr = speedRef.current || 1;
        let nextRate = curr;
        if (direction > 0) {
            nextRate = ladder.find(r => r > curr + 0.01) ?? ladder[ladder.length - 1];
        } else {
            for (let i = ladder.length - 1; i >= 0; i--) {
                if (ladder[i] < curr - 0.01) {
                    nextRate = ladder[i];
                    break;
                }
            }
            if (nextRate === curr) nextRate = ladder[0];
        }
        return applyPlaybackRate(nextRate, true);
    }, [applyPlaybackRate]);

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
