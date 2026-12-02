import React, { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Check,
  ExternalLink,
  Film,
  Globe,
  Link2,
  Loader2,
  Lock,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  Pause,
  PhoneOff,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Search,
  Users,
  Video,
  VideoOff,
  Volume2,
  X,
  Youtube,
} from 'lucide-react';
import { toTimestampMillis } from '../hooks/useTmoviesAuthAndFriends';
import type {
  FirestoreTheaterMessage,
  FirestoreTheaterRoom,
  RemoteCallFeed,
  TheaterSyncTab,
} from '../types/tmovies';
import type { WebSearchResult, YouTubeSearchResult } from '../types/watchparty';
import {
  buildProxiedStreamUrl,
  extractYouTubeId,
  formatTimecode,
  isDirectVideoUrl,
  isHlsStreamUrl,
  isProxyStreamUrl,
  unwrapProxiedUrl,
} from '../utils/mediaParser';
import { loadYouTubeIframeAPI, type YTNamespace, type YTPlayerInstance } from '../utils/youtubeApi';
import { LiveChatPanel } from './LiveChatPanel';
import { VideoCallWindows } from './VideoCallWindows';

function isBlockedEmbedHost(rawUrl: string): boolean {
  try {
    const h = new URL(rawUrl).hostname.toLowerCase();
    return (
      h === 'google.com' ||
      h.endsWith('.google.com') ||
      h === 'youtube.com' ||
      h.endsWith('.youtube.com') ||
      h === 'youtu.be'
    );
  } catch {
    return false;
  }
}

function formatClientDuration(seconds?: number): string {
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

interface DdgAbstractCard {
  heading: string;
  text: string;
  url: string;
  source: string;
}

async function fetchInvidiousSearch(baseUrl: string, q: string): Promise<YouTubeSearchResult[]> {
  const resp = await fetch(
    `${baseUrl}/api/v1/search?q=${encodeURIComponent(q)}&type=video`,
    { signal: AbortSignal.timeout(4500) }
  );
  if (!resp.ok) throw new Error(`Invidious ${resp.status}`);
  const arr = (await resp.json()) as Array<{
    type?: string;
    videoId?: string;
    title?: string;
    author?: string;
    lengthSeconds?: number;
    videoThumbnails?: Array<{ url?: string }>;
    viewCountText?: string;
  }>;
  if (!Array.isArray(arr)) throw new Error('Invalid Invidious response');
  const mapped: YouTubeSearchResult[] = [];
  for (const item of arr) {
    if (!item.videoId) continue;
    mapped.push({
      videoId: item.videoId,
      title: item.title || 'YouTube Video',
      author: item.author || 'YouTube',
      duration: formatClientDuration(item.lengthSeconds),
      thumbnail:
        item.videoThumbnails?.[0]?.url ||
        `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`,
      views: item.viewCountText || '',
    });
    if (mapped.length >= 12) break;
  }
  if (mapped.length === 0) throw new Error('No Invidious videos');
  return mapped;
}

async function fetchPipedSearch(baseUrl: string, q: string): Promise<YouTubeSearchResult[]> {
  const resp = await fetch(
    `${baseUrl}/search?q=${encodeURIComponent(q)}&filter=videos`,
    { signal: AbortSignal.timeout(4500) }
  );
  if (!resp.ok) throw new Error(`Piped ${resp.status}`);
  const data = (await resp.json()) as {
    items?: Array<{
      url?: string;
      title?: string;
      uploaderName?: string;
      duration?: number;
      thumbnail?: string;
      views?: number;
    }>;
  };
  const items = Array.isArray(data.items) ? data.items : [];
  const mapped: YouTubeSearchResult[] = [];
  for (const item of items) {
    const m = (item.url || '').match(/[?&]v=([a-zA-Z0-9_-]{11})/);
    const videoId = m ? m[1] : '';
    if (!videoId) continue;
    mapped.push({
      videoId,
      title: item.title || 'YouTube Video',
      author: item.uploaderName || 'YouTube',
      duration: formatClientDuration(item.duration),
      thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      views: item.views ? `${item.views.toLocaleString()} views` : '',
    });
    if (mapped.length >= 12) break;
  }
  if (mapped.length === 0) throw new Error('No Piped videos');
  return mapped;
}

async function fetchClientSideVideos(q: string): Promise<YouTubeSearchResult[]> {
  try {
    return await Promise.any([
      fetchInvidiousSearch('https://invidious.fdn.fr', q),
      fetchPipedSearch('https://pipedapi.kavin.rocks', q),
      fetchPipedSearch('https://api.piped.private.coffee', q),
    ]);
  } catch {
    try {
      const resp = await fetch(`/api/youtube/search?q=${encodeURIComponent(q)}`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!resp.ok) return [];
      const data = (await resp.json()) as { results?: YouTubeSearchResult[] };
      return Array.isArray(data.results) ? data.results.slice(0, 12) : [];
    } catch {
      return [];
    }
  }
}

async function fetchClientSideWebAndInfo(q: string): Promise<{
  abstractCard: DdgAbstractCard | null;
  webResults: WebSearchResult[];
}> {
  const wikiUrl = `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(
    q
  )}&limit=8&origin=*`;
  const ddgUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(
    q
  )}&format=json&no_html=1`;

  const [wikiOutcome, ddgOutcome] = await Promise.allSettled([
    fetch(wikiUrl, { signal: AbortSignal.timeout(4500) }).then((r) =>
      r.ok ? r.json() : null
    ),
    fetch(ddgUrl, { signal: AbortSignal.timeout(4500) }).then((r) =>
      r.ok ? r.json() : null
    ),
  ]);

  let abstractCard: DdgAbstractCard | null = null;
  const collected: WebSearchResult[] = [];
  const seenUrls = new Set<string>();

  const pushUnique = (item: WebSearchResult) => {
    if (!item.url || seenUrls.has(item.url)) return;
    seenUrls.add(item.url);
    collected.push(item);
  };

  if (ddgOutcome.status === 'fulfilled' && ddgOutcome.value) {
    const ddg = ddgOutcome.value as {
      Heading?: string;
      AbstractText?: string;
      AbstractURL?: string;
      AbstractSource?: string;
      Results?: Array<{ FirstURL?: string; Text?: string }>;
      RelatedTopics?: Array<{
        FirstURL?: string;
        Text?: string;
        Topics?: Array<{ FirstURL?: string; Text?: string }>;
      }>;
    };

    if (ddg.AbstractText && ddg.AbstractURL) {
      abstractCard = {
        heading: ddg.Heading || q,
        text: ddg.AbstractText,
        url: ddg.AbstractURL,
        source: ddg.AbstractSource || 'DuckDuckGo',
      };
    }

    if (Array.isArray(ddg.Results)) {
      for (const r of ddg.Results) {
        if (!r.FirstURL || !r.Text) continue;
        let host = r.FirstURL;
        try {
          host = new URL(r.FirstURL).hostname.replace(/^www\./, '');
        } catch {
          // ignore
        }
        pushUnique({
          title: r.Text,
          url: r.FirstURL,
          snippet: 'DuckDuckGo Direct Link',
          displayUrl: host,
        });
      }
    }

    if (Array.isArray(ddg.RelatedTopics)) {
      const flatTopics: Array<{ FirstURL?: string; Text?: string }> = [];
      for (const t of ddg.RelatedTopics) {
        if (Array.isArray(t.Topics)) {
          flatTopics.push(...t.Topics);
        } else {
          flatTopics.push(t);
        }
      }
      for (const t of flatTopics.slice(0, 8)) {
        if (!t.FirstURL || !t.Text) continue;
        let host = 'duckduckgo.com';
        try {
          host = new URL(t.FirstURL).hostname.replace(/^www\./, '');
        } catch {
          // ignore
        }
        pushUnique({
          title: t.Text.split(' - ')[0] || t.Text,
          url: t.FirstURL,
          snippet: t.Text,
          displayUrl: host,
        });
      }
    }
  }

  if (wikiOutcome.status === 'fulfilled' && Array.isArray(wikiOutcome.value)) {
    const [, titles, descriptions, urls] = wikiOutcome.value as [
      string,
      string[]?,
      string[]?,
      string[]?,
    ];
    if (Array.isArray(titles) && Array.isArray(urls)) {
      for (let i = 0; i < titles.length; i++) {
        const title = titles[i];
        const url = urls[i];
        const desc = Array.isArray(descriptions) ? descriptions[i] || '' : '';
        if (title && url) {
          pushUnique({
            title,
            url,
            snippet: desc || 'Wikipedia article',
            displayUrl: 'en.wikipedia.org',
          });
        }
      }
    }
  }

  return { abstractCard, webResults: collected };
}

interface SyncedTheaterStageProps {
  room: FirestoreTheaterRoom;
  messages: FirestoreTheaterMessage[];
  myUid: string;
  myDisplayName: string;
  myAvatarColor: string;
  initialSearchQuery?: string;
  onClearInitialSearch?: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  localScreenStream: MediaStream | null;
  remoteScreenStream: MediaStream | null;
  screenShareError: string | null;
  onStartScreenShare: () => Promise<void>;
  onStopScreenShare: () => Promise<void>;
  onSwitchTab: (tab: TheaterSyncTab) => Promise<void>;
  onLoadYouTubeLink: (rawInput: string, title?: string) => Promise<{ ok: boolean; error?: string }>;
  onSyncYouTubePlayback: (isPlaying: boolean, currentTime: number) => Promise<void>;
  onLoadBrowserUrl: (rawInput: string, title?: string) => Promise<void>;
  onSyncGoogleSearch: (query: string) => Promise<void>;
  onLoadAnyLinkTogether: (rawInput: string, title?: string) => Promise<{ ok: boolean; error?: string }>;
  onToggleControlMode: () => Promise<void>;
  onSendMessage: (text: string) => Promise<void>;
  isInCall: boolean;
  isJoiningCall: boolean;
  localCallStream: MediaStream | null;
  camEnabled: boolean;
  micEnabled: boolean;
  remoteFeeds: RemoteCallFeed[];
  callParticipantCount: number;
  callError: string | null;
  onClearCallError: () => void;
  onJoinVideoCall: () => Promise<void>;
  onLeaveVideoCall: () => Promise<void>;
  onToggleCam: () => Promise<void>;
  onToggleMic: () => Promise<void>;
}

const IFRAME_ALLOW_PERMISSIONS =
  'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen';

export const SyncedTheaterStage: React.FC<SyncedTheaterStageProps> = ({
  room,
  messages,
  myUid,
  myDisplayName,
  myAvatarColor,
  initialSearchQuery,
  onClearInitialSearch,
  isFullscreen,
  onToggleFullscreen,
  localScreenStream,
  remoteScreenStream,
  screenShareError,
  onStartScreenShare,
  onStopScreenShare,
  onSwitchTab,
  onLoadYouTubeLink,
  onSyncYouTubePlayback,
  onLoadBrowserUrl,
  onSyncGoogleSearch,
  onLoadAnyLinkTogether,
  onToggleControlMode,
  onSendMessage,
  isInCall,
  isJoiningCall,
  localCallStream,
  camEnabled,
  micEnabled,
  remoteFeeds,
  callParticipantCount,
  callError,
  onClearCallError,
  onJoinVideoCall,
  onLeaveVideoCall,
  onToggleCam,
  onToggleMic,
}) => {
  const ytMountRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const ytNamespaceRef = useRef<YTNamespace | null>(null);
  const ytReadyRef = useRef(false);
  const loadedVideoIdRef = useRef<string>('');
  const isRemoteSyncingRef = useRef(false);
  const remoteLockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAppliedEventIdRef = useRef<string>('');
  const lastObservedTimeRef = useRef<number>(0);

  const directVideoRef = useRef<HTMLVideoElement | null>(null);
  const hlsInstanceRef = useRef<Hls | null>(null);
  const directRemoteLockRef = useRef(false);
  const directLockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAppliedDirectEventIdRef = useRef<string>('');
  const lastObservedDirectTimeRef = useRef<number>(0);

  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const browserInputRef = useRef<HTMLInputElement | null>(null);

  const roomRef = useRef(room);
  roomRef.current = room;

  const [ytInput, setYtInput] = useState(room.youtubeUrl || '');
  const [ytError, setYtError] = useState<string | null>(null);
  const [ytLoading, setYtLoading] = useState(false);
  const [ytCurrentTime, setYtCurrentTime] = useState(room.currentTime || 0);
  const [ytDuration, setYtDuration] = useState(0);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const [syncedFlash, setSyncedFlash] = useState(false);

  const [directCurrentTime, setDirectCurrentTime] = useState(room.currentTime || 0);
  const [directDuration, setDirectDuration] = useState(0);
  const [directScrubTime, setDirectScrubTime] = useState<number | null>(null);
  const [directError, setDirectError] = useState<string | null>(null);
  const [directBuffering, setDirectBuffering] = useState(false);

  const [browserInput, setBrowserInput] = useState(unwrapProxiedUrl(room.browserUrl || ''));
  const [iframeRefreshKey, setIframeRefreshKey] = useState(0);
  const [screenAudioBlocked, setScreenAudioBlocked] = useState(false);

  const [googleInput, setGoogleInput] = useState(room.searchQuery || '');
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [ytSearchResults, setYtSearchResults] = useState<YouTubeSearchResult[]>([]);
  const [webSearchResults, setWebSearchResults] = useState<WebSearchResult[]>([]);
  const [ddgAbstract, setDdgAbstract] = useState<DdgAbstractCard | null>(null);
  const [selectedWebResult, setSelectedWebResult] = useState<WebSearchResult | null>(null);
  const [showStreamPromptInput, setShowStreamPromptInput] = useState(false);
  const [streamPromptInput, setStreamPromptInput] = useState('');
  const [streamPromptError, setStreamPromptError] = useState<string | null>(null);

  const [pasteWatchInput, setPasteWatchInput] = useState('');
  const [pasteWatchError, setPasteWatchError] = useState<string | null>(null);
  const [extractingWatchLink, setExtractingWatchLink] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => setIsDesktopViewport(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const isHost = room.hostUid === myUid;
  const canControl = room.controlMode === 'shared' || isHost;
  const isSharingLocally = Boolean(localScreenStream && room.screenShareUid === myUid);
  const activeScreenStream = localScreenStream || remoteScreenStream;
  const isDirectStream = room.activeTab === 'browser' && isDirectVideoUrl(room.browserUrl);
  const isHlsStream = room.activeTab === 'browser' && isHlsStreamUrl(room.browserUrl);

  const beginRemoteSyncLock = useCallback((durationMs = 900) => {
    isRemoteSyncingRef.current = true;
    if (remoteLockTimerRef.current) clearTimeout(remoteLockTimerRef.current);
    remoteLockTimerRef.current = setTimeout(() => {
      isRemoteSyncingRef.current = false;
    }, durationMs);
  }, []);

  const beginDirectRemoteLock = useCallback((durationMs = 700) => {
    directRemoteLockRef.current = true;
    if (directLockTimerRef.current) clearTimeout(directLockTimerRef.current);
    directLockTimerRef.current = setTimeout(() => {
      directRemoteLockRef.current = false;
    }, durationMs);
  }, []);

  useEffect(() => {
    setYtInput(room.youtubeUrl || '');
  }, [room.youtubeUrl]);

  useEffect(() => {
    setBrowserInput(room.browserUrl || '');
  }, [room.browserUrl]);

  useEffect(() => {
    if (typeof room.searchQuery === 'string') {
      setGoogleInput(room.searchQuery);
    }
  }, [room.searchQuery]);

  useEffect(() => {
    if (initialSearchQuery && initialSearchQuery.trim()) {
      setGoogleInput(initialSearchQuery);
      void onSyncGoogleSearch(initialSearchQuery);
      onClearInitialSearch?.();
    }
  }, [initialSearchQuery, onClearInitialSearch, onSyncGoogleSearch]);

  const runInAppSearch = useCallback(async (rawQ: string) => {
    const cleanQ = rawQ.trim() || 'movie trailers 2025';
    setSearchLoading(true);
    setSearchError(null);
    try {
      const [videos, webInfo] = await Promise.all([
        fetchClientSideVideos(cleanQ),
        fetchClientSideWebAndInfo(cleanQ),
      ]);
      setYtSearchResults(videos);
      setWebSearchResults(webInfo.webResults);
      setDdgAbstract(webInfo.abstractCard);
      if (videos.length === 0 && webInfo.webResults.length === 0 && !webInfo.abstractCard) {
        setSearchError(
          'No results returned for this query. Try another search or click Search on Google (New Tab).'
        );
      }
    } catch {
      setSearchError(
        'Could not fetch search results right now. Use Search on Google (New Tab) or paste any link above.'
      );
    } finally {
      setSearchLoading(false);
    }
  }, []);

  useEffect(() => {
    setBrowserInput(unwrapProxiedUrl(room.browserUrl || ''));
  }, [room.browserUrl]);

  // Automatically fetch live in-app search results whenever the Search tab is active or room.searchQuery syncs
  useEffect(() => {
    if (room.activeTab !== 'search') return;
    const activeQ = (room.searchQuery || '').trim() || 'movie trailers 2025';
    void runInAppSearch(activeQ);
  }, [room.activeTab, room.searchQuery, runInAppSearch]);

  // Attach local or remote WebRTC MediaStream to live screen share <video> with muted autoplay fallback
  useEffect(() => {
    const el = screenVideoRef.current;
    if (!el) return;
    if (activeScreenStream) {
      el.srcObject = activeScreenStream;
      el.muted = isSharingLocally;
      setScreenAudioBlocked(false);
      el.play().catch(() => {
        if (!isSharingLocally) {
          // Retry muted so video renders immediately, and show 1-tap unmute overlay
          el.muted = true;
          setScreenAudioBlocked(true);
          el.play().catch(() => {});
        }
      });
    } else {
      el.srcObject = null;
      setScreenAudioBlocked(false);
    }
  }, [activeScreenStream, isSharingLocally]);

  // Initialize Official YouTube IFrame Player API using an isolated host element so React DOM never breaks
  useEffect(() => {
    if (room.activeTab !== 'youtube') {
      ytReadyRef.current = false;
      setYtLoading(false);
      loadedVideoIdRef.current = '';
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {
          // ignore
        }
        ytPlayerRef.current = null;
      }
      return;
    }

    let cancelled = false;
    setYtError(null);
    setYtLoading(true);
    const loadSafetyTimer = setTimeout(() => {
      if (!cancelled) setYtLoading(false);
    }, 5500);

    void loadYouTubeIframeAPI()
      .then((YT) => {
        if (cancelled || !ytMountRef.current) return;
        ytNamespaceRef.current = YT;

        ytMountRef.current.innerHTML = '';
        const playerHost = document.createElement('div');
        playerHost.className = 'w-full h-full';
        ytMountRef.current.appendChild(playerHost);

        const latest = roomRef.current;
        beginRemoteSyncLock(1100);
        loadedVideoIdRef.current = latest.videoId || 'aqz-KE-bpKQ';

        const player = new YT.Player(playerHost, {
          videoId: loadedVideoIdRef.current,
          width: '100%',
          height: '100%',
          playerVars: {
            enablejsapi: 1,
            playsinline: 1,
            autoplay: latest.isPlaying ? 1 : 0,
            controls: 1,
            rel: 0,
            modestbranding: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: (ev) => {
              if (cancelled) return;
              clearTimeout(loadSafetyTimer);
              ytReadyRef.current = true;
              setYtLoading(false);
              setYtError(null);
              const curRoom = roomRef.current;
              const updatedMs =
                curRoom.syncEpochMs || toTimestampMillis(curRoom.updatedAt) || Date.now();
              const target = curRoom.isPlaying
                ? curRoom.currentTime + Math.max(0, Date.now() - updatedMs) / 1000
                : curRoom.currentTime;

              beginRemoteSyncLock(1000);
              if (target > 0.5) {
                ev.target.seekTo(target, true);
              }
              if (curRoom.isPlaying) {
                ev.target.playVideo();
              } else {
                ev.target.pauseVideo();
              }
              const dur = ev.target.getDuration();
              if (Number.isFinite(dur) && dur > 0) setYtDuration(dur);
              setYtCurrentTime(target);
              lastObservedTimeRef.current = target;
            },
            onError: (ev) => {
              if (cancelled) return;
              clearTimeout(loadSafetyTimer);
              setYtLoading(false);
              if (ev.data === 101 || ev.data === 150) {
                setYtError('The uploader disabled embedding for this YouTube video. Open it on YouTube in a new tab and Share Screen.');
              } else if (ev.data === 100) {
                setYtError('This YouTube video was removed or marked private.');
              } else {
                setYtError('Could not play this YouTube video inside the player. Try another result or Share Screen.');
              }
            },
            onStateChange: (ev) => {
              if (cancelled || isRemoteSyncingRef.current) return;
              const curRoom = roomRef.current;
              const allowControl = curRoom.controlMode === 'shared' || curRoom.hostUid === myUid;
              if (!allowControl) return;

              const st = ev.data;
              const playerTime = ev.target.getCurrentTime();
              const safeTime = Number.isFinite(playerTime) ? playerTime : curRoom.currentTime;

              if (st === YT.PlayerState.PLAYING) {
                setYtLoading(false);
                const jumped = Math.abs(safeTime - lastObservedTimeRef.current) > 2.0;
                if (!curRoom.isPlaying || jumped) {
                  lastObservedTimeRef.current = safeTime;
                  void onSyncYouTubePlayback(true, safeTime);
                }
              } else if (st === YT.PlayerState.PAUSED) {
                setYtLoading(false);
                const jumped = Math.abs(safeTime - lastObservedTimeRef.current) > 2.0;
                if (curRoom.isPlaying || jumped) {
                  lastObservedTimeRef.current = safeTime;
                  void onSyncYouTubePlayback(false, safeTime);
                }
              }
            },
          },
        });

        ytPlayerRef.current = player;
      })
      .catch((err) => {
        clearTimeout(loadSafetyTimer);
        console.error('YouTube API init error:', err);
        if (!cancelled) {
          setYtLoading(false);
          setYtError('Could not load YouTube Player API. Check network or ad blockers.');
        }
      });

    return () => {
      cancelled = true;
      clearTimeout(loadSafetyTimer);
      ytReadyRef.current = false;
      setYtLoading(false);
      loadedVideoIdRef.current = '';
      if (remoteLockTimerRef.current) clearTimeout(remoteLockTimerRef.current);
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {
          // ignore
        }
        ytPlayerRef.current = null;
      }
    };
  }, [beginRemoteSyncLock, myUid, onSyncYouTubePlayback, room.activeTab]);

  // Apply remote Firestore room updates (updatedBy !== myUid) & video changes to YT.Player
  useEffect(() => {
    if (room.activeTab !== 'youtube' || !ytReadyRef.current || !ytPlayerRef.current) return;
    const player = ytPlayerRef.current;
    const remoteAuthor = room.updatedBy || room.updatedByUid;
    const remoteUpdatedMs = room.syncEpochMs || toTimestampMillis(room.updatedAt) || Date.now();
    const targetTime = room.isPlaying
      ? room.currentTime + Math.max(0, Date.now() - remoteUpdatedMs) / 1000
      : room.currentTime;

    if (loadedVideoIdRef.current !== room.videoId && room.videoId) {
      setYtError(null);
      beginRemoteSyncLock(1100);
      loadedVideoIdRef.current = room.videoId;
      lastAppliedEventIdRef.current = room.eventId || '';
      if (room.isPlaying) {
        player.loadVideoById({ videoId: room.videoId, startSeconds: targetTime });
      } else {
        player.cueVideoById({ videoId: room.videoId, startSeconds: targetTime });
      }
      setYtCurrentTime(targetTime);
      lastObservedTimeRef.current = targetTime;
      return;
    }

    if (remoteAuthor !== myUid && room.eventId !== lastAppliedEventIdRef.current) {
      lastAppliedEventIdRef.current = room.eventId || '';
      beginRemoteSyncLock(950);

      const localTime = player.getCurrentTime();
      if (!Number.isFinite(localTime) || Math.abs(localTime - targetTime) > 1.5 || !room.isPlaying) {
        player.seekTo(targetTime, true);
      }

      if (room.isPlaying) {
        player.playVideo();
      } else {
        player.pauseVideo();
      }
      setYtCurrentTime(targetTime);
      lastObservedTimeRef.current = targetTime;
    }
  }, [
    beginRemoteSyncLock,
    myUid,
    room.activeTab,
    room.currentTime,
    room.eventId,
    room.isPlaying,
    room.syncEpochMs,
    room.updatedAt,
    room.updatedBy,
    room.updatedByUid,
    room.videoId,
  ]);

  // 250ms YouTube progress poll + local seek detection + 1.5s drift auto-correction
  useEffect(() => {
    if (room.activeTab !== 'youtube') return;

    const timer = setInterval(() => {
      const player = ytPlayerRef.current;
      const YT = ytNamespaceRef.current;
      if (!player || !ytReadyRef.current) return;

      const cur = player.getCurrentTime();
      const dur = player.getDuration();
      const playerState = player.getPlayerState();
      if (Number.isFinite(dur) && dur > 0) setYtDuration(dur);

      const curRoom = roomRef.current;
      const allowControl = curRoom.controlMode === 'shared' || curRoom.hostUid === myUid;

      if (Number.isFinite(cur)) {
        const localJump = Math.abs(cur - lastObservedTimeRef.current);
        lastObservedTimeRef.current = cur;
        if (scrubTime === null) {
          setYtCurrentTime(cur);
        }

        if (
          allowControl &&
          !isRemoteSyncingRef.current &&
          scrubTime === null &&
          localJump > 2.2
        ) {
          const isCurrentlyPlaying = YT ? playerState === YT.PlayerState.PLAYING : curRoom.isPlaying;
          void onSyncYouTubePlayback(isCurrentlyPlaying, cur);
          return;
        }
      }

      if (
        curRoom.isPlaying &&
        scrubTime === null &&
        !isRemoteSyncingRef.current &&
        Number.isFinite(cur) &&
        (!YT || playerState === YT.PlayerState.PLAYING)
      ) {
        const remoteUpdatedMs =
          curRoom.syncEpochMs || toTimestampMillis(curRoom.updatedAt) || Date.now();
        const targetTime =
          curRoom.currentTime + Math.max(0, Date.now() - remoteUpdatedMs) / 1000;
        if (Math.abs(cur - targetTime) > 1.5) {
          beginRemoteSyncLock(900);
          player.seekTo(targetTime, true);
        }
      }
    }, 250);

    return () => clearInterval(timer);
  }, [beginRemoteSyncLock, myUid, onSyncYouTubePlayback, room.activeTab, scrubTime]);

  // Initialize Direct MP4 / WebM / HLS (.m3u8) <video> player with buffering timeout guard
  useEffect(() => {
    if (hlsInstanceRef.current) {
      hlsInstanceRef.current.destroy();
      hlsInstanceRef.current = null;
    }
    setDirectError(null);
    setDirectBuffering(false);

    if (!isDirectStream || !directVideoRef.current || !room.browserUrl) {
      return;
    }

    const el = directVideoRef.current;
    const streamUrl = room.browserUrl;
    let hls: Hls | null = null;
    let settled = false;
    setDirectBuffering(true);

    const streamTimeout = setTimeout(() => {
      if (!settled) {
        setDirectBuffering(false);
        setDirectError(
          'This video stream took too long to load (CORS or offline link).'
        );
      }
    }, 15000);

    const applyInitialStreamSync = () => {
      settled = true;
      clearTimeout(streamTimeout);
      setDirectBuffering(false);
      const curRoom = roomRef.current;
      const remoteUpdatedMs =
        curRoom.syncEpochMs || toTimestampMillis(curRoom.updatedAt) || Date.now();
      const target = curRoom.isPlaying
        ? curRoom.currentTime + Math.max(0, Date.now() - remoteUpdatedMs) / 1000
        : curRoom.currentTime;

      beginDirectRemoteLock(800);
      if (Number.isFinite(target) && target > 0.3) {
        el.currentTime = target;
      }
      if (curRoom.isPlaying) {
        el.play().catch(() => {});
      } else {
        el.pause();
      }
      setDirectCurrentTime(target);
      lastObservedDirectTimeRef.current = target;
    };

    if (isHlsStream) {
      if (Hls.isSupported()) {
        hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
        });
        hlsInstanceRef.current = hls;
        hls.loadSource(streamUrl);
        hls.attachMedia(el);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          applyInitialStreamSync();
        });
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (data.fatal) {
            settled = true;
            clearTimeout(streamTimeout);
            setDirectBuffering(false);
            setDirectError(
              'Could not play this .m3u8 HLS stream directly (CORS or offline stream). Open it in a browser tab and share that tab.'
            );
          }
        });
      } else if (el.canPlayType('application/vnd.apple.mpegurl')) {
        el.src = streamUrl;
        el.addEventListener('loadedmetadata', applyInitialStreamSync, { once: true });
      } else {
        settled = true;
        clearTimeout(streamTimeout);
        setDirectBuffering(false);
        setDirectError('HLS (.m3u8) playback is not supported in this browser.');
      }
    } else {
      el.src = streamUrl;
      el.addEventListener('loadedmetadata', applyInitialStreamSync, { once: true });
    }

    return () => {
      settled = true;
      clearTimeout(streamTimeout);
      if (hls) {
        hls.destroy();
        hlsInstanceRef.current = null;
      }
      el.removeAttribute('src');
      el.load();
    };
  }, [beginDirectRemoteLock, isDirectStream, isHlsStream, room.browserUrl]);

  // Apply remote Firestore room updates to Direct MP4/HLS <video>
  useEffect(() => {
    if (!isDirectStream || !directVideoRef.current) return;
    const el = directVideoRef.current;
    const remoteAuthor = room.updatedBy || room.updatedByUid;
    const remoteUpdatedMs = room.syncEpochMs || toTimestampMillis(room.updatedAt) || Date.now();
    const target = room.isPlaying
      ? room.currentTime + Math.max(0, Date.now() - remoteUpdatedMs) / 1000
      : room.currentTime;

    if (remoteAuthor !== myUid && room.eventId !== lastAppliedDirectEventIdRef.current) {
      lastAppliedDirectEventIdRef.current = room.eventId || '';
      beginDirectRemoteLock(750);
      if (Math.abs(el.currentTime - target) > 1.5 || !room.isPlaying) {
        el.currentTime = target;
      }
      if (room.isPlaying) {
        el.play().catch(() => {});
      } else {
        el.pause();
      }
      setDirectCurrentTime(target);
      lastObservedDirectTimeRef.current = target;
    }
  }, [
    beginDirectRemoteLock,
    isDirectStream,
    myUid,
    room.currentTime,
    room.eventId,
    room.isPlaying,
    room.syncEpochMs,
    room.updatedAt,
    room.updatedBy,
    room.updatedByUid,
  ]);

  // 250ms Direct Stream progress poll + 1.5s drift auto-correction
  useEffect(() => {
    if (!isDirectStream) return;
    const timer = setInterval(() => {
      const el = directVideoRef.current;
      if (!el) return;
      const cur = el.currentTime || 0;
      const dur = Number.isFinite(el.duration) ? el.duration : 0;
      if (dur > 0) setDirectDuration(dur);
      if (directScrubTime === null) setDirectCurrentTime(cur);
      lastObservedDirectTimeRef.current = cur;

      const curRoom = roomRef.current;
      if (curRoom.isPlaying && directScrubTime === null && !directRemoteLockRef.current && !el.paused) {
        const remoteUpdatedMs =
          curRoom.syncEpochMs || toTimestampMillis(curRoom.updatedAt) || Date.now();
        const target =
          curRoom.currentTime + Math.max(0, Date.now() - remoteUpdatedMs) / 1000;
        if (Math.abs(cur - target) > 1.5) {
          beginDirectRemoteLock(750);
          el.currentTime = target;
        }
      }
    }, 250);

    return () => clearInterval(timer);
  }, [beginDirectRemoteLock, directScrubTime, isDirectStream]);

  const handleYouTubeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canControl) return;
    setYtError(null);
    const res = await onLoadYouTubeLink(ytInput);
    if (!res.ok) {
      setYtError(res.error || 'Could not load YouTube link.');
    }
  };

  const handleTogglePlayClick = () => {
    if (!canControl) return;
    if (isDirectStream && directVideoRef.current) {
      const el = directVideoRef.current;
      const nextPlaying = !room.isPlaying;
      beginDirectRemoteLock(700);
      if (nextPlaying) el.play().catch(() => {});
      else el.pause();
      void onSyncYouTubePlayback(nextPlaying, el.currentTime || 0);
      return;
    }

    const player = ytPlayerRef.current;
    const cur = player && ytReadyRef.current ? player.getCurrentTime() : ytCurrentTime;
    const nextPlaying = !room.isPlaying;
    beginRemoteSyncLock(850);
    if (player && ytReadyRef.current) {
      if (nextPlaying) player.playVideo();
      else player.pauseVideo();
    }
    void onSyncYouTubePlayback(nextPlaying, cur);
  };

  const handleSeekOffset = (deltaSec: number) => {
    if (!canControl) return;
    if (isDirectStream && directVideoRef.current) {
      const el = directVideoRef.current;
      const maxDur = directDuration > 0 ? directDuration : (el.currentTime || 0) + 3600;
      const nextTime = Math.max(0, Math.min(maxDur, (el.currentTime || 0) + deltaSec));
      beginDirectRemoteLock(700);
      el.currentTime = nextTime;
      setDirectCurrentTime(nextTime);
      lastObservedDirectTimeRef.current = nextTime;
      void onSyncYouTubePlayback(room.isPlaying, nextTime);
      return;
    }

    const player = ytPlayerRef.current;
    const cur = player && ytReadyRef.current ? player.getCurrentTime() : ytCurrentTime;
    const maxDur = ytDuration > 0 ? ytDuration : cur + 3600;
    const nextTime = Math.max(0, Math.min(maxDur, cur + deltaSec));
    beginRemoteSyncLock(850);
    if (player && ytReadyRef.current) {
      player.seekTo(nextTime, true);
    }
    setYtCurrentTime(nextTime);
    lastObservedTimeRef.current = nextTime;
    void onSyncYouTubePlayback(room.isPlaying, nextTime);
  };

  const handleCommitScrub = (nextVal: number) => {
    if (isDirectStream && directVideoRef.current) {
      setDirectScrubTime(null);
      if (!canControl) return;
      beginDirectRemoteLock(700);
      directVideoRef.current.currentTime = nextVal;
      setDirectCurrentTime(nextVal);
      lastObservedDirectTimeRef.current = nextVal;
      void onSyncYouTubePlayback(room.isPlaying, nextVal);
      return;
    }

    setScrubTime(null);
    if (!canControl) return;
    const player = ytPlayerRef.current;
    beginRemoteSyncLock(850);
    if (player && ytReadyRef.current) {
      player.seekTo(nextVal, true);
    }
    setYtCurrentTime(nextVal);
    lastObservedTimeRef.current = nextVal;
    void onSyncYouTubePlayback(room.isPlaying, nextVal);
  };

  const handleSyncEveryone = () => {
    if (!canControl) return;
    const cur =
      isDirectStream && directVideoRef.current
        ? directVideoRef.current.currentTime || directCurrentTime
        : ytPlayerRef.current && ytReadyRef.current
          ? ytPlayerRef.current.getCurrentTime()
          : ytCurrentTime;
    void onSyncYouTubePlayback(room.isPlaying, cur);
    setSyncedFlash(true);
    setTimeout(() => setSyncedFlash(false), 1600);
  };

  const handleBrowserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canControl) return;
    const raw = browserInput.trim();
    if (!raw) return;
    await onLoadBrowserUrl(raw);
  };

  const handleExtractBrowserStream = async () => {
    if (!canControl || extractingWatchLink) return;
    const raw = (browserInput || unwrapProxiedUrl(room.browserUrl || '')).trim();
    if (!raw) return;
    setExtractingWatchLink(true);
    try {
      await onLoadAnyLinkTogether(raw);
    } finally {
      setExtractingWatchLink(false);
    }
  };

  const handleGoogleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = googleInput.trim() || 'movie trailers 2025';
    setSelectedWebResult(null);
    if (canControl) {
      await onSyncGoogleSearch(clean);
    }
    await runInAppSearch(clean);
  };

  const handlePasteWatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canControl || extractingWatchLink) return;
    setPasteWatchError(null);
    setExtractingWatchLink(true);
    try {
      const res = await onLoadAnyLinkTogether(pasteWatchInput);
      if (!res.ok) {
        setPasteWatchError(res.error || 'Could not load link.');
      } else {
        setPasteWatchInput('');
      }
    } finally {
      setExtractingWatchLink(false);
    }
  };

  const handleWebResultClick = (item: WebSearchResult) => {
    const ytId = extractYouTubeId(item.url);
    if (ytId) {
      if (canControl) {
        void onLoadYouTubeLink(item.url, item.title);
      }
      return;
    }
    if (isDirectVideoUrl(item.url)) {
      if (canControl) {
        void onLoadAnyLinkTogether(item.url, item.title);
      }
      return;
    }
    setSelectedWebResult(item);
    setShowStreamPromptInput(false);
    setStreamPromptInput('');
    setStreamPromptError(null);
  };

  const handleLoadPromptStreamSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStreamPromptError(null);
    const trimmed = streamPromptInput.trim();
    if (!trimmed) {
      setStreamPromptError('Paste a direct .mp4, .webm, or .m3u8 stream link.');
      return;
    }
    if (!isDirectVideoUrl(trimmed)) {
      setStreamPromptError('Please enter a direct link ending in .mp4, .webm, or .m3u8.');
      return;
    }
    const res = await onLoadAnyLinkTogether(trimmed, selectedWebResult?.title);
    if (!res.ok) {
      setStreamPromptError(res.error || 'Could not load direct stream.');
    } else {
      setSelectedWebResult(null);
      setStreamPromptInput('');
    }
  };

  const unwrappedBrowserUrl = unwrapProxiedUrl(room.browserUrl || '');
  const safeBrowserExternalUrl =
    unwrappedBrowserUrl && !isBlockedEmbedHost(unwrappedBrowserUrl)
      ? unwrappedBrowserUrl
      : 'https://archive.org/details/feature_films';

  const activeDisplayTime = isDirectStream
    ? directScrubTime !== null
      ? directScrubTime
      : directCurrentTime
    : scrubTime !== null
      ? scrubTime
      : ytCurrentTime;

  const activeDuration = isDirectStream ? directDuration : ytDuration;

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

  const renderSharedPlaybackBar = () => (
    <div className="px-3 sm:px-4 py-2.5 bg-[#0D0D14] border-t border-white/[0.08] space-y-2.5 shrink-0">
      <div className="flex items-center gap-3">
        <span className="text-[11px] font-mono text-zinc-300 tabular-nums shrink-0">
          {formatTimecode(activeDisplayTime)}
        </span>
        <input
          type="range"
          min={0}
          max={Math.max(1, Math.floor(activeDuration || 600))}
          step={0.5}
          disabled={!canControl}
          value={Math.min(
            Math.max(1, Math.floor(activeDuration || 600)),
            Math.max(0, activeDisplayTime)
          )}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (isDirectStream) setDirectScrubTime(v);
            else setScrubTime(v);
          }}
          onPointerUp={(e) => handleCommitScrub(Number((e.target as HTMLInputElement).value))}
          onMouseUp={(e) => handleCommitScrub(Number((e.target as HTMLInputElement).value))}
          onTouchEnd={(e) => handleCommitScrub(Number((e.target as HTMLInputElement).value))}
          aria-label="Video playback timeline"
          className="flex-1 h-2 accent-[#E11D48] cursor-pointer disabled:opacity-50"
        />
        <span className="text-[11px] font-mono text-zinc-400 tabular-nums shrink-0">
          {formatTimecode(activeDuration)}
        </span>
      </div>

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            disabled={!canControl}
            onClick={() => handleSeekOffset(-10)}
            aria-label="Rewind 10 seconds"
            className="min-h-[42px] px-3 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] disabled:opacity-45 text-xs font-semibold text-zinc-100 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>-10s</span>
          </button>

          <button
            type="button"
            disabled={!canControl}
            onClick={handleTogglePlayClick}
            className="min-h-[42px] px-4 rounded-xl bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {room.isPlaying ? (
              <>
                <Pause className="w-3.5 h-3.5 fill-current" />
                <span>Pause</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Play</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={!canControl}
            onClick={() => handleSeekOffset(10)}
            aria-label="Forward 10 seconds"
            className="min-h-[42px] px-3 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] disabled:opacity-45 text-xs font-semibold text-zinc-100 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span>+10s</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] text-zinc-400 hidden sm:inline truncate max-w-[160px]">
            {room.isPlaying ? 'Playing' : 'Paused'} · {room.updatedByName}
          </span>

          <button
            type="button"
            disabled={!canControl}
            onClick={handleSyncEveryone}
            className="min-h-[42px] px-3.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 disabled:opacity-45 text-cyan-200 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {syncedFlash ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span>Synced</span>
              </>
            ) : (
              <>
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Sync Everyone</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 bg-black flex flex-row overflow-hidden'
          : 'flex-1 min-h-0 flex flex-col overflow-y-auto lg:overflow-hidden lg:grid lg:grid-cols-[1fr_360px]'
      }
    >
      {/* Left / Top Stage */}
      <section className="shrink-0 lg:shrink lg:flex-1 min-w-0 min-h-[56dvh] lg:min-h-0 flex flex-col bg-[#070709] lg:border-r lg:border-white/[0.07] lg:overflow-hidden">
        {/* Top Theater Toolbar */}
        <div className="px-3 sm:px-4 py-2 bg-[#0E0E14] border-b border-white/[0.07] flex items-center justify-between gap-2 flex-wrap shrink-0">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#070709] border border-white/[0.06] flex-1 min-w-[230px] max-w-md">
            <button
              type="button"
              onClick={() => canControl && void onSwitchTab('youtube')}
              className={`min-h-[38px] px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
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
              onClick={() => canControl && void onSwitchTab('search')}
              className={`min-h-[38px] px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                room.activeTab === 'search'
                  ? 'bg-[#E11D48] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Search className="w-3.5 h-3.5 shrink-0" />
              <span>Search</span>
            </button>

            <button
              type="button"
              onClick={() => canControl && void onSwitchTab('browser')}
              className={`min-h-[38px] px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                room.activeTab === 'browser'
                  ? 'bg-[#E11D48] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Globe className="w-3.5 h-3.5 shrink-0" />
              <span>Web / Stream</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
            {!isInCall ? (
              <button
                type="button"
                disabled={isJoiningCall}
                onClick={() => void onJoinVideoCall()}
                title="Join 2-way live Camera & Mic video call"
                className="min-h-[34px] px-2.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 disabled:opacity-60 text-emerald-200 text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <Video className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
                <span>{isJoiningCall ? 'Joining...' : 'Join Video / Cam'}</span>
                {callParticipantCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-emerald-500 text-zinc-950 text-[10px] font-bold tabular-nums">
                    {callParticipantCount}
                  </span>
                )}
              </button>
            ) : (
              <div className="flex items-center gap-1 bg-[#14141D] border border-white/[0.1] rounded-lg p-0.5">
                <button
                  type="button"
                  onClick={() => void onToggleCam()}
                  title={camEnabled ? 'Turn Camera Off' : 'Turn Camera On'}
                  aria-label={camEnabled ? 'Turn Camera Off' : 'Turn Camera On'}
                  className={`min-h-[30px] px-2 rounded-md text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
                    camEnabled
                      ? 'bg-white/[0.08] hover:bg-white/[0.15] text-zinc-100'
                      : 'bg-rose-600/85 hover:bg-rose-500 text-white'
                  }`}
                >
                  {camEnabled ? (
                    <Video className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <VideoOff className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">{camEnabled ? 'Cam On' : 'Cam Off'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void onToggleMic()}
                  title={micEnabled ? 'Mute Microphone' : 'Unmute Microphone'}
                  aria-label={micEnabled ? 'Mute Microphone' : 'Unmute Microphone'}
                  className={`min-h-[30px] px-2 rounded-md text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
                    micEnabled
                      ? 'bg-white/[0.08] hover:bg-white/[0.15] text-zinc-100'
                      : 'bg-rose-600/85 hover:bg-rose-500 text-white'
                  }`}
                >
                  {micEnabled ? (
                    <Mic className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <MicOff className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">{micEnabled ? 'Mic On' : 'Muted'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void onLeaveVideoCall()}
                  title="Leave Video Call"
                  aria-label="Leave Video Call"
                  className="min-h-[30px] px-2 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
                >
                  <PhoneOff className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Leave</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() =>
                isSharingLocally ? void onStopScreenShare() : void onStartScreenShare()
              }
              title="Cast a browser tab if an internal video player blocks third-party cookies"
              className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                isSharingLocally
                  ? 'bg-rose-600 hover:bg-rose-500 text-white'
                  : 'bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.1] text-zinc-200'
              }`}
            >
              {isSharingLocally ? (
                <>
                  <MonitorOff className="w-3.5 h-3.5 shrink-0" />
                  <span>Stop Cast</span>
                </>
              ) : (
                <>
                  <MonitorUp className="w-3.5 h-3.5 shrink-0 text-cyan-400" />
                  <span>Cast Tab</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => isHost && void onToggleControlMode()}
              title={isHost ? 'Toggle Shared vs Host-Only Control' : 'Control mode'}
              className={`min-h-[38px] px-2.5 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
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
                className={`min-h-[38px] px-2.5 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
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
              className="min-h-[38px] min-w-[38px] rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-white flex items-center justify-center cursor-pointer"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Video Call Feedback */}
        {callError && (
          <div className="px-4 py-2 bg-rose-500/15 border-b border-rose-500/30 text-xs text-rose-200 flex items-center justify-between gap-2 shrink-0">
            <span>{callError}</span>
            <button
              type="button"
              onClick={onClearCallError}
              aria-label="Dismiss video call error"
              className="text-rose-200 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Screen Share Feedback or Live WebRTC Broadcast Stage */}
        {screenShareError && (
          <div className="px-4 py-2 bg-rose-500/15 border-b border-rose-500/30 text-xs text-rose-200 flex items-center justify-between gap-2 shrink-0">
            <span>{screenShareError}</span>
          </div>
        )}

        {(activeScreenStream || (room.screenShareUid && room.screenShareUid !== myUid)) && (
          <div className="bg-black border-b border-cyan-500/30 shrink-0">
            <div className="px-3 sm:px-4 py-1.5 bg-[#0C141E] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Radio className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <p className="text-xs font-semibold text-cyan-200 truncate">
                  {isSharingLocally
                    ? 'You are broadcasting your screen live to the room'
                    : `${room.screenShareName || 'Friend'} is sharing their screen live`}
                </p>
              </div>
              {isSharingLocally && (
                <button
                  type="button"
                  onClick={() => void onStopScreenShare()}
                  className="text-[11px] font-semibold text-rose-300 hover:text-rose-200 whitespace-nowrap cursor-pointer"
                >
                  Stop
                </button>
              )}
            </div>
            <div className="relative w-full aspect-video min-h-[220px] max-h-[45dvh] bg-black flex items-center justify-center">
              {activeScreenStream ? (
                <>
                  <video
                    ref={screenVideoRef}
                    autoPlay
                    playsInline
                    controls={!isSharingLocally}
                    muted={isSharingLocally}
                    className="w-full h-full object-contain bg-black"
                  />
                  {screenAudioBlocked && !isSharingLocally && (
                    <button
                      type="button"
                      onClick={() => {
                        setScreenAudioBlocked(false);
                        if (screenVideoRef.current) {
                          screenVideoRef.current.muted = false;
                          void screenVideoRef.current.play().catch(() => {});
                        }
                      }}
                      className="absolute bottom-4 right-4 z-10 min-h-[44px] px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-zinc-950 text-xs font-bold flex items-center gap-2 cursor-pointer shadow-lg"
                    >
                      <Volume2 className="w-4 h-4" />
                      <span>Tap to Unmute Audio</span>
                    </button>
                  )}
                </>
              ) : (
                <p className="text-xs text-zinc-400">
                  Connecting WebRTC live screen stream...
                </p>
              )}
            </div>
          </div>
        )}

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
              <div className="px-4 py-2.5 text-xs text-rose-200 bg-rose-500/15 border-b border-rose-500/25 flex items-center justify-between gap-3 flex-wrap shrink-0">
                <span>{ytError}</span>
                <a
                  href={room.youtubeUrl || `https://www.youtube.com/watch?v=${room.videoId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => void onStartScreenShare()}
                  className="min-h-[34px] px-3 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-zinc-950 font-bold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open on YouTube + Share Screen</span>
                </a>
              </div>
            )}

            <div
              className={`relative w-full bg-black shrink-0 ${
                isFullscreen ? 'flex-1 min-h-[240px]' : 'aspect-video min-h-[210px] lg:max-h-[52dvh]'
              }`}
            >
              <div ref={ytMountRef} className="absolute inset-0 w-full h-full" />
              {ytLoading && !ytError && (
                <div className="absolute inset-0 pointer-events-none flex items-center justify-center bg-black/45">
                  <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-black/75 border border-white/10 text-xs text-zinc-200">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FB7185]" />
                    <span>Loading YouTube player...</span>
                  </div>
                </div>
              )}
            </div>

            {renderSharedPlaybackBar()}
          </div>
        )}

        {/* TAB 2: REAL IN-APP YOUTUBE & WEB SEARCH (NO GOOGLE/YOUTUBE IFRAME) */}
        {room.activeTab === 'search' && (
          <div className="relative flex-1 min-h-0 flex flex-col">
            <form
              onSubmit={handlePasteWatchSubmit}
              className="px-3 sm:px-4 py-2 bg-[#14141D] border-b border-white/[0.07] flex items-center gap-2 shrink-0"
            >
              <div className="relative flex-1 min-w-0">
                <Link2 className="w-3.5 h-3.5 text-cyan-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={pasteWatchInput}
                  onChange={(e) => setPasteWatchInput(e.target.value)}
                  placeholder="Paste Link to Watch Together (YouTube, .mp4, .m3u8, or site URL)..."
                  className="w-full min-h-[38px] pl-8 pr-3 rounded-lg bg-[#07070B] border border-white/[0.1] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-cyan-500"
                />
              </div>
              <button
                type="submit"
                disabled={!canControl || extractingWatchLink}
                className="min-h-[38px] px-3.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-zinc-950 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {extractingWatchLink && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{extractingWatchLink ? 'Extracting...' : 'Watch Together'}</span>
              </button>
            </form>

            {pasteWatchError && (
              <p className="px-4 py-1.5 text-xs text-rose-300 bg-rose-500/10 border-b border-rose-500/20 shrink-0">
                {pasteWatchError}
              </p>
            )}

            <div className="px-3 sm:px-4 py-2 bg-[#101017] border-b border-white/[0.07] space-y-2 shrink-0">
              <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                <form onSubmit={handleGoogleSearchSubmit} className="flex-1 min-w-0 flex items-center gap-1.5">
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-3.5 h-3.5 text-[#FB7185] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={googleInput}
                      onChange={(e) => setGoogleInput(e.target.value)}
                      placeholder='Search videos, movies & topics (e.g. "youtube", Inception, trailer)...'
                      className="w-full min-h-[38px] pl-8 pr-3 rounded-lg bg-[#07070B] border border-white/[0.1] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#E11D48]"
                    />
                  </div>
                  <button
                    type="submit"
                    className="min-h-[38px] px-4 rounded-lg bg-[#E11D48] hover:bg-[#BE123C] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5"
                  >
                    {searchLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                    <span>Search</span>
                  </button>
                </form>

                <a
                  href={`https://www.google.com/search?q=${encodeURIComponent(
                    googleInput.trim() || room.searchQuery || 'watch free movies online'
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[38px] px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.08] text-zinc-100 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Search on Google (New Tab)</span>
                </a>
              </div>

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {['youtube', 'movie trailers 2025', 'public domain movies', '4k music videos'].map(
                    (preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setGoogleInput(preset);
                          if (canControl) void onSyncGoogleSearch(preset);
                          void runInAppSearch(preset);
                        }}
                        className="px-2.5 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.07] text-[11px] text-zinc-300 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {preset}
                      </button>
                    )
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={!canControl}
                    onClick={() => void onLoadBrowserUrl('https://mykadri.ai/', 'Mykadri.ai')}
                    className="min-h-[36px] px-3.5 rounded-lg bg-[#E11D48]/15 hover:bg-[#E11D48]/25 disabled:opacity-50 border border-[#E11D48]/40 text-rose-200 text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 text-[#FB7185]" />
                    <span>Mykadri.ai</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canControl}
                    onClick={() => void onLoadBrowserUrl('https://kinolab.cc/', 'Kinolab.cc')}
                    className="min-h-[36px] px-3.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 disabled:opacity-50 border border-cyan-500/40 text-cyan-200 text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Globe className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Kinolab.cc</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="flex-1 min-h-[320px] overflow-y-auto bg-[#0A0A0F] p-3 sm:p-4 space-y-5">
              {searchLoading && ytSearchResults.length === 0 && webSearchResults.length === 0 && !ddgAbstract && (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-zinc-400">
                  <Loader2 className="w-6 h-6 animate-spin text-[#FB7185]" />
                  <p className="text-xs">Searching YouTube, Wikipedia &amp; DuckDuckGo...</p>
                </div>
              )}

              {searchError && !searchLoading && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3 text-xs text-rose-200">
                  {searchError}
                </div>
              )}

              {ytSearchResults.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                      <Youtube className="w-3.5 h-3.5 text-[#FB7185]" />
                      <span>Videos — Tap to Sync in Theater</span>
                    </h3>
                    <span className="text-[11px] text-zinc-500">{ytSearchResults.length} found</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {ytSearchResults.map((vid) => (
                      <button
                        key={vid.videoId}
                        type="button"
                        disabled={!canControl}
                        onClick={() =>
                          void onLoadYouTubeLink(
                            `https://www.youtube.com/watch?v=${vid.videoId}`,
                            vid.title
                          )
                        }
                        className="text-left rounded-xl bg-[#13131B] hover:bg-[#191924] border border-white/[0.08] hover:border-[#E11D48]/50 p-2.5 flex gap-3 items-start transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <div className="relative w-28 aspect-video rounded-lg overflow-hidden bg-black shrink-0">
                          <img
                            src={vid.thumbnail}
                            alt={vid.title}
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              const img = e.currentTarget;
                              const fallbackSrc = `https://i.ytimg.com/vi/${vid.videoId}/hqdefault.jpg`;
                              if (img.src !== fallbackSrc) {
                                img.src = fallbackSrc;
                              }
                            }}
                            className="w-full h-full object-cover"
                          />
                          {vid.duration && (
                            <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white">
                              {vid.duration}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="text-xs font-semibold text-white line-clamp-2 leading-snug">
                            {vid.title}
                          </p>
                          <p className="text-[11px] text-zinc-400 truncate">
                            {vid.author}
                            {vid.views ? ` · ${vid.views}` : ''}
                          </p>
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#FB7185]">
                            <Play className="w-3 h-3 fill-current" />
                            <span>Load in Synced YouTube</span>
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {ddgAbstract && (
                <button
                  type="button"
                  onClick={() =>
                    handleWebResultClick({
                      title: ddgAbstract.heading,
                      url: ddgAbstract.url,
                      snippet: ddgAbstract.text,
                      displayUrl: ddgAbstract.source,
                    })
                  }
                  className="w-full text-left rounded-xl bg-[#14141F] hover:bg-[#1A1A28] border border-cyan-500/25 p-3.5 space-y-1.5 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-400">
                      Topic Summary · {ddgAbstract.source}
                    </span>
                    <ExternalLink className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                  </div>
                  <p className="text-sm font-semibold text-white">{ddgAbstract.heading}</p>
                  <p className="text-xs text-zinc-300 leading-relaxed line-clamp-3">
                    {ddgAbstract.text}
                  </p>
                </button>
              )}

              {webSearchResults.length > 0 && (
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Web &amp; Topic Results (Wikipedia + DuckDuckGo)</span>
                  </h3>

                  <div className="space-y-2">
                    {webSearchResults.map((resItem, idx) => (
                      <button
                        key={`${resItem.url}_${idx}`}
                        type="button"
                        onClick={() => handleWebResultClick(resItem)}
                        className="w-full text-left rounded-xl bg-[#121219] hover:bg-[#181822] border border-white/[0.07] hover:border-cyan-500/40 p-3 space-y-1 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-mono text-emerald-400 truncate">
                            {resItem.displayUrl}
                          </span>
                          <ExternalLink className="w-3 h-3 text-zinc-500 shrink-0" />
                        </div>
                        <p className="text-sm font-semibold text-cyan-200 leading-snug">
                          {resItem.title}
                        </p>
                        {resItem.snippet && (
                          <p className="text-xs text-zinc-400 line-clamp-2">{resItem.snippet}</p>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {selectedWebResult && (
              <div className="absolute inset-0 z-20 bg-[#09090B]/90 backdrop-blur-md flex items-center justify-center p-4">
                <div className="max-w-md w-full rounded-2xl bg-[#14141D] border border-white/[0.12] p-5 space-y-4 shadow-2xl">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[11px] font-mono text-emerald-400 truncate">
                        {selectedWebResult.displayUrl}
                      </p>
                      <h3 className="text-sm font-semibold text-white mt-0.5 line-clamp-2">
                        {selectedWebResult.title}
                      </h3>
                      <p className="text-[11px] text-zinc-400 truncate mt-0.5">
                        {selectedWebResult.url}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedWebResult(null)}
                      aria-label="Close prompt"
                      className="min-h-[34px] min-w-[34px] rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <p className="text-xs text-zinc-300 leading-relaxed">
                    Third-party sites block embedded frames and login cookies. Open the site cleanly in a browser tab and stream it here, or paste a direct video stream URL.
                  </p>

                  <div className="space-y-2.5">
                    <a
                      href={selectedWebResult.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        setSelectedWebResult(null);
                        void onStartScreenShare();
                      }}
                      className="min-h-[44px] w-full px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-zinc-950 text-xs font-bold flex items-center justify-center gap-2 whitespace-nowrap"
                    >
                      <MonitorUp className="w-4 h-4" />
                      <span>Open in Browser Tab &amp; Share Screen</span>
                    </a>

                    <button
                      type="button"
                      onClick={() => setShowStreamPromptInput((v) => !v)}
                      className="min-h-[44px] w-full px-4 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-white text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                    >
                      <Film className="w-4 h-4 text-[#FB7185]" />
                      <span>Load Direct .mp4/.m3u8 Stream</span>
                    </button>
                  </div>

                  {showStreamPromptInput && (
                    <form onSubmit={handleLoadPromptStreamSubmit} className="space-y-2 pt-2 border-t border-white/[0.08]">
                      <input
                        type="url"
                        value={streamPromptInput}
                        onChange={(e) => setStreamPromptInput(e.target.value)}
                        placeholder="https://example.com/movie.mp4 or stream.m3u8"
                        className="w-full min-h-[40px] px-3 rounded-lg bg-[#07070B] border border-white/[0.12] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#E11D48]"
                      />
                      {streamPromptError && (
                        <p className="text-[11px] text-rose-300">{streamPromptError}</p>
                      )}
                      <button
                        type="submit"
                        disabled={!canControl}
                        className="min-h-[38px] w-full px-3 rounded-lg bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                      >
                        Load Direct Stream in Theater
                      </button>
                    </form>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: WEB / STREAM (IN-APP IFRAME & DIRECT .MP4/.WEBM/.M3U8 STREAM) */}
        {room.activeTab === 'browser' && (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="px-3 sm:px-4 py-2 bg-[#111118] border-b border-white/[0.07] space-y-2 shrink-0">
              <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                <button
                  type="button"
                  onClick={() => setIframeRefreshKey((k) => k + 1)}
                  aria-label="Reload page or stream"
                  className="min-h-[38px] min-w-[38px] rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>

                <form onSubmit={handleBrowserSubmit} className="flex-1 min-w-0 flex items-center gap-1.5">
                  <div className="relative flex-1 min-w-0">
                    <Globe className="w-3.5 h-3.5 text-emerald-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      ref={browserInputRef}
                      type="text"
                      value={browserInput}
                      onChange={(e) => setBrowserInput(e.target.value)}
                      placeholder="Paste website URL or direct .mp4 / .m3u8 stream link..."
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
                  <button
                    type="button"
                    disabled={!canControl || extractingWatchLink}
                    onClick={() => void handleExtractBrowserStream()}
                    title="Extract HLS/MP4 video stream from this movie page URL"
                    className="min-h-[38px] px-3 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-45 text-zinc-950 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {extractingWatchLink ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    <span>{extractingWatchLink ? 'Extracting...' : 'Extract'}</span>
                  </button>
                </form>

                <div className="grid grid-cols-2 gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={!canControl}
                    onClick={() => void onLoadBrowserUrl('https://mykadri.ai/', 'Mykadri.ai')}
                    className="min-h-[38px] px-3 rounded-lg bg-[#E11D48]/15 hover:bg-[#E11D48]/25 disabled:opacity-50 border border-[#E11D48]/40 text-rose-200 text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 text-[#FB7185]" />
                    <span>Mykadri.ai</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canControl}
                    onClick={() => void onLoadBrowserUrl('https://kinolab.cc/', 'Kinolab.cc')}
                    className="min-h-[38px] px-3 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 disabled:opacity-50 border border-cyan-500/40 text-cyan-200 text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Globe className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Kinolab.cc</span>
                  </button>
                </div>
              </div>
            </div>

            {directError && isDirectStream && (
              <div className="px-4 py-2 text-xs text-rose-200 bg-rose-500/15 border-b border-rose-500/25 flex items-center justify-between gap-2 flex-wrap shrink-0">
                <span>{directError}</span>
                <div className="flex items-center gap-2 shrink-0">
                  {!isProxyStreamUrl(room.browserUrl) && canControl && (
                    <button
                      type="button"
                      onClick={() =>
                        void onLoadBrowserUrl(
                          buildProxiedStreamUrl(room.browserUrl),
                          room.title
                        )
                      }
                      className="min-h-[32px] px-3 rounded-lg bg-[#E11D48] hover:bg-[#BE123C] text-white font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry via Proxy</span>
                    </button>
                  )}
                  <a
                    href={safeBrowserExternalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => void onStartScreenShare()}
                    className="min-h-[32px] px-3 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-zinc-950 font-bold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <MonitorUp className="w-3.5 h-3.5" />
                    <span>Open in New Tab + Cast</span>
                  </a>
                </div>
              </div>
            )}

            <div
              className={`relative w-full bg-black ${
                isDirectStream
                  ? isFullscreen
                    ? 'flex-1 min-h-[240px]'
                    : 'aspect-video min-h-[220px] lg:max-h-[52dvh] shrink-0'
                  : 'flex-1 min-h-[420px] lg:min-h-[480px]'
              }`}
            >
              {isDirectStream ? (
                <>
                  <video
                    ref={directVideoRef}
                    key={room.browserUrl}
                    controls
                    playsInline
                    onLoadedData={() => setDirectBuffering(false)}
                    onCanPlay={() => setDirectBuffering(false)}
                    onPlaying={() => setDirectBuffering(false)}
                    onError={() => {
                      setDirectBuffering(false);
                      setDirectError(
                        'Unable to play this video URL directly (CORS or unsupported stream).'
                      );
                    }}
                    onPlay={() => {
                      if (canControl && !directRemoteLockRef.current && directVideoRef.current) {
                        void onSyncYouTubePlayback(true, directVideoRef.current.currentTime || 0);
                      }
                    }}
                    onPause={() => {
                      if (canControl && !directRemoteLockRef.current && directVideoRef.current) {
                        void onSyncYouTubePlayback(false, directVideoRef.current.currentTime || 0);
                      }
                    }}
                    onSeeked={() => {
                      if (canControl && !directRemoteLockRef.current && directVideoRef.current) {
                        void onSyncYouTubePlayback(
                          !directVideoRef.current.paused,
                          directVideoRef.current.currentTime || 0
                        );
                      }
                    }}
                    className="w-full h-full object-contain bg-black"
                  />
                  {directBuffering && !directError && (
                    <div className="absolute inset-0 pointer-events-none flex items-center justify-center bg-black/45">
                      <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-black/75 border border-white/10 text-xs text-zinc-200">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" />
                        <span>Loading video stream...</span>
                      </div>
                    </div>
                  )}
                </>
              ) : room.browserUrl && !isBlockedEmbedHost(room.browserUrl) ? (
                <iframe
                  key={`${room.browserUrl}_${iframeRefreshKey}`}
                  src={room.browserUrl}
                  title={room.title || 'Shared Theater Browser'}
                  allow={IFRAME_ALLOW_PERMISSIONS}
                  allowFullScreen
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full border-0 bg-[#0d0d12]"
                />
              ) : (
                <div className="absolute inset-0 bg-[#0A0A0F] flex items-center justify-center p-5">
                  <div className="max-w-sm w-full rounded-2xl bg-[#13131A] border border-white/[0.1] p-5 text-center space-y-3">
                    <Globe className="w-6 h-6 text-cyan-400 mx-auto" />
                    <p className="text-xs text-zinc-300">
                      {isBlockedEmbedHost(room.browserUrl || '')
                        ? 'Google and YouTube links open in the dedicated Search and YouTube tabs.'
                        : 'Select Mykadri.ai, Kinolab.cc, or enter any website URL above.'}
                    </p>
                    <div className="flex items-center justify-center gap-2">
                      <button
                        type="button"
                        disabled={!canControl}
                        onClick={() => void onLoadBrowserUrl('https://mykadri.ai/', 'Mykadri.ai')}
                        className="min-h-[36px] px-3.5 rounded-lg bg-[#E11D48] hover:bg-[#BE123C] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Mykadri.ai</span>
                      </button>
                      <button
                        type="button"
                        disabled={!canControl}
                        onClick={() => void onLoadBrowserUrl('https://kinolab.cc/', 'Kinolab.cc')}
                        className="min-h-[36px] px-3.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Globe className="w-3.5 h-3.5 text-cyan-400" />
                        <span>Kinolab.cc</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {isDirectStream ? (
              renderSharedPlaybackBar()
            ) : (
              <div className="px-3 sm:px-4 py-1.5 bg-[#0D0D13] border-t border-white/[0.07] flex items-center justify-between gap-2 text-[11px] text-zinc-400 shrink-0">
                <span className="truncate">
                  Synced URL:{' '}
                  <span className="text-zinc-200 font-mono">{unwrappedBrowserUrl}</span>
                </span>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Right / Bottom Live Chat Panel + Top Video Windows (Desktop Sidebar) */}
      {!isFullscreen ? (
        <section className="min-h-[320px] lg:min-h-0 flex-1 flex flex-col">
          <LiveChatPanel
            participants={adaptedParticipants}
            messages={adaptedMessages}
            mySocketId={myUid}
            onSendMessage={(txt) => void onSendMessage(txt)}
            onSendReaction={(emoji) => void onSendMessage(emoji)}
            topSlot={
              isDesktopViewport ? (
                <VideoCallWindows
                  variant="sidebar"
                  isInCall={isInCall}
                  isJoiningCall={isJoiningCall}
                  localStream={localCallStream}
                  localName={myDisplayName}
                  localColor={myAvatarColor}
                  camEnabled={camEnabled}
                  micEnabled={micEnabled}
                  remoteFeeds={remoteFeeds}
                  onJoinCall={onJoinVideoCall}
                  onLeaveCall={onLeaveVideoCall}
                  onToggleCam={onToggleCam}
                  onToggleMic={onToggleMic}
                />
              ) : null
            }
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

      {/* Mobile & Fullscreen Collapsible Floating Mini-Overlay */}
      {(!isDesktopViewport || isFullscreen) && (
        <VideoCallWindows
          variant="floating"
          isInCall={isInCall}
          isJoiningCall={isJoiningCall}
          localStream={localCallStream}
          localName={myDisplayName}
          localColor={myAvatarColor}
          camEnabled={camEnabled}
          micEnabled={micEnabled}
          remoteFeeds={remoteFeeds}
          onJoinCall={onJoinVideoCall}
          onLeaveCall={onLeaveVideoCall}
          onToggleCam={onToggleCam}
          onToggleMic={onToggleMic}
        />
      )}
    </div>
  );
};
