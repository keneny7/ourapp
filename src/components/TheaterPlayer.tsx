import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Globe,
  Lock,
  Maximize2,
  MessageSquare,
  Minimize2,
  Monitor,
  MonitorOff,
  MonitorUp,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  BrowserClickPayload,
  BrowserScrollPayload,
  ChatMessage,
  ControlMode,
  FloatingReaction,
  MediaSourceType,
  MediaState,
  Participant,
  RemoteCommandAction,
  RemoteCommandPayload,
  UserAgentMode,
} from '../types/watchparty';
import { formatTimecode, looksLikeUrl, parseMediaUrl } from '../utils/mediaParser';
import { LiveChatPanel } from './LiveChatPanel';

declare global {
  interface Window {
    YT?: {
      Player: new (
        element: HTMLElement | string,
        config: {
          videoId?: string;
          playerVars?: Record<string, number | string>;
          events?: {
            onReady?: (e: { target: YTPlayerInstance }) => void;
            onStateChange?: (e: { data: number; target: YTPlayerInstance }) => void;
          };
        }
      ) => YTPlayerInstance;
      PlayerState?: {
        ENDED: number;
        PLAYING: number;
        PAUSED: number;
        BUFFERING: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  loadVideoById: (videoId: string, startSeconds?: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  setVolume: (volume: number) => void;
  mute: () => void;
  unMute: () => void;
  destroy: () => void;
}

interface TheaterPlayerProps {
  media: MediaState;
  hostId: string;
  controlMode: ControlMode;
  latencyMs: number;
  participants: Participant[];
  messages: ChatMessage[];
  reactions: FloatingReaction[];
  mySocketId: string;
  syncNotice: string | null;
  localScreenStream: MediaStream | null;
  remoteScreenStream: MediaStream | null;
  latestBrowserScroll: BrowserScrollPayload | null;
  latestBrowserClick: BrowserClickPayload | null;
  latestRemoteCommand: RemoteCommandPayload | null;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onOpenSources: () => void;
  onSyncPlayback: (isPlaying: boolean, currentTime: number, playbackRate?: number) => void;
  onSyncSeek: (currentTime: number) => void;
  onSyncVolume: (volume: number, muted: boolean) => void;
  onChangeMedia: (payload: {
    sourceType: MediaSourceType;
    url: string;
    videoId?: string;
    title: string;
  }) => void;
  onSetControlMode: (mode: ControlMode) => void;
  onNavigateBrowser: (url: string, title?: string, userAgentMode?: UserAgentMode) => void;
  onBrowserBack: () => void;
  onBrowserForward: () => void;
  onToggleBrowserUA: (mode: UserAgentMode) => void;
  onSyncBrowserScroll: (scrollX: number, scrollY: number, scrollPercentY: number) => void;
  onSyncBrowserClick: (selector: string, xPercent: number, yPercent: number, label?: string) => void;
  onReportPopupBlocked: () => void;
  onSendRemoteCommand: (action: RemoteCommandAction, value?: number) => void;
  onForceResync: () => void;
  onStartScreenShare: () => Promise<{ ok: boolean; error?: string }>;
  onStopScreenShare: () => void;
  onSendMessage: (text: string) => void;
  onSendReaction: (emoji: string) => void;
}

const LANDSCAPE_EMOJIS = ['❤️', '🔥', '😂', '😮', '🍿'];

let ytApiPromise: Promise<void> | null = null;
function loadYouTubeIframeApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    document.head.appendChild(script);
  });

  return ytApiPromise;
}

export const TheaterPlayer: React.FC<TheaterPlayerProps> = ({
  media,
  hostId,
  controlMode,
  latencyMs,
  participants,
  messages,
  reactions,
  mySocketId,
  syncNotice,
  localScreenStream,
  remoteScreenStream,
  latestBrowserScroll,
  latestBrowserClick,
  latestRemoteCommand,
  isFullscreen,
  onToggleFullscreen,
  onOpenSources,
  onSyncPlayback,
  onSyncSeek,
  onSyncVolume,
  onChangeMedia,
  onSetControlMode,
  onNavigateBrowser,
  onBrowserBack,
  onBrowserForward,
  onToggleBrowserUA,
  onSyncBrowserScroll,
  onSyncBrowserClick,
  onReportPopupBlocked,
  onSendRemoteCommand,
  onForceResync,
  onStartScreenShare,
  onStopScreenShare,
  onSendMessage,
  onSendReaction,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const browserIframeRef = useRef<HTMLIFrameElement | null>(null);
  const ytContainerRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const isRemoteLockRef = useRef(false);
  const loadedYtIdRef = useRef<string | null>(null);

  const [localTime, setLocalTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [independentVolume, setIndependentVolume] = useState(false);
  const [localVol, setLocalVol] = useState(85);
  const [localMuted, setLocalMuted] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);
  const [addressInput, setAddressInput] = useState(media.url || 'https://www.google.com');
  const [remoteClickRipple, setRemoteClickRipple] = useState<{
    id: number;
    xPercent: number;
    yPercent: number;
  } | null>(null);
  const [resyncPulse, setResyncPulse] = useState(false);

  const isHost = hostId === mySocketId;
  const canControl = controlMode === 'shared' || isHost;
  const uaMode: UserAgentMode = media.browser?.userAgentMode || 'desktop';
  const effectiveVol = independentVolume ? localVol : media.volume;
  const effectiveMuted = independentVolume ? localMuted : media.muted;

  useEffect(() => {
    if (media.sourceType === 'web') {
      setAddressInput(media.browser?.url || media.url || 'https://www.google.com');
    }
  }, [media.browser?.url, media.sourceType, media.url]);

  const getServerExpectedTime = useCallback(() => {
    if (!media.isPlaying) return media.currentTime;
    return media.currentTime + Math.max(0, (Date.now() - media.updatedAt) / 1000);
  }, [media.currentTime, media.isPlaying, media.updatedAt]);

  // Apply volume to active player
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.volume = Math.min(1, Math.max(0, effectiveVol / 100));
      videoRef.current.muted = effectiveMuted;
    }
    if (screenVideoRef.current) {
      const isBroadcaster = media.screenShareHostId === mySocketId;
      screenVideoRef.current.volume = Math.min(1, Math.max(0, effectiveVol / 100));
      screenVideoRef.current.muted = isBroadcaster ? true : effectiveMuted;
    }
    if (ytPlayerRef.current) {
      try {
        ytPlayerRef.current.setVolume(effectiveVol);
        if (effectiveMuted) ytPlayerRef.current.mute();
        else ytPlayerRef.current.unMute();
      } catch {
        // player may still be mounting
      }
    }
  }, [effectiveVol, effectiveMuted, media.screenShareHostId, mySocketId]);

  // Bind WebRTC Screen Broadcast MediaStream
  useEffect(() => {
    const el = screenVideoRef.current;
    if (!el || media.sourceType !== 'screenshare') return;
    const stream =
      media.screenShareHostId === mySocketId ? localScreenStream : remoteScreenStream;
    if (el.srcObject !== stream) {
      el.srcObject = stream || null;
    }
  }, [localScreenStream, media.screenShareHostId, media.sourceType, mySocketId, remoteScreenStream]);

  // Direct HTML5 <video> sync
  useEffect(() => {
    if (media.sourceType !== 'direct') return;
    const el = videoRef.current;
    if (!el) return;

    isRemoteLockRef.current = true;
    const expected = getServerExpectedTime();
    if (Math.abs(el.currentTime - expected) > 1.6) {
      el.currentTime = expected;
    }

    if (media.isPlaying) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }

    const t = setTimeout(() => {
      isRemoteLockRef.current = false;
    }, 350);
    return () => clearTimeout(t);
  }, [getServerExpectedTime, media.isPlaying, media.sourceType, media.url, media.updatedAt]);

  // Poll direct video progress
  useEffect(() => {
    if (media.sourceType !== 'direct') return;
    const interval = setInterval(() => {
      const el = videoRef.current;
      if (!el) return;
      setLocalTime(el.currentTime || 0);
      setDuration(Number.isFinite(el.duration) ? el.duration : 0);
    }, 250);
    return () => clearInterval(interval);
  }, [media.sourceType]);

  // YouTube IFrame Player initialization & sync
  useEffect(() => {
    if (media.sourceType !== 'youtube' || !media.videoId) {
      if (ytPlayerRef.current) {
        ytPlayerRef.current.destroy();
        ytPlayerRef.current = null;
        loadedYtIdRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const targetVideoId = media.videoId;

    loadYouTubeIframeApi().then(() => {
      if (cancelled || !ytContainerRef.current || !window.YT?.Player) return;

      if (ytPlayerRef.current && loadedYtIdRef.current === targetVideoId) {
        return;
      }

      if (ytPlayerRef.current) {
        isRemoteLockRef.current = true;
        loadedYtIdRef.current = targetVideoId;
        ytPlayerRef.current.loadVideoById(targetVideoId, getServerExpectedTime());
        setTimeout(() => {
          isRemoteLockRef.current = false;
        }, 500);
        return;
      }

      ytContainerRef.current.innerHTML = '';
      const playerHost = document.createElement('div');
      playerHost.className = 'w-full h-full';
      ytContainerRef.current.appendChild(playerHost);

      loadedYtIdRef.current = targetVideoId;
      ytPlayerRef.current = new window.YT.Player(playerHost, {
        videoId: targetVideoId,
        playerVars: {
          autoplay: media.isPlaying ? 1 : 0,
          controls: 0,
          modestbranding: 1,
          rel: 0,
          playsinline: 1,
          enablejsapi: 1,
        },
        events: {
          onReady: (e) => {
            if (cancelled) return;
            isRemoteLockRef.current = true;
            const startAt = getServerExpectedTime();
            if (startAt > 1) e.target.seekTo(startAt, true);
            e.target.setVolume(effectiveVol);
            if (effectiveMuted) e.target.mute();
            else e.target.unMute();
            if (media.isPlaying) e.target.playVideo();
            else e.target.pauseVideo();
            setTimeout(() => {
              isRemoteLockRef.current = false;
            }, 600);
          },
          onStateChange: (e) => {
            if (isRemoteLockRef.current || !canControl) return;
            const YTState = window.YT?.PlayerState;
            if (!YTState) return;
            const cur = e.target.getCurrentTime?.() || 0;
            if (e.data === YTState.PLAYING) {
              onSyncPlayback(true, cur);
            } else if (e.data === YTState.PAUSED) {
              onSyncPlayback(false, cur);
            }
          },
        },
      });
    });

    return () => {
      cancelled = true;
    };
  }, [
    canControl,
    effectiveMuted,
    effectiveVol,
    getServerExpectedTime,
    media.isPlaying,
    media.sourceType,
    media.videoId,
    onSyncPlayback,
  ]);

  // Apply incoming YouTube playback / seek changes
  useEffect(() => {
    if (media.sourceType !== 'youtube' || !ytPlayerRef.current) return;
    const player = ytPlayerRef.current;

    isRemoteLockRef.current = true;
    try {
      const expected = getServerExpectedTime();
      const cur = player.getCurrentTime?.() || 0;
      if (Math.abs(cur - expected) > 2.0) {
        player.seekTo(expected, true);
      }
      if (media.isPlaying) player.playVideo();
      else player.pauseVideo();
    } catch {
      // ignore if player not ready yet
    }

    const t = setTimeout(() => {
      isRemoteLockRef.current = false;
    }, 500);
    return () => clearTimeout(t);
  }, [getServerExpectedTime, media.isPlaying, media.sourceType, media.updatedAt]);

  // Poll YouTube progress
  useEffect(() => {
    if (media.sourceType !== 'youtube') return;
    const interval = setInterval(() => {
      const player = ytPlayerRef.current;
      if (!player) return;
      try {
        setLocalTime(player.getCurrentTime?.() || 0);
        setDuration(player.getDuration?.() || 0);
      } catch {
        // ignore
      }
    }, 300);
    return () => clearInterval(interval);
  }, [media.sourceType]);

  // Bidirectional Shared Browser Bridge Listener (from proxied iframe)
  useEffect(() => {
    if (media.sourceType !== 'web') return;

    const onWindowMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || data.source !== 'tmovies-browser') return;

      if (data.type === 'popup_blocked') {
        onReportPopupBlocked();
        return;
      }

      if (!canControl) return;

      const payload = data.payload || {};
      if (data.type === 'navigate' && typeof payload.url === 'string') {
        const parsed = parseMediaUrl(payload.url, payload.title);
        if (parsed.sourceType === 'youtube' || parsed.sourceType === 'direct') {
          onChangeMedia(parsed);
        } else {
          onNavigateBrowser(parsed.url, parsed.title, uaMode);
        }
      } else if (data.type === 'scroll') {
        onSyncBrowserScroll(
          Number(payload.scrollX || 0),
          Number(payload.scrollY || 0),
          Number(payload.scrollPercentY || 0)
        );
      } else if (data.type === 'click') {
        onSyncBrowserClick(
          String(payload.selector || ''),
          Number(payload.xPercent || 0),
          Number(payload.yPercent || 0),
          payload.label
        );
      } else if (data.type === 'video_playback') {
        onSyncPlayback(
          Boolean(payload.isPlaying),
          Number(payload.currentTime || 0),
          Number(payload.playbackRate || 1)
        );
      } else if (data.type === 'video_seek') {
        onSyncSeek(Number(payload.currentTime || 0));
      }
    };

    window.addEventListener('message', onWindowMessage);
    return () => window.removeEventListener('message', onWindowMessage);
  }, [
    canControl,
    media.sourceType,
    onChangeMedia,
    onNavigateBrowser,
    onReportPopupBlocked,
    onSyncBrowserClick,
    onSyncBrowserScroll,
    onSyncPlayback,
    onSyncSeek,
    uaMode,
  ]);

  // Apply incoming Scroll from peer to proxied browser iframe
  useEffect(() => {
    if (media.sourceType !== 'web' || !latestBrowserScroll) return;
    browserIframeRef.current?.contentWindow?.postMessage(
      { source: 'tmovies-parent', type: 'apply_scroll', payload: latestBrowserScroll },
      '*'
    );
  }, [latestBrowserScroll, media.sourceType]);

  // Apply incoming Click from peer to proxied browser iframe + render subtle click ripple
  useEffect(() => {
    if (media.sourceType !== 'web' || !latestBrowserClick) return;
    browserIframeRef.current?.contentWindow?.postMessage(
      { source: 'tmovies-parent', type: 'apply_click', payload: latestBrowserClick },
      '*'
    );
    const id = latestBrowserClick.updatedAt;
    setRemoteClickRipple({
      id,
      xPercent: latestBrowserClick.xPercent,
      yPercent: latestBrowserClick.yPercent,
    });
    const t = setTimeout(() => setRemoteClickRipple(null), 650);
    return () => clearTimeout(t);
  }, [latestBrowserClick, media.sourceType]);

  // Apply incoming HTML5 <video> sync inside Web Browser mode
  useEffect(() => {
    if (media.sourceType !== 'web') return;
    browserIframeRef.current?.contentWindow?.postMessage(
      {
        source: 'tmovies-parent',
        type: 'apply_video',
        payload: {
          isPlaying: media.isPlaying,
          currentTime: getServerExpectedTime(),
          playbackRate: media.playbackRate,
        },
      },
      '*'
    );
  }, [getServerExpectedTime, media.isPlaying, media.playbackRate, media.sourceType, media.updatedAt]);

  // Execute incoming Remote Commands from friends (for WebRTC Screen Broadcast / Host Player)
  useEffect(() => {
    if (!latestRemoteCommand) return;
    const cmd = latestRemoteCommand;

    if (media.sourceType === 'direct' && videoRef.current) {
      const el = videoRef.current;
      if (cmd.action === 'play' || (cmd.action === 'toggle_play' && el.paused)) {
        el.play().catch(() => {});
        onSyncPlayback(true, el.currentTime || 0);
      } else if (cmd.action === 'pause' || (cmd.action === 'toggle_play' && !el.paused)) {
        el.pause();
        onSyncPlayback(false, el.currentTime || 0);
      } else if (cmd.action === 'seek_delta') {
        const next = Math.max(0, (el.currentTime || 0) + (cmd.value || 0));
        el.currentTime = next;
        onSyncSeek(next);
      } else if (cmd.action === 'seek_to') {
        const next = Math.max(0, cmd.value || 0);
        el.currentTime = next;
        onSyncSeek(next);
      }
    } else if (media.sourceType === 'youtube' && ytPlayerRef.current) {
      const yt = ytPlayerRef.current;
      const cur = yt.getCurrentTime?.() || 0;
      if (cmd.action === 'play') {
        yt.playVideo();
        onSyncPlayback(true, cur);
      } else if (cmd.action === 'pause') {
        yt.pauseVideo();
        onSyncPlayback(false, cur);
      } else if (cmd.action === 'toggle_play') {
        if (media.isPlaying) {
          yt.pauseVideo();
          onSyncPlayback(false, cur);
        } else {
          yt.playVideo();
          onSyncPlayback(true, cur);
        }
      } else if (cmd.action === 'seek_delta') {
        const next = Math.max(0, cur + (cmd.value || 0));
        yt.seekTo(next, true);
        onSyncSeek(next);
      }
    } else if (media.sourceType === 'web' && browserIframeRef.current) {
      browserIframeRef.current.contentWindow?.postMessage(
        { source: 'tmovies-parent', type: 'exec_command', payload: cmd },
        '*'
      );
    }
  }, [latestRemoteCommand, media.isPlaying, media.sourceType, onSyncPlayback, onSyncSeek]);

  // Unified Control Handlers
  const getCurrentActiveTime = () => {
    if (media.sourceType === 'direct' && videoRef.current) {
      return videoRef.current.currentTime || 0;
    }
    if (media.sourceType === 'youtube' && ytPlayerRef.current) {
      return ytPlayerRef.current.getCurrentTime?.() || 0;
    }
    return localTime;
  };

  const handleTogglePlay = () => {
    if (!canControl) return;
    if (media.sourceType === 'screenshare') {
      onSendRemoteCommand('toggle_play');
      return;
    }
    if (media.sourceType === 'web') {
      const nextPlaying = !media.isPlaying;
      browserIframeRef.current?.contentWindow?.postMessage(
        {
          source: 'tmovies-parent',
          type: 'exec_command',
          payload: { action: nextPlaying ? 'play' : 'pause' },
        },
        '*'
      );
      onSyncPlayback(nextPlaying, media.currentTime);
      return;
    }

    const nextPlaying = !media.isPlaying;
    const nowTime = getCurrentActiveTime();

    if (media.sourceType === 'direct' && videoRef.current) {
      if (nextPlaying) videoRef.current.play().catch(() => {});
      else videoRef.current.pause();
    } else if (media.sourceType === 'youtube' && ytPlayerRef.current) {
      if (nextPlaying) ytPlayerRef.current.playVideo();
      else ytPlayerRef.current.pauseVideo();
    }

    onSyncPlayback(nextPlaying, nowTime);
  };

  const handleSeekDelta = (deltaSec: number) => {
    if (!canControl) return;
    if (media.sourceType === 'screenshare') {
      onSendRemoteCommand('seek_delta', deltaSec);
      return;
    }
    if (media.sourceType === 'web') {
      browserIframeRef.current?.contentWindow?.postMessage(
        {
          source: 'tmovies-parent',
          type: 'exec_command',
          payload: { action: 'seek_delta', value: deltaSec },
        },
        '*'
      );
      onSyncSeek(Math.max(0, media.currentTime + deltaSec));
      return;
    }
    handleSeekTo(localTime + deltaSec);
  };

  const handleSeekTo = (targetSec: number) => {
    if (!canControl) return;
    const clamped = Math.max(0, duration > 0 ? Math.min(duration, targetSec) : targetSec);
    setLocalTime(clamped);

    if (media.sourceType === 'direct' && videoRef.current) {
      videoRef.current.currentTime = clamped;
    } else if (media.sourceType === 'youtube' && ytPlayerRef.current) {
      ytPlayerRef.current.seekTo(clamped, true);
    }

    onSyncSeek(clamped);
  };

  const handleAddressSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canControl) return;
    const raw = addressInput.trim();
    if (!raw) return;

    if (looksLikeUrl(raw)) {
      const parsed = parseMediaUrl(raw);
      if (parsed.sourceType === 'youtube' || parsed.sourceType === 'direct') {
        onChangeMedia(parsed);
      } else {
        onNavigateBrowser(parsed.url, parsed.title, uaMode);
      }
      return;
    }

    // Default non-URL input to synced Google Search
    const googleSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(raw)}`;
    onNavigateBrowser(googleSearchUrl, `Google: ${raw}`, uaMode);
  };

  const handleForceResyncClick = () => {
    setResyncPulse(true);
    setTimeout(() => setResyncPulse(false), 750);
    onForceResync();
    if (media.sourceType === 'web') {
      setIframeKey((k) => k + 1);
    }
  };

  const handleVolumeChange = (nextVal: number) => {
    if (independentVolume) {
      setLocalVol(nextVal);
      if (nextVal > 0 && localMuted) setLocalMuted(false);
    } else {
      onSyncVolume(nextVal, nextVal === 0);
    }
  };

  const handleToggleMute = () => {
    if (independentVolume) {
      setLocalMuted(!localMuted);
    } else {
      onSyncVolume(media.volume, !media.muted);
    }
  };

  const latestChatMessages = messages
    .filter((m) => m.kind === 'chat')
    .slice(-2);

  const isTimelineControllable =
    media.sourceType === 'youtube' || media.sourceType === 'direct';

  const canGoBack = (media.browser?.historyIndex ?? 0) > 0;
  const canGoForward =
    (media.browser?.historyIndex ?? 0) < (media.browser?.historyLength ?? 1) - 1;
  const blockedPopups = media.browser?.blockedPopups ?? 0;

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 bg-black flex flex-row overflow-hidden'
          : 'flex flex-col bg-[#070709] w-full'
      }
    >
      {/* Primary Stage Area */}
      <div className="relative flex-1 flex flex-col min-w-0 bg-black">
        {/* Live Shared Google Browser Top Toolbar */}
        {media.sourceType === 'web' && (
          <div className="px-2.5 sm:px-3 py-2 bg-[#111118] border-b border-white/[0.08] flex items-center gap-1.5 sm:gap-2 shrink-0">
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                disabled={!canControl || !canGoBack}
                onClick={onBrowserBack}
                aria-label="Browser Back"
                className="min-h-[36px] min-w-[36px] rounded-lg bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-35 text-zinc-200 flex items-center justify-center cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!canControl || !canGoForward}
                onClick={onBrowserForward}
                aria-label="Browser Forward"
                className="min-h-[36px] min-w-[36px] rounded-lg bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-35 text-zinc-200 flex items-center justify-center cursor-pointer"
              >
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setIframeKey((k) => k + 1)}
                aria-label="Refresh page"
                className="min-h-[36px] min-w-[36px] rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 flex items-center justify-center cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>

            <form onSubmit={handleAddressSubmit} className="flex-1 min-w-0 flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <Globe className="w-3.5 h-3.5 text-emerald-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={addressInput}
                  disabled={!canControl}
                  onChange={(e) => setAddressInput(e.target.value)}
                  placeholder="Search Google or enter URL..."
                  className="w-full min-h-[36px] pl-8 pr-3 rounded-lg bg-[#07070B] border border-white/[0.1] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#E11D48] disabled:opacity-60"
                />
              </div>
              <button
                type="submit"
                disabled={!canControl}
                className="min-h-[36px] px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] disabled:opacity-40 text-[11px] font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                Go
              </button>
            </form>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                disabled={!canControl}
                onClick={() => onToggleBrowserUA(uaMode === 'desktop' ? 'mobile' : 'desktop')}
                title={
                  uaMode === 'desktop'
                    ? 'Desktop Browser Mode active (tap for Mobile UA)'
                    : 'Mobile Browser Mode active (tap for Desktop UA)'
                }
                className="min-h-[36px] px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-40 text-[11px] font-medium text-zinc-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {uaMode === 'desktop' ? (
                  <Monitor className="w-3.5 h-3.5 text-cyan-400" />
                ) : (
                  <Smartphone className="w-3.5 h-3.5 text-amber-400" />
                )}
                <span className="hidden md:inline">
                  {uaMode === 'desktop' ? 'Desktop' : 'Mobile'}
                </span>
              </button>

              {blockedPopups > 0 && (
                <span
                  title={`${blockedPopups} pop-up/ad redirect(s) blocked`}
                  className="hidden sm:inline-flex items-center gap-1 min-h-[36px] px-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-[10px] font-mono text-emerald-300 whitespace-nowrap"
                >
                  <ShieldCheck className="w-3 h-3" />
                  <span>{blockedPopups}</span>
                </span>
              )}

              <button
                type="button"
                onClick={() => void onStartScreenShare()}
                title="Live Broadcast Screen fallback (100% pixel-identical WebRTC)"
                className="min-h-[36px] px-2.5 rounded-lg bg-[#E11D48] hover:bg-[#BE123C] text-white text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <MonitorUp className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Live Broadcast</span>
              </button>
            </div>
          </div>
        )}

        {/* Video / Browser Viewport */}
        <div
          className={`relative w-full bg-black overflow-hidden ${
            isFullscreen ? 'flex-1 h-full' : 'aspect-video'
          }`}
        >
          {media.sourceType === 'youtube' && (
            <div ref={ytContainerRef} className="w-full h-full" />
          )}

          {media.sourceType === 'direct' && (
            <video
              ref={videoRef}
              key={media.url}
              src={media.url}
              playsInline
              preload="metadata"
              onClick={handleTogglePlay}
              className="w-full h-full object-contain cursor-pointer"
            />
          )}

          {media.sourceType === 'web' && (
            <div className="w-full h-full relative bg-[#101014]">
              <iframe
                ref={browserIframeRef}
                key={`${media.url}_${uaMode}_${iframeKey}`}
                src={`/api/browser/proxy?url=${encodeURIComponent(media.url)}&ua=${uaMode}`}
                title={media.title}
                allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                allowFullScreen
                className="w-full h-full border-0 bg-[#101014]"
              />
              {remoteClickRipple && (
                <span
                  key={remoteClickRipple.id}
                  style={{
                    left: `${remoteClickRipple.xPercent * 100}%`,
                    top: `${remoteClickRipple.yPercent * 100}%`,
                  }}
                  className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full border-2 border-[#FB7185] bg-[#E11D48]/25 animate-ping z-20"
                />
              )}
            </div>
          )}

          {media.sourceType === 'screenshare' && (
            <div className="w-full h-full relative bg-black flex items-center justify-center">
              {(media.screenShareHostId === mySocketId ? localScreenStream : remoteScreenStream) ? (
                <video
                  ref={screenVideoRef}
                  autoPlay
                  playsInline
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="text-center px-6 space-y-2">
                  <MonitorUp className="w-8 h-8 text-zinc-500 mx-auto" />
                  <p className="text-sm text-zinc-300">
                    Connecting to {media.screenShareHostName || 'host'}&apos;s live broadcast...
                  </p>
                </div>
              )}

              {media.screenShareHostId === mySocketId && (
                <button
                  type="button"
                  onClick={onStopScreenShare}
                  className="absolute top-3 right-3 px-3.5 py-2 rounded-xl bg-rose-600/90 hover:bg-rose-600 text-white text-xs font-semibold flex items-center gap-1.5 backdrop-blur-md cursor-pointer"
                >
                  <MonitorOff className="w-3.5 h-3.5" />
                  <span>Stop Broadcast</span>
                </button>
              )}
            </div>
          )}

          {/* Sync Actor Notification Toast */}
          {syncNotice && (
            <div className="pointer-events-none absolute top-3 left-3 z-20 px-3 py-1.5 rounded-lg bg-black/75 backdrop-blur-md border border-white/10 text-xs text-zinc-100">
              {syncNotice}
            </div>
          )}

          {/* Floating Emoji Reactions Layer */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden z-20">
            {reactions.map((r) => (
              <div
                key={r.id}
                className="absolute bottom-6 flex flex-col items-center animate-float-reaction"
                style={{ left: `${r.xPercent}%` }}
              >
                <span className="text-3xl drop-shadow-md">{r.emoji}</span>
                <span className="text-[10px] text-white/80 bg-black/50 px-1.5 rounded mt-0.5">
                  {r.senderName}
                </span>
              </div>
            ))}
          </div>

          {/* Landscape / Fullscreen Floating Chat Toast Preview & Quick Reactions */}
          {isFullscreen && !drawerOpen && (
            <div className="pointer-events-none absolute bottom-20 left-4 right-4 z-20 flex items-end justify-between gap-4">
              <div className="space-y-1.5 max-w-xs">
                {latestChatMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className="px-3 py-1.5 rounded-xl bg-black/60 backdrop-blur-md border border-white/10 text-xs text-white"
                  >
                    <span className="font-semibold text-zinc-300 mr-1.5">
                      {msg.senderName}:
                    </span>
                    <span>{msg.text}</span>
                  </div>
                ))}
              </div>

              <div className="pointer-events-auto flex items-center gap-1 p-1 rounded-2xl bg-black/60 backdrop-blur-md border border-white/10">
                {LANDSCAPE_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => onSendReaction(emoji)}
                    className="min-h-[38px] min-w-[38px] rounded-xl hover:bg-white/15 text-base flex items-center justify-center cursor-pointer"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Shared Theater HUD & Synchronized Control Bar */}
        <div className="bg-[#0D0D13] border-t border-b border-white/[0.07] px-3 sm:px-4 py-2 space-y-2">
          {/* Scrubber Timeline */}
          {isTimelineControllable && (
            <div className="flex items-center gap-3">
              <span className="font-mono text-[11px] text-zinc-400 tabular-nums w-11 shrink-0">
                {formatTimecode(localTime)}
              </span>
              <input
                type="range"
                min={0}
                max={duration > 0 ? duration : Math.max(localTime + 60, 100)}
                step={0.5}
                value={localTime}
                disabled={!canControl}
                aria-label="Seek video timeline"
                onChange={(e) => handleSeekTo(Number(e.target.value))}
                className="w-full h-1.5 accent-[#E11D48] bg-white/15 rounded-full cursor-pointer disabled:opacity-50"
              />
              <span className="font-mono text-[11px] text-zinc-400 tabular-nums w-11 text-right shrink-0">
                {duration > 0 ? formatTimecode(duration) : '--:--'}
              </span>
            </div>
          )}

          {/* Shared HUD Action Row */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              {/* Glowing LIVE SYNCED Indicator */}
              <div
                className={`min-h-[38px] px-2.5 rounded-xl border text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  resyncPulse
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    resyncPulse
                      ? 'bg-amber-400 animate-ping'
                      : 'bg-emerald-400 shadow-[0_0_8px_#34d399]'
                  }`}
                />
                <span>{resyncPulse ? 'SYNCING' : 'LIVE SYNCED'}</span>
                <span className="font-mono text-[10px] text-emerald-200/80 tabular-nums">
                  {latencyMs}ms
                </span>
              </div>

              {/* Shared Play / Pause / -10s / +10s (Works across Video, YouTube, Shared Browser & WebRTC Broadcast) */}
              <button
                type="button"
                disabled={!canControl}
                onClick={handleTogglePlay}
                aria-label={media.isPlaying ? 'Pause for everyone' : 'Play for everyone'}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-40 text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                {media.isPlaying ? (
                  <Pause className="w-4 h-4 fill-current" />
                ) : (
                  <Play className="w-4 h-4 fill-current" />
                )}
              </button>

              <button
                type="button"
                disabled={!canControl}
                onClick={() => handleSeekDelta(-10)}
                aria-label="Rewind 10 seconds"
                className="min-h-[40px] min-w-[40px] rounded-xl bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-40 text-zinc-200 flex items-center justify-center transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>

              <button
                type="button"
                disabled={!canControl}
                onClick={() => handleSeekDelta(10)}
                aria-label="Forward 10 seconds"
                className="min-h-[40px] min-w-[40px] rounded-xl bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-40 text-zinc-200 flex items-center justify-center transition-colors cursor-pointer"
              >
                <RotateCw className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={handleForceResyncClick}
                title="Force Re-Sync screen, URL, scroll & playback with host"
                className="min-h-[40px] px-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-zinc-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${resyncPulse ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Force Re-Sync</span>
              </button>

              <button
                type="button"
                disabled={!canControl}
                onClick={onOpenSources}
                className="min-h-[40px] px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-40 text-xs font-medium text-white flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#FB7185]" />
                <span>Sources</span>
              </button>
            </div>

            {/* Control Mode + Volume + Fullscreen */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {/* Shared Control vs Host Only Toggle */}
              <button
                type="button"
                disabled={!isHost}
                onClick={() => onSetControlMode(controlMode === 'shared' ? 'host' : 'shared')}
                title={
                  isHost
                    ? 'Toggle between Shared Control (both friends) and Host-Only Control'
                    : controlMode === 'shared'
                    ? 'Shared Control active — both users can control'
                    : 'Host-Only Control active — only the host can control'
                }
                className={`min-h-[38px] px-2.5 rounded-xl border text-[11px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  isHost ? 'cursor-pointer' : 'cursor-default opacity-85'
                } ${
                  controlMode === 'shared'
                    ? 'bg-cyan-500/10 border-cyan-500/30 text-cyan-300'
                    : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                }`}
              >
                {controlMode === 'shared' ? (
                  <>
                    <Users className="w-3.5 h-3.5" />
                    <span>Shared Control</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-3.5 h-3.5" />
                    <span>Host Only</span>
                  </>
                )}
              </button>

              <div className="flex items-center gap-1 bg-[#15151E] border border-white/[0.06] rounded-xl px-1.5 py-0.5">
                <button
                  type="button"
                  onClick={handleToggleMute}
                  aria-label={effectiveMuted ? 'Unmute audio' : 'Mute audio'}
                  className="min-h-[34px] min-w-[34px] rounded-lg hover:bg-white/[0.08] text-zinc-200 flex items-center justify-center cursor-pointer"
                >
                  {effectiveMuted || effectiveVol === 0 ? (
                    <VolumeX className="w-4 h-4 text-zinc-400" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>

                <input
                  type="range"
                  min={0}
                  max={100}
                  value={effectiveMuted ? 0 : effectiveVol}
                  aria-label="Volume level"
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                  className="w-14 sm:w-16 h-1 accent-[#E11D48] bg-white/15 rounded-full cursor-pointer"
                />

                <button
                  type="button"
                  onClick={() => {
                    if (!independentVolume) {
                      setLocalVol(media.volume);
                      setLocalMuted(media.muted);
                    }
                    setIndependentVolume((v) => !v);
                  }}
                  className={`min-h-[32px] px-2 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    independentVolume
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                      : 'bg-white/[0.06] text-zinc-300 hover:text-white'
                  }`}
                >
                  {independentVolume ? 'Local Vol' : 'Synced Vol'}
                </button>
              </div>

              {isFullscreen && (
                <button
                  type="button"
                  onClick={() => setDrawerOpen((o) => !o)}
                  aria-label={drawerOpen ? 'Close chat drawer' : 'Open chat drawer'}
                  className={`min-h-[40px] px-3 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    drawerOpen
                      ? 'bg-[#E11D48] text-white'
                      : 'bg-white/[0.08] hover:bg-white/[0.14] text-white'
                  }`}
                >
                  <MessageSquare className="w-4 h-4" />
                  <span className="hidden sm:inline">Chat</span>
                </button>
              )}

              <button
                type="button"
                onClick={onToggleFullscreen}
                aria-label={isFullscreen ? 'Exit theater fullscreen' : 'Enter theater fullscreen'}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                {isFullscreen ? (
                  <Minimize2 className="w-4 h-4" />
                ) : (
                  <Maximize2 className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Collapsible Translucent Side Drawer in Landscape / Fullscreen */}
      {isFullscreen && drawerOpen && (
        <aside className="w-80 max-w-[85vw] h-full border-l border-white/[0.1] shrink-0 z-30">
          <LiveChatPanel
            participants={participants}
            messages={messages}
            mySocketId={mySocketId}
            onSendMessage={onSendMessage}
            onSendReaction={onSendReaction}
            translucent
          />
        </aside>
      )}
    </div>
  );
};
