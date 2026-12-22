/**
 * Tailscale Shared App State Sync Service
 * Synchronizes key localStorage state (goals, settings, groups, logs) with /api/state
 * so localhost and Tailscale origins share the same app state.
 */

import {
    isServerKnownUnavailable,
    markServerUnavailable,
    markServerAvailable
} from '../utils/dashboardCache.js';

const SHARED_KEYS = [
    'courseflix_goals_playlist',
    'courseflix_goals_playback_speed',
    'courseflix_master_subject_topics',
    'courseflix_master_playlist',
    'courseflix_master_playlists',
    'courseflix_mind_matrix_state',
    'courseflix_completion_groups',
    'dDayDate',
    'courseflix_hide_ignored',
    'courseflix_sort_pref',
    'calcPlaybackSpeed',
    'calcDailyHours',
    'calcDailyLectures',
    'calcTargetMode',
    'doubtsDashboard',
    'courseflix_faculty_meta',
    'courseflix_logs'
];

export async function pushAppStateKeys(keys = SHARED_KEYS) {
    if (isServerKnownUnavailable()) return;
    try {
        const payload = {};
        let hasAny = false;
        for (const k of keys) {
            const val = localStorage.getItem(k);
            if (val !== null) {
                payload[k] = val;
                hasAny = true;
            }
        }
        if (!hasAny) return;
        const res = await fetch('/api/state', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        if (res && res.status === 404) {
            markServerUnavailable();
        } else if (res && res.ok) {
            markServerAvailable();
        }
    } catch (e) {
        // Optional when offline
    }
}

export async function syncSharedAppState() {
    if (isServerKnownUnavailable()) return;
    try {
        const res = await fetch('/api/state');
        if (res.status === 404) {
            markServerUnavailable();
            return;
        }
        if (!res.ok) return;
        markServerAvailable();
        const srvState = await res.json();
        if (!srvState || typeof srvState !== 'object') return;

        const toPush = {};
        for (const k of SHARED_KEYS) {
            const localVal = localStorage.getItem(k);
            const srvVal = srvState[k];
            if ((localVal === null || localVal === '') && srvVal !== undefined && srvVal !== null) {
                try {
                    localStorage.setItem(k, typeof srvVal === 'string' ? srvVal : JSON.stringify(srvVal));
                } catch (lsErr) {
                    console.warn(`[TailscaleSync] Could not store "${k}" in localStorage:`, lsErr);
                }
            } else if (localVal !== null && localVal !== '' && srvVal === undefined) {
                toPush[k] = localVal;
            }
        }

        if (Object.keys(toPush).length > 0) {
            fetch('/api/state', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(toPush)
            }).catch(() => {});
        }
    } catch (e) {
        // Optional when offline
    }
}
