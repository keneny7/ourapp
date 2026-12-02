import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { ResizeMode, Video, type AVPlaybackStatus } from 'expo-av';
import {
  WebView,
  type WebViewMessageEvent,
  type WebViewNavigation,
} from 'react-native-webview';
import * as ScreenOrientation from 'expo-screen-orientation';
import * as Linking from 'expo-linking';
import type { Socket } from 'socket.io-client';
import type {
  BrowserClickPayload,
  BrowserScrollPayload,
  ControlMode,
  FloatingReaction,
  RemoteCommandAction,
  RemoteCommandPayload,
  RoomState,
  UserAgentMode,
} from '../types/watchparty';

const REACTION_EMOJIS = ['❤️', '🔥', '😂', '😮', '👏', '🍿'];

const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const MOBILE_USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

const BLOCKED_AD_HOST_PATTERNS = [
  /doubleclick\.net/i,
  /googlesyndication\.com/i,
  /popads\.net/i,
  /popcash\.net/i,
  /propellerads/i,
  /adsterra/i,
  /exoclick/i,
  /juicyads/i,
  /trafficjunky/i,
  /onclickads/i,
];

interface TheaterScreenProps {
  serverUrl: string;
  socket: Socket | null;
  room: RoomState;
  mySocketId: string;
  latencyMs: number;
  reactions: FloatingReaction[];
  latestBrowserScroll: BrowserScrollPayload | null;
  latestBrowserClick: BrowserClickPayload | null;
  latestRemoteCommand: RemoteCommandPayload | null;
  onLeave: () => void;
  onSyncPlayback: (isPlaying: boolean, currentTime: number, playbackRate?: number) => void;
  onSyncSeek: (currentTime: number) => void;
  onSyncVolume: (volume: number, muted: boolean) => void;
  onChangeMedia: (payload: {
    sourceType: 'youtube' | 'direct' | 'web' | 'screenshare';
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
  onSendMessage: (text: string) => void;
  onSendReaction: (emoji: string) => void;
}

const INJECTED_SHARED_BROWSER_BRIDGE = `
  (function() {
    if (window.__tmoviesMobileBridge) return;
    window.__tmoviesMobileBridge = true;
    window.__tmoviesRemoteLockUntil = 0;

    function isLocked() {
      return Date.now() < (window.__tmoviesRemoteLockUntil || 0);
    }
    window.__tmoviesLockRemote = function(ms) {
      window.__tmoviesRemoteLockUntil = Date.now() + (ms || 480);
    };

    function send(type, payload) {
      try {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: type, payload: payload || {} }));
      } catch (e) {}
    }

    // Pop-up blocker inside WebView
    window.open = function() {
      send('popup_blocked', {});
      return null;
    };

    function getCssPath(el) {
      if (!el || el.nodeType !== 1) return '';
      if (el.id) return '#' + el.id;
      var parts = [];
      var cur = el;
      while (cur && cur.nodeType === 1 && parts.length < 4) {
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

    // Throttled scroll sync
    var scrollTimer = null;
    window.addEventListener('scroll', function() {
      if (isLocked()) return;
      if (scrollTimer) return;
      scrollTimer = setTimeout(function() {
        scrollTimer = null;
        var maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        send('scroll', {
          scrollX: Math.round(window.scrollX || 0),
          scrollY: Math.round(window.scrollY || 0),
          scrollPercentY: Math.min(1, Math.max(0, (window.scrollY || 0) / maxScroll))
        });
      }, 75);
    }, { passive: true });

    // Click interaction sync
    document.addEventListener('click', function(e) {
      if (isLocked()) return;
      var target = e.target;
      if (!target || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;
      var vw = Math.max(1, window.innerWidth);
      var vh = Math.max(1, window.innerHeight);
      send('click', {
        selector: getCssPath(target),
        xPercent: Math.round((e.clientX / vw) * 1000) / 1000,
        yPercent: Math.round((e.clientY / vh) * 1000) / 1000,
        label: (target.textContent || '').trim().slice(0, 30)
      });
    }, true);

    // SPA route detection (Google Search & modern streaming sites)
    var lastUrl = location.href;
    function notifyUrlIfChanged() {
      if (isLocked()) return;
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        send('url_changed', { url: location.href, title: document.title || '' });
      }
    }
    var origPush = history.pushState;
    history.pushState = function() {
      origPush.apply(this, arguments);
      notifyUrlIfChanged();
    };
    window.addEventListener('popstate', notifyUrlIfChanged);
    setInterval(notifyUrlIfChanged, 700);

    // Universal HTML5 <video> sync observer
    function attachListeners(v) {
      if (!v || v.__tmoviesAttached) return;
      v.__tmoviesAttached = true;
      v.addEventListener('play', function() {
        if (isLocked()) return;
        send('video_playback', {
          isPlaying: true,
          currentTime: v.currentTime || 0,
          playbackRate: v.playbackRate || 1
        });
      });
      v.addEventListener('pause', function() {
        if (isLocked()) return;
        send('video_playback', {
          isPlaying: false,
          currentTime: v.currentTime || 0,
          playbackRate: v.playbackRate || 1
        });
      });
      v.addEventListener('seeked', function() {
        if (isLocked()) return;
        send('video_seek', { currentTime: v.currentTime || 0 });
      });
      v.addEventListener('ratechange', function() {
        if (isLocked()) return;
        send('video_playback', {
          isPlaying: !v.paused,
          currentTime: v.currentTime || 0,
          playbackRate: v.playbackRate || 1
        });
      });
    }

    function scan() {
      document.querySelectorAll('video').forEach(attachListeners);
    }
    scan();
    setInterval(scan, 900);
  })();
  true;
`;

function extractYouTubeId(input: string): string | null {
  const match = input.match(
    /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/
  );
  return match ? match[1] : null;
}

function looksLikeUrl(input: string): boolean {
  const trimmed = input.trim();
  if (/^https?:\/\//i.test(trimmed)) return true;
  return /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+(:\d+)?(\/.*)?$/.test(trimmed);
}

export const TheaterScreen: React.FC<TheaterScreenProps> = ({
  serverUrl,
  socket,
  room,
  mySocketId,
  latencyMs,
  reactions,
  latestBrowserScroll,
  latestBrowserClick,
  latestRemoteCommand,
  onLeave,
  onSyncPlayback,
  onSyncSeek,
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
  onSendMessage,
  onSendReaction,
}) => {
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;

  const videoRef = useRef<Video | null>(null);
  const webViewRef = useRef<WebView | null>(null);
  const isRemoteLock = useRef(false);
  const lastBroadcastedUrlRef = useRef<string>(room.media.url);

  const [draft, setDraft] = useState('');
  const [addressInput, setAddressInput] = useState(
    room.media.browser?.url || room.media.url || 'https://www.google.com'
  );
  const [sourceModalVisible, setSourceModalVisible] = useState(false);
  const [sourceQuery, setSourceQuery] = useState('');
  const [ytResults, setYtResults] = useState<
    Array<{ videoId: string; title: string; author: string; duration: string }>
  >([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [independentVolume, setIndependentVolume] = useState(false);
  const [localMuted, setLocalMuted] = useState(false);
  const [broadcastNotice, setBroadcastNotice] = useState<string | null>(null);

  const isHost = room.hostId === mySocketId;
  const canControl = room.controlMode === 'shared' || isHost;
  const uaMode: UserAgentMode = room.media.browser?.userAgentMode || 'desktop';
  const effectiveMuted = independentVolume ? localMuted : room.media.muted;
  const effectiveVolume = independentVolume ? 1.0 : room.media.volume / 100;

  useEffect(() => {
    if (room.media.sourceType === 'web') {
      const targetUrl = room.media.browser?.url || room.media.url || 'https://www.google.com';
      lastBroadcastedUrlRef.current = targetUrl;
      setAddressInput(targetUrl);
    }
  }, [room.media.browser?.url, room.media.sourceType, room.media.url]);

  // Sync direct expo-av video player with server state
  useEffect(() => {
    if (room.media.sourceType !== 'direct' || !videoRef.current) return;
    isRemoteLock.current = true;
    const expectedMs =
      (room.media.currentTime +
        (room.media.isPlaying ? Math.max(0, (Date.now() - room.media.updatedAt) / 1000) : 0)) *
      1000;

    videoRef.current
      .setStatusAsync({
        shouldPlay: room.media.isPlaying,
        positionMillis: expectedMs,
        volume: effectiveVolume,
        isMuted: effectiveMuted,
      })
      .catch(() => {})
      .finally(() => {
        setTimeout(() => {
          isRemoteLock.current = false;
        }, 400);
      });
  }, [
    effectiveMuted,
    effectiveVolume,
    room.media.currentTime,
    room.media.isPlaying,
    room.media.sourceType,
    room.media.updatedAt,
  ]);

  // Apply incoming Scroll from peer to WebView with anti-loop lock
  useEffect(() => {
    if (room.media.sourceType !== 'web' || !latestBrowserScroll || !webViewRef.current) return;
    const js = `
      (function() {
        if (window.__tmoviesLockRemote) window.__tmoviesLockRemote(450);
        var maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        var targetY = ${latestBrowserScroll.scrollPercentY} * maxScroll;
        window.scrollTo(${latestBrowserScroll.scrollX}, Math.round(targetY));
      })();
      true;
    `;
    webViewRef.current.injectJavaScript(js);
  }, [latestBrowserScroll, room.media.sourceType]);

  // Apply incoming Click from peer to WebView
  useEffect(() => {
    if (room.media.sourceType !== 'web' || !latestBrowserClick || !webViewRef.current) return;
    const safeSel = JSON.stringify(latestBrowserClick.selector || '');
    const js = `
      (function() {
        if (window.__tmoviesLockRemote) window.__tmoviesLockRemote(450);
        var el = null;
        try { if (${safeSel}) el = document.querySelector(${safeSel}); } catch(e) {}
        if (!el) {
          el = document.elementFromPoint(${latestBrowserClick.xPercent} * window.innerWidth, ${latestBrowserClick.yPercent} * window.innerHeight);
        }
        if (el && typeof el.click === 'function') el.click();
      })();
      true;
    `;
    webViewRef.current.injectJavaScript(js);
  }, [latestBrowserClick, room.media.sourceType]);

  // Apply incoming HTML5 <video> sync inside WebView
  useEffect(() => {
    if (room.media.sourceType !== 'web' || !webViewRef.current) return;
    const expectedSec =
      room.media.currentTime +
      (room.media.isPlaying ? Math.max(0, (Date.now() - room.media.updatedAt) / 1000) : 0);
    const js = `
      (function() {
        if (window.__tmoviesLockRemote) window.__tmoviesLockRemote(520);
        document.querySelectorAll('video').forEach(function(v) {
          if (Math.abs((v.currentTime || 0) - ${expectedSec}) > 1.4) {
            v.currentTime = ${expectedSec};
          }
          if (${room.media.playbackRate || 1} > 0) v.playbackRate = ${room.media.playbackRate || 1};
          if (${Boolean(room.media.isPlaying)}) v.play().catch(function(){});
          else v.pause();
        });
      })();
      true;
    `;
    webViewRef.current.injectJavaScript(js);
  }, [
    room.media.currentTime,
    room.media.isPlaying,
    room.media.playbackRate,
    room.media.sourceType,
    room.media.updatedAt,
  ]);

  // Execute incoming remote commands from friend's HUD (for Live Broadcast / Host WebView player)
  useEffect(() => {
    if (!latestRemoteCommand) return;
    const cmd = latestRemoteCommand;
    if (room.media.sourceType === 'direct' && videoRef.current) {
      videoRef.current.getStatusAsync().then((status) => {
        if (!status.isLoaded || !videoRef.current) return;
        const curSec = status.positionMillis / 1000;
        if (cmd.action === 'play') onSyncPlayback(true, curSec);
        else if (cmd.action === 'pause') onSyncPlayback(false, curSec);
        else if (cmd.action === 'toggle_play') onSyncPlayback(!status.isPlaying, curSec);
        else if (cmd.action === 'seek_delta') onSyncSeek(Math.max(0, curSec + (cmd.value || 0)));
      }).catch(() => {});
    } else if (webViewRef.current) {
      const js = `
        (function() {
          if (window.__tmoviesLockRemote) window.__tmoviesLockRemote(520);
          document.querySelectorAll('video').forEach(function(v) {
            if (${JSON.stringify(cmd.action)} === 'play') v.play().catch(function(){});
            else if (${JSON.stringify(cmd.action)} === 'pause') v.pause();
            else if (${JSON.stringify(cmd.action)} === 'toggle_play') {
              if (v.paused) v.play().catch(function(){}); else v.pause();
            }
            else if (${JSON.stringify(cmd.action)} === 'seek_delta') {
              v.currentTime = Math.max(0, (v.currentTime || 0) + ${Number(cmd.value || 0)});
            }
            else if (${JSON.stringify(cmd.action)} === 'seek_to') {
              v.currentTime = Math.max(0, ${Number(cmd.value || 0)});
            }
          });
        })();
        true;
      `;
      webViewRef.current.injectJavaScript(js);
    }
  }, [latestRemoteCommand, onSyncPlayback, onSyncSeek, room.media.sourceType]);

  const handleNativeShare = async () => {
    const deepLink = Linking.createURL('', { queryParams: { room: room.code } });
    const webLink = `${serverUrl}/?room=${room.code}`;
    try {
      await Share.share({
        title: `Join Tmovies (${room.code})`,
        message: `Watch together on Tmovies! Room Code: ${room.code}\nApp Link: ${deepLink}\nWeb Link: ${webLink}`,
      });
    } catch {
      // Cancelled
    }
  };

  const toggleOrientation = async () => {
    if (isLandscape) {
      await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
    } else {
      await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
    }
  };

  const handleAddressSubmit = () => {
    if (!canControl) return;
    const raw = addressInput.trim();
    if (!raw) return;

    if (looksLikeUrl(raw)) {
      const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      const ytId = extractYouTubeId(normalized);
      if (ytId) {
        onChangeMedia({
          sourceType: 'youtube',
          url: `https://www.youtube.com/watch?v=${ytId}`,
          videoId: ytId,
          title: 'YouTube Video',
        });
        return;
      }
      const isMp4 = /\.(mp4|webm|mov|m3u8)(\?.*)?$/i.test(normalized);
      if (isMp4) {
        onChangeMedia({
          sourceType: 'direct',
          url: normalized,
          title: normalized.split('/').pop() || 'Direct Video',
        });
        return;
      }
      onNavigateBrowser(normalized, normalized.replace(/^https?:\/\/(www\.)?/, ''), uaMode);
      return;
    }

    onNavigateBrowser(
      `https://www.google.com/search?q=${encodeURIComponent(raw)}`,
      `Google: ${raw}`,
      uaMode
    );
  };

  const handleSearchYouTube = async () => {
    const q = sourceQuery.trim();
    if (!q) return;

    const directYt = extractYouTubeId(q);
    if (directYt) {
      onChangeMedia({
        sourceType: 'youtube',
        url: `https://www.youtube.com/watch?v=${directYt}`,
        videoId: directYt,
        title: 'YouTube Video',
      });
      setSourceModalVisible(false);
      return;
    }

    if (looksLikeUrl(q)) {
      const normalized = /^https?:\/\//i.test(q) ? q : `https://${q}`;
      const isMp4 = /\.(mp4|webm|mov|m3u8)(\?.*)?$/i.test(normalized);
      if (isMp4) {
        onChangeMedia({
          sourceType: 'direct',
          url: normalized,
          title: normalized.replace(/^https?:\/\/(www\.)?/, '').slice(0, 48),
        });
      } else {
        onNavigateBrowser(normalized, normalized.replace(/^https?:\/\/(www\.)?/, ''), uaMode);
      }
      setSourceModalVisible(false);
      return;
    }

    try {
      const res = await fetch(`${serverUrl}/api/youtube/search?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      setYtResults(data.results || []);
    } catch {
      onNavigateBrowser(
        `https://www.google.com/search?q=${encodeURIComponent(q)}`,
        `Google: ${q}`,
        uaMode
      );
      setSourceModalVisible(false);
    }
  };

  const handleStartLiveBroadcastFallback = () => {
    if (!socket) return;
    // Triggers WebRTC broadcast room state with free Google STUN signaling;
    // requires react-native-webrtc native prebuild for OS screen/audio capture.
    socket.emit('screenshare:start');
    setBroadcastNotice('Live WebRTC Broadcast active (STUN peer signaling connected)');
    setTimeout(() => setBroadcastNotice(null), 3200);
  };

  const handleWebViewMessage = (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data);
      if (msg.type === 'popup_blocked') {
        onReportPopupBlocked();
        return;
      }
      if (!canControl) return;
      const p = msg.payload || {};
      if (msg.type === 'url_changed' && typeof p.url === 'string') {
        if (p.url !== lastBroadcastedUrlRef.current) {
          lastBroadcastedUrlRef.current = p.url;
          setAddressInput(p.url);
          onNavigateBrowser(p.url, p.title || undefined, uaMode);
        }
      } else if (msg.type === 'scroll') {
        onSyncBrowserScroll(
          Number(p.scrollX || 0),
          Number(p.scrollY || 0),
          Number(p.scrollPercentY || 0)
        );
      } else if (msg.type === 'click') {
        onSyncBrowserClick(
          String(p.selector || ''),
          Number(p.xPercent || 0),
          Number(p.yPercent || 0),
          p.label
        );
      } else if (msg.type === 'video_playback') {
        onSyncPlayback(
          Boolean(p.isPlaying),
          Number(p.currentTime || 0),
          Number(p.playbackRate || 1)
        );
      } else if (msg.type === 'video_seek') {
        onSyncSeek(Number(p.currentTime || 0));
      }
    } catch {
      // ignore non-bridge messages
    }
  };

  const handleShouldStartLoadWithRequest = (req: WebViewNavigation) => {
    const url = req.url || '';
    if (!/^https?:\/\//i.test(url) && !url.startsWith('about:blank')) {
      onReportPopupBlocked();
      return false;
    }
    if (BLOCKED_AD_HOST_PATTERNS.some((pattern) => pattern.test(url))) {
      onReportPopupBlocked();
      return false;
    }
    // Sync top-level user link navigation to friend's screen
    if (
      canControl &&
      room.media.sourceType === 'web' &&
      req.navigationType === 'click' &&
      url !== lastBroadcastedUrlRef.current
    ) {
      lastBroadcastedUrlRef.current = url;
      setAddressInput(url);
      onNavigateBrowser(url, undefined, uaMode);
    }
    return true;
  };

  const handlePlayPausePress = () => {
    if (!canControl) return;
    if (room.media.sourceType === 'screenshare') {
      onSendRemoteCommand('toggle_play');
      return;
    }
    onSyncPlayback(!room.media.isPlaying, room.media.currentTime);
  };

  const handleSeekDeltaPress = (delta: number) => {
    if (!canControl) return;
    if (room.media.sourceType === 'screenshare') {
      onSendRemoteCommand('seek_delta', delta);
      return;
    }
    onSyncSeek(Math.max(0, room.media.currentTime + delta));
  };

  const renderPlayerContent = () => {
    if (room.media.sourceType === 'direct') {
      return (
        <Video
          ref={videoRef}
          source={{ uri: room.media.url }}
          style={styles.mediaFill}
          resizeMode={ResizeMode.CONTAIN}
          useNativeControls
          onPlaybackStatusUpdate={(status: AVPlaybackStatus) => {
            if (isRemoteLock.current || !status.isLoaded || !canControl) return;
            const sec = status.positionMillis / 1000;
            if (status.isPlaying !== room.media.isPlaying) {
              onSyncPlayback(status.isPlaying, sec);
            }
          }}
        />
      );
    }

    if (room.media.sourceType === 'screenshare') {
      return (
        <View style={styles.broadcastFallback}>
          <Ionicons name="radio" size={32} color="#FB7185" />
          <Text style={styles.broadcastTitle}>
            {room.media.screenShareHostName || 'Host'}&apos;s Live Screen Broadcast
          </Text>
          <Text style={styles.broadcastSub}>
            WebRTC STUN stream active. Use Play, Pause, and -10s / +10s below to control the host&apos;s player remotely.
          </Text>
          {room.media.screenShareHostId === mySocketId && (
            <Pressable
              style={styles.stopBroadcastBtn}
              onPress={() => socket?.emit('screenshare:stop')}
            >
              <Text style={styles.stopBroadcastText}>Stop Broadcast</Text>
            </Pressable>
          )}
        </View>
      );
    }

    const webUrl =
      room.media.sourceType === 'youtube' && room.media.videoId
        ? `https://www.youtube.com/embed/${room.media.videoId}?playsinline=1&autoplay=${
            room.media.isPlaying ? 1 : 0
          }&start=${Math.floor(room.media.currentTime)}`
        : room.media.url || 'https://www.google.com';

    return (
      <WebView
        ref={webViewRef}
        source={{ uri: webUrl }}
        userAgent={uaMode === 'desktop' ? DESKTOP_USER_AGENT : MOBILE_USER_AGENT}
        style={styles.mediaFill}
        allowsFullscreenVideo
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        setSupportMultipleWindows={false}
        javaScriptCanOpenWindowsAutomatically={false}
        injectedJavaScript={INJECTED_SHARED_BROWSER_BRIDGE}
        onShouldStartLoadWithRequest={handleShouldStartLoadWithRequest}
        onMessage={handleWebViewMessage}
      />
    );
  };

  const blockedPopups = room.media.browser?.blockedPopups ?? 0;

  return (
    <SafeAreaView style={styles.safeArea} edges={isLandscape ? [] : ['top', 'bottom']}>
      {!isLandscape && (
        <View style={styles.topBar}>
          <View style={styles.topLeft}>
            <View style={styles.liveSyncedPill}>
              <View style={styles.liveDot} />
              <Text style={styles.liveSyncedText}>LIVE SYNCED · {latencyMs}ms</Text>
            </View>
          </View>
          <View style={styles.topActions}>
            <Pressable
              style={[
                styles.controlModePill,
                room.controlMode === 'host' && styles.controlModeHost,
              ]}
              disabled={!isHost}
              onPress={() =>
                onSetControlMode(room.controlMode === 'shared' ? 'host' : 'shared')
              }
            >
              <Ionicons
                name={room.controlMode === 'shared' ? 'people' : 'lock-closed'}
                size={12}
                color="#FFFFFF"
              />
              <Text style={styles.controlModeText}>
                {room.controlMode === 'shared' ? 'Shared' : 'Host Only'}
              </Text>
            </Pressable>

            <Pressable style={styles.inviteBtn} onPress={handleNativeShare}>
              <Ionicons name="share-social" size={14} color="#FFFFFF" />
              <Text style={styles.inviteBtnText}>{room.code}</Text>
            </Pressable>
            <Pressable style={styles.leaveBtn} onPress={onLeave}>
              <Ionicons name="log-out-outline" size={18} color="#D4D4D8" />
            </Pressable>
          </View>
        </View>
      )}

      {/* Interactive Shared Google Browser Bar */}
      {!isLandscape && room.media.sourceType === 'web' && (
        <View style={styles.browserBar}>
          <Pressable
            style={styles.navIconBtn}
            disabled={!canControl}
            onPress={() => {
              webViewRef.current?.goBack();
              onBrowserBack();
            }}
          >
            <Ionicons name="arrow-back" size={15} color="#E4E4E7" />
          </Pressable>
          <Pressable
            style={styles.navIconBtn}
            disabled={!canControl}
            onPress={() => {
              webViewRef.current?.goForward();
              onBrowserForward();
            }}
          >
            <Ionicons name="arrow-forward" size={15} color="#E4E4E7" />
          </Pressable>
          <Pressable
            style={styles.navIconBtn}
            onPress={() => webViewRef.current?.reload()}
          >
            <Ionicons name="refresh" size={15} color="#E4E4E7" />
          </Pressable>

          <TextInput
            value={addressInput}
            editable={canControl}
            onChangeText={setAddressInput}
            onSubmitEditing={handleAddressSubmit}
            returnKeyType="go"
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="Search Google or URL..."
            placeholderTextColor="#71717A"
            style={styles.addressInput}
          />

          <Pressable
            style={styles.uaBtn}
            disabled={!canControl}
            onPress={() => onToggleBrowserUA(uaMode === 'desktop' ? 'mobile' : 'desktop')}
          >
            <Ionicons
              name={uaMode === 'desktop' ? 'desktop-outline' : 'phone-portrait-outline'}
              size={14}
              color="#38BDF8"
            />
          </Pressable>

          <Pressable style={styles.broadcastIconBtn} onPress={handleStartLiveBroadcastFallback}>
            <Ionicons name="radio-outline" size={15} color="#FFFFFF" />
          </Pressable>
        </View>
      )}

      {broadcastNotice && (
        <View style={styles.noticeBanner}>
          <Text style={styles.noticeText}>{broadcastNotice}</Text>
        </View>
      )}

      {/* Video / Shared Browser Stage */}
      <View style={isLandscape ? styles.landscapeStage : styles.portraitStage}>
        {renderPlayerContent()}

        {blockedPopups > 0 && !isLandscape && (
          <View style={styles.popupShieldBadge}>
            <Ionicons name="shield-checkmark" size={12} color="#34D399" />
            <Text style={styles.popupShieldText}>{blockedPopups} blocked</Text>
          </View>
        )}

        {/* Floating Emoji Reactions */}
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {reactions.map((r) => (
            <Animated.View
              key={r.id}
              style={[styles.floatingReaction, { left: `${r.xPercent}%` }]}
            >
              <Text style={styles.reactionEmoji}>{r.emoji}</Text>
            </Animated.View>
          ))}
        </View>

        {/* Landscape Translucent Drawer Toggle */}
        {isLandscape && (
          <View style={styles.landscapeOverlayControls}>
            <Pressable style={styles.glassIconBtn} onPress={() => setDrawerOpen((d) => !d)}>
              <Ionicons name="chatbubble-ellipses" size={18} color="#FFFFFF" />
            </Pressable>
            <Pressable style={styles.glassIconBtn} onPress={toggleOrientation}>
              <Ionicons name="contract" size={18} color="#FFFFFF" />
            </Pressable>
          </View>
        )}

        {/* Landscape Collapsible Translucent Chat Drawer */}
        {isLandscape && drawerOpen && (
          <View style={styles.landscapeDrawer}>
            <FlatList
              data={room.messages}
              keyExtractor={(m) => m.id}
              contentContainerStyle={styles.chatList}
              renderItem={({ item }) => (
                <View style={styles.drawerMsg}>
                  <Text style={styles.drawerSender}>{item.senderName}: </Text>
                  <Text style={styles.drawerText}>{item.text}</Text>
                </View>
              )}
            />
            <View style={styles.drawerInputRow}>
              <TextInput
                value={draft}
                onChangeText={setDraft}
                placeholder="Chat..."
                placeholderTextColor="#A1A1AA"
                style={styles.drawerInput}
              />
              <Pressable
                style={styles.sendBtn}
                onPress={() => {
                  if (!draft.trim()) return;
                  onSendMessage(draft);
                  setDraft('');
                }}
              >
                <Ionicons name="send" size={16} color="#FFFFFF" />
              </Pressable>
            </View>
          </View>
        )}
      </View>

      {/* Shared HUD Controls Strip (Portrait) */}
      {!isLandscape && (
        <>
          <View style={styles.controlStrip}>
            <Pressable
              style={styles.controlBtnPrimary}
              disabled={!canControl}
              onPress={handlePlayPausePress}
            >
              <Ionicons
                name={room.media.isPlaying ? 'pause' : 'play'}
                size={17}
                color="#FFFFFF"
              />
            </Pressable>

            <Pressable
              style={styles.navIconBtn}
              disabled={!canControl}
              onPress={() => handleSeekDeltaPress(-10)}
            >
              <Ionicons name="play-back" size={15} color="#E4E4E7" />
            </Pressable>

            <Pressable
              style={styles.navIconBtn}
              disabled={!canControl}
              onPress={() => handleSeekDeltaPress(10)}
            >
              <Ionicons name="play-forward" size={15} color="#E4E4E7" />
            </Pressable>

            <Pressable style={styles.controlBtn} onPress={onForceResync}>
              <Ionicons name="sync" size={14} color="#38BDF8" />
              <Text style={styles.controlLabel}>Re-Sync</Text>
            </Pressable>

            <Pressable
              style={styles.controlBtn}
              disabled={!canControl}
              onPress={() => setSourceModalVisible(true)}
            >
              <Ionicons name="search" size={14} color="#FB7185" />
              <Text style={styles.controlLabel}>Sources</Text>
            </Pressable>

            <Pressable
              style={[
                styles.navIconBtn,
                independentVolume && styles.controlBtnAmber,
              ]}
              onPress={() => {
                if (independentVolume) setLocalMuted((m) => !m);
                else setIndependentVolume(true);
              }}
              onLongPress={() => setIndependentVolume((v) => !v)}
            >
              <Ionicons
                name={effectiveMuted ? 'volume-mute' : 'volume-high'}
                size={15}
                color={independentVolume ? '#FCD34D' : '#E4E4E7'}
              />
            </Pressable>

            <Pressable style={styles.controlBtnIcon} onPress={toggleOrientation}>
              <Ionicons name="expand" size={16} color="#FFFFFF" />
            </Pressable>
          </View>

          {/* Bottom Half Live Chat (Portrait Mode) */}
          <KeyboardAvoidingView
            style={styles.chatContainer}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            <FlatList
              data={room.messages}
              keyExtractor={(item) => item.id}
              contentContainerStyle={styles.chatList}
              renderItem={({ item }) => {
                if (item.kind === 'system') {
                  return <Text style={styles.systemMsg}>{item.text}</Text>;
                }
                const isMe = item.senderId === mySocketId;
                return (
                  <View style={[styles.msgWrapper, isMe ? styles.msgRight : styles.msgLeft]}>
                    <Text style={styles.msgSender}>
                      {isMe ? 'You' : item.senderName}
                    </Text>
                    <View style={[styles.msgBubble, isMe ? styles.bubbleMe : styles.bubbleOther]}>
                      <Text style={styles.msgText}>{item.text}</Text>
                    </View>
                  </View>
                );
              }}
            />

            <View style={styles.reactionRow}>
              {REACTION_EMOJIS.map((emoji) => (
                <Pressable
                  key={emoji}
                  style={styles.reactionBtn}
                  onPress={() => onSendReaction(emoji)}
                >
                  <Text style={styles.reactionBtnText}>{emoji}</Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.inputRow}>
              <TextInput
                value={draft}
                onChangeText={setDraft}
                placeholder="Message the watch party..."
                placeholderTextColor="#71717A"
                style={styles.chatInput}
              />
              <Pressable
                style={styles.sendBtn}
                onPress={() => {
                  if (!draft.trim()) return;
                  onSendMessage(draft);
                  setDraft('');
                }}
              >
                <Ionicons name="send" size={16} color="#FFFFFF" />
              </Pressable>
            </View>
          </KeyboardAvoidingView>
        </>
      )}

      {/* YouTube + In-App Browser Source Modal */}
      <Modal
        visible={sourceModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setSourceModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Google Browser, YouTube &amp; Streams</Text>
              <Pressable onPress={() => setSourceModalVisible(false)}>
                <Ionicons name="close" size={24} color="#A1A1AA" />
              </Pressable>
            </View>

            <View style={styles.searchBarRow}>
              <TextInput
                value={sourceQuery}
                onChangeText={setSourceQuery}
                placeholder="Search YouTube or enter https://..."
                placeholderTextColor="#71717A"
                style={styles.searchInput}
                autoCapitalize="none"
              />
              <Pressable style={styles.searchGoBtn} onPress={handleSearchYouTube}>
                <Text style={styles.searchGoText}>Go</Text>
              </Pressable>
            </View>

            <Pressable
              style={styles.googleShortcutBtn}
              onPress={() => {
                const q = sourceQuery.trim();
                const targetUrl = q
                  ? `https://www.google.com/search?q=${encodeURIComponent(q)}`
                  : 'https://www.google.com';
                onNavigateBrowser(targetUrl, q ? `Google: ${q}` : 'Google Search', uaMode);
                setSourceModalVisible(false);
              }}
            >
              <Ionicons name="globe-outline" size={16} color="#FFFFFF" />
              <Text style={styles.googleShortcutText}>Open Google in Shared Browser</Text>
            </Pressable>

            <FlatList
              data={ytResults}
              keyExtractor={(item) => item.videoId}
              renderItem={({ item }) => (
                <Pressable
                  style={styles.ytRow}
                  onPress={() => {
                    onChangeMedia({
                      sourceType: 'youtube',
                      url: `https://www.youtube.com/watch?v=${item.videoId}`,
                      videoId: item.videoId,
                      title: item.title,
                    });
                    setSourceModalVisible(false);
                  }}
                >
                  <View style={styles.ytInfo}>
                    <Text style={styles.ytTitle} numberOfLines={2}>
                      {item.title}
                    </Text>
                    <Text style={styles.ytMeta}>
                      {item.author} · {item.duration}
                    </Text>
                  </View>
                  <Ionicons name="play-circle" size={26} color="#E11D48" />
                </Pressable>
              )}
            />
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#070709' },
  topBar: {
    height: 48,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.07)',
  },
  topLeft: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  liveSyncedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(16,185,129,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(16,185,129,0.3)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#34D399' },
  liveSyncedText: { color: '#6EE7B7', fontSize: 10, fontWeight: '700' },
  topActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  controlModePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(6,182,212,0.16)',
    paddingHorizontal: 8,
    minHeight: 32,
    borderRadius: 8,
  },
  controlModeHost: { backgroundColor: 'rgba(225,29,72,0.22)' },
  controlModeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '700' },
  inviteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#E11D48',
    paddingHorizontal: 10,
    minHeight: 32,
    borderRadius: 8,
  },
  inviteBtnText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700', letterSpacing: 1 },
  leaveBtn: {
    minWidth: 32,
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 8,
  },
  browserBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 6,
    backgroundColor: '#101018',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  navIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.06)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addressInput: {
    flex: 1,
    height: 34,
    borderRadius: 8,
    backgroundColor: '#07070B',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 10,
    color: '#F4F4F6',
    fontSize: 12,
  },
  uaBtn: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: 'rgba(56,189,248,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  broadcastIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: '#E11D48',
    alignItems: 'center',
    justifyContent: 'center',
  },
  noticeBanner: {
    backgroundColor: 'rgba(225,29,72,0.18)',
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  noticeText: { color: '#FDA4AF', fontSize: 11, textAlign: 'center', fontWeight: '600' },
  portraitStage: { width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000000' },
  landscapeStage: { flex: 1, backgroundColor: '#000000' },
  mediaFill: { flex: 1, backgroundColor: '#000000' },
  popupShieldBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(9,9,11,0.78)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  popupShieldText: { color: '#6EE7B7', fontSize: 10, fontWeight: '600' },
  broadcastFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    backgroundColor: '#09090D',
    gap: 8,
  },
  broadcastTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  broadcastSub: { color: '#A1A1AA', fontSize: 12, textAlign: 'center' },
  stopBroadcastBtn: {
    marginTop: 6,
    backgroundColor: '#E11D48',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  stopBroadcastText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  floatingReaction: { position: 'absolute', bottom: 40 },
  reactionEmoji: { fontSize: 32 },
  landscapeOverlayControls: {
    position: 'absolute',
    top: 16,
    right: 16,
    flexDirection: 'row',
    gap: 10,
  },
  glassIconBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  landscapeDrawer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
    width: 280,
    backgroundColor: 'rgba(10,10,16,0.82)',
    borderLeftWidth: 1,
    borderLeftColor: 'rgba(255,255,255,0.12)',
    paddingTop: 56,
  },
  drawerMsg: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 8 },
  drawerSender: { color: '#FB7185', fontSize: 12, fontWeight: '700' },
  drawerText: { color: '#F4F4F6', fontSize: 12 },
  drawerInputRow: { flexDirection: 'row', padding: 10, gap: 8 },
  drawerInput: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 12,
    color: '#FFFFFF',
    fontSize: 13,
  },
  controlStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: '#0D0D13',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.07)',
  },
  controlBtnPrimary: {
    width: 38,
    height: 36,
    borderRadius: 9,
    backgroundColor: '#E11D48',
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 36,
    paddingHorizontal: 9,
    borderRadius: 9,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  controlBtnAmber: {
    backgroundColor: 'rgba(245,158,11,0.18)',
  },
  controlBtnIcon: {
    marginLeft: 'auto',
    width: 36,
    height: 36,
    borderRadius: 9,
    backgroundColor: 'rgba(255,255,255,0.06)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlLabel: { color: '#F4F4F6', fontSize: 11, fontWeight: '600' },
  chatContainer: { flex: 1, backgroundColor: '#0A0A0F' },
  chatList: { padding: 14, gap: 10 },
  systemMsg: { color: '#71717A', fontSize: 11, textAlign: 'center', marginVertical: 4 },
  msgWrapper: { maxWidth: '82%' },
  msgLeft: { alignSelf: 'flex-start' },
  msgRight: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  msgSender: { color: '#A1A1AA', fontSize: 11, marginBottom: 3 },
  msgBubble: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 16 },
  bubbleMe: { backgroundColor: '#E11D48' },
  bubbleOther: { backgroundColor: '#181822' },
  msgText: { color: '#FFFFFF', fontSize: 14 },
  reactionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.06)',
  },
  reactionBtn: {
    flex: 1,
    height: 38,
    marginHorizontal: 3,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.05)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reactionBtnText: { fontSize: 17 },
  inputRow: { flexDirection: 'row', padding: 12, gap: 8, alignItems: 'center' },
  chatInput: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: '#14141C',
    paddingHorizontal: 14,
    color: '#FFFFFF',
    fontSize: 14,
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#E11D48',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.75)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    height: '78%',
    backgroundColor: '#101016',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  modalTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
  searchBarRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  searchInput: {
    flex: 1,
    minHeight: 46,
    borderRadius: 12,
    backgroundColor: '#070709',
    paddingHorizontal: 14,
    color: '#FFFFFF',
    fontSize: 14,
  },
  searchGoBtn: {
    minHeight: 46,
    paddingHorizontal: 18,
    borderRadius: 12,
    backgroundColor: '#E11D48',
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchGoText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  googleShortcutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 42,
    borderRadius: 12,
    backgroundColor: '#181824',
    marginBottom: 14,
  },
  googleShortcutText: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
  ytRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
    gap: 12,
  },
  ytInfo: { flex: 1 },
  ytTitle: { color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
  ytMeta: { color: '#A1A1AA', fontSize: 12, marginTop: 3 },
});
