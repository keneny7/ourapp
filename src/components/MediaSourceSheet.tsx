import React, { useState } from 'react';
import {
  Film,
  Globe,
  MonitorUp,
  Play,
  Search,
  Video,
  X,
  Youtube,
} from 'lucide-react';
import type {
  MediaSourceType,
  WebSearchResult,
  YouTubeSearchResult,
} from '../types/watchparty';
import { looksLikeUrl, parseMediaUrl } from '../utils/mediaParser';

interface MediaSourceSheetProps {
  currentUrl: string;
  isSharingScreen: boolean;
  onSelectMedia: (payload: {
    sourceType: MediaSourceType;
    url: string;
    videoId?: string;
    title: string;
  }) => void;
  onStartScreenShare: () => Promise<{ ok: boolean; error?: string }>;
  onStopScreenShare: () => void;
  onClose: () => void;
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
];

export const MediaSourceSheet: React.FC<MediaSourceSheetProps> = ({
  currentUrl,
  isSharingScreen,
  onSelectMedia,
  onStartScreenShare,
  onStopScreenShare,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'youtube' | 'browser' | 'broadcast'>('youtube');

  // YouTube search state
  const [ytQuery, setYtQuery] = useState('');
  const [ytResults, setYtResults] = useState<YouTubeSearchResult[]>([]);
  const [ytLoading, setYtLoading] = useState(false);
  const [ytError, setYtError] = useState<string | null>(null);

  // Browser / Web search / URL state
  const [browserInput, setBrowserInput] = useState(currentUrl || '');
  const [webResults, setWebResults] = useState<WebSearchResult[]>([]);
  const [webLoading, setWebLoading] = useState(false);
  const [webError, setWebError] = useState<string | null>(null);

  // Screen share state
  const [shareError, setShareError] = useState<string | null>(null);

  const handleYouTubeSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = ytQuery.trim();
    if (!q) return;

    // Allow pasting a direct YouTube link inside the search bar
    if (looksLikeUrl(q)) {
      const parsed = parseMediaUrl(q);
      if (parsed.sourceType === 'youtube') {
        onSelectMedia(parsed);
        onClose();
        return;
      }
    }

    setYtLoading(true);
    setYtError(null);
    try {
      const res = await fetch(`/api/youtube/search?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (!res.ok) {
        setYtError(data.error || 'Could not load YouTube search results.');
        setYtResults([]);
      } else {
        setYtResults(data.results || []);
        if ((data.results || []).length === 0) {
          setYtError('No videos found. Try another search or paste a YouTube URL.');
        }
      }
    } catch {
      setYtError('Network error while searching YouTube.');
    } finally {
      setYtLoading(false);
    }
  };

  const handleBrowserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = browserInput.trim();
    if (!raw) return;

    if (looksLikeUrl(raw)) {
      const parsed = parseMediaUrl(raw);
      onSelectMedia(parsed);
      onClose();
      return;
    }

    setWebLoading(true);
    setWebError(null);
    try {
      const res = await fetch(`/api/web/search?q=${encodeURIComponent(raw)}`);
      const data = await res.json();
      if (!res.ok) {
        setWebError(data.error || 'Search unavailable.');
        setWebResults([]);
      } else {
        setWebResults(data.results || []);
        if ((data.results || []).length === 0) {
          setWebError('No web results returned. Try entering a direct website or video URL.');
        }
      }
    } catch {
      setWebError('Network error while searching the web.');
    } finally {
      setWebLoading(false);
    }
  };

  const handleScreenBroadcast = async () => {
    setShareError(null);
    const res = await onStartScreenShare();
    if (res.ok) {
      onClose();
    } else {
      setShareError(res.error || 'Could not start screen broadcast.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="source-sheet-title"
    >
      <div className="w-full sm:max-w-2xl max-h-[88dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[#101016] border border-white/[0.1] shadow-2xl overflow-hidden">
        <div className="px-6 pt-4 pb-3 border-b border-white/[0.07] shrink-0">
          <div className="w-10 h-1 rounded-full bg-zinc-700 mx-auto mb-3 sm:hidden" aria-hidden="true" />
          <div className="flex items-center justify-between gap-4">
            <h2 id="source-sheet-title" className="font-display text-lg font-bold text-white">
              Choose What to Watch
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close media picker"
              className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Source Switcher Tabs */}
          <div className="mt-3 grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#070709] border border-white/[0.06]">
            <button
              type="button"
              onClick={() => setActiveTab('youtube')}
              className={`min-h-[42px] px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'youtube'
                  ? 'bg-[#E11D48] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Youtube className="w-4 h-4" />
              <span>YouTube</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('browser')}
              className={`min-h-[42px] px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'browser'
                  ? 'bg-[#E11D48] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Globe className="w-4 h-4" />
              <span>Browser &amp; URL</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('broadcast')}
              className={`min-h-[42px] px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'broadcast'
                  ? 'bg-[#E11D48] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <MonitorUp className="w-4 h-4" />
              <span>Screen Share</span>
            </button>
          </div>
        </div>

        {/* Scrollable Sheet Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {activeTab === 'youtube' && (
            <>
              <form onSubmit={handleYouTubeSearch} className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={ytQuery}
                    onChange={(e) => setYtQuery(e.target.value)}
                    placeholder="Search YouTube or paste any YouTube URL..."
                    className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-[#070709] border border-white/[0.1] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#E11D48]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={ytLoading}
                  className="min-h-[46px] px-5 rounded-xl bg-[#E11D48] hover:bg-[#BE123C] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {ytLoading ? 'Searching...' : 'Search'}
                </button>
              </form>

              {ytError && (
                <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-xl px-4 py-3">
                  {ytError}
                </p>
              )}

              {ytResults.length > 0 ? (
                <div className="space-y-2.5">
                  {ytResults.map((video) => (
                    <button
                      key={video.videoId}
                      type="button"
                      onClick={() => {
                        onSelectMedia({
                          sourceType: 'youtube',
                          url: `https://www.youtube.com/watch?v=${video.videoId}`,
                          videoId: video.videoId,
                          title: video.title,
                        });
                        onClose();
                      }}
                      className="w-full text-left p-2.5 rounded-2xl bg-[#16161F] hover:bg-[#1E1E29] border border-white/[0.06] flex items-center gap-3.5 transition-colors cursor-pointer group"
                    >
                      <div className="relative w-32 aspect-video rounded-xl overflow-hidden bg-black shrink-0">
                        <img
                          src={video.thumbnail}
                          alt={video.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white tabular-nums">
                          {video.duration}
                        </span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-white line-clamp-2 group-hover:text-[#FB7185] transition-colors">
                          {video.title}
                        </p>
                        <p className="text-xs text-zinc-400 mt-1 truncate">
                          {video.author}
                          {video.views ? ` · ${video.views}` : ''}
                        </p>
                      </div>
                      <Play className="w-4 h-4 text-zinc-400 group-hover:text-white shrink-0 mr-1" />
                    </button>
                  ))}
                </div>
              ) : (
                !ytLoading && (
                  <div className="py-6 text-center space-y-2">
                    <Youtube className="w-8 h-8 text-zinc-600 mx-auto" />
                    <p className="text-sm text-zinc-300 font-medium">
                      Search YouTube together
                    </p>
                    <p className="text-xs text-zinc-500 max-w-sm mx-auto">
                      Search for trailers, music videos, podcasts, or paste any YouTube link to
                      load it into the synchronized theater.
                    </p>
                  </div>
                )
              )}
            </>
          )}

          {activeTab === 'browser' && (
            <>
              <form onSubmit={handleBrowserSubmit} className="flex gap-2">
                <div className="relative flex-1">
                  <Globe className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={browserInput}
                    onChange={(e) => setBrowserInput(e.target.value)}
                    placeholder="Search Google or enter https://... / .mp4 URL"
                    className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-[#070709] border border-white/[0.1] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#E11D48]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={webLoading}
                  className="min-h-[46px] px-5 rounded-xl bg-[#E11D48] hover:bg-[#BE123C] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {webLoading ? 'Loading...' : looksLikeUrl(browserInput) ? 'Open URL' : 'Search'}
                </button>
              </form>

              <button
                type="button"
                onClick={() => {
                  const q = browserInput.trim();
                  const target =
                    q && !looksLikeUrl(q)
                      ? `https://www.google.com/search?q=${encodeURIComponent(q)}`
                      : 'https://www.google.com';
                  onSelectMedia({
                    sourceType: 'web',
                    url: target,
                    title: q && !looksLikeUrl(q) ? `Google: ${q}` : 'Google Search — Shared Browser',
                  });
                  onClose();
                }}
                className="w-full min-h-[44px] px-4 rounded-xl bg-[#171722] hover:bg-[#1E1E2B] border border-white/[0.08] text-xs font-semibold text-white flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Globe className="w-4 h-4 text-emerald-400" />
                <span>Open Live Shared Google Browser</span>
              </button>

              {webError && (
                <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-xl px-4 py-3">
                  {webError}
                </p>
              )}

              {webResults.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-zinc-400">Web Search Results</p>
                  {webResults.map((item, idx) => (
                    <button
                      key={`${item.url}_${idx}`}
                      type="button"
                      onClick={() => {
                        const parsed = parseMediaUrl(item.url, item.title);
                        onSelectMedia(parsed);
                        onClose();
                      }}
                      className="w-full text-left p-3.5 rounded-2xl bg-[#16161F] hover:bg-[#1E1E29] border border-white/[0.06] transition-colors cursor-pointer"
                    >
                      <p className="text-xs text-zinc-400 truncate">{item.displayUrl}</p>
                      <p className="text-sm font-medium text-white mt-0.5 line-clamp-1">
                        {item.title}
                      </p>
                      {item.snippet && (
                        <p className="text-xs text-zinc-400 mt-1 line-clamp-2">{item.snippet}</p>
                      )}
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-2.5 pt-1">
                <p className="text-xs font-medium text-zinc-400">
                  Open-Access Cinema Streams (Instant Sync)
                </p>
                {OPEN_CINEMA_PICKS.map((pick) => (
                  <button
                    key={pick.url}
                    type="button"
                    onClick={() => {
                      onSelectMedia({
                        sourceType: 'direct',
                        url: pick.url,
                        title: pick.title,
                      });
                      onClose();
                    }}
                    className="w-full text-left p-3.5 rounded-2xl bg-[#16161F] hover:bg-[#1E1E29] border border-white/[0.06] flex items-center justify-between gap-3 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-[#070709] border border-white/[0.08] flex items-center justify-center shrink-0">
                        <Film className="w-4 h-4 text-[#E11D48]" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white truncate">{pick.title}</p>
                        <p className="text-xs text-zinc-400 truncate">{pick.subtitle}</p>
                      </div>
                    </div>
                    <Play className="w-4 h-4 text-zinc-400 shrink-0" />
                  </button>
                ))}
              </div>
            </>
          )}

          {activeTab === 'broadcast' && (
            <div className="py-4 space-y-5">
              <div className="rounded-2xl bg-[#16161F] border border-white/[0.08] p-5 space-y-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-[#E11D48]/15 text-[#FB7185] flex items-center justify-center shrink-0">
                    <Video className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-display text-base font-semibold text-white">
                      Live Screen Broadcast
                    </h3>
                    <p className="text-xs text-zinc-400">
                      Ideal for protected streaming sites or local movie files on your device.
                    </p>
                  </div>
                </div>

                <p className="text-xs text-zinc-300 leading-relaxed">
                  Starts a real-time WebRTC video &amp; tab audio stream directly to everyone in
                  your room so you can watch protected sites even when embedded iframes are blocked.
                </p>

                {shareError && (
                  <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-xl px-3.5 py-2.5">
                    {shareError}
                  </p>
                )}

                {isSharingScreen ? (
                  <button
                    type="button"
                    onClick={() => {
                      onStopScreenShare();
                      onClose();
                    }}
                    className="w-full min-h-[48px] rounded-xl bg-zinc-800 hover:bg-zinc-700 text-white text-sm font-semibold transition-colors cursor-pointer"
                  >
                    Stop Broadcasting Screen
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleScreenBroadcast}
                    className="w-full min-h-[48px] rounded-xl bg-[#E11D48] hover:bg-[#BE123C] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <MonitorUp className="w-4 h-4" />
                    <span>Share Screen or Tab Audio</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
