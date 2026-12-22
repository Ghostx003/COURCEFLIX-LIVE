import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useRouter } from '../../hooks/useRouter.js';
import { useCourses } from '../../hooks/useCourses.js';
import { useProgress } from '../../hooks/useProgress.js';
import { getAllHistory } from '../../db/historyRepository.js';
import { getAllDpps } from '../../db/dppRepository.js';
import {
  buildHomeSnapshot,
  formatDurationShort,
  formatTimestamp,
  formatRelativeTime,
  getGreeting
} from '../../utils/homeAnalytics.js';
import './HomeView.css';

const RING_RADIUS = 64;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export default function HomeView() {
  const { currentView } = useRouter();
  if (currentView !== 'home-view') {
    return <div id="home-view" className="view hf-home-root" />;
  }
  return <HomeViewActive />;
}

function HomeViewActive() {
  const { currentView, navigate } = useRouter();
  const { courses, loading: coursesLoading } = useCourses();
  const {
    progressVersion,
    getCourseProgress,
    getLectureProgress,
    getAllProgress,
    getStudyLogs
  } = useProgress();

  const containerRef = useRef(null);
  const [historyItems, setHistoryItems] = useState([]);
  const [dpps, setDpps] = useState([]);
  const [auxVersion, setAuxVersion] = useState(0);
  const [courseFilter, setCourseFilter] = useState('all'); // all | in_progress | not_started | completed
  const [courseSearch, setCourseSearch] = useState('');
  const [showIgnored, setShowIgnored] = useState(false);

  const loadAuxStores = useCallback(async () => {
    try {
      const [histRes, dppRes] = await Promise.allSettled([
        getAllHistory(),
        getAllDpps()
      ]);
      if (histRes.status === 'fulfilled' && Array.isArray(histRes.value)) {
        setHistoryItems(histRes.value);
      }
      if (dppRes.status === 'fulfilled' && Array.isArray(dppRes.value)) {
        setDpps(dppRes.value);
      }
    } catch {
      // Safe fallback when IndexedDB is unavailable
    }
    setAuxVersion(v => v + 1);
  }, []);

  useEffect(() => {
    loadAuxStores();

    const bump = () => loadAuxStores();
    window.addEventListener('focus', bump);
    window.addEventListener('storage', bump);
    window.addEventListener('doubtsUpdated', bump);
    window.addEventListener('courseflix:data-updated', bump);
    window.addEventListener('courseflix:progress-updated', bump);
    window.addEventListener('courseflix:courses-loaded', bump);

    return () => {
      window.removeEventListener('focus', bump);
      window.removeEventListener('storage', bump);
      window.removeEventListener('doubtsUpdated', bump);
      window.removeEventListener('courseflix:data-updated', bump);
      window.removeEventListener('courseflix:progress-updated', bump);
      window.removeEventListener('courseflix:courses-loaded', bump);
    };
  }, [loadAuxStores]);

  useEffect(() => {
    if (currentView === 'home-view') {
      loadAuxStores();
    }
  }, [currentView, loadAuxStores]);

  // Prevent browser hash anchor auto-scroll from pushing the navbar offscreen
  useEffect(() => {
    const resetOuterScroll = () => {
      if (window.scrollY !== 0 || document.documentElement.scrollTop !== 0 || document.body.scrollTop !== 0) {
        window.scrollTo(0, 0);
        document.documentElement.scrollTop = 0;
        document.body.scrollTop = 0;
      }
    };
    resetOuterScroll();
    const raf = requestAnimationFrame(resetOuterScroll);
    const t = setTimeout(resetOuterScroll, 120);
    window.addEventListener('scroll', resetOuterScroll);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
      window.removeEventListener('scroll', resetOuterScroll);
    };
  }, [currentView]);

  const snapshot = useMemo(() => {
    const progressMap = getAllProgress ? getAllProgress() : {};
    const studyLogs = getStudyLogs ? getStudyLogs() : [];
    return buildHomeSnapshot({
      courses,
      getCourseProgress,
      getLectureProgress,
      progressMap,
      studyLogs,
      historyItems,
      dpps
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courses, progressVersion, auxVersion, historyItems, dpps, getCourseProgress, getLectureProgress, getAllProgress, getStudyLogs]);

  const navigateTo = useCallback((viewId, params = {}) => {
    if (typeof navigate === 'function') {
      navigate(viewId, { params });
    } else if (typeof window.switchView === 'function') {
      window.switchView(viewId);
    } else {
      window.location.hash = `#${viewId}`;
    }
  }, [navigate]);

  const openCourse = useCallback((card) => {
    if (!card) return;
    const viewEl = document.getElementById('subcourse-view');
    if (viewEl) {
      viewEl.dataset.origin = 'home-view';
      delete viewEl.dataset.resumePath;
    }
    if (card.isSplitView && card.isLinked && typeof window.renderSubcourseView === 'function') {
      window.renderSubcourseView(card.id, '');
      return;
    }
    if (typeof window.playLectureFromAnywhere === 'function') {
      window.playLectureFromAnywhere(card.id, null, 'home-view');
      return;
    }
    navigateTo('dashboard-view');
  }, [navigateTo]);

  const resumeLecture = useCallback((item) => {
    if (!item) {
      navigateTo('continue-view');
      return;
    }
    if (typeof window.playLectureFromAnywhere === 'function') {
      window.playLectureFromAnywhere(item.courseId, item.lectureId, 'home-view', item.subfolder || null);
      return;
    }
    navigateTo('continue-view');
  }, [navigateTo]);

  const openFaculty = useCallback((facName) => {
    if (typeof window.openFacultyProfile === 'function') {
      window.openFacultyProfile(facName, 'home-view');
    } else if (typeof window.renderFacultyProfile === 'function') {
      navigateTo('faculty-view');
      setTimeout(() => window.renderFacultyProfile(facName, 'home-view'), 60);
    } else {
      navigateTo('faculty-view');
    }
  }, [navigateTo]);

  const filteredCourses = useMemo(() => {
    const q = courseSearch.trim().toLowerCase();
    return snapshot.courseCards.filter(card => {
      if (!showIgnored && card.isIgnored) return false;
      if (courseFilter !== 'all' && card.status !== courseFilter) return false;
      if (q) {
        const hay = `${card.title} ${card.facultyName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [snapshot.courseCards, showIgnored, courseFilter, courseSearch]);

  const scrollToTop = () => {
    if (containerRef.current) {
      containerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
    try {
      window.scrollTo({ top: 0, behavior: 'auto' });
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    } catch {
      // Safe fallback
    }
  };

  const ringOffset = RING_CIRCUMFERENCE * (1 - Math.min(100, Math.max(0, snapshot.overallPct)) / 100);
  const greeting = getGreeting();
  const primaryResume = snapshot.recentItems[0] || null;
  const secondaryResume = snapshot.recentItems.slice(1, 4);
  const { settings, signals, streak, activity7d } = snapshot;

  const dDayLabel = useMemo(() => {
    if (settings.daysToTarget === null) return null;
    if (settings.daysToTarget > 0) return `${settings.daysToTarget}d to target`;
    if (settings.daysToTarget === 0) return 'Target day is today';
    return `${Math.abs(settings.daysToTarget)}d past target`;
  }, [settings.daysToTarget]);

  const launcherItems = [
    {
      view: 'plan-view',
      icon: 'fa-calendar-check',
      tone: 'violet',
      name: 'Study Planner',
      tag: settings.daysToTarget !== null && settings.daysToTarget >= 0
        ? `${settings.daysToTarget}d left`
        : `${settings.dailyHours}h/day`,
      desc: 'Calibrate daily study hours, playback speed, and completion finish dates.'
    },
    {
      view: 'progress-view',
      icon: 'fa-chart-line',
      tone: 'cyan',
      name: 'Performance Analytics',
      tag: `${activity7d.weekFormatted} / wk`,
      desc: 'Inspect heatmaps, subject rankings, time distribution, and daily trends.'
    },
    {
      view: 'doubts-view',
      icon: 'fa-circle-question',
      tone: 'amber',
      name: 'Doubts Dashboard',
      tag: signals.totalDoubts > 0 ? `${signals.unsolvedDoubts} open` : 'Ready',
      desc: 'Capture timestamped frame screenshots, annotate steps, and track solutions.'
    },
    {
      view: 'master-subject-view',
      icon: 'fa-brain',
      tone: 'emerald',
      name: 'Mind Matrix',
      tag: 'Smart Plan',
      desc: 'Build custom cross-course playlists, topic boards, and revision sprints.'
    },
    {
      view: 'history-view',
      icon: 'fa-clock-rotate-left',
      tone: 'blue',
      name: 'History & Calendar',
      tag: snapshot.recentItems.length > 0 ? `${snapshot.recentItems.length} recent` : 'Timeline',
      desc: 'Review daily watch logs, jump back into lectures, and schedule sessions.'
    },
    {
      view: 'notes-view',
      icon: 'fa-file-lines',
      tone: 'rose',
      name: 'Notes & PDFs',
      tag: signals.totalDpps > 0 ? `${signals.completedDpps}/${signals.totalDpps} DPPs` : 'Library',
      desc: 'Keep written notes, PDFs, and Daily Practice Problems organized beside lectures.'
    }
  ];

  const getInitials = (name = '') => {
    const parts = String(name).trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  };

  return (
    <div
      id="home-view"
      ref={containerRef}
      className={`view ${currentView === 'home-view' ? 'active' : ''} hf-home-root`}
    >
      <main className="hf-container">
        {/* --- 1. HERO COMMAND HEADER --- */}
        <section className="hf-card hf-hero">
          <div className="hf-hero-left">
            <div className="hf-status-row">
              <span className="hf-pill hf-pill-live">
                <span className="hf-live-dot"></span>
                Live Data Synced
              </span>

              {dDayLabel ? (
                <button
                  type="button"
                  className={`hf-pill hf-pill-btn hf-pill-dday ${settings.daysToTarget !== null && settings.daysToTarget <= 30 ? 'urgent' : ''}`}
                  onClick={() => navigateTo('plan-view')}
                >
                  <i className="fas fa-hourglass-half"></i>
                  {dDayLabel}
                </button>
              ) : (
                <button
                  type="button"
                  className="hf-pill hf-pill-btn"
                  onClick={() => navigateTo('plan-view')}
                >
                  <i className="fas fa-calendar-plus"></i>
                  Set Target Date
                </button>
              )}

              {streak.currentStreak > 0 && (
                <span className="hf-pill">
                  <i className="fas fa-fire" style={{ color: '#f97316' }}></i>
                  {streak.currentStreak}-day streak
                </span>
              )}
            </div>

            <h1 className="hf-hero-title">
              {greeting}. <span className="hf-gradient-text">Stay locked in.</span>
            </h1>

            <p className="hf-hero-subtitle">
              {snapshot.hasCourses ? (
                <>
                  You&apos;ve completed{' '}
                  <strong className="hf-tabular">{snapshot.completedLectures}</strong> of{' '}
                  <strong className="hf-tabular">{snapshot.totalLectures}</strong> lectures across{' '}
                  <strong className="hf-tabular">{snapshot.activeCoursesCount}</strong> active{' '}
                  {snapshot.activeCoursesCount === 1 ? 'course' : 'courses'}.{' '}
                  {snapshot.remainingHours > 0 ? (
                    <>
                      <strong className="hf-tabular">{snapshot.remainingHours}h</strong> left
                      {snapshot.estimate?.finishDateFormatted && !snapshot.estimate.isFinished
                        ? ` — on pace to finish ${snapshot.estimate.finishDateFormatted} at ${settings.speed}x.`
                        : '.'}
                    </>
                  ) : (
                    <>Every active lecture is marked complete!</>
                  )}
                </>
              ) : (
                <>
                  Your personal study command center is ready. Add a local course folder, link a
                  YouTube playlist, or restore a backup to unlock live progress tracking, study
                  streaks, and completion forecasting.
                </>
              )}
            </p>

            <div className="hf-hero-actions">
              {primaryResume ? (
                <button
                  type="button"
                  className="hf-btn hf-btn-primary"
                  onClick={() => resumeLecture(primaryResume)}
                >
                  <i className="fas fa-play"></i>
                  Resume Studying
                </button>
              ) : (
                <button
                  type="button"
                  className="hf-btn hf-btn-primary"
                  onClick={() => navigateTo(snapshot.hasCourses ? 'dashboard-view' : 'upload-view')}
                >
                  <i className={`fas ${snapshot.hasCourses ? 'fa-th-large' : 'fa-plus'}`}></i>
                  {snapshot.hasCourses ? 'Open Dashboard' : 'Add Your First Course'}
                </button>
              )}

              <button
                type="button"
                className="hf-btn hf-btn-secondary"
                onClick={() => navigateTo('dashboard-view')}
              >
                <i className="fas fa-layer-group"></i>
                Dashboard
              </button>

              <button
                type="button"
                className="hf-btn hf-btn-secondary"
                onClick={() => navigateTo('progress-view')}
              >
                <i className="fas fa-chart-simple"></i>
                Analytics
              </button>

              <button
                type="button"
                className="hf-btn hf-btn-secondary"
                onClick={() => navigateTo('plan-view')}
              >
                <i className="fas fa-sliders"></i>
                Planner
              </button>
            </div>
          </div>

          {/* Right Mastery Ring Card */}
          <div
            className="hf-hero-ring-card"
            role="button"
            tabIndex={0}
            onClick={() => navigateTo(snapshot.hasCourses ? 'progress-view' : 'upload-view')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                navigateTo(snapshot.hasCourses ? 'progress-view' : 'upload-view');
              }
            }}
          >
            <div className="hf-ring-wrap">
              <svg className="hf-ring-svg" viewBox="0 0 156 156" aria-hidden="true">
                <defs>
                  <linearGradient id="hfRingGradient" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="var(--accent-primary)" />
                    <stop offset="55%" stopColor="#06b6d4" />
                    <stop offset="100%" stopColor="#3b82f6" />
                  </linearGradient>
                </defs>
                <circle className="hf-ring-track" cx="78" cy="78" r={RING_RADIUS} />
                <circle
                  className="hf-ring-fill"
                  cx="78"
                  cy="78"
                  r={RING_RADIUS}
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={ringOffset}
                />
              </svg>
              <div className="hf-ring-center">
                <span className="hf-ring-pct hf-tabular">{snapshot.overallPct}%</span>
                <span className="hf-ring-label">
                  {snapshot.hasCourses ? 'Complete' : 'Ready'}
                </span>
              </div>
            </div>

            <div className="hf-ring-meta">
              <div className="hf-ring-stat">
                <span>Studied</span>
                <strong className="hf-tabular">{snapshot.completedHours}h</strong>
              </div>
              <div className="hf-ring-stat">
                <span>Remaining</span>
                <strong className="hf-tabular">
                  {snapshot.estimate?.adjustedHours > 0
                    ? `${Math.ceil(snapshot.estimate.adjustedHours)}h @ ${settings.speed}x`
                    : `${snapshot.remainingHours}h`}
                </strong>
              </div>
            </div>
          </div>
        </section>

        {/* --- 2. 4-COLUMN LIVE KPI BENTO STRIP --- */}
        <section className="hf-kpi-grid" aria-label="Live study metrics">
          <div
            className="hf-card hf-card-interactive hf-kpi-card"
            onClick={() => navigateTo('dashboard-view')}
          >
            <div className="hf-kpi-top">
              <span className="hf-kpi-title">Active Courses</span>
              <span className="hf-kpi-icon hf-icon-emerald">
                <i className="fas fa-book-open"></i>
              </span>
            </div>
            <div className="hf-kpi-value-row">
              <span className="hf-kpi-value hf-tabular">{snapshot.activeCoursesCount}</span>
              {snapshot.totalSubjectsCount > snapshot.activeCoursesCount && (
                <span className="hf-kpi-denom hf-tabular">
                  · {snapshot.totalSubjectsCount} modules
                </span>
              )}
            </div>
            <div className="hf-kpi-foot">
              <span>
                {snapshot.completedCoursesCount} finished · {snapshot.inProgressCoursesCount} active
              </span>
              <i className="fas fa-arrow-right"></i>
            </div>
          </div>

          <div
            className="hf-card hf-card-interactive hf-kpi-card"
            onClick={() => navigateTo('progress-view')}
          >
            <div className="hf-kpi-top">
              <span className="hf-kpi-title">Lectures Done</span>
              <span className="hf-kpi-icon hf-icon-cyan">
                <i className="fas fa-circle-check"></i>
              </span>
            </div>
            <div className="hf-kpi-value-row">
              <span className="hf-kpi-value hf-tabular">{snapshot.completedLectures}</span>
              <span className="hf-kpi-denom hf-tabular">/ {snapshot.totalLectures}</span>
            </div>
            <div className="hf-progress-track">
              <div className="hf-progress-fill" style={{ width: `${snapshot.overallPct}%` }}></div>
            </div>
          </div>

          <div
            className="hf-card hf-card-interactive hf-kpi-card"
            onClick={() => navigateTo('plan-view')}
          >
            <div className="hf-kpi-top">
              <span className="hf-kpi-title">Content Hours</span>
              <span className="hf-kpi-icon hf-icon-violet">
                <i className="fas fa-clock"></i>
              </span>
            </div>
            <div className="hf-kpi-value-row">
              <span className="hf-kpi-value hf-tabular">{snapshot.completedHours}h</span>
              <span className="hf-kpi-denom hf-tabular">/ {snapshot.totalHours}h</span>
            </div>
            <div className="hf-kpi-foot">
              <span>
                {snapshot.estimate?.isFinished && snapshot.hasCourses
                  ? 'All caught up'
                  : snapshot.estimate?.daysRequired > 0
                    ? `~${Math.ceil(snapshot.estimate.daysRequired)} days left`
                    : `${snapshot.remainingHours}h remaining`}
              </span>
              <i className="fas fa-arrow-right"></i>
            </div>
          </div>

          <div
            className="hf-card hf-card-interactive hf-kpi-card"
            onClick={() => navigateTo('progress-view')}
          >
            <div className="hf-kpi-top">
              <span className="hf-kpi-title">Study Streak</span>
              <span className="hf-kpi-icon hf-icon-amber">
                <i className="fas fa-fire"></i>
              </span>
            </div>
            <div className="hf-kpi-value-row">
              <span className="hf-kpi-value hf-tabular">{streak.currentStreak}</span>
              <span className="hf-kpi-denom">
                {streak.currentStreak === 1 ? 'day' : 'days'}
              </span>
            </div>
            <div className="hf-kpi-foot">
              <span>
                Best {streak.longestStreak}d · {streak.totalActiveDays} active days
              </span>
              <i className="fas fa-arrow-right"></i>
            </div>
          </div>
        </section>

        {/* --- 3. RESUME WATCHING + LAST 7 DAYS ACTIVITY --- */}
        <section className="hf-split-row">
          <div className="hf-card hf-panel">
            <div className="hf-panel-header">
              <div className="hf-panel-title-wrap">
                <span className="hf-kpi-icon hf-icon-cyan">
                  <i className="fas fa-play"></i>
                </span>
                <div>
                  <h2 className="hf-panel-title">Continue Learning</h2>
                  <span className="hf-panel-sub">Pulled live from playback history</span>
                </div>
              </div>
              <button
                type="button"
                className="hf-link-btn"
                onClick={() => navigateTo('continue-view')}
              >
                View all <i className="fas fa-chevron-right"></i>
              </button>
            </div>

            {primaryResume ? (
              <>
                <div
                  className="hf-resume-hero"
                  role="button"
                  tabIndex={0}
                  onClick={() => resumeLecture(primaryResume)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      resumeLecture(primaryResume);
                    }
                  }}
                >
                  <div className="hf-resume-thumb">
                    {primaryResume.thumbnail ? (
                      <img src={primaryResume.thumbnail} alt={primaryResume.courseTitle} />
                    ) : (
                      <i
                        className="fas fa-photo-film"
                        style={{ fontSize: '1.4rem', color: primaryResume.accentColor }}
                      ></i>
                    )}
                    <div className="hf-resume-play-overlay">
                      <i className="fas fa-play"></i>
                    </div>
                  </div>

                  <div className="hf-resume-info">
                    <span className="hf-resume-course">{primaryResume.courseTitle}</span>
                    <span className="hf-resume-lec">{primaryResume.lectureTitle}</span>
                    <div className="hf-progress-track">
                      <div
                        className="hf-progress-fill"
                        style={{ width: `${primaryResume.progressPct}%` }}
                      ></div>
                    </div>
                    <div className="hf-resume-meta hf-tabular">
                      <span>
                        {primaryResume.duration > 0
                          ? `${formatTimestamp(primaryResume.currentTime)} / ${formatTimestamp(primaryResume.duration)}`
                          : primaryResume.completed
                            ? 'Completed'
                            : 'In progress'}
                      </span>
                      {primaryResume.timestamp && (
                        <span>· {formatRelativeTime(primaryResume.timestamp)}</span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="hf-btn hf-btn-primary hf-btn-sm hf-resume-action"
                    onClick={(e) => {
                      e.stopPropagation();
                      resumeLecture(primaryResume);
                    }}
                  >
                    <i className="fas fa-play"></i> Resume
                  </button>
                </div>

                {secondaryResume.length > 0 && (
                  <div className="hf-recent-list">
                    {secondaryResume.map((item, idx) => (
                      <div
                        key={`${item.courseId}-${item.lectureId}-${idx}`}
                        className="hf-recent-row"
                        role="button"
                        tabIndex={0}
                        onClick={() => resumeLecture(item)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            resumeLecture(item);
                          }
                        }}
                      >
                        <span
                          className="hf-recent-dot"
                          style={{ background: item.accentColor }}
                        ></span>
                        <div className="hf-recent-main">
                          <span className="hf-recent-title">{item.lectureTitle}</span>
                          <span className="hf-recent-sub">
                            {item.courseTitle}
                            {item.chapter ? ` · ${item.chapter}` : ''}
                          </span>
                        </div>
                        <span className="hf-recent-right hf-tabular">
                          {item.completed ? 'Done' : `${item.progressPct}%`}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="hf-empty-inline">
                <i className="fas fa-circle-play"></i>
                <span>
                  {snapshot.hasCourses
                    ? 'Start watching any lecture to pin your instant resume card right here.'
                    : 'No watch history yet. Once you add a course and press play, it appears here automatically.'}
                </span>
                <button
                  type="button"
                  className="hf-btn hf-btn-secondary hf-btn-sm"
                  onClick={() => navigateTo(snapshot.hasCourses ? 'dashboard-view' : 'upload-view')}
                >
                  {snapshot.hasCourses ? 'Browse Courses' : 'Add a Course'}
                </button>
              </div>
            )}
          </div>

          <div className="hf-card hf-panel">
            <div className="hf-panel-header">
              <div className="hf-panel-title-wrap">
                <span className="hf-kpi-icon hf-icon-blue">
                  <i className="fas fa-chart-column"></i>
                </span>
                <div>
                  <h2 className="hf-panel-title">Last 7 Days</h2>
                  <span className="hf-panel-sub">Study time from your logs</span>
                </div>
              </div>
              <div className="hf-activity-summary">
                <div className="hf-activity-stat">
                  <span>Today</span>
                  <strong className="hf-tabular">{activity7d.todayFormatted}</strong>
                </div>
                <div className="hf-activity-stat">
                  <span>7D Total</span>
                  <strong className="hf-tabular">{activity7d.weekFormatted}</strong>
                </div>
              </div>
            </div>

            <div className="hf-bars-stage" role="img" aria-label="Study time over the last 7 days">
              {activity7d.days.map((day) => {
                const heightPct = day.minutes > 0
                  ? Math.max(10, Math.round((day.minutes / activity7d.maxMinutes) * 100))
                  : 4;
                return (
                  <div
                    key={day.dateKey}
                    className="hf-bar-col"
                    title={`${day.label} (${day.dayNum}): ${day.formatted}`}
                  >
                    <span className="hf-bar-value hf-tabular">
                      {day.minutes > 0 ? (day.hours >= 1 ? `${day.hours}h` : `${day.minutes}m`) : ''}
                    </span>
                    <div className="hf-bar-track">
                      <div
                        className={`hf-bar-fill ${day.isToday ? 'is-today' : ''} ${day.minutes === 0 ? 'is-empty' : ''}`}
                        style={{ height: `${heightPct}%` }}
                      ></div>
                    </div>
                    <span className={`hf-bar-day ${day.isToday ? 'is-today' : ''}`}>
                      {day.isToday ? 'Today' : day.label}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="hf-daily-goal-strip">
              <div className="hf-daily-goal-top">
                <span>
                  Daily goal: <strong>{settings.dailyHours}h</strong>
                </span>
                <strong className="hf-tabular">{snapshot.dailyGoalPct}%</strong>
              </div>
              <div className="hf-progress-track">
                <div
                  className="hf-progress-fill"
                  style={{ width: `${snapshot.dailyGoalPct}%` }}
                ></div>
              </div>
            </div>
          </div>
        </section>

        {/* --- 4. LIVE COURSES & SUBJECT PROGRESS --- */}
        <section id="home-courses" className="hf-section">
          <div className="hf-section-head">
            <div>
              <span className="hf-section-eyebrow">
                <i className="fas fa-graduation-cap"></i> Live Library
              </span>
              <h2 className="hf-section-title">Your Courses & Progress</h2>
            </div>

            {snapshot.hasCourses && (
              <div className="hf-section-controls">
                <div className="hf-filter-tabs" role="tablist" aria-label="Filter courses">
                  {[
                    { id: 'all', label: 'All' },
                    { id: 'in_progress', label: 'In Progress' },
                    { id: 'not_started', label: 'Not Started' },
                    { id: 'completed', label: 'Completed' }
                  ].map(tab => (
                    <button
                      key={tab.id}
                      type="button"
                      className={`hf-filter-tab ${courseFilter === tab.id ? 'active' : ''}`}
                      onClick={() => setCourseFilter(tab.id)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="hf-search-box">
                  <i className="fas fa-search"></i>
                  <input
                    type="text"
                    placeholder="Filter courses..."
                    value={courseSearch}
                    onChange={(e) => setCourseSearch(e.target.value)}
                  />
                </div>

                {snapshot.ignoredCount > 0 && (
                  <button
                    type="button"
                    className={`hf-pill hf-pill-btn ${showIgnored ? 'hf-pill-live' : ''}`}
                    onClick={() => setShowIgnored(v => !v)}
                  >
                    <i className={`fas ${showIgnored ? 'fa-eye' : 'fa-eye-slash'}`}></i>
                    {showIgnored ? 'Showing' : 'Hidden'} {snapshot.ignoredCount}
                  </button>
                )}
              </div>
            )}
          </div>

          {coursesLoading && !snapshot.hasCourses ? (
            <div className="hf-card hf-empty-card">
              <div className="hf-empty-icon">
                <i className="fas fa-spinner fa-spin"></i>
              </div>
              <h3>Loading your live library…</h3>
              <p>Reading courses, progress, and study logs from your browser storage.</p>
            </div>
          ) : !snapshot.hasCourses ? (
            <div className="hf-card hf-empty-card">
              <div className="hf-empty-icon">
                <i className="fas fa-rocket"></i>
              </div>
              <h3>No courses in this browser yet</h3>
              <p>
                CourseFlix stores your library privately in IndexedDB. Import your backup JSON,
                upload a local lecture folder, or add a YouTube playlist to light up every live
                metric, progress ring, and chart on this page.
              </p>
              <div className="hf-hero-actions" style={{ justifyContent: 'center' }}>
                <button
                  type="button"
                  className="hf-btn hf-btn-primary"
                  onClick={() => navigateTo('upload-view')}
                >
                  <i className="fas fa-cloud-arrow-up"></i>
                  Upload / Add Course
                </button>
                <button
                  type="button"
                  className="hf-btn hf-btn-secondary"
                  onClick={() => navigateTo('dashboard-view')}
                >
                  <i className="fas fa-file-import"></i>
                  Open Dashboard & Import
                </button>
              </div>
            </div>
          ) : filteredCourses.length === 0 ? (
            <div className="hf-card hf-empty-inline">
              <i className="fas fa-filter"></i>
              <span>No courses match your current filter.</span>
              <button
                type="button"
                className="hf-btn hf-btn-secondary hf-btn-sm"
                onClick={() => {
                  setCourseFilter('all');
                  setCourseSearch('');
                }}
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="hf-courses-grid">
              {filteredCourses.map(card => (
                <article
                  key={card.id}
                  className="hf-card hf-card-interactive hf-course-card"
                  onClick={() => openCourse(card)}
                >
                  <div
                    className="hf-course-banner"
                    style={{
                      background: `linear-gradient(135deg, ${card.accentColor}30 0%, ${card.accentColor}12 55%, rgba(15,23,42,0.85) 100%)`
                    }}
                  >
                    {card.thumbnail ? (
                      <img src={card.thumbnail} alt={card.title} loading="lazy" />
                    ) : (
                      <i
                        className={card.isYouTubeCourse ? 'fab fa-youtube' : 'fas fa-book-open-reader'}
                        style={{ fontSize: '2.1rem', color: card.accentColor, opacity: 0.85 }}
                      ></i>
                    )}
                    <div className="hf-course-banner-overlay"></div>
                    <div className="hf-course-badges">
                      <span className={`hf-badge-chip ${card.status === 'completed' ? 'done' : card.isYouTubeCourse ? 'yt' : ''}`}>
                        {card.status === 'completed' ? (
                          <><i className="fas fa-check"></i> Done</>
                        ) : card.isYouTubeCourse ? (
                          <><i className="fab fa-youtube"></i> YouTube</>
                        ) : card.subCount > 0 ? (
                          <><i className="fas fa-folder-tree"></i> {card.subCount} modules</>
                        ) : (
                          <>Course</>
                        )}
                      </span>
                      <span className="hf-badge-chip hf-tabular">{card.percentage}%</span>
                    </div>
                  </div>

                  <div className="hf-course-body">
                    <h3 className="hf-course-title">{card.title}</h3>

                    <div className="hf-course-faculty">
                      <i className="fas fa-chalkboard-user" style={{ color: card.accentColor }}></i>
                      <span>{card.facultyName || 'Self-paced course'}</span>
                    </div>

                    <div className="hf-progress-track">
                      <div
                        className="hf-progress-fill"
                        style={{
                          width: `${card.percentage}%`,
                          background: `linear-gradient(90deg, ${card.accentColor}, var(--accent-primary))`
                        }}
                      ></div>
                    </div>

                    <div className="hf-course-progress-meta hf-tabular">
                      <span>
                        <strong>{card.completedLectures}</strong> / {card.totalLectures} lectures
                        {!card.isIgnored && card.ignoredLecturesCount > 0 ? ` · ${card.ignoredLecturesCount} skipped` : ''}
                      </span>
                      <span>
                        {card.remainingDurationSec > 0
                          ? `${formatDurationShort(card.remainingDurationSec)} left`
                          : card.totalDurationSec > 0
                            ? formatDurationShort(card.totalDurationSec)
                            : `${card.pendingLectures} left`}
                      </span>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        {/* --- 5. LIVE FACULTY LEADERBOARD + PREP SIGNALS --- */}
        <section className="hf-split-row">
          <div className="hf-card hf-panel">
            <div className="hf-panel-header">
              <div className="hf-panel-title-wrap">
                <span className="hf-kpi-icon hf-icon-amber">
                  <i className="fas fa-award"></i>
                </span>
                <div>
                  <h2 className="hf-panel-title">Top Educators</h2>
                  <span className="hf-panel-sub">Ranked by real hours from your library</span>
                </div>
              </div>
              <button
                type="button"
                className="hf-link-btn"
                onClick={() => navigateTo('faculty-view')}
              >
                All faculty <i className="fas fa-chevron-right"></i>
              </button>
            </div>

            {snapshot.faculties.length > 0 ? (
              <div className="hf-faculty-list">
                {snapshot.faculties.slice(0, 6).map((fac, idx) => {
                  const colors = ['#10b981', '#3b82f6', '#8b5cf6', '#ec4899', '#f59e0b', '#06b6d4'];
                  const accent = colors[idx % colors.length];
                  return (
                    <div
                      key={fac.name}
                      className="hf-fac-card"
                      role="button"
                      tabIndex={0}
                      onClick={() => openFaculty(fac.name)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openFaculty(fac.name);
                        }
                      }}
                    >
                      <div className="hf-fac-top">
                        <div
                          className="hf-fac-avatar"
                          style={{ background: `linear-gradient(135deg, ${accent}, #0f172a)` }}
                        >
                          {fac.photo ? (
                            <img src={fac.photo} alt={fac.name} />
                          ) : (
                            getInitials(fac.name)
                          )}
                        </div>
                        <div className="hf-fac-info">
                          <span className="hf-fac-name">{fac.name}</span>
                          <span className="hf-fac-meta hf-tabular">
                            {fac.coursesCount} {fac.coursesCount === 1 ? 'course' : 'courses'} · {fac.totalLectures} lecs
                            {fac.rating > 0 ? ` · ★ ${fac.rating}` : ''}
                          </span>
                        </div>
                      </div>

                      <div className="hf-progress-track">
                        <div
                          className="hf-progress-fill"
                          style={{ width: `${fac.completionPct}%`, background: accent }}
                        ></div>
                      </div>

                      <div className="hf-fac-stats hf-tabular">
                        <span>
                          <strong>{fac.studiedHours}h</strong> / {fac.totalHours}h
                        </span>
                        <span>{fac.completionPct}%</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="hf-empty-inline">
                <i className="fas fa-chalkboard-user"></i>
                <span>
                  Assign faculty names to your courses to track studied hours and completion per
                  educator automatically.
                </span>
              </div>
            )}
          </div>

          <div className="hf-card hf-panel">
            <div className="hf-panel-header">
              <div className="hf-panel-title-wrap">
                <span className="hf-kpi-icon hf-icon-rose">
                  <i className="fas fa-bolt"></i>
                </span>
                <div>
                  <h2 className="hf-panel-title">Prep Signals</h2>
                  <span className="hf-panel-sub">Real-time snapshots across workspaces</span>
                </div>
              </div>
            </div>

            <div className="hf-signals-grid">
              <div
                className="hf-signal-card"
                onClick={() => navigateTo('doubts-view')}
              >
                <span className="hf-kpi-icon hf-icon-amber">
                  <i className="fas fa-circle-question"></i>
                </span>
                <span className="hf-signal-val hf-tabular">{signals.unsolvedDoubts}</span>
                <span className="hf-signal-lbl">Open Doubts</span>
                <span className="hf-signal-sub hf-tabular">{signals.totalDoubts} total logged</span>
              </div>

              <div
                className="hf-signal-card"
                onClick={() => navigateTo('dpp-view')}
              >
                <span className="hf-kpi-icon hf-icon-emerald">
                  <i className="fas fa-file-circle-check"></i>
                </span>
                <span className="hf-signal-val hf-tabular">
                  {signals.completedDpps}/{signals.totalDpps}
                </span>
                <span className="hf-signal-lbl">DPP Sheets</span>
                <span className="hf-signal-sub">
                  {signals.totalDpps > 0
                    ? `${Math.round((signals.completedDpps / signals.totalDpps) * 100)}% solved`
                    : 'No DPPs linked'}
                </span>
              </div>

              <div
                className="hf-signal-card"
                onClick={() => navigateTo('review-view')}
              >
                <span className="hf-kpi-icon hf-icon-violet">
                  <i className="fas fa-bookmark"></i>
                </span>
                <span className="hf-signal-val hf-tabular">{signals.bookmarkCount}</span>
                <span className="hf-signal-lbl">Bookmarks</span>
                <span className="hf-signal-sub hf-tabular">{signals.starredCount} starred items</span>
              </div>

              <div
                className="hf-signal-card"
                onClick={() => navigateTo('plan-view')}
              >
                <span className="hf-kpi-icon hf-icon-cyan">
                  <i className="fas fa-bullseye"></i>
                </span>
                <span className="hf-signal-val hf-tabular">{snapshot.dailyGoalPct}%</span>
                <span className="hf-signal-lbl">Today&apos;s Goal</span>
                <span className="hf-signal-sub hf-tabular">
                  {activity7d.todayFormatted} of {settings.dailyHours}h
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* --- 6. WORKSPACE LAUNCHER BENTO --- */}
        <section className="hf-section">
          <div className="hf-section-head">
            <div>
              <span className="hf-section-eyebrow">
                <i className="fas fa-grid-2"></i> Quick Launch
              </span>
              <h2 className="hf-section-title">Study Workspaces</h2>
            </div>
          </div>

          <div className="hf-launcher-grid">
            {launcherItems.map(item => (
              <div
                key={item.view}
                className="hf-card hf-card-interactive hf-launcher-card"
                onClick={() => navigateTo(item.view)}
              >
                <span className={`hf-kpi-icon hf-icon-${item.tone}`}>
                  <i className={`fas ${item.icon}`}></i>
                </span>
                <div className="hf-launcher-body">
                  <div className="hf-launcher-top">
                    <span className="hf-launcher-name">{item.name}</span>
                    <span className="hf-launcher-tag hf-tabular">{item.tag}</span>
                  </div>
                  <span className="hf-launcher-desc">{item.desc}</span>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* --- 7. MINIMAL FOOTER --- */}
        <footer className="hf-footer">
          <div className="hf-footer-brand">
            <img src="/favicon.jpg" alt="CourseFlix" />
            <span>
              Course<span style={{ color: 'var(--accent-primary)' }}>Flix</span>
            </span>
            <span style={{ color: 'var(--text-secondary)', fontWeight: 500 }}>
              · Made with love from the villas of Bhubaneswar
            </span>
          </div>

          <div className="hf-footer-links">
            <button type="button" onClick={() => navigateTo('dashboard-view')}>Dashboard</button>
            <button type="button" onClick={() => navigateTo('upload-view')}>Upload</button>
            <button type="button" onClick={() => navigateTo('plan-view')}>Planner</button>
            <button type="button" onClick={() => navigateTo('progress-view')}>Analytics</button>
            <button type="button" onClick={() => navigateTo('goals-view')}>Goals</button>
            <button type="button" onClick={() => navigateTo('contact-view')}>Contact</button>
            <button type="button" onClick={scrollToTop}>
              <i className="fas fa-arrow-up"></i> Top
            </button>
          </div>
        </footer>
      </main>
    </div>
  );
}
