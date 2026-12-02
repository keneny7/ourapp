import dns from 'dns/promises';
import net from 'net';
import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { Server } from 'socket.io';
import extractHandler from './api/extract.ts';
import proxyHandler from './api/proxy.ts';
import type {
  BrowserState,
  ChatMessage,
  ControlMode,
  MediaState,
  Participant,
  RemoteCommandAction,
  RoomState,
  UserAgentMode,
  WebSearchResult,
  YouTubeSearchResult,
} from './src/types/watchparty.ts';
import type {
  FriendPresence,
  PongHitEvent,
  PongMatchState,
  PongPlayerInfo,
  PongThemeId,
  RoomPrivacy,
} from './src/types/tmovies.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CLEANUP_GRACE_MS = 5 * 60 * 1000;

interface ServerRoom extends RoomState {
  cleanupTimer?: ReturnType<typeof setTimeout> | null;
  browserHistory: Array<{ url: string; title: string }>;
  historyIndex: number;
}

interface RegisteredUser {
  uid: string;
  username: string;
  displayName: string;
  photoUrl: string;
  avatarColor: string;
  wins: number;
  losses: number;
  roomPrivacy: RoomPrivacy;
  socketIds: Set<string>;
  roomCode: string | null;
  watchingTitle: string | null;
  watchingSource: MediaState['sourceType'] | null;
  inPongMatch: boolean;
  subscribedFriendUids: Set<string>;
}

interface ActivePongMatch extends PongMatchState {
  timer?: ReturnType<typeof setInterval> | null;
  lastServeTo: 1 | 2;
}

const rooms = new Map<string, ServerRoom>();
const usersByUid = new Map<string, RegisteredUser>();
const socketToUid = new Map<string, string>();
const pongMatches = new Map<string, ActivePongMatch>();

const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const MOBILE_USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (
      normalized === '::1' ||
      normalized === '::' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe80') ||
      normalized.startsWith('::ffff:127.') ||
      normalized.startsWith('::ffff:10.') ||
      normalized.startsWith('::ffff:192.168.')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS URLs are allowed.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Local or internal addresses are blocked.');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('Private IP addresses are blocked.');
    return parsed;
  }
  const resolved = await dns.lookup(host, { all: true });
  if (!resolved.length || resolved.some((entry) => isPrivateIp(entry.address))) {
    throw new Error('Resolved target address is blocked.');
  }
  return parsed;
}

function canControlRoom(room: ServerRoom, socketId: string): boolean {
  return room.controlMode === 'shared' || room.hostId === socketId;
}

function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function getEffectiveTime(media: MediaState): number {
  if (!media.isPlaying || media.sourceType === 'screenshare') {
    return media.currentTime;
  }
  const elapsedSec = Math.max(0, (Date.now() - media.updatedAt) / 1000);
  return media.currentTime + elapsedSec * (media.playbackRate || 1);
}

function serializeRoom(room: ServerRoom): RoomState {
  return {
    code: room.code,
    createdAt: room.createdAt,
    hostId: room.hostId,
    controlMode: room.controlMode,
    media: {
      ...room.media,
      currentTime: getEffectiveTime(room.media),
      updatedAt: Date.now(),
    },
    participants: room.participants,
    messages: room.messages,
  };
}

function createInitialBrowserState(url = 'https://www.google.com', userAgentMode: UserAgentMode = 'desktop'): BrowserState {
  return {
    url,
    userAgentMode,
    scrollY: 0,
    scrollX: 0,
    scrollPercentY: 0,
    historyIndex: 0,
    historyLength: 1,
    blockedPopups: 0,
    updatedAt: Date.now(),
  };
}

function createInitialMedia(): MediaState {
  const defaultUrl = 'https://www.google.com';
  return {
    sourceType: 'web',
    url: defaultUrl,
    title: 'Google Search — Shared Browser',
    isPlaying: false,
    currentTime: 0,
    updatedAt: Date.now(),
    volume: 85,
    muted: false,
    playbackRate: 1,
    screenShareHostId: null,
    screenShareHostName: null,
    browser: createInitialBrowserState(defaultUrl, 'desktop'),
  };
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'T';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function buildPresencePayload(uid: string): FriendPresence {
  const u = usersByUid.get(uid);
  if (!u || u.socketIds.size === 0) {
    return {
      uid,
      online: false,
      roomCode: null,
      roomPrivacy: 'ask',
      watchingTitle: null,
      watchingSource: null,
      inPongMatch: false,
      updatedAt: Date.now(),
    };
  }
  return {
    uid: u.uid,
    online: true,
    roomCode: u.roomCode,
    roomPrivacy: u.roomPrivacy,
    watchingTitle: u.watchingTitle,
    watchingSource: u.watchingSource,
    inPongMatch: u.inPongMatch,
    updatedAt: Date.now(),
  };
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/<[^>]*>/g, '');
}

function extractYouTubeResultsFromHtml(html: string): YouTubeSearchResult[] {
  const marker = 'var ytInitialData = ';
  const startIdx = html.indexOf(marker);
  if (startIdx === -1) return [];

  const jsonStart = startIdx + marker.length;
  const endIdx = html.indexOf(';</script>', jsonStart);
  if (endIdx === -1) return [];

  const rawJson = html.slice(jsonStart, endIdx);
  const parsed = JSON.parse(rawJson);

  const results: YouTubeSearchResult[] = [];
  const sections =
    parsed?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];

  for (const section of sections) {
    const items = section?.itemSectionRenderer?.contents || [];
    for (const item of items) {
      const renderer = item?.videoRenderer;
      if (!renderer?.videoId) continue;

      const title =
        renderer.title?.runs?.map((r: { text?: string }) => r.text || '').join('') ||
        renderer.title?.simpleText ||
        'Untitled Video';

      const author =
        renderer.ownerText?.runs?.[0]?.text ||
        renderer.longBylineText?.runs?.[0]?.text ||
        'YouTube';

      const duration = renderer.lengthText?.simpleText || 'LIVE';
      const views = renderer.shortViewCountText?.simpleText || '';
      const thumbs = renderer.thumbnail?.thumbnails || [];
      const thumbnail =
        thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${renderer.videoId}/hqdefault.jpg`;

      results.push({
        videoId: renderer.videoId,
        title,
        author,
        duration,
        thumbnail,
        views,
      });

      if (results.length >= 16) return results;
    }
  }

  return results;
}

function resetBall(match: ActivePongMatch, serveTo: 1 | 2) {
  match.ballX = 0.5;
  match.ballY = 0.5;
  const angle = Math.random() * 0.7 - 0.35;
  const speed = 0.0115;
  match.ballVX = (serveTo === 1 ? -1 : 1) * Math.cos(angle) * speed;
  match.ballVY = Math.sin(angle) * speed;
}

function serializePongMatch(match: ActivePongMatch): PongMatchState {
  return {
    matchId: match.matchId,
    theme: match.theme,
    status: match.status,
    player1: match.player1,
    player2: match.player2,
    p1Y: match.p1Y,
    p2Y: match.p2Y,
    ballX: match.ballX,
    ballY: match.ballY,
    ballVX: match.ballVX,
    ballVY: match.ballVY,
    p1Score: match.p1Score,
    p2Score: match.p2Score,
    targetScore: match.targetScore,
    winnerUid: match.winnerUid,
    hitEvent: match.hitEvent,
    rematchVotes: match.rematchVotes,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json());

  const httpServer = http.createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST'],
    },
  });

  function broadcastPresenceChange(targetUid: string) {
    const payload = buildPresencePayload(targetUid);
    for (const user of usersByUid.values()) {
      if (user.subscribedFriendUids.has(targetUid)) {
        for (const sid of user.socketIds) {
          io.to(sid).emit('presence:friend_update', payload);
        }
      }
    }
  }

  function emitToUser(uid: string, event: string, payload: unknown) {
    const user = usersByUid.get(uid);
    if (!user) return;
    for (const sid of user.socketIds) {
      io.to(sid).emit(event, payload);
    }
  }

  function setUserPongState(uid: string, inMatch: boolean) {
    const u = usersByUid.get(uid);
    if (!u) return;
    u.inPongMatch = inMatch;
    broadcastPresenceChange(uid);
  }

  function startPongPhysicsLoop(match: ActivePongMatch) {
    if (match.timer) clearInterval(match.timer);

    const PADDLE_HALF_H = 0.125;
    const P1_X = 0.065;
    const P2_X = 0.935;
    const BALL_RADIUS = 0.018;

    match.timer = setInterval(() => {
      if (match.status !== 'playing') return;

      match.hitEvent = null;

      // Adaptive practice bot movement
      if (match.player2.isBot) {
        const diff = match.ballY - match.p2Y;
        const maxStep = 0.0135;
        match.p2Y += Math.max(-maxStep, Math.min(maxStep, diff * 0.18));
        match.p2Y = Math.max(PADDLE_HALF_H, Math.min(1 - PADDLE_HALF_H, match.p2Y));
      }

      match.ballX += match.ballVX;
      match.ballY += match.ballVY;

      // Top / bottom wall bounce
      if (match.ballY - BALL_RADIUS <= 0) {
        match.ballY = BALL_RADIUS;
        match.ballVY = Math.abs(match.ballVY);
        match.hitEvent = {
          id: `hit_${Date.now()}_${Math.random()}`,
          x: match.ballX,
          y: match.ballY,
          kind: 'wall',
          color: '#38BDF8',
        };
      } else if (match.ballY + BALL_RADIUS >= 1) {
        match.ballY = 1 - BALL_RADIUS;
        match.ballVY = -Math.abs(match.ballVY);
        match.hitEvent = {
          id: `hit_${Date.now()}_${Math.random()}`,
          x: match.ballX,
          y: match.ballY,
          kind: 'wall',
          color: '#38BDF8',
        };
      }

      // Left paddle (Player 1) collision
      if (
        match.ballVX < 0 &&
        match.ballX - BALL_RADIUS <= P1_X + 0.014 &&
        match.ballX >= P1_X - 0.024 &&
        Math.abs(match.ballY - match.p1Y) <= PADDLE_HALF_H + BALL_RADIUS
      ) {
        const offset = (match.ballY - match.p1Y) / PADDLE_HALF_H;
        const clampedOffset = Math.max(-1, Math.min(1, offset));
        const speed = Math.min(0.022, Math.hypot(match.ballVX, match.ballVY) * 1.045);
        const angle = clampedOffset * 0.85;
        match.ballVX = Math.cos(angle) * speed;
        match.ballVY = Math.sin(angle) * speed;
        match.ballX = P1_X + 0.014 + BALL_RADIUS;
        match.hitEvent = {
          id: `hit_${Date.now()}_${Math.random()}`,
          x: P1_X,
          y: match.ballY,
          kind: 'paddle',
          color: '#E11D48',
        };
      }

      // Right paddle (Player 2) collision
      if (
        match.ballVX > 0 &&
        match.ballX + BALL_RADIUS >= P2_X - 0.014 &&
        match.ballX <= P2_X + 0.024 &&
        Math.abs(match.ballY - match.p2Y) <= PADDLE_HALF_H + BALL_RADIUS
      ) {
        const offset = (match.ballY - match.p2Y) / PADDLE_HALF_H;
        const clampedOffset = Math.max(-1, Math.min(1, offset));
        const speed = Math.min(0.022, Math.hypot(match.ballVX, match.ballVY) * 1.045);
        const angle = clampedOffset * 0.85;
        match.ballVX = -Math.cos(angle) * speed;
        match.ballVY = Math.sin(angle) * speed;
        match.ballX = P2_X - 0.014 - BALL_RADIUS;
        match.hitEvent = {
          id: `hit_${Date.now()}_${Math.random()}`,
          x: P2_X,
          y: match.ballY,
          kind: 'paddle',
          color: '#06B6D4',
        };
      }

      // Scoring
      if (match.ballX > 1.02) {
        match.p1Score += 1;
        match.hitEvent = {
          id: `hit_${Date.now()}_${Math.random()}`,
          x: 0.97,
          y: match.ballY,
          kind: 'score',
          color: '#E11D48',
        };
        if (match.p1Score >= match.targetScore) {
          match.status = 'finished';
          match.winnerUid = match.player1.uid;
          if (match.timer) {
            clearInterval(match.timer);
            match.timer = null;
          }
        } else {
          match.lastServeTo = 2;
          resetBall(match, 2);
        }
      } else if (match.ballX < -0.02) {
        match.p2Score += 1;
        match.hitEvent = {
          id: `hit_${Date.now()}_${Math.random()}`,
          x: 0.03,
          y: match.ballY,
          kind: 'score',
          color: '#06B6D4',
        };
        if (match.p2Score >= match.targetScore) {
          match.status = 'finished';
          match.winnerUid = match.player2.uid;
          if (match.timer) {
            clearInterval(match.timer);
            match.timer = null;
          }
        } else {
          match.lastServeTo = 1;
          resetBall(match, 1);
        }
      }

      const payload = serializePongMatch(match);
      emitToUser(match.player1.uid, 'pong:state', payload);
      if (!match.player2.isBot) {
        emitToUser(match.player2.uid, 'pong:state', payload);
      }
    }, 1000 / 50);
  }

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      activeRooms: rooms.size,
      onlineUsers: usersByUid.size,
      activeMatches: pongMatches.size,
    });
  });

  // Stream extractor & HLS/MP4 CORS/Referer proxy (shared with Vercel /api/*.ts functions)
  app.all('/api/extract', (req, res) => {
    void extractHandler(req, res);
  });

  app.all('/api/proxy', (req, res) => {
    void proxyHandler(req, res);
  });

  // Room metadata preview
  app.get('/api/rooms/:code', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      res.status(404).json({ exists: false, message: 'Room not found or expired' });
      return;
    }
    res.json({
      exists: true,
      code: room.code,
      participantCount: room.participants.length,
      mediaTitle: room.media.title,
      sourceType: room.media.sourceType,
    });
  });

  function formatDurationSec(seconds?: number): string {
    if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return 'VIDEO';
    const total = Math.floor(seconds);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    if (hrs > 0) {
      return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }

  async function fetchYouTubeFromPipedOrInvidious(q: string): Promise<YouTubeSearchResult[]> {
    const pipedMirrors = [
      'https://pipedapi.kavin.rocks',
      'https://api.piped.private.coffee',
    ];
    for (const base of pipedMirrors) {
      try {
        const resp = await fetch(
          `${base}/search?q=${encodeURIComponent(q)}&filter=videos`,
          { signal: AbortSignal.timeout(4000) }
        );
        if (!resp.ok) continue;
        const json = (await resp.json()) as {
          items?: Array<{
            url?: string;
            title?: string;
            uploaderName?: string;
            duration?: number;
            thumbnail?: string;
            views?: number;
          }>;
        };
        const items = Array.isArray(json.items) ? json.items : [];
        const mapped: YouTubeSearchResult[] = [];
        for (const item of items) {
          const match = (item.url || '').match(/[?&]v=([a-zA-Z0-9_-]{11})/);
          const videoId = match ? match[1] : '';
          if (!videoId) continue;
          mapped.push({
            videoId,
            title: item.title || 'YouTube Video',
            author: item.uploaderName || 'YouTube',
            duration: formatDurationSec(item.duration),
            thumbnail: item.thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            views: item.views ? `${item.views.toLocaleString()} views` : '',
          });
          if (mapped.length >= 16) return mapped;
        }
        if (mapped.length > 0) return mapped;
      } catch {
        // try next mirror
      }
    }

    const invidiousMirrors = [
      'https://inv.nadeko.net',
      'https://iv.datura.network',
    ];
    for (const base of invidiousMirrors) {
      try {
        const resp = await fetch(
          `${base}/api/v1/search?q=${encodeURIComponent(q)}&type=video`,
          { signal: AbortSignal.timeout(4000) }
        );
        if (!resp.ok) continue;
        const arr = (await resp.json()) as Array<{
          videoId?: string;
          title?: string;
          author?: string;
          lengthSeconds?: number;
          videoThumbnails?: Array<{ url?: string }>;
          viewCountText?: string;
        }>;
        if (!Array.isArray(arr)) continue;
        const mapped: YouTubeSearchResult[] = [];
        for (const item of arr) {
          if (!item.videoId) continue;
          const thumb =
            item.videoThumbnails?.[0]?.url ||
            `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`;
          mapped.push({
            videoId: item.videoId,
            title: item.title || 'YouTube Video',
            author: item.author || 'YouTube',
            duration: formatDurationSec(item.lengthSeconds),
            thumbnail: thumb,
            views: item.viewCountText || '',
          });
          if (mapped.length >= 16) return mapped;
        }
        if (mapped.length > 0) return mapped;
      } catch {
        // try next mirror
      }
    }

    return [];
  }

  async function fetchYouTubeResultsWithFallback(q: string): Promise<YouTubeSearchResult[]> {
    try {
      const targetUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
      const response = await fetch(targetUrl, {
        signal: AbortSignal.timeout(5000),
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      if (response.ok) {
        const html = await response.text();
        const parsed = extractYouTubeResultsFromHtml(html);
        if (parsed.length > 0) return parsed;
      }
    } catch {
      // fall through to Piped / Invidious fallback
    }

    return fetchYouTubeFromPipedOrInvidious(q);
  }

  // Real YouTube search endpoint
  app.get('/api/youtube/search', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) {
      res.json({ results: [] });
      return;
    }

    try {
      const results = await fetchYouTubeResultsWithFallback(q);
      res.json({ results });
    } catch (err) {
      console.error('YouTube search error:', err);
      res.status(500).json({ error: 'Unable to reach YouTube search', results: [] });
    }
  });

  async function fetchWebSearchResults(q: string): Promise<WebSearchResult[]> {
    const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`;
    const response = await fetch(ddgUrl, {
      signal: AbortSignal.timeout(5000),
      headers: {
        'User-Agent': DESKTOP_USER_AGENT,
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (!response.ok) return [];

    const html = await response.text();
    const results: WebSearchResult[] = [];
    const linkRegex =
      /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>)?/g;

    let match: RegExpExecArray | null;
    while ((match = linkRegex.exec(html)) !== null && results.length < 14) {
      let rawHref = match[1] || '';
      const title = decodeHtmlEntities(match[2] || '').trim();
      const snippet = decodeHtmlEntities(match[3] || '').trim();

      if (rawHref.includes('uddg=')) {
        try {
          const parsed = new URL(rawHref.startsWith('//') ? `https:${rawHref}` : rawHref);
          const uddg = parsed.searchParams.get('uddg');
          if (uddg) rawHref = uddg;
        } catch {
          // keep rawHref
        }
      }

      if (!rawHref.startsWith('http')) continue;
      let displayUrl = rawHref;
      try {
        displayUrl = new URL(rawHref).hostname.replace(/^www\./, '');
      } catch {
        // ignore
      }

      if (title) {
        results.push({ title, url: rawHref, snippet, displayUrl });
      }
    }
    return results;
  }

  function escapeHtmlText(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function buildInjectedBridgeScript(baseTargetUrl: string): string {
    const safeOriginUrl = JSON.stringify(baseTargetUrl);
    return `
<script>
(function() {
  if (window.__tmoviesProxyBridge) return;
  window.__tmoviesProxyBridge = true;
  var BASE_URL = ${safeOriginUrl};
  var remoteLockUntil = 0;
  function isLocked() { return Date.now() < remoteLockUntil; }
  function lockRemote(ms) { remoteLockUntil = Date.now() + (ms || 480); }
  function post(type, payload) {
    try {
      window.parent.postMessage({ source: 'tmovies-browser', type: type, payload: payload || {} }, '*');
    } catch (e) {}
  }

  // Built-in popup & ad-redirect blocker
  window.open = function() {
    post('popup_blocked', { reason: 'window.open' });
    return null;
  };

  function getCssPath(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id) return '#' + CSS.escape(el.id);
    var parts = [];
    var cur = el;
    while (cur && cur.nodeType === 1 && parts.length < 5) {
      var tag = cur.tagName.toLowerCase();
      var idx = 1;
      var sib = cur.previousElementSibling;
      while (sib) {
        if (sib.tagName === cur.tagName) idx++;
        sib = sib.previousElementSibling;
      }
      parts.unshift(tag + ':nth-of-type(' + idx + ')');
      cur = cur.parentElement;
    }
    return parts.join(' > ');
  }

  function resolveHref(href) {
    try {
      return new URL(href, BASE_URL).toString();
    } catch (e) {
      return '';
    }
  }

  // Synchronized scroll
  var scrollTimer = null;
  window.addEventListener('scroll', function() {
    if (isLocked()) return;
    if (scrollTimer) return;
    scrollTimer = setTimeout(function() {
      scrollTimer = null;
      var maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      post('scroll', {
        scrollX: Math.round(window.scrollX || 0),
        scrollY: Math.round(window.scrollY || 0),
        scrollPercentY: Math.min(1, Math.max(0, (window.scrollY || 0) / maxScroll))
      });
    }, 65);
  }, { passive: true });

  // Synchronized click & link navigation
  document.addEventListener('click', function(e) {
    var link = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (link) {
      var href = link.getAttribute('href') || '';
      if (href && !href.startsWith('#') && !href.startsWith('javascript:')) {
        e.preventDefault();
        var resolved = resolveHref(href);
        if (resolved) post('navigate', { url: resolved, title: (link.textContent || '').trim().slice(0, 80) });
        return;
      }
    }
    if (isLocked()) return;
    var target = e.target;
    if (!target || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;
    var vw = Math.max(1, window.innerWidth);
    var vh = Math.max(1, window.innerHeight);
    post('click', {
      selector: getCssPath(target),
      xPercent: Math.round((e.clientX / vw) * 1000) / 1000,
      yPercent: Math.round((e.clientY / vh) * 1000) / 1000,
      label: (target.textContent || '').trim().slice(0, 32)
    });
  }, true);

  document.addEventListener('submit', function(e) {
    var form = e.target;
    if (!form || form.tagName !== 'FORM') return;
    var action = form.getAttribute('action') || BASE_URL;
    var resolved = resolveHref(action);
    if (!resolved) return;
    e.preventDefault();
    try {
      var u = new URL(resolved);
      var fd = new FormData(form);
      fd.forEach(function(val, key) {
        if (typeof val === 'string') u.searchParams.set(key, val);
      });
      post('navigate', { url: u.toString() });
    } catch (err) {}
  }, true);

  // Universal HTML5 <video> sync observer
  function attachVideo(v) {
    if (!v || v.__tmoviesAttached) return;
    v.__tmoviesAttached = true;
    v.addEventListener('play', function() {
      if (isLocked()) return;
      post('video_playback', { isPlaying: true, currentTime: v.currentTime || 0, playbackRate: v.playbackRate || 1 });
    });
    v.addEventListener('pause', function() {
      if (isLocked()) return;
      post('video_playback', { isPlaying: false, currentTime: v.currentTime || 0, playbackRate: v.playbackRate || 1 });
    });
    v.addEventListener('seeked', function() {
      if (isLocked()) return;
      post('video_seek', { currentTime: v.currentTime || 0 });
    });
    v.addEventListener('ratechange', function() {
      if (isLocked()) return;
      post('video_playback', { isPlaying: !v.paused, currentTime: v.currentTime || 0, playbackRate: v.playbackRate || 1 });
    });
  }

  function scanVideos() {
    var list = document.querySelectorAll('video');
    for (var i = 0; i < list.length; i++) attachVideo(list[i]);
  }
  scanVideos();
  setInterval(scanVideos, 900);

  // Receive remote commands from Theater parent
  window.addEventListener('message', function(event) {
    var data = event.data;
    if (!data || data.source !== 'tmovies-parent') return;
    if (data.type === 'apply_scroll') {
      lockRemote(420);
      var p = data.payload || {};
      var maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      var targetY = typeof p.scrollPercentY === 'number' && maxScroll > 0
        ? Math.round(p.scrollPercentY * maxScroll)
        : (p.scrollY || 0);
      window.scrollTo({ left: p.scrollX || 0, top: targetY, behavior: 'auto' });
    } else if (data.type === 'apply_click') {
      lockRemote(420);
      var c = data.payload || {};
      var el = null;
      try { if (c.selector) el = document.querySelector(c.selector); } catch (e) {}
      if (!el && typeof c.xPercent === 'number' && typeof c.yPercent === 'number') {
        el = document.elementFromPoint(c.xPercent * window.innerWidth, c.yPercent * window.innerHeight);
      }
      if (el && typeof el.click === 'function' && el.tagName !== 'A') {
        el.click();
      }
    } else if (data.type === 'apply_video') {
      lockRemote(520);
      var vp = data.payload || {};
      var videos = document.querySelectorAll('video');
      videos.forEach(function(v) {
        if (typeof vp.playbackRate === 'number' && vp.playbackRate > 0) v.playbackRate = vp.playbackRate;
        if (typeof vp.currentTime === 'number' && Math.abs((v.currentTime || 0) - vp.currentTime) > 1.2) {
          v.currentTime = vp.currentTime;
        }
        if (vp.isPlaying === true) v.play().catch(function(){});
        if (vp.isPlaying === false) v.pause();
      });
    } else if (data.type === 'exec_command') {
      lockRemote(520);
      var cmd = data.payload || {};
      var vids = document.querySelectorAll('video');
      vids.forEach(function(v) {
        if (cmd.action === 'play') v.play().catch(function(){});
        else if (cmd.action === 'pause') v.pause();
        else if (cmd.action === 'toggle_play') {
          if (v.paused) v.play().catch(function(){}); else v.pause();
        }
        else if (cmd.action === 'seek_delta') v.currentTime = Math.max(0, (v.currentTime || 0) + (cmd.value || 0));
        else if (cmd.action === 'seek_to') v.currentTime = Math.max(0, cmd.value || 0);
        else if (cmd.action === 'rate' && cmd.value) v.playbackRate = cmd.value;
      });
    }
  });
})();
</script>`;
  }

  function renderGoogleSharedHtml(query: string, results: WebSearchResult[], ytResults: YouTubeSearchResult[]): string {
    const qEsc = escapeHtmlText(query);
    const bridge = buildInjectedBridgeScript('https://www.google.com');
    const ytCards = ytResults
      .slice(0, 4)
      .map(
        (v) => `
        <a href="https://www.youtube.com/watch?v=${escapeHtmlText(v.videoId)}" class="yt-card">
          <img src="${escapeHtmlText(v.thumbnail)}" alt="" />
          <div class="yt-meta">
            <div class="yt-title">${escapeHtmlText(v.title)}</div>
            <div class="yt-sub">${escapeHtmlText(v.author)} · ${escapeHtmlText(v.duration)}</div>
          </div>
        </a>`
      )
      .join('');

    const resultRows = results
      .map(
        (r) => `
        <div class="result-item">
          <div class="result-site">${escapeHtmlText(r.displayUrl)}</div>
          <a class="result-title" href="${escapeHtmlText(r.url)}">${escapeHtmlText(r.title)}</a>
          ${r.snippet ? `<div class="result-snippet">${escapeHtmlText(r.snippet)}</div>` : ''}
        </div>`
      )
      .join('');

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${qEsc ? `${qEsc} - Google Search` : 'Google'}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#101014;color:#e8eaed;min-height:100vh}
  .wrap{max-width:760px;margin:0 auto;padding:24px 18px 48px}
  .hero{min-height:66vh;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
  .logo{font-size:44px;font-weight:700;letter-spacing:-1px;margin-bottom:20px;user-select:none}
  .logo .g1{color:#4285f4}.logo .o1{color:#ea4335}.logo .o2{color:#fbbc05}.logo .g2{color:#4285f4}.logo .l{color:#34a853}.logo .e{color:#ea4335}
  .search-form{width:100%;max-width:560px;display:flex;gap:8px;background:#1c1d24;border:1px solid rgba(255,255,255,0.12);border-radius:999px;padding:6px 8px 6px 18px}
  .search-form input{flex:1;background:transparent;border:0;color:#fff;font-size:15px;outline:none;min-width:0}
  .search-form button{background:#e11d48;color:#fff;border:0;border-radius:999px;padding:9px 18px;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap}
  .chips{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-top:16px}
  .chip{padding:7px 13px;border-radius:999px;background:#1a1b22;border:1px solid rgba(255,255,255,0.08);color:#d4d4d8;font-size:12px;text-decoration:none}
  .chip:hover{border-color:#e11d48;color:#fff}
  .top-bar{display:flex;align-items:center;gap:14px;padding-bottom:18px;border-bottom:1px solid rgba(255,255,255,0.08);margin-bottom:18px}
  .top-logo{font-size:22px;font-weight:700;text-decoration:none;flex-shrink:0}
  .yt-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px;margin:14px 0 22px}
  .yt-card{display:flex;gap:10px;align-items:center;background:#171820;border:1px solid rgba(255,255,255,0.08);border-radius:12px;padding:8px;text-decoration:none;color:#fff}
  .yt-card img{width:84px;height:48px;object-fit:cover;border-radius:8px;flex-shrink:0}
  .yt-title{font-size:12px;font-weight:600;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .yt-sub{font-size:11px;color:#9aa0a6;margin-top:3px}
  .result-item{margin-bottom:20px}
  .result-site{font-size:12px;color:#9aa0a6;margin-bottom:2px}
  .result-title{font-size:17px;color:#8ab4f8;text-decoration:none;font-weight:500}
  .result-title:hover{text-decoration:underline}
  .result-snippet{font-size:13px;color:#bdc1c6;line-height:1.45;margin-top:4px}
  .section-label{font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#9aa0a6;margin-bottom:8px}
</style>
</head>
<body>
<div class="wrap">
${
  !query
    ? `<div class="hero">
        <div class="logo"><span class="g1">G</span><span class="o1">o</span><span class="o2">o</span><span class="g2">g</span><span class="l">l</span><span class="e">e</span></div>
        <form class="search-form" action="https://www.google.com/search" method="GET">
          <input type="text" name="q" placeholder="Search Google, movies, YouTube, or paste a URL..." autocomplete="off" />
          <button type="submit">Search</button>
        </form>
        <div class="chips">
          <a class="chip" href="https://www.google.com/search?q=watch+free+public+domain+movies+online">Public Domain Movies</a>
          <a class="chip" href="https://www.google.com/search?q=2025+movie+trailers+youtube">Movie Trailers</a>
          <a class="chip" href="https://archive.org/details/feature_films">Internet Archive Cinema</a>
          <a class="chip" href="https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4">Tears of Steel 4K MP4</a>
        </div>
      </div>`
    : `<div class="top-bar">
        <a class="top-logo" href="https://www.google.com"><span style="color:#4285f4">G</span><span style="color:#ea4335">o</span><span style="color:#fbbc05">o</span><span style="color:#4285f4">g</span><span style="color:#34a853">l</span><span style="color:#ea4335">e</span></a>
        <form class="search-form" action="https://www.google.com/search" method="GET" style="flex:1">
          <input type="text" name="q" value="${qEsc}" autocomplete="off" />
          <button type="submit">Search</button>
        </form>
      </div>
      ${
        ytCards
          ? `<div class="section-label">Videos &amp; Trailers (Click to sync in Theater)</div><div class="yt-grid">${ytCards}</div>`
          : ''
      }
      <div class="section-label">Web Results</div>
      ${resultRows || '<p style="color:#9aa0a6;font-size:14px">No web results found. Try another search or enter a direct site URL in the bar above.</p>'}`
}
</div>
${bridge}
</body>
</html>`;
  }

  // Real Web search endpoint for in-app Browser mode
  app.get('/api/web/search', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) {
      res.json({ results: [] });
      return;
    }

    try {
      const results = await fetchWebSearchResults(q);
      res.json({ results });
    } catch (err) {
      console.error('Web search error:', err);
      res.status(500).json({ error: 'Unable to fetch web search results', results: [] });
    }
  });

  // Check whether an external URL allows iframe embedding or blocks via X-Frame-Options / CSP / DNS
  app.get('/api/browser/check-embed', async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl) {
      res.json({ embeddable: false, reason: 'No URL provided.' });
      return;
    }

    let target: URL;
    try {
      target = await assertSafeExternalUrl(rawUrl);
    } catch (err) {
      res.json({
        embeddable: false,
        reason: err instanceof Error ? err.message : 'Invalid or unreachable URL.',
      });
      return;
    }

    try {
      const upstream = await fetch(target.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(4500),
        headers: {
          'User-Agent': DESKTOP_USER_AGENT,
          'Accept-Language': 'en-US,en;q=0.9',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      });
      await upstream.body?.cancel().catch(() => {});

      const xfo = (upstream.headers.get('x-frame-options') || '').toLowerCase();
      if (xfo.includes('deny') || xfo.includes('sameorigin')) {
        res.json({
          embeddable: false,
          reason: `This site sets X-Frame-Options: ${xfo.toUpperCase()} and blocks in-app frames.`,
        });
        return;
      }

      const csp = (upstream.headers.get('content-security-policy') || '').toLowerCase();
      const faMatch = csp.match(/frame-ancestors\s+([^;]+)/i);
      if (faMatch && faMatch[1]) {
        const policy = faMatch[1].trim();
        const tokens = policy.split(/\s+/);
        if (!tokens.includes('*')) {
          res.json({
            embeddable: false,
            reason: 'This site enforces CSP frame-ancestors and refuses iframe embedding.',
          });
          return;
        }
      }

      if (upstream.status >= 400) {
        res.json({
          embeddable: false,
          reason: `Site returned HTTP ${upstream.status}. Open it in a normal browser tab and stream it here.`,
        });
        return;
      }

      res.json({ embeddable: true, finalUrl: upstream.url || target.toString() });
    } catch {
      res.json({
        embeddable: false,
        reason: 'Site refused to connect or failed DNS lookup inside the frame.',
      });
    }
  });

  // Live Shared Browser Proxy with SSRF protection & bidirectional JS injection bridge
  app.get('/api/browser/proxy', async (req, res) => {
    const rawUrl = String(req.query.url || 'https://www.google.com').trim();
    const uaMode = String(req.query.ua || 'desktop') === 'mobile' ? 'mobile' : 'desktop';

    let target: URL;
    try {
      target = await assertSafeExternalUrl(rawUrl);
    } catch (err) {
      res
        .status(400)
        .type('html')
        .send(
          `<!doctype html><html><body style="background:#0b0b0f;color:#e4e4e7;font-family:sans-serif;padding:32px"><h3>Blocked URL</h3><p>${escapeHtmlText(
            err instanceof Error ? err.message : 'Invalid URL'
          )}</p></body></html>`
        );
      return;
    }

    const host = target.hostname.toLowerCase();
    // Provide fast, iframe-safe Google Search shared view when browsing google.*
    if (
      (host === 'google.com' || host.endsWith('.google.com')) &&
      (target.pathname === '/' || target.pathname === '/search' || target.pathname === '/webhp')
    ) {
      const q = (target.searchParams.get('q') || '').trim();
      let webResults: WebSearchResult[] = [];
      let ytResults: YouTubeSearchResult[] = [];
      if (q) {
        const [webRes, ytRes] = await Promise.all([
          fetchWebSearchResults(q).catch(() => []),
          fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`, {
            headers: { 'User-Agent': DESKTOP_USER_AGENT, 'Accept-Language': 'en-US,en;q=0.9' },
          })
            .then((r) => (r.ok ? r.text() : ''))
            .then((html) => (html ? extractYouTubeResultsFromHtml(html) : []))
            .catch(() => []),
        ]);
        webResults = webRes;
        ytResults = ytRes;
      }
      res.type('html').send(renderGoogleSharedHtml(q, webResults, ytResults));
      return;
    }

    try {
      const upstream = await fetch(target.toString(), {
        headers: {
          'User-Agent': uaMode === 'mobile' ? MOBILE_USER_AGENT : DESKTOP_USER_AGENT,
          'Accept-Language': 'en-US,en;q=0.9',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
        redirect: 'follow',
      });

      const finalUrl = upstream.url || target.toString();
      await assertSafeExternalUrl(finalUrl);
      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();

      if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
        res
          .type('html')
          .send(
            `<!doctype html><html><body style="margin:0;background:#09090b;color:#f4f4f6;font-family:sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;text-align:center;padding:24px"><h3 style="margin:0 0 8px">Direct Media / Non-HTML Page</h3><p style="color:#a1a1aa;font-size:13px;max-width:440px">Use Live Broadcast Screen or load a direct .mp4/.webm stream URL.</p></body></html>`
          );
        return;
      }

      let html = await upstream.text();
      // Remove frame-blocking meta tags and inject base + bidirectional bridge
      html = html.replace(/<meta[^>]+http-equiv=["']?Content-Security-Policy["']?[^>]*>/gi, '');
      const baseTag = `<base href="${escapeHtmlText(finalUrl)}" />`;
      const bridgeScript = buildInjectedBridgeScript(finalUrl);

      if (/<head[^>]*>/i.test(html)) {
        html = html.replace(/<head[^>]*>/i, (m) => `${m}\n${baseTag}`);
      } else {
        html = `${baseTag}\n${html}`;
      }

      if (/<\/body>/i.test(html)) {
        html = html.replace(/<\/body>/i, `${bridgeScript}\n</body>`);
      } else {
        html = `${html}\n${bridgeScript}`;
      }

      res.removeHeader('X-Frame-Options');
      res.type('html').send(html);
    } catch (err) {
      console.error('Browser proxy error:', err);
      res
        .status(502)
        .type('html')
        .send(
          `<!doctype html><html><body style="margin:0;background:#0b0b10;color:#f4f4f6;font-family:-apple-system,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;text-align:center;padding:24px"><h3 style="margin:0 0 8px">Site Blocked Embedded Browser</h3><p style="color:#a1a1aa;font-size:13px;max-width:460px;line-height:1.5">This site restricts proxy embedding. Click <strong>Broadcast Screen</strong> in the Theater HUD to stream it pixel-identically with remote Play/Pause/Seek control.</p></body></html>`
        );
    }
  });

  // Socket.io Real-time Synchronization (Watch Party + Friends Presence + 1v1 Ping-Pong)
  io.on('connection', (socket) => {
    let currentRoomCode: string | null = null;

    const updateUserWatchingPresence = (room: ServerRoom | null) => {
      const uid = socketToUid.get(socket.id);
      if (!uid) return;
      const user = usersByUid.get(uid);
      if (!user) return;
      user.roomCode = room ? room.code : null;
      user.watchingTitle = room ? room.media.title : null;
      user.watchingSource = room ? room.media.sourceType : null;
      broadcastPresenceChange(uid);
    };

    const getRoomAndParticipant = () => {
      if (!currentRoomCode) return null;
      const room = rooms.get(currentRoomCode);
      if (!room) return null;
      const participant = room.participants.find((p) => p.id === socket.id);
      if (!participant) return null;
      return { room, participant };
    };

    // Presence Registration
    socket.on(
      'presence:register',
      (payload: {
        uid: string;
        username: string;
        displayName: string;
        photoUrl?: string;
        avatarColor: string;
        roomPrivacy?: RoomPrivacy;
        wins?: number;
        losses?: number;
      }) => {
        if (!payload?.uid) return;
        const uid = String(payload.uid);
        socketToUid.set(socket.id, uid);

        const existing = usersByUid.get(uid);
        if (existing) {
          existing.username = payload.username;
          existing.displayName = payload.displayName;
          existing.photoUrl = payload.photoUrl || '';
          existing.avatarColor = payload.avatarColor;
          existing.roomPrivacy = payload.roomPrivacy || existing.roomPrivacy;
          existing.wins = payload.wins ?? existing.wins;
          existing.losses = payload.losses ?? existing.losses;
          existing.socketIds.add(socket.id);
        } else {
          usersByUid.set(uid, {
            uid,
            username: payload.username,
            displayName: payload.displayName,
            photoUrl: payload.photoUrl || '',
            avatarColor: payload.avatarColor,
            wins: payload.wins ?? 0,
            losses: payload.losses ?? 0,
            roomPrivacy: payload.roomPrivacy || 'ask',
            socketIds: new Set([socket.id]),
            roomCode: null,
            watchingTitle: null,
            watchingSource: null,
            inPongMatch: false,
            subscribedFriendUids: new Set(),
          });
        }

        broadcastPresenceChange(uid);
      }
    );

    socket.on('presence:privacy', (payload: { roomPrivacy: RoomPrivacy }) => {
      const uid = socketToUid.get(socket.id);
      if (!uid) return;
      const user = usersByUid.get(uid);
      if (!user) return;
      user.roomPrivacy = payload.roomPrivacy === 'open' ? 'open' : 'ask';
      broadcastPresenceChange(uid);
    });

    socket.on('presence:subscribe', (payload: { friendUids: string[] }) => {
      const uid = socketToUid.get(socket.id);
      if (!uid) return;
      const user = usersByUid.get(uid);
      if (!user) return;
      const list = Array.isArray(payload?.friendUids) ? payload.friendUids.slice(0, 200) : [];
      user.subscribedFriendUids = new Set(list);

      const snapshot: Record<string, FriendPresence> = {};
      for (const fUid of list) {
        snapshot[fUid] = buildPresencePayload(fUid);
      }
      socket.emit('presence:friends_snapshot', snapshot);
    });

    // Permission-Based Live Join
    socket.on(
      'join_request:send',
      (
        payload: { targetUid: string },
        ack?: (res: { ok: boolean; status?: 'approved' | 'pending'; roomCode?: string; error?: string }) => void
      ) => {
        const fromUid = socketToUid.get(socket.id);
        if (!fromUid) {
          ack?.({ ok: false, error: 'Sign in first.' });
          return;
        }
        const fromUser = usersByUid.get(fromUid);
        const targetUser = usersByUid.get(payload?.targetUid);
        if (!fromUser || !targetUser || targetUser.socketIds.size === 0 || !targetUser.roomCode) {
          ack?.({ ok: false, error: 'Friend is not currently in an active theater.' });
          return;
        }

        if (targetUser.roomPrivacy === 'open') {
          ack?.({ ok: true, status: 'approved', roomCode: targetUser.roomCode });
          return;
        }

        const requestId = `jreq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        emitToUser(targetUser.uid, 'join_request:incoming', {
          requestId,
          fromUid: fromUser.uid,
          fromName: fromUser.displayName,
          fromUsername: fromUser.username,
          fromPhotoUrl: fromUser.photoUrl,
          fromColor: fromUser.avatarColor,
          roomCode: targetUser.roomCode,
          createdAt: Date.now(),
        });

        ack?.({ ok: true, status: 'pending' });
      }
    );

    socket.on(
      'join_request:respond',
      (payload: { requestId: string; fromUid: string; roomCode: string; accept: boolean }) => {
        const responderUid = socketToUid.get(socket.id);
        if (!responderUid) return;
        const responder = usersByUid.get(responderUid);
        if (!responder) return;

        if (payload.accept) {
          emitToUser(payload.fromUid, 'join_request:approved', {
            requestId: payload.requestId,
            roomCode: payload.roomCode,
            hostName: responder.displayName,
          });
        } else {
          emitToUser(payload.fromUid, 'join_request:declined', {
            requestId: payload.requestId,
            hostName: responder.displayName,
          });
        }
      }
    );

    // Watch Party Room Events
    socket.on(
      'room:create',
      (
        payload: { name?: string; avatarColor?: string },
        ack?: (res: { ok: boolean; room?: RoomState; error?: string }) => void
      ) => {
        const cleanName = String(payload?.name || 'Host').trim().slice(0, 28) || 'Host';
        const avatarColor = String(payload?.avatarColor || '#E11D48');
        const code = generateRoomCode();

        const participant: Participant = {
          id: socket.id,
          name: cleanName,
          avatarColor,
          avatarInitials: getInitials(cleanName),
          isHost: true,
          joinedAt: Date.now(),
        };

        const welcomeMsg: ChatMessage = {
          id: `sys_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          senderId: 'system',
          senderName: 'System',
          senderColor: '#6B7280',
          text: `${cleanName} opened room ${code}`,
          timestamp: Date.now(),
          kind: 'system',
        };

        const initialMedia = createInitialMedia();
        const room: ServerRoom = {
          code,
          createdAt: Date.now(),
          hostId: socket.id,
          controlMode: 'shared',
          media: initialMedia,
          participants: [participant],
          messages: [welcomeMsg],
          cleanupTimer: null,
          browserHistory: [{ url: initialMedia.url, title: initialMedia.title }],
          historyIndex: 0,
        };

        rooms.set(code, room);
        currentRoomCode = code;
        socket.join(code);
        updateUserWatchingPresence(room);

        ack?.({ ok: true, room: serializeRoom(room) });
      }
    );

    socket.on(
      'room:join',
      (
        payload: { code?: string; name?: string; avatarColor?: string },
        ack?: (res: { ok: boolean; room?: RoomState; error?: string }) => void
      ) => {
        const code = String(payload?.code || '').trim().toUpperCase();
        const room = rooms.get(code);
        if (!room) {
          ack?.({ ok: false, error: 'Room not found or closed.' });
          return;
        }

        if (room.cleanupTimer) {
          clearTimeout(room.cleanupTimer);
          room.cleanupTimer = null;
        }

        const cleanName = String(payload?.name || 'Guest').trim().slice(0, 28) || 'Guest';
        const avatarColor = String(payload?.avatarColor || '#F59E0B');

        const existingIdx = room.participants.findIndex((p) => p.id === socket.id);
        const participant: Participant = {
          id: socket.id,
          name: cleanName,
          avatarColor,
          avatarInitials: getInitials(cleanName),
          isHost: room.participants.length === 0 || room.hostId === socket.id,
          joinedAt: Date.now(),
        };

        if (existingIdx >= 0) {
          room.participants[existingIdx] = participant;
        } else {
          room.participants.push(participant);
        }

        if (room.participants.length === 1) {
          room.hostId = socket.id;
          participant.isHost = true;
        }

        currentRoomCode = code;
        socket.join(code);
        updateUserWatchingPresence(room);

        const joinMessage: ChatMessage = {
          id: `sys_join_${socket.id}_${Date.now()}`,
          senderId: 'system',
          senderName: 'System',
          senderColor: '#6B7280',
          text: `${cleanName} joined the theater`,
          timestamp: Date.now(),
          kind: 'system',
        };
        room.messages.push(joinMessage);
        if (room.messages.length > 150) room.messages.shift();

        socket.to(code).emit('room:participant_joined', {
          participant,
          participants: room.participants,
        });
        socket.to(code).emit('chat:message', joinMessage);

        ack?.({ ok: true, room: serializeRoom(room) });
      }
    );

    socket.on('sync:ping', (clientTs: number, ack?: (res: { clientTs: number; serverTs: number }) => void) => {
      ack?.({ clientTs: Number(clientTs || Date.now()), serverTs: Date.now() });
    });

    socket.on('room:sync_request', () => {
      const ctx = getRoomAndParticipant();
      if (!ctx) return;
      socket.emit('room:state_sync', serializeRoom(ctx.room));
      if (ctx.room.media.sourceType === 'screenshare' && ctx.room.media.screenShareHostId) {
        io.to(ctx.room.media.screenShareHostId).emit('browser:execute_command', {
          senderId: socket.id,
          actorName: ctx.participant.name,
          action: 'resync',
          updatedAt: Date.now(),
        });
      }
    });

    socket.on('room:control_mode', (payload: { controlMode: ControlMode }) => {
      const ctx = getRoomAndParticipant();
      if (!ctx) return;
      const { room, participant } = ctx;
      if (room.hostId !== socket.id) return;

      const nextMode: ControlMode = payload?.controlMode === 'host' ? 'host' : 'shared';
      room.controlMode = nextMode;

      io.to(room.code).emit('room:control_mode_updated', {
        controlMode: nextMode,
        actorName: participant.name,
      });

      const sysMsg: ChatMessage = {
        id: `sys_ctrl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        senderId: 'system',
        senderName: 'System',
        senderColor: '#6B7280',
        text:
          nextMode === 'host'
            ? `${participant.name} enabled Host-Only Control`
            : `${participant.name} enabled Shared Control for everyone`,
        timestamp: Date.now(),
        kind: 'system',
      };
      room.messages.push(sysMsg);
      if (room.messages.length > 150) room.messages.shift();
      io.to(room.code).emit('chat:message', sysMsg);
    });

    socket.on(
      'media:playback',
      (payload: { isPlaying: boolean; currentTime: number; playbackRate?: number }) => {
        const ctx = getRoomAndParticipant();
        if (!ctx) return;
        const { room, participant } = ctx;
        if (!canControlRoom(room, socket.id)) return;

        const nextPlaying = Boolean(payload.isPlaying);
        const nextTime = Number.isFinite(payload.currentTime) ? Math.max(0, payload.currentTime) : 0;
        const nextRate =
          Number.isFinite(payload.playbackRate) && (payload.playbackRate as number) > 0
            ? Number(payload.playbackRate)
            : room.media.playbackRate;

        const playStateChanged = room.media.isPlaying !== nextPlaying;

        room.media = {
          ...room.media,
          isPlaying: nextPlaying,
          currentTime: nextTime,
          playbackRate: nextRate,
          updatedAt: Date.now(),
        };

        socket.to(room.code).emit('media:playback_updated', {
          media: room.media,
          actorName: participant.name,
          senderId: socket.id,
        });

        if (playStateChanged) {
          const sysMsg: ChatMessage = {
            id: `sys_pb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            senderId: 'system',
            senderName: 'System',
            senderColor: '#6B7280',
            text: `${participant.name} ${nextPlaying ? 'resumed playback' : 'paused'}`,
            timestamp: Date.now(),
            kind: 'system',
          };
          room.messages.push(sysMsg);
          if (room.messages.length > 150) room.messages.shift();
          io.to(room.code).emit('chat:message', sysMsg);
        }
      }
    );

    socket.on('media:seek', (payload: { currentTime: number }) => {
      const ctx = getRoomAndParticipant();
      if (!ctx) return;
      const { room, participant } = ctx;
      if (!canControlRoom(room, socket.id)) return;
      const nextTime = Number.isFinite(payload.currentTime) ? Math.max(0, payload.currentTime) : 0;

      room.media = {
        ...room.media,
        currentTime: nextTime,
        updatedAt: Date.now(),
      };

      socket.to(room.code).emit('media:seeked', {
        currentTime: nextTime,
        updatedAt: room.media.updatedAt,
        actorName: participant.name,
        senderId: socket.id,
      });
    });

    socket.on('media:volume', (payload: { volume: number; muted: boolean }) => {
      const ctx = getRoomAndParticipant();
      if (!ctx) return;
      const { room, participant } = ctx;
      if (!canControlRoom(room, socket.id)) return;
      const volume = Math.min(100, Math.max(0, Number(payload.volume ?? 85)));
      const muted = Boolean(payload.muted);

      room.media = { ...room.media, volume, muted };
      socket.to(room.code).emit('media:volume_updated', {
        volume,
        muted,
        actorName: participant.name,
        senderId: socket.id,
      });
    });

    const syncRoomPresenceMedia = (room: ServerRoom) => {
      for (const p of room.participants) {
        const pUid = socketToUid.get(p.id);
        if (pUid) {
          const u = usersByUid.get(pUid);
          if (u) {
            u.watchingTitle = room.media.title;
            u.watchingSource = room.media.sourceType;
            broadcastPresenceChange(pUid);
          }
        }
      }
    };

    socket.on(
      'media:change',
      (payload: { sourceType: MediaState['sourceType']; url: string; videoId?: string; title: string }) => {
        const ctx = getRoomAndParticipant();
        if (!ctx) return;
        const { room, participant } = ctx;
        if (!canControlRoom(room, socket.id)) return;

        const nextUrl = String(payload.url || '');
        const nextTitle = String(payload.title || 'Shared Media').slice(0, 140);
        const currentBrowser = room.media.browser || createInitialBrowserState();

        if (payload.sourceType === 'web' && nextUrl) {
          room.browserHistory = room.browserHistory.slice(0, room.historyIndex + 1);
          if (room.browserHistory[room.historyIndex]?.url !== nextUrl) {
            room.browserHistory.push({ url: nextUrl, title: nextTitle });
            room.historyIndex = room.browserHistory.length - 1;
          }
        }

        room.media = {
          ...room.media,
          sourceType: payload.sourceType,
          url: nextUrl,
          videoId: payload.videoId,
          title: nextTitle,
          isPlaying: payload.sourceType === 'youtube' || payload.sourceType === 'direct',
          currentTime: 0,
          updatedAt: Date.now(),
          screenShareHostId: payload.sourceType === 'screenshare' ? socket.id : null,
          screenShareHostName: payload.sourceType === 'screenshare' ? participant.name : null,
          browser: {
            ...currentBrowser,
            url: payload.sourceType === 'web' ? nextUrl : currentBrowser.url,
            scrollX: 0,
            scrollY: 0,
            scrollPercentY: 0,
            historyIndex: room.historyIndex,
            historyLength: room.browserHistory.length,
            lastActorName: participant.name,
            updatedAt: Date.now(),
          },
        };

        io.to(room.code).emit('media:changed', {
          media: room.media,
          actorName: participant.name,
          senderId: socket.id,
        });

        syncRoomPresenceMedia(room);

        const sysMsg: ChatMessage = {
          id: `sys_media_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          senderId: 'system',
          senderName: 'System',
          senderColor: '#6B7280',
          text: `${participant.name} loaded "${room.media.title}"`,
          timestamp: Date.now(),
          kind: 'system',
        };
        room.messages.push(sysMsg);
        if (room.messages.length > 150) room.messages.shift();
        io.to(room.code).emit('chat:message', sysMsg);
      }
    );

    // Bidirectional Live Google Browser Sync Events
    socket.on(
      'browser:navigate',
      (payload: { url: string; title?: string; userAgentMode?: UserAgentMode; pushHistory?: boolean }) => {
        const ctx = getRoomAndParticipant();
        if (!ctx) return;
        const { room, participant } = ctx;
        if (!canControlRoom(room, socket.id)) return;

        const nextUrl = String(payload?.url || '').trim();
        if (!nextUrl) return;
        const nextTitle =
          String(payload?.title || nextUrl.replace(/^https?:\/\/(www\.)?/, '')).slice(0, 140) ||
          'Shared Browser';
        const currentBrowser = room.media.browser || createInitialBrowserState();
        const nextUa = payload?.userAgentMode || currentBrowser.userAgentMode;

        if (payload?.pushHistory !== false) {
          room.browserHistory = room.browserHistory.slice(0, room.historyIndex + 1);
          if (room.browserHistory[room.historyIndex]?.url !== nextUrl) {
            room.browserHistory.push({ url: nextUrl, title: nextTitle });
            if (room.browserHistory.length > 40) {
              room.browserHistory.shift();
            }
            room.historyIndex = room.browserHistory.length - 1;
          }
        }

        room.media = {
          ...room.media,
          sourceType: 'web',
          url: nextUrl,
          videoId: undefined,
          title: nextTitle,
          isPlaying: false,
          currentTime: 0,
          updatedAt: Date.now(),
          screenShareHostId: null,
          screenShareHostName: null,
          browser: {
            ...currentBrowser,
            url: nextUrl,
            userAgentMode: nextUa,
            scrollX: 0,
            scrollY: 0,
            scrollPercentY: 0,
            historyIndex: room.historyIndex,
            historyLength: room.browserHistory.length,
            lastActorName: participant.name,
            updatedAt: Date.now(),
          },
        };

        io.to(room.code).emit('browser:navigated', {
          media: room.media,
          senderId: socket.id,
          actorName: participant.name,
        });
        syncRoomPresenceMedia(room);
      }
    );

    socket.on('browser:back', () => {
      const ctx = getRoomAndParticipant();
      if (!ctx) return;
      const { room, participant } = ctx;
      if (!canControlRoom(room, socket.id)) return;
      if (room.historyIndex <= 0) return;

      room.historyIndex -= 1;
      const entry = room.browserHistory[room.historyIndex];
      if (!entry) return;
      const currentBrowser = room.media.browser || createInitialBrowserState();
      room.media = {
        ...room.media,
        sourceType: 'web',
        url: entry.url,
        title: entry.title,
        updatedAt: Date.now(),
        browser: {
          ...currentBrowser,
          url: entry.url,
          scrollX: 0,
          scrollY: 0,
          scrollPercentY: 0,
          historyIndex: room.historyIndex,
          historyLength: room.browserHistory.length,
          lastActorName: participant.name,
          updatedAt: Date.now(),
        },
      };
      io.to(room.code).emit('browser:navigated', {
        media: room.media,
        senderId: socket.id,
        actorName: participant.name,
      });
    });

    socket.on('browser:forward', () => {
      const ctx = getRoomAndParticipant();
      if (!ctx) return;
      const { room, participant } = ctx;
      if (!canControlRoom(room, socket.id)) return;
      if (room.historyIndex >= room.browserHistory.length - 1) return;

      room.historyIndex += 1;
      const entry = room.browserHistory[room.historyIndex];
      if (!entry) return;
      const currentBrowser = room.media.browser || createInitialBrowserState();
      room.media = {
        ...room.media,
        sourceType: 'web',
        url: entry.url,
        title: entry.title,
        updatedAt: Date.now(),
        browser: {
          ...currentBrowser,
          url: entry.url,
          scrollX: 0,
          scrollY: 0,
          scrollPercentY: 0,
          historyIndex: room.historyIndex,
          historyLength: room.browserHistory.length,
          lastActorName: participant.name,
          updatedAt: Date.now(),
        },
      };
      io.to(room.code).emit('browser:navigated', {
        media: room.media,
        senderId: socket.id,
        actorName: participant.name,
      });
    });

    socket.on('browser:user_agent', (payload: { userAgentMode: UserAgentMode }) => {
      const ctx = getRoomAndParticipant();
      if (!ctx) return;
      const { room, participant } = ctx;
      if (!canControlRoom(room, socket.id)) return;
      const mode: UserAgentMode = payload?.userAgentMode === 'mobile' ? 'mobile' : 'desktop';
      const currentBrowser = room.media.browser || createInitialBrowserState(room.media.url, mode);

      room.media = {
        ...room.media,
        updatedAt: Date.now(),
        browser: {
          ...currentBrowser,
          userAgentMode: mode,
          lastActorName: participant.name,
          updatedAt: Date.now(),
        },
      };

      io.to(room.code).emit('browser:navigated', {
        media: room.media,
        senderId: socket.id,
        actorName: participant.name,
      });
    });

    socket.on(
      'browser:scroll',
      (payload: { scrollX: number; scrollY: number; scrollPercentY: number }) => {
        const ctx = getRoomAndParticipant();
        if (!ctx) return;
        const { room } = ctx;
        if (!canControlRoom(room, socket.id)) return;

        const scrollX = Math.max(0, Number(payload?.scrollX || 0));
        const scrollY = Math.max(0, Number(payload?.scrollY || 0));
        const scrollPercentY = Math.min(1, Math.max(0, Number(payload?.scrollPercentY || 0)));
        const currentBrowser = room.media.browser || createInitialBrowserState(room.media.url);

        room.media.browser = {
          ...currentBrowser,
          scrollX,
          scrollY,
          scrollPercentY,
          updatedAt: Date.now(),
        };

        socket.to(room.code).emit('browser:scrolled', {
          senderId: socket.id,
          scrollX,
          scrollY,
          scrollPercentY,
          updatedAt: Date.now(),
        });
      }
    );

    socket.on(
      'browser:click',
      (payload: { selector?: string; xPercent: number; yPercent: number; label?: string }) => {
        const ctx = getRoomAndParticipant();
        if (!ctx) return;
        const { room } = ctx;
        if (!canControlRoom(room, socket.id)) return;

        socket.to(room.code).emit('browser:clicked', {
          senderId: socket.id,
          selector: String(payload?.selector || ''),
          xPercent: Math.min(1, Math.max(0, Number(payload?.xPercent || 0))),
          yPercent: Math.min(1, Math.max(0, Number(payload?.yPercent || 0))),
          label: payload?.label ? String(payload.label).slice(0, 40) : undefined,
          updatedAt: Date.now(),
        });
      }
    );

    socket.on('browser:popup_blocked', () => {
      const ctx = getRoomAndParticipant();
      if (!ctx) return;
      const { room } = ctx;
      const currentBrowser = room.media.browser || createInitialBrowserState(room.media.url);
      currentBrowser.blockedPopups = (currentBrowser.blockedPopups || 0) + 1;
      room.media.browser = currentBrowser;
      io.to(room.code).emit('browser:popup_count', { blockedPopups: currentBrowser.blockedPopups });
    });

    socket.on(
      'browser:remote_command',
      (payload: { action: RemoteCommandAction; value?: number }) => {
        const ctx = getRoomAndParticipant();
        if (!ctx) return;
        const { room, participant } = ctx;
        if (!canControlRoom(room, socket.id)) return;

        const targetHostId = room.media.screenShareHostId || room.hostId;
        const cmdPayload = {
          senderId: socket.id,
          actorName: participant.name,
          action: payload.action,
          value: payload.value,
          updatedAt: Date.now(),
        };

        if (targetHostId) {
          io.to(targetHostId).emit('browser:execute_command', cmdPayload);
        }
        socket.to(room.code).emit('browser:command_notice', cmdPayload);
      }
    );

    socket.on('chat:send', (payload: { id?: string; text?: string }) => {
      const ctx = getRoomAndParticipant();
      if (!ctx) return;
      const { room, participant } = ctx;

      const text = String(payload?.text || '').trim().slice(0, 500);
      if (!text) return;

      const id = String(payload?.id || `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
      if (room.messages.some((m) => m.id === id)) return;

      const message: ChatMessage = {
        id,
        senderId: participant.id,
        senderName: participant.name,
        senderColor: participant.avatarColor,
        text,
        timestamp: Date.now(),
        kind: 'chat',
      };

      room.messages.push(message);
      if (room.messages.length > 150) room.messages.shift();
      io.to(room.code).emit('chat:message', message);
    });

    socket.on('reaction:send', (payload: { id?: string; emoji?: string }) => {
      const ctx = getRoomAndParticipant();
      if (!ctx) return;
      const { room, participant } = ctx;
      const emoji = String(payload?.emoji || '').trim().slice(0, 8);
      if (!emoji) return;

      io.to(room.code).emit('reaction:received', {
        id: payload?.id || `react_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        emoji,
        senderName: participant.name,
        xPercent: 12 + Math.floor(Math.random() * 76),
      });
    });

    // WebRTC Screen Broadcast signaling
    socket.on('screenshare:start', () => {
      const ctx = getRoomAndParticipant();
      if (!ctx) return;
      const { room, participant } = ctx;

      room.media = {
        ...room.media,
        sourceType: 'screenshare',
        url: '',
        videoId: undefined,
        title: `${participant.name}'s Screen Broadcast`,
        isPlaying: true,
        currentTime: 0,
        updatedAt: Date.now(),
        screenShareHostId: socket.id,
        screenShareHostName: participant.name,
      };

      io.to(room.code).emit('media:changed', {
        media: room.media,
        actorName: participant.name,
      });

      socket.to(room.code).emit('screenshare:broadcaster_ready', {
        broadcasterId: socket.id,
        broadcasterName: participant.name,
      });
    });

    socket.on('screenshare:request_offer', (payload: { broadcasterId: string }) => {
      if (!currentRoomCode || !payload?.broadcasterId) return;
      io.to(payload.broadcasterId).emit('screenshare:viewer_joined', {
        viewerId: socket.id,
      });
    });

    socket.on('screenshare:stop', () => {
      const ctx = getRoomAndParticipant();
      if (!ctx) return;
      const { room, participant } = ctx;
      if (room.media.screenShareHostId !== socket.id) return;

      room.media = {
        ...createInitialMedia(),
        screenShareHostId: null,
        screenShareHostName: null,
      };

      io.to(room.code).emit('media:changed', {
        media: room.media,
        actorName: participant.name,
      });
    });

    socket.on('webrtc:offer', (payload: { targetId: string; sdp: unknown }) => {
      if (!payload?.targetId) return;
      io.to(payload.targetId).emit('webrtc:offer', { fromId: socket.id, sdp: payload.sdp });
    });

    socket.on('webrtc:answer', (payload: { targetId: string; sdp: unknown }) => {
      if (!payload?.targetId) return;
      io.to(payload.targetId).emit('webrtc:answer', { fromId: socket.id, sdp: payload.sdp });
    });

    socket.on('webrtc:ice', (payload: { targetId: string; candidate: unknown }) => {
      if (!payload?.targetId) return;
      io.to(payload.targetId).emit('webrtc:ice', {
        fromId: socket.id,
        candidate: payload.candidate,
      });
    });

    // 1v1 Multiplayer Ping-Pong Events
    socket.on(
      'pong:challenge',
      (
        payload: { targetUid: string; theme?: PongThemeId },
        ack?: (res: { ok: boolean; error?: string }) => void
      ) => {
        const fromUid = socketToUid.get(socket.id);
        if (!fromUid) {
          ack?.({ ok: false, error: 'Sign in first.' });
          return;
        }
        const fromUser = usersByUid.get(fromUid);
        const targetUser = usersByUid.get(payload?.targetUid);
        if (!fromUser || !targetUser || targetUser.socketIds.size === 0) {
          ack?.({ ok: false, error: 'Friend is offline right now.' });
          return;
        }

        const challengeId = `pong_ch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        emitToUser(targetUser.uid, 'pong:incoming_challenge', {
          challengeId,
          fromUid: fromUser.uid,
          fromName: fromUser.displayName,
          fromUsername: fromUser.username,
          fromPhotoUrl: fromUser.photoUrl,
          fromColor: fromUser.avatarColor,
          theme: payload.theme || 'obsidian',
          createdAt: Date.now(),
        });

        ack?.({ ok: true });
      }
    );

    socket.on(
      'pong:challenge_respond',
      (payload: {
        challengeId: string;
        fromUid: string;
        accept: boolean;
        theme?: PongThemeId;
      }) => {
        const responderUid = socketToUid.get(socket.id);
        if (!responderUid) return;
        const p1User = usersByUid.get(payload.fromUid);
        const p2User = usersByUid.get(responderUid);
        if (!p1User || !p2User) return;

        if (!payload.accept) {
          emitToUser(p1User.uid, 'pong:challenge_declined', {
            challengeId: payload.challengeId,
            byName: p2User.displayName,
          });
          return;
        }

        const matchId = `pong_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const player1: PongPlayerInfo = {
          uid: p1User.uid,
          name: p1User.displayName,
          username: p1User.username,
          photoUrl: p1User.photoUrl,
          avatarColor: p1User.avatarColor,
          wins: p1User.wins,
          losses: p1User.losses,
        };
        const player2: PongPlayerInfo = {
          uid: p2User.uid,
          name: p2User.displayName,
          username: p2User.username,
          photoUrl: p2User.photoUrl,
          avatarColor: p2User.avatarColor,
          wins: p2User.wins,
          losses: p2User.losses,
        };

        const match: ActivePongMatch = {
          matchId,
          theme: payload.theme || 'obsidian',
          status: 'playing',
          player1,
          player2,
          p1Y: 0.5,
          p2Y: 0.5,
          ballX: 0.5,
          ballY: 0.5,
          ballVX: 0.011,
          ballVY: 0.004,
          p1Score: 0,
          p2Score: 0,
          targetScore: 7,
          winnerUid: null,
          hitEvent: null,
          rematchVotes: [],
          lastServeTo: 1,
        };
        resetBall(match, 1);
        pongMatches.set(matchId, match);

        setUserPongState(p1User.uid, true);
        setUserPongState(p2User.uid, true);

        const initial = serializePongMatch(match);
        emitToUser(p1User.uid, 'pong:match_started', initial);
        emitToUser(p2User.uid, 'pong:match_started', initial);
        startPongPhysicsLoop(match);
      }
    );

    socket.on('pong:start_practice', (payload: { theme?: PongThemeId }) => {
      const uid = socketToUid.get(socket.id);
      if (!uid) return;
      const u = usersByUid.get(uid);
      if (!u) return;

      const matchId = `pong_bot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const match: ActivePongMatch = {
        matchId,
        theme: payload?.theme || 'obsidian',
        status: 'playing',
        player1: {
          uid: u.uid,
          name: u.displayName,
          username: u.username,
          photoUrl: u.photoUrl,
          avatarColor: u.avatarColor,
          wins: u.wins,
          losses: u.losses,
        },
        player2: {
          uid: 'practice_bot',
          name: 'Practice Bot',
          username: 'tmovies_ai',
          photoUrl: '',
          avatarColor: '#06B6D4',
          wins: 0,
          losses: 0,
          isBot: true,
        },
        p1Y: 0.5,
        p2Y: 0.5,
        ballX: 0.5,
        ballY: 0.5,
        ballVX: 0.011,
        ballVY: 0.004,
        p1Score: 0,
        p2Score: 0,
        targetScore: 7,
        winnerUid: null,
        hitEvent: null,
        rematchVotes: [],
        lastServeTo: 1,
      };
      resetBall(match, 1);
      pongMatches.set(matchId, match);
      setUserPongState(u.uid, true);
      emitToUser(u.uid, 'pong:match_started', serializePongMatch(match));
      startPongPhysicsLoop(match);
    });

    socket.on('pong:paddle_move', (payload: { matchId: string; x?: number; y?: number }) => {
      const uid = socketToUid.get(socket.id);
      if (!uid) return;
      const match = pongMatches.get(payload?.matchId);
      if (!match) return;
      const clamped = Math.max(0.125, Math.min(0.875, Number(payload.y ?? payload.x ?? 0.5)));
      if (match.player1.uid === uid) {
        match.p1Y = clamped;
      } else if (match.player2.uid === uid) {
        match.p2Y = clamped;
      }
    });

    socket.on('pong:theme', (payload: { matchId: string; theme: PongThemeId }) => {
      const match = pongMatches.get(payload?.matchId);
      if (!match) return;
      match.theme = payload.theme;
      const state = serializePongMatch(match);
      emitToUser(match.player1.uid, 'pong:state', state);
      if (!match.player2.isBot) emitToUser(match.player2.uid, 'pong:state', state);
    });

    socket.on('pong:rematch', (payload: { matchId: string }) => {
      const uid = socketToUid.get(socket.id);
      if (!uid) return;
      const match = pongMatches.get(payload?.matchId);
      if (!match) return;
      if (!match.rematchVotes.includes(uid)) {
        match.rematchVotes.push(uid);
      }

      const needed = match.player2.isBot ? 1 : 2;
      if (match.rematchVotes.length >= needed) {
        match.status = 'playing';
        match.p1Score = 0;
        match.p2Score = 0;
        match.winnerUid = null;
        match.rematchVotes = [];
        match.hitEvent = null;
        resetBall(match, 1);
        startPongPhysicsLoop(match);
      }

      const state = serializePongMatch(match);
      emitToUser(match.player1.uid, 'pong:state', state);
      if (!match.player2.isBot) emitToUser(match.player2.uid, 'pong:state', state);
    });

    socket.on('pong:leave', (payload: { matchId: string }) => {
      const uid = socketToUid.get(socket.id);
      const match = pongMatches.get(payload?.matchId);
      if (!match) return;
      if (match.timer) {
        clearInterval(match.timer);
        match.timer = null;
      }
      pongMatches.delete(match.matchId);
      setUserPongState(match.player1.uid, false);
      if (!match.player2.isBot) {
        setUserPongState(match.player2.uid, false);
        const opponentUid =
          uid === match.player1.uid ? match.player2.uid : match.player1.uid;
        emitToUser(opponentUid, 'pong:opponent_left', { matchId: match.matchId });
      }
    });

    const handleLeaveRoom = () => {
      if (!currentRoomCode) return;
      const room = rooms.get(currentRoomCode);
      if (!room) return;

      const leaving = room.participants.find((p) => p.id === socket.id);
      room.participants = room.participants.filter((p) => p.id !== socket.id);
      updateUserWatchingPresence(null);

      if (leaving) {
        if (room.hostId === socket.id && room.participants.length > 0) {
          room.hostId = room.participants[0].id;
          room.participants[0].isHost = true;
        }

        if (room.media.screenShareHostId === socket.id) {
          room.media = {
            ...createInitialMedia(),
            screenShareHostId: null,
            screenShareHostName: null,
          };
          io.to(room.code).emit('media:changed', {
            media: room.media,
            actorName: leaving.name,
          });
        }

        const leaveMsg: ChatMessage = {
          id: `sys_leave_${socket.id}_${Date.now()}`,
          senderId: 'system',
          senderName: 'System',
          senderColor: '#6B7280',
          text: `${leaving.name} left the theater`,
          timestamp: Date.now(),
          kind: 'system',
        };
        room.messages.push(leaveMsg);
        if (room.messages.length > 150) room.messages.shift();

        socket.to(room.code).emit('room:participant_left', {
          participantId: socket.id,
          participants: room.participants,
          hostId: room.hostId,
        });
        socket.to(room.code).emit('chat:message', leaveMsg);
      }

      socket.leave(currentRoomCode);

      if (room.participants.length === 0) {
        const codeToDelete = room.code;
        room.cleanupTimer = setTimeout(() => {
          const check = rooms.get(codeToDelete);
          if (check && check.participants.length === 0) {
            rooms.delete(codeToDelete);
          }
        }, ROOM_CLEANUP_GRACE_MS);
      }

      currentRoomCode = null;
    };

    socket.on('room:leave', handleLeaveRoom);

    socket.on('disconnect', () => {
      handleLeaveRoom();

      const uid = socketToUid.get(socket.id);
      socketToUid.delete(socket.id);
      if (uid) {
        const user = usersByUid.get(uid);
        if (user) {
          user.socketIds.delete(socket.id);
          if (user.socketIds.size === 0) {
            user.roomCode = null;
            user.watchingTitle = null;
            user.watchingSource = null;
            user.inPongMatch = false;
            broadcastPresenceChange(uid);
          }
        }
      }
    });
  });

  // Ensure PWA manifest, service worker, and icon assets always serve with proper MIME types
  const publicDir = path.resolve(__dirname, 'public');
  app.use(
    express.static(publicDir, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('manifest.json')) {
          res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
        } else if (filePath.endsWith('sw.js')) {
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          res.setHeader('Service-Worker-Allowed', '/');
        }
      },
    })
  );

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('manifest.json')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          } else if (filePath.endsWith('sw.js')) {
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Service-Worker-Allowed', '/');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Tmovies server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
