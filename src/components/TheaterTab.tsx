import React, { useState } from 'react';
import { Clapperboard, Link2, Loader2, Lock, LogOut, Play, Share2, Unlock, Users } from 'lucide-react';
import type {
  BrowserClickPayload,
  BrowserScrollPayload,
  ControlMode,
  FloatingReaction,
  MediaSourceType,
  RemoteCommandAction,
  RemoteCommandPayload,
  RoomState,
  UserAgentMode,
} from '../types/watchparty';
import type { RoomPrivacy, UserProfile } from '../types/tmovies';
import { InviteModal } from './InviteModal';
import { LiveChatPanel } from './LiveChatPanel';
import { MediaSourceSheet } from './MediaSourceSheet';
import { TheaterPlayer } from './TheaterPlayer';

interface TheaterTabProps {
  profile: UserProfile;
  connected: boolean;
  latencyMs: number;
  mySocketId: string;
  room: RoomState | null;
  reactions: FloatingReaction[];
  syncNotice: string | null;
  localScreenStream: MediaStream | null;
  remoteScreenStream: MediaStream | null;
  latestBrowserScroll: BrowserScrollPayload | null;
  latestBrowserClick: BrowserClickPayload | null;
  latestRemoteCommand: RemoteCommandPayload | null;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onCreateRoom: (initialMediaInput?: string) => Promise<{ ok: boolean; error?: string }>;
  onJoinCode: (code: string) => Promise<{ ok: boolean; error?: string }>;
  onLeaveRoom: () => void;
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
  onTogglePrivacy: (next: RoomPrivacy) => void;
  onGoToFriends: () => void;
}

export const TheaterTab: React.FC<TheaterTabProps> = ({
  profile,
  connected,
  latencyMs,
  mySocketId,
  room,
  reactions,
  syncNotice,
  localScreenStream,
  remoteScreenStream,
  latestBrowserScroll,
  latestBrowserClick,
  latestRemoteCommand,
  isFullscreen,
  onToggleFullscreen,
  onCreateRoom,
  onJoinCode,
  onLeaveRoom,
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
  onTogglePrivacy,
  onGoToFriends,
}) => {
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [showSourcesModal, setShowSourcesModal] = useState(false);
  const [soloMediaInput, setSoloMediaInput] = useState('');
  const [startingSolo, setStartingSolo] = useState(false);
  const [soloError, setSoloError] = useState<string | null>(null);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);

  const handleOpenSoloTheater = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (startingSolo) return;
    setSoloError(null);
    setStartingSolo(true);
    try {
      const res = await onCreateRoom(soloMediaInput);
      if (!res.ok) {
        setSoloError(res.error || 'Could not open theater room.');
      } else {
        setSoloMediaInput('');
      }
    } catch (err) {
      setSoloError(err instanceof Error ? err.message : 'Could not open theater room.');
    } finally {
      setStartingSolo(false);
    }
  };

  if (!room) {
    return (
      <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 max-w-4xl mx-auto w-full flex flex-col justify-center pb-24 lg:pb-8">
        <div className="rounded-3xl bg-[#121216] border border-white/[0.08] overflow-hidden grid grid-cols-1 md:grid-cols-12">
          <div className="md:col-span-6 relative min-h-[220px] flex flex-col justify-end p-6">
            <img
              src="/src/assets/images/tmovies_cinema_hero_1796170621667.jpg"
              alt="Tmovies private cinema"
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover opacity-80"
            />
            <div
              className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/60 to-transparent"
              aria-hidden="true"
            />
            <div className="relative z-10 space-y-1.5">
              <p className="text-xs font-medium text-[#FB7185]">Watch Solo or Together</p>
              <h1 className="font-display text-2xl font-bold text-white">
                Open your screening room
              </h1>
              <p className="text-xs text-zinc-300">
                Watch solo right away with any YouTube link, movie stream, or Google Browser — friends can still join later anytime.
              </p>
            </div>
          </div>

          <div className="md:col-span-6 p-6 space-y-4 flex flex-col justify-center">
            <form onSubmit={handleOpenSoloTheater} className="space-y-3">
              <div>
                <label
                  htmlFor="solo-media-input"
                  className="block text-xs font-medium text-zinc-300 mb-1.5"
                >
                  Paste YouTube URL or Web Stream Link (optional)
                </label>
                <div className="relative">
                  <Link2 className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="solo-media-input"
                    type="text"
                    value={soloMediaInput}
                    onChange={(e) => setSoloMediaInput(e.target.value)}
                    placeholder="https://youtube.com/watch?v=... or .mp4 / website"
                    className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-[#09090B] border border-white/[0.1] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#E11D48]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={!connected || startingSolo}
                className="w-full min-h-[50px] px-5 rounded-xl bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-50 text-white font-display font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {startingSolo ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Play className="w-4 h-4 fill-current" />
                )}
                <span>
                  {startingSolo
                    ? 'Opening Theater...'
                    : soloMediaInput.trim()
                      ? 'Watch Solo · Open Link'
                      : 'Watch Solo / Open Theater'}
                </span>
              </button>

              <p className="text-[11px] text-zinc-400">
                No friends required to start watching. Share your room code later if you want others to join.
              </p>

              {!connected && (
                <p className="text-xs text-amber-300">Connecting to theater server...</p>
              )}
              {soloError && <p className="text-xs text-rose-400">{soloError}</p>}
            </form>

            <button
              type="button"
              onClick={onGoToFriends}
              className="w-full min-h-[46px] px-5 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Users className="w-4 h-4 text-cyan-400" />
              <span>See Friends Watching Live</span>
            </button>

            <div className="pt-2 border-t border-white/[0.07] space-y-2.5">
              <p className="text-xs text-zinc-400">Or join via 6-character room code</p>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setJoinError(null);
                  const res = await onJoinCode(joinCodeInput);
                  if (!res.ok) setJoinError(res.error || 'Room not found.');
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  maxLength={6}
                  value={joinCodeInput}
                  onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                  placeholder="K7X9M2"
                  className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-[#09090B] border border-white/[0.1] font-mono text-sm tracking-[0.2em] uppercase text-white focus:outline-none focus:border-[#E11D48]"
                />
                <button
                  type="submit"
                  disabled={joinCodeInput.trim().length < 4}
                  className="min-h-[44px] px-4 rounded-xl bg-white/[0.1] hover:bg-white/[0.16] disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
                >
                  Join
                </button>
              </form>
              {joinError && <p className="text-xs text-rose-400">{joinError}</p>}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden pb-16 lg:pb-0">
      {/* Theater Subheader */}
      <div className="h-12 px-3 sm:px-6 border-b border-white/[0.07] bg-[#0C0C10] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <Clapperboard className="w-4 h-4 text-[#E11D48] shrink-0" />
          <p className="text-xs font-medium text-zinc-200 truncate">{room.media.title}</p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() =>
              onTogglePrivacy(profile.roomPrivacy === 'ask' ? 'open' : 'ask')
            }
            title="Toggle whether friends must ask before joining"
            className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              profile.roomPrivacy === 'ask'
                ? 'bg-white/[0.06] text-zinc-300'
                : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/25'
            }`}
          >
            {profile.roomPrivacy === 'ask' ? (
              <>
                <Lock className="w-3 h-3 text-[#FB7185]" />
                <span className="hidden sm:inline">Ask to Join</span>
              </>
            ) : (
              <>
                <Unlock className="w-3 h-3" />
                <span className="hidden sm:inline">Open to Friends</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowInviteModal(true)}
            className="min-h-[34px] px-3 rounded-lg bg-[#E11D48] hover:bg-[#BE123C] text-white text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Share2 className="w-3 h-3" />
            <span className="font-mono tracking-wider">{room.code}</span>
          </button>

          <button
            type="button"
            onClick={onLeaveRoom}
            aria-label="Leave theater"
            className="min-h-[34px] min-w-[34px] rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 flex items-center justify-center cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Portrait Video-Top / Chat-Bottom & Desktop Split */}
      <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-[1fr_360px]">
        <section className="shrink-0 lg:flex lg:flex-col lg:justify-center bg-black lg:border-r lg:border-white/[0.07] overflow-hidden">
          <TheaterPlayer
            media={room.media}
            hostId={room.hostId}
            controlMode={room.controlMode}
            latencyMs={latencyMs}
            participants={room.participants}
            messages={room.messages}
            reactions={reactions}
            mySocketId={mySocketId}
            syncNotice={syncNotice}
            localScreenStream={localScreenStream}
            remoteScreenStream={remoteScreenStream}
            latestBrowserScroll={latestBrowserScroll}
            latestBrowserClick={latestBrowserClick}
            latestRemoteCommand={latestRemoteCommand}
            isFullscreen={isFullscreen}
            onToggleFullscreen={onToggleFullscreen}
            onOpenSources={() => setShowSourcesModal(true)}
            onSyncPlayback={onSyncPlayback}
            onSyncSeek={onSyncSeek}
            onSyncVolume={onSyncVolume}
            onChangeMedia={onChangeMedia}
            onSetControlMode={onSetControlMode}
            onNavigateBrowser={onNavigateBrowser}
            onBrowserBack={onBrowserBack}
            onBrowserForward={onBrowserForward}
            onToggleBrowserUA={onToggleBrowserUA}
            onSyncBrowserScroll={onSyncBrowserScroll}
            onSyncBrowserClick={onSyncBrowserClick}
            onReportPopupBlocked={onReportPopupBlocked}
            onSendRemoteCommand={onSendRemoteCommand}
            onForceResync={onForceResync}
            onStartScreenShare={onStartScreenShare}
            onStopScreenShare={onStopScreenShare}
            onSendMessage={onSendMessage}
            onSendReaction={onSendReaction}
          />
        </section>

        <section className="flex-1 min-h-0 flex flex-col">
          <LiveChatPanel
            participants={room.participants}
            messages={room.messages}
            mySocketId={mySocketId}
            onSendMessage={onSendMessage}
            onSendReaction={onSendReaction}
          />
        </section>
      </div>

      {showInviteModal && (
        <InviteModal
          roomCode={room.code}
          mediaTitle={room.media.title}
          onClose={() => setShowInviteModal(false)}
        />
      )}

      {showSourcesModal && (
        <MediaSourceSheet
          currentUrl={room.media.url}
          isSharingScreen={room.media.screenShareHostId === mySocketId}
          onSelectMedia={onChangeMedia}
          onStartScreenShare={onStartScreenShare}
          onStopScreenShare={onStopScreenShare}
          onClose={() => setShowSourcesModal(false)}
        />
      )}
    </div>
  );
};
