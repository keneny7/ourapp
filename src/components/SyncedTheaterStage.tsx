import React, { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  Film,
  Globe,
  Link2,
  Loader2,
  Lock,
  Maximize2,
  MessageSquare,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Search,
  Users,
  Youtube,
} from 'lucide-react';
import type {
  FirestoreTheaterMessage,
  FirestoreTheaterRoom,
  TheaterSyncTab,
} from '../types/tmovies';
import type { WebSearchResult, YouTubeSearchResult } from '../types/watchparty';
import { isDirectVideoUrl, looksLikeUrl } from '../utils/mediaParser';
import { LiveChatPanel } from './LiveChatPanel';

interface SyncedTheaterStageProps {
  room: FirestoreTheaterRoom;
  messages: FirestoreTheaterMessage[];
  myUid: string;
  initialSearchQuery?: string;
  onClearInitialSearch?: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onSwitchTab: (tab: TheaterSyncTab) => Promise<void>;
  onLoadYouTubeLink: (rawInput: string, title?: string) => Promise<{ ok: boolean; error?: string }>;
  onSyncYouTubePlayback: (isPlaying: boolean, currentTime: number) => Promise<void>;
  onLoadBrowserUrl: (rawInput: string, title?: string) => Promise<void>;
  onToggleControlMode: () => Promise<void>;
  onSendMessage: (text: string) => Promise<void>;
}

const OPEN_CINEMA_PICKS = [
  {
    title: 'Tears of Steel — Sci-Fi Short Film',
    subtitle: 'Blender Foundation · 12:14 · MP4 Stream',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4',
  },
  {
    title: 'Sintel — Fantasy Animated Film',
    subtitle: 'Blender Foundation · 14:48 · MP4 Stream',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4',
  },
  {
    title: 'Big Buck Bunny — Animated Comedy',
    subtitle: 'Blender Foundation · 09:56 · MP4 Stream',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
  },
  {
    title: 'Internet Archive — Feature Films',
    subtitle: 'Public Domain Cinema Library',
    url: 'https://archive.org/details/feature_films',
  },
];

export const SyncedTheaterStage: React.FC<SyncedTheaterStageProps> = ({
  room,
  messages,
  myUid,
  initialSearchQuery,
  onClearInitialSearch,
  isFullscreen,
  onToggleFullscreen,
  onSwitchTab,
  onLoadYouTubeLink,
  onSyncYouTubePlayback,
  onLoadBrowserUrl,
  onToggleControlMode,
  onSendMessage,
}) => {
  const ytIframeRef = useRef<HTMLIFrameElement | null>(null);
  const directVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteLockRef = useRef(false);

  const [ytInput, setYtInput] = useState(room.youtubeUrl || '');
  const [ytError, setYtError] = useState<string | null>(null);
  const [browserInput, setBrowserInput] = useState(room.browserUrl || '');
  const [iframeRefreshKey, setIframeRefreshKey] = useState(0);

  const [searchQuery, setSearchQuery] = useState(initialSearchQuery || '');
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [ytResults, setYtResults] = useState<YouTubeSearchResult[]>([]);
  const [webResults, setWebResults] = useState<WebSearchResult[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const isHost = room.hostUid === myUid;
  const canControl = room.controlMode === 'shared' || isHost;

  useEffect(() => {
    setYtInput(room.youtubeUrl || '');
  }, [room.youtubeUrl]);

  useEffect(() => {
    setBrowserInput(room.browserUrl || '');
  }, [room.browserUrl]);

  const runSearch = async (qRaw: string) => {
    const q = qRaw.trim();
    if (!q) return;
    setSearchLoading(true);
    setSearchError(null);
    try {
      const [ytRes, webRes] = await Promise.all([
        fetch(`/api/youtube/search?q=${encodeURIComponent(q)}`).then((r) =>
          r.ok ? r.json() : { results: [] }
        ),
        fetch(`/api/web/search?q=${encodeURIComponent(q)}`).then((r) =>
          r.ok ? r.json() : { results: [] }
        ),
      ]);
      const ytList = Array.isArray(ytRes?.results) ? ytRes.results : [];
      const webList = Array.isArray(webRes?.results) ? webRes.results : [];
      setYtResults(ytList);
      setWebResults(webList);
      if (ytList.length === 0 && webList.length === 0) {
        setSearchError('No search results returned. Try another query or open a direct link.');
      }
    } catch {
      setSearchError('Search service temporarily unavailable. Try pasting a direct URL.');
    } finally {
      setSearchLoading(false);
    }
  };

  useEffect(() => {
    if (initialSearchQuery && initialSearchQuery.trim()) {
      setSearchQuery(initialSearchQuery);
      void runSearch(initialSearchQuery);
      onClearInitialSearch?.();
    }
  }, [initialSearchQuery, onClearInitialSearch]);

  // Sync YouTube iframe play/pause state via YouTube postMessage API
  useEffect(() => {
    if (room.activeTab !== 'youtube' || !ytIframeRef.current?.contentWindow) return;
    const win = ytIframeRef.current.contentWindow;
    const sendYtCommand = (func: string, args: unknown[] = []) => {
      win.postMessage(
        JSON.stringify({ event: 'command', func, args }),
        '*'
      );
    };
    sendYtCommand(room.isPlaying ? 'playVideo' : 'pauseVideo');
  }, [room.activeTab, room.isPlaying, room.videoId, room.currentTime]);

  // Listen to YouTube iframe postMessage state changes when user interacts directly with embed
  useEffect(() => {
    if (room.activeTab !== 'youtube') return;
    const onMsg = (event: MessageEvent) => {
      if (!canControl) return;
      if (typeof event.data !== 'string') return;
      try {
        const parsed = JSON.parse(event.data) as {
          event?: string;
          info?: { playerState?: number; currentTime?: number };
        };
        if (parsed.event === 'infoDelivery' && parsed.info && typeof parsed.info.playerState === 'number') {
          if (remoteLockRef.current) return;
          const st = parsed.info.playerState;
          const cur = typeof parsed.info.currentTime === 'number' ? parsed.info.currentTime : room.currentTime;
          if (st === 1 && !room.isPlaying) {
            void onSyncYouTubePlayback(true, cur);
          } else if (st === 2 && room.isPlaying) {
            void onSyncYouTubePlayback(false, cur);
          }
        }
      } catch {
        // Ignore non-YouTube messages
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [canControl, onSyncYouTubePlayback, room.activeTab, room.currentTime, room.isPlaying]);

  // Sync direct HTML5 <video> inside Web Browser / Stream tab
  const isDirectStream = room.activeTab === 'browser' && isDirectVideoUrl(room.browserUrl);
  useEffect(() => {
    if (!isDirectStream || !directVideoRef.current) return;
    const el = directVideoRef.current;
    remoteLockRef.current = true;
    if (Math.abs(el.currentTime - room.currentTime) > 1.8) {
      el.currentTime = room.currentTime;
    }
    if (room.isPlaying) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
    const timer = setTimeout(() => {
      remoteLockRef.current = false;
    }, 350);
    return () => clearTimeout(timer);
  }, [isDirectStream, room.browserUrl, room.currentTime, room.isPlaying]);

  const handleYouTubeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canControl) return;
    setYtError(null);
    const res = await onLoadYouTubeLink(ytInput);
    if (!res.ok) {
      setYtError(res.error || 'Could not load YouTube link.');
    }
  };

  const handleBrowserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canControl) return;
    const raw = browserInput.trim();
    if (!raw) return;
    await onLoadBrowserUrl(raw);
  };

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    if (looksLikeUrl(q) && canControl) {
      const ytRes = await onLoadYouTubeLink(q);
      if (!ytRes.ok) {
        await onLoadBrowserUrl(q);
      }
      return;
    }
    await runSearch(q);
  };

  const handleYtTogglePlay = () => {
    if (!canControl) return;
    const nextPlaying = !room.isPlaying;
    remoteLockRef.current = true;
    setTimeout(() => {
      remoteLockRef.current = false;
    }, 400);
    void onSyncYouTubePlayback(nextPlaying, room.currentTime);
  };

  const handleYtSeek = (nextSec: number) => {
    if (!canControl) return;
    const clamped = Math.max(0, nextSec);
    ytIframeRef.current?.contentWindow?.postMessage(
      JSON.stringify({ event: 'command', func: 'seekTo', args: [clamped, true] }),
      '*'
    );
    void onSyncYouTubePlayback(room.isPlaying, clamped);
  };

  const ytEmbedSrc = `${room.youtubeEmbedUrl || `https://www.youtube.com/embed/${room.videoId || 'aqz-KE-bpKQ'}`}?enablejsapi=1&playsinline=1&rel=0&autoplay=${
    room.isPlaying ? 1 : 0
  }`;

  const adaptedParticipants = room.memberUids.map((uid) => ({
    id: uid,
    name: uid === room.hostUid ? room.hostName : 'Member',
    avatarColor: '#E11D48',
    avatarInitials: (uid === room.hostUid ? room.hostName : 'M').slice(0, 2).toUpperCase(),
    isHost: uid === room.hostUid,
    joinedAt: 0,
  }));

  const adaptedMessages = messages.map((m) => ({
    id: m.id,
    senderId: m.senderUid,
    senderName: m.senderName,
    senderColor: m.senderColor,
    text: m.text,
    timestamp: Date.now(),
    kind: m.kind,
  }));

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 bg-black flex flex-row overflow-hidden'
          : 'flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-[1fr_360px] overflow-hidden'
      }
    >
      {/* Left / Top Stage */}
      <section className="flex-1 min-w-0 flex flex-col bg-[#070709] lg:border-r lg:border-white/[0.07] overflow-hidden">
        {/* 3 Real-Time Synced Theater Mode Tabs */}
        <div className="px-3 sm:px-4 py-2 bg-[#0E0E14] border-b border-white/[0.07] flex items-center justify-between gap-2 flex-wrap shrink-0">
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#070709] border border-white/[0.06] flex-1 max-w-md">
            <button
              type="button"
              onClick={() => canControl && void onSwitchTab('youtube')}
              className={`min-h-[38px] px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                room.activeTab === 'youtube'
                  ? 'bg-[#E11D48] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Youtube className="w-3.5 h-3.5 shrink-0" />
              <span>YouTube</span>
            </button>
            <button
              type="button"
              onClick={() => canControl && void onSwitchTab('browser')}
              className={`min-h-[38px] px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                room.activeTab === 'browser'
                  ? 'bg-[#E11D48] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Globe className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Web / Stream</span>
            </button>
            <button
              type="button"
              onClick={() => canControl && void onSwitchTab('search')}
              className={`min-h-[38px] px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                room.activeTab === 'search'
                  ? 'bg-[#E11D48] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Search className="w-3.5 h-3.5 shrink-0" />
              <span>Search</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="min-h-[34px] px-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-[11px] font-semibold flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
              <span>LIVE SYNC</span>
            </div>

            <button
              type="button"
              onClick={() => isHost && void onToggleControlMode()}
              title={isHost ? 'Toggle Shared vs Host-Only Control' : 'Control mode'}
              className={`min-h-[34px] px-2.5 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 cursor-pointer ${
                room.controlMode === 'shared'
                  ? 'bg-cyan-500/10 border-cyan-500/30 text-cyan-300'
                  : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
              }`}
            >
              {room.controlMode === 'shared' ? (
                <>
                  <Users className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Shared</span>
                </>
              ) : (
                <>
                  <Lock className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Host Only</span>
                </>
              )}
            </button>

            {isFullscreen && (
              <button
                type="button"
                onClick={() => setDrawerOpen((o) => !o)}
                className={`min-h-[34px] px-2.5 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                  drawerOpen ? 'bg-[#E11D48] text-white' : 'bg-white/[0.08] text-white'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Chat</span>
              </button>
            )}

            <button
              type="button"
              onClick={onToggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              className="min-h-[34px] min-w-[34px] rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-white flex items-center justify-center cursor-pointer"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* TAB 1: YOUTUBE */}
        {room.activeTab === 'youtube' && (
          <div className="flex-1 min-h-0 flex flex-col">
            <form
              onSubmit={handleYouTubeSubmit}
              className="px-3 sm:px-4 py-2 bg-[#111118] border-b border-white/[0.07] flex items-center gap-2 shrink-0"
            >
              <div className="relative flex-1 min-w-0">
                <Link2 className="w-3.5 h-3.5 text-[#FB7185] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={ytInput}
                  onChange={(e) => setYtInput(e.target.value)}
                  placeholder="Paste YouTube URL (watch?v=..., youtu.be/..., shorts/...)..."
                  className="w-full min-h-[38px] pl-8 pr-3 rounded-lg bg-[#07070B] border border-white/[0.1] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#E11D48]"
                />
              </div>
              <button
                type="submit"
                disabled={!canControl}
                className="min-h-[38px] px-4 rounded-lg bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Load Video
              </button>
            </form>

            {ytError && (
              <p className="px-4 py-2 text-xs text-rose-300 bg-rose-500/10 border-b border-rose-500/20">
                {ytError}
              </p>
            )}

            <div className={`relative w-full bg-black ${isFullscreen ? 'flex-1' : 'aspect-video max-h-[55dvh]'}`}>
              <iframe
                ref={ytIframeRef}
                key={room.videoId}
                src={ytEmbedSrc}
                title={room.title || 'Synced YouTube Player'}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
                className="w-full h-full border-0"
              />
            </div>

            {/* Synced Play / Pause Bar */}
            <div className="px-3 sm:px-4 py-2 bg-[#0D0D13] border-t border-white/[0.07] flex items-center justify-between gap-2 flex-wrap shrink-0">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!canControl}
                  onClick={handleYtTogglePlay}
                  className="min-h-[38px] px-4 rounded-xl bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {room.isPlaying ? (
                    <>
                      <Pause className="w-3.5 h-3.5 fill-current" />
                      <span>Pause Sync</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Play Sync</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={!canControl}
                  onClick={() => handleYtSeek(room.currentTime - 10)}
                  aria-label="Rewind 10 seconds"
                  className="min-h-[38px] px-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-45 text-xs text-zinc-200 flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>10s</span>
                </button>
                <button
                  type="button"
                  disabled={!canControl}
                  onClick={() => handleYtSeek(room.currentTime + 10)}
                  aria-label="Forward 10 seconds"
                  className="min-h-[38px] px-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-45 text-xs text-zinc-200 flex items-center gap-1 cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>10s</span>
                </button>
              </div>
              <p className="text-[11px] text-zinc-400 truncate">
                {room.isPlaying ? 'Playing' : 'Paused'} · Updated by {room.updatedByName}
              </p>
            </div>
          </div>
        )}

        {/* TAB 2: WEB BROWSER / STREAM */}
        {room.activeTab === 'browser' && (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="px-3 sm:px-4 py-2 bg-[#111118] border-b border-white/[0.07] flex items-center gap-2 flex-wrap sm:flex-nowrap shrink-0">
              <button
                type="button"
                onClick={() => setIframeRefreshKey((k) => k + 1)}
                aria-label="Reload page"
                className="min-h-[38px] min-w-[38px] rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 flex items-center justify-center cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>

              <form onSubmit={handleBrowserSubmit} className="flex-1 min-w-0 flex items-center gap-1.5">
                <div className="relative flex-1 min-w-0">
                  <Globe className="w-3.5 h-3.5 text-emerald-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={browserInput}
                    onChange={(e) => setBrowserInput(e.target.value)}
                    placeholder="Enter any website or .mp4 stream URL (auto-adds https://)..."
                    className="w-full min-h-[38px] pl-8 pr-3 rounded-lg bg-[#07070B] border border-white/[0.1] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#E11D48]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!canControl}
                  className="min-h-[38px] px-4 rounded-lg bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-45 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Go
                </button>
              </form>

              <a
                href={room.browserUrl || 'https://archive.org/details/feature_films'}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[38px] px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-zinc-100 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5 text-cyan-400" />
                <span>Open in External Browser</span>
              </a>
            </div>

            <div className={`relative flex-1 w-full bg-black ${isFullscreen ? 'h-full' : 'min-h-[260px] aspect-video max-h-[55dvh]'}`}>
              {isDirectStream ? (
                <video
                  ref={directVideoRef}
                  key={room.browserUrl}
                  src={room.browserUrl}
                  controls
                  playsInline
                  onPlay={() => canControl && void onSyncYouTubePlayback(true, directVideoRef.current?.currentTime || 0)}
                  onPause={() => canControl && void onSyncYouTubePlayback(false, directVideoRef.current?.currentTime || 0)}
                  className="w-full h-full object-contain bg-black"
                />
              ) : (
                <iframe
                  key={`${room.browserUrl}_${iframeRefreshKey}`}
                  src={room.browserUrl}
                  title={room.title || 'Shared Theater Browser'}
                  allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                  allowFullScreen
                  referrerPolicy="no-referrer"
                  className="w-full h-full border-0 bg-[#0d0d12]"
                />
              )}
            </div>

            <div className="px-3 sm:px-4 py-2 bg-[#0D0D13] border-t border-white/[0.07] flex items-center justify-between gap-2 text-[11px] text-zinc-400 shrink-0">
              <span className="truncate">
                Synced URL: <span className="text-zinc-200 font-mono">{room.browserUrl}</span>
              </span>
              <span className="shrink-0">
                If a site blocks embedding, tap &ldquo;Open in External Browser&rdquo;.
              </span>
            </div>
          </div>
        )}

        {/* TAB 3: WEB / VIDEO SEARCH */}
        {room.activeTab === 'search' && (
          <div className="flex-1 min-h-0 flex flex-col overflow-y-auto p-4 space-y-4">
            <form onSubmit={handleSearchSubmit} className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search YouTube videos, trailers, movies, or paste any link..."
                  className="w-full min-h-[44px] pl-10 pr-4 rounded-xl bg-[#111118] border border-white/[0.1] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#E11D48]"
                />
              </div>
              <button
                type="submit"
                disabled={searchLoading}
                className="min-h-[44px] px-5 rounded-xl bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {searchLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{searchLoading ? 'Searching...' : 'Search'}</span>
              </button>
            </form>

            {searchQuery.trim() && (
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#121218] border border-white/[0.07]">
                <span className="text-xs text-zinc-300 truncate">
                  Need full Google results? Launch in your external browser:
                </span>
                <a
                  href={`https://www.google.com/search?q=${encodeURIComponent(searchQuery.trim())}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-semibold text-cyan-300 hover:text-cyan-200 flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <span>Search Google</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}

            {searchError && (
              <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3.5 py-2.5">
                {searchError}
              </p>
            )}

            {ytResults.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-zinc-400">
                  YouTube Videos (Click to Sync in Theater)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {ytResults.map((v) => (
                    <button
                      key={v.videoId}
                      type="button"
                      onClick={() =>
                        void onLoadYouTubeLink(
                          `https://www.youtube.com/watch?v=${v.videoId}`,
                          v.title
                        )
                      }
                      className="text-left p-2.5 rounded-2xl bg-[#121218] hover:bg-[#191924] border border-white/[0.07] flex items-center gap-3 cursor-pointer group"
                    >
                      <div className="relative w-28 aspect-video rounded-xl overflow-hidden bg-black shrink-0">
                        <img
                          src={v.thumbnail}
                          alt={v.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white">
                          {v.duration}
                        </span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-white line-clamp-2 group-hover:text-[#FB7185]">
                          {v.title}
                        </p>
                        <p className="text-[11px] text-zinc-400 mt-1 truncate">{v.author}</p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {webResults.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-zinc-400">
                  Web Results (Open in Shared Browser)
                </p>
                <div className="space-y-2">
                  {webResults.map((item, idx) => (
                    <div
                      key={`${item.url}_${idx}`}
                      className="p-3 rounded-2xl bg-[#121218] border border-white/[0.07] flex items-center justify-between gap-3"
                    >
                      <button
                        type="button"
                        onClick={() => void onLoadBrowserUrl(item.url, item.title)}
                        className="text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <p className="text-[11px] text-emerald-400 truncate">{item.displayUrl}</p>
                        <p className="text-xs font-semibold text-white line-clamp-1 mt-0.5">
                          {item.title}
                        </p>
                        {item.snippet && (
                          <p className="text-[11px] text-zinc-400 line-clamp-1 mt-0.5">
                            {item.snippet}
                          </p>
                        )}
                      </button>
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open ${item.title} in external browser`}
                        className="min-h-[36px] min-w-[36px] rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 flex items-center justify-center shrink-0"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Instant Open-Access Cinema Picks */}
            <div className="space-y-2 pt-1">
              <p className="text-xs font-semibold text-zinc-400">
                Open-Access Cinema &amp; Direct Streams
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {OPEN_CINEMA_PICKS.map((pick) => (
                  <button
                    key={pick.url}
                    type="button"
                    onClick={() => void onLoadBrowserUrl(pick.url, pick.title)}
                    className="text-left p-3 rounded-2xl bg-[#121218] hover:bg-[#191924] border border-white/[0.07] flex items-center gap-3 cursor-pointer"
                  >
                    <div className="w-9 h-9 rounded-xl bg-[#09090B] border border-white/[0.08] flex items-center justify-center shrink-0">
                      <Film className="w-4 h-4 text-[#E11D48]" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-white truncate">{pick.title}</p>
                      <p className="text-[11px] text-zinc-400 truncate">{pick.subtitle}</p>
                    </div>
                    <Play className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Right / Bottom Live Chat Panel */}
      {!isFullscreen ? (
        <section className="flex-1 min-h-0 flex flex-col">
          <LiveChatPanel
            participants={adaptedParticipants}
            messages={adaptedMessages}
            mySocketId={myUid}
            onSendMessage={(txt) => void onSendMessage(txt)}
            onSendReaction={(emoji) => void onSendMessage(emoji)}
          />
        </section>
      ) : (
        drawerOpen && (
          <aside className="w-80 max-w-[85vw] h-full border-l border-white/[0.1] shrink-0 z-30">
            <LiveChatPanel
              participants={adaptedParticipants}
              messages={adaptedMessages}
              mySocketId={myUid}
              onSendMessage={(txt) => void onSendMessage(txt)}
              onSendReaction={(emoji) => void onSendMessage(emoji)}
              translucent
            />
          </aside>
        )
      )}
    </div>
  );
};
