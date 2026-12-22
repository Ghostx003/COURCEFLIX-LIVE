// Shared YouTube Playlist Fetcher (used by BOTH Vercel serverless API and local Vite Tailscale plugin).
// Zero external dependencies. Supports BOTH YouTube's modern `lockupViewModel` /
// `continuationItemViewModel` format AND legacy `playlistVideoRenderer` / `continuationItemRenderer`.

const PLAYLIST_ID_RE = /^[a-zA-Z0-9_-]{10,64}$/;
const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const MAX_PLAYLIST_VIDEOS = 500;
const MAX_PAGES = 8;

const DEFAULT_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Accept-Language': 'en-US,en;q=0.9',
    'Cookie': 'CONSENT=YES+cb.20210328-17-p0.en+FX+634'
};

function extractText(obj) {
    if (!obj) return '';
    if (typeof obj === 'string') return obj;
    if (typeof obj.content === 'string') return obj.content;
    if (typeof obj.simpleText === 'string') return obj.simpleText;
    if (Array.isArray(obj.runs)) {
        return obj.runs.map(r => (r && typeof r.text === 'string' ? r.text : '')).join('');
    }
    return '';
}

function parseLengthTextToSeconds(text) {
    if (!text) return 0;
    const match = String(text).trim().match(/^(?:\d+:)?\d{1,2}:\d{2}$/);
    if (!match) return 0;
    const parts = match[0].split(':').map(n => parseInt(n, 10));
    if (parts.some(n => !Number.isFinite(n) || n < 0)) return 0;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return 0;
}

function extractBalancedJson(html, marker) {
    const idx = html.indexOf(marker);
    if (idx === -1) return null;
    const start = html.indexOf('{', idx + marker.length);
    if (start === -1) return null;

    let depth = 0;
    let inString = false;
    let escape = false;
    for (let i = start; i < html.length; i++) {
        const ch = html[i];
        if (inString) {
            if (escape) {
                escape = false;
            } else if (ch === '\\') {
                escape = true;
            } else if (ch === '"') {
                inString = false;
            }
            continue;
        }
        if (ch === '"') {
            inString = true;
        } else if (ch === '{') {
            depth++;
        } else if (ch === '}') {
            depth--;
            if (depth === 0) {
                try {
                    return JSON.parse(html.slice(start, i + 1));
                } catch {
                    return null;
                }
            }
        }
    }
    return null;
}

function parseLockupViewModel(lvm) {
    const vid = lvm?.contentId;
    if (!vid || !VIDEO_ID_RE.test(vid)) return null;

    let title = extractText(lvm?.metadata?.lockupMetadataViewModel?.title).trim();
    if (!title) {
        title = String(lvm?.rendererContext?.accessibilityContext?.label || '').trim();
    }
    if (!title) {
        title = `YouTube Video (${vid})`;
    }

    let duration = 0;
    const overlays = lvm?.contentImage?.thumbnailViewModel?.overlays;
    if (Array.isArray(overlays)) {
        for (const ov of overlays) {
            const badges = ov?.thumbnailBottomOverlayViewModel?.badges;
            if (!Array.isArray(badges)) continue;
            for (const b of badges) {
                const txt = b?.thumbnailBadgeViewModel?.text;
                const secs = parseLengthTextToSeconds(txt);
                if (secs > 0) {
                    duration = secs;
                    break;
                }
            }
            if (duration > 0) break;
        }
    }

    const sources = lvm?.contentImage?.thumbnailViewModel?.image?.sources;
    const thumbnailUrl = (Array.isArray(sources) && sources.length > 0)
        ? (sources[sources.length - 1]?.url || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`)
        : `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;

    return { videoId: vid, title, duration, thumbnailUrl };
}

function parsePlaylistVideoRenderer(renderer) {
    const vid = renderer?.videoId;
    if (!vid || !VIDEO_ID_RE.test(vid)) return null;
    const title = extractText(renderer.title).trim() || `YouTube Video (${vid})`;
    const duration = parseInt(renderer.lengthSeconds || '0', 10)
        || parseLengthTextToSeconds(extractText(renderer.lengthText))
        || 0;
    const thumbs = renderer.thumbnail?.thumbnails;
    const thumbnailUrl = (Array.isArray(thumbs) && thumbs.length > 0)
        ? (thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`)
        : `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
    return { videoId: vid, title, duration, thumbnailUrl };
}

function findPlaylistContentsAndToken(contents, outVideos, seenIds) {
    let continuationToken = null;
    if (!Array.isArray(contents)) return continuationToken;

    for (const item of contents) {
        if (!item || typeof item !== 'object') continue;

        let parsed = null;
        if (item.lockupViewModel) {
            parsed = parseLockupViewModel(item.lockupViewModel);
        } else if (item.playlistVideoRenderer) {
            parsed = parsePlaylistVideoRenderer(item.playlistVideoRenderer);
        }

        if (parsed) {
            if (!seenIds.has(parsed.videoId) && outVideos.length < MAX_PLAYLIST_VIDEOS) {
                seenIds.add(parsed.videoId);
                outVideos.push(parsed);
            }
            continue;
        }

        const contToken =
            item.continuationItemViewModel?.continuationCommand?.innertubeCommand?.continuationCommand?.token
            || item.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
        if (contToken && !continuationToken) {
            continuationToken = contToken;
        }
    }
    return continuationToken;
}

function findInitialVideoListContents(data) {
    const tabs = data?.contents?.twoColumnBrowseResultsRenderer?.tabs;
    if (!Array.isArray(tabs)) return null;
    for (const tab of tabs) {
        const sections = tab?.tabRenderer?.content?.sectionListRenderer?.contents;
        if (!Array.isArray(sections)) continue;
        for (const sec of sections) {
            const list = sec?.itemSectionRenderer?.contents;
            if (!Array.isArray(list)) continue;
            for (const entry of list) {
                const pList = entry?.playlistVideoListRenderer?.contents;
                if (Array.isArray(pList)) return pList;
            }
            // Modern YouTube format puts lockupViewModel items directly in itemSectionRenderer.contents
            if (list.some(item => item && (item.lockupViewModel || item.playlistVideoRenderer))) {
                return list;
            }
        }
    }
    return null;
}

function extractPlaylistMeta(data) {
    const title = (
        data?.metadata?.playlistMetadataRenderer?.title
        || extractText(data?.header?.playlistHeaderRenderer?.title)
        || data?.microformat?.microformatDataRenderer?.title
        || ''
    ).trim();

    let author = extractText(data?.header?.playlistHeaderRenderer?.ownerText).trim();
    if (!author) {
        const sidebarItems = data?.sidebar?.playlistSidebarRenderer?.items;
        if (Array.isArray(sidebarItems)) {
            for (const item of sidebarItems) {
                const owner = item?.playlistSidebarSecondaryInfoRenderer?.videoOwner?.videoOwnerRenderer?.title;
                const t = extractText(owner).trim();
                if (t) {
                    author = t;
                    break;
                }
            }
        }
    }
    return { title, author };
}

export async function fetchYouTubePlaylistData(rawPlaylistId) {
    const playlistId = String(rawPlaylistId || '').trim();
    if (!PLAYLIST_ID_RE.test(playlistId)) {
        throw new Error('Invalid YouTube playlist ID.');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let html = '';
    try {
        const r = await fetch(`https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`, {
            headers: DEFAULT_HEADERS,
            signal: controller.signal
        });
        if (!r.ok) {
            throw new Error(`YouTube returned HTTP ${r.status}`);
        }
        html = await r.text();
    } finally {
        clearTimeout(timer);
    }

    const initialData =
        extractBalancedJson(html, 'var ytInitialData = ')
        || extractBalancedJson(html, 'window["ytInitialData"] = ')
        || extractBalancedJson(html, 'ytInitialData = ');

    const videos = [];
    const seenIds = new Set();
    let title = '';
    let author = '';
    let continuationToken = null;

    if (initialData) {
        const meta = extractPlaylistMeta(initialData);
        title = meta.title;
        author = meta.author;
        const firstContents = findInitialVideoListContents(initialData);
        continuationToken = findPlaylistContentsAndToken(firstContents, videos, seenIds);
    }

    // Paginate remaining videos if playlist has 100+ items
    if (continuationToken && videos.length < MAX_PLAYLIST_VIDEOS) {
        const keyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
        const verMatch = html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/);
        const apiKey = keyMatch ? keyMatch[1] : null;
        const clientVersion = verMatch ? verMatch[1] : '2.20261221.00.00';

        let page = 1;
        while (apiKey && continuationToken && page < MAX_PAGES && videos.length < MAX_PLAYLIST_VIDEOS) {
            page++;
            const pageCtrl = new AbortController();
            const pageTimer = setTimeout(() => pageCtrl.abort(), 12000);
            try {
                const res = await fetch(`https://www.youtube.com/youtubei/v1/browse?key=${encodeURIComponent(apiKey)}`, {
                    method: 'POST',
                    headers: {
                        ...DEFAULT_HEADERS,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        context: {
                            client: {
                                clientName: 'WEB',
                                clientVersion
                            }
                        },
                        continuation: continuationToken
                    }),
                    signal: pageCtrl.signal
                });
                if (!res.ok) break;
                const json = await res.json();
                const actions = json?.onResponseReceivedActions;
                let nextItems = null;
                if (Array.isArray(actions)) {
                    for (const act of actions) {
                        const arr = act?.appendContinuationItemsAction?.continuationItems;
                        if (Array.isArray(arr)) {
                            nextItems = arr;
                            break;
                        }
                    }
                }
                if (!nextItems || nextItems.length === 0) break;
                continuationToken = findPlaylistContentsAndToken(nextItems, videos, seenIds);
            } catch {
                break;
            } finally {
                clearTimeout(pageTimer);
            }
        }
    }

    if (videos.length === 0) {
        throw new Error('No accessible videos found. Make sure the playlist is Public or Unlisted (not Private/Watch Later).');
    }

    return {
        playlistId,
        title: title || 'YouTube Playlist',
        author: author || '',
        totalVideos: videos.length,
        videos
    };
}

// Vercel Serverless Function handler: POST /api/youtube/playlist
export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
        res.statusCode = 200;
        res.end();
        return;
    }
    if (req.method !== 'POST') {
        res.statusCode = 405;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'Method not allowed' }));
        return;
    }

    try {
        let body = req.body;
        if (typeof body === 'string') {
            body = JSON.parse(body || '{}');
        }
        const playlistId = body?.playlistId || '';
        const data = await fetchYouTubePlaylistData(playlistId);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(data));
    } catch (err) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: err?.message || 'Failed to fetch YouTube playlist.' }));
    }
}
