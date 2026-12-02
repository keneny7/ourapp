import React, { useState } from 'react';
import {
  Check,
  Clapperboard,
  Copy,
  KeyRound,
  Link2,
  Lock,
  LogOut,
  Play,
  Share2,
  Unlock,
  Users,
} from 'lucide-react';
import type {
  FirestoreTheaterMessage,
  FirestoreTheaterRoom,
  RemoteCallFeed,
  RoomPrivacy,
  TheaterSyncTab,
  UserProfile,
} from '../types/tmovies';
import { extractFirestoreErrorMessage } from '../hooks/useTmoviesAuthAndFriends';
import { InviteModal } from './InviteModal';
import { SyncedTheaterStage } from './SyncedTheaterStage';

interface TheaterTabProps {
  profile: UserProfile;
  room: FirestoreTheaterRoom | null;
  messages: FirestoreTheaterMessage[];
  initialSearchQuery: string;
  onClearInitialSearch: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  localScreenStream: MediaStream | null;
  remoteScreenStream: MediaStream | null;
  screenShareError: string | null;
  onStartScreenShare: () => Promise<void>;
  onStopScreenShare: () => Promise<void>;
  onWatchSolo: (initialInput?: string) => Promise<{ ok: boolean; code?: string; error?: string }>;
  onCreateRoom: (initialInput?: string) => Promise<{ ok: boolean; code?: string; error?: string }>;
  onJoinCode: (code: string) => Promise<{ ok: boolean; code?: string; error?: string }>;
  onLeaveRoom: () => Promise<void>;
  onSwitchTab: (tab: TheaterSyncTab) => Promise<void>;
  onLoadYouTubeLink: (rawInput: string, title?: string) => Promise<{ ok: boolean; error?: string }>;
  onSyncYouTubePlayback: (isPlaying: boolean, currentTime: number) => Promise<void>;
  onLoadBrowserUrl: (rawInput: string, title?: string) => Promise<void>;
  onSyncGoogleSearch: (query: string) => Promise<void>;
  onLoadAnyLinkTogether: (rawInput: string, title?: string) => Promise<{ ok: boolean; error?: string }>;
  onToggleControlMode: () => Promise<void>;
  onSendMessage: (text: string) => Promise<void>;
  onTogglePrivacy: (next: RoomPrivacy) => void;
  onGoToFriends: () => void;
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

export const TheaterTab: React.FC<TheaterTabProps> = ({
  profile,
  room,
  messages,
  initialSearchQuery,
  onClearInitialSearch,
  isFullscreen,
  onToggleFullscreen,
  localScreenStream,
  remoteScreenStream,
  screenShareError,
  onStartScreenShare,
  onStopScreenShare,
  onWatchSolo,
  onCreateRoom,
  onJoinCode,
  onLeaveRoom,
  onSwitchTab,
  onLoadYouTubeLink,
  onSyncYouTubePlayback,
  onLoadBrowserUrl,
  onSyncGoogleSearch,
  onLoadAnyLinkTogether,
  onToggleControlMode,
  onSendMessage,
  onTogglePrivacy,
  onGoToFriends,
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
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [mediaInput, setMediaInput] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const handleWatchSoloClick = async () => {
    setActionError(null);
    try {
      const res = await onWatchSolo(mediaInput);
      if (!res.ok) {
        setActionError(res.error || 'Could not open solo theater.');
      } else {
        setMediaInput('');
      }
    } catch (err) {
      setActionError(extractFirestoreErrorMessage(err));
    }
  };

  const handleCreateRoomClick = async () => {
    setActionError(null);
    try {
      const res = await onCreateRoom(mediaInput);
      if (!res.ok) {
        setActionError(res.error || 'Could not create room.');
      } else {
        setMediaInput('');
      }
    } catch (err) {
      setActionError(extractFirestoreErrorMessage(err));
    }
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoinError(null);
    if (!joinCodeInput.trim()) {
      setJoinError('Enter a 6-character room code.');
      return;
    }
    try {
      const res = await onJoinCode(joinCodeInput);
      if (!res.ok) {
        setJoinError(res.error || 'Room not found.');
      } else {
        setJoinCodeInput('');
      }
    } catch (err) {
      setJoinError(extractFirestoreErrorMessage(err));
    }
  };

  const handleCopyCode = async () => {
    if (!room) return;
    try {
      await navigator.clipboard.writeText(room.code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2200);
    } catch {
      // Fallback if clipboard API restricted
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2200);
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
                Watch solo instantly with YouTube, streams, or web links — or create a 6-character room code to invite friends in real time.
              </p>
            </div>
          </div>

          <div className="md:col-span-6 p-6 space-y-4 flex flex-col justify-center">
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="theater-quick-link"
                  className="block text-xs font-medium text-zinc-300 mb-1.5"
                >
                  Paste YouTube URL or Web Stream Link (optional)
                </label>
                <div className="relative">
                  <Link2 className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="theater-quick-link"
                    type="text"
                    value={mediaInput}
                    onChange={(e) => setMediaInput(e.target.value)}
                    placeholder="https://youtube.com/watch?v=... or any link"
                    className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-[#09090B] border border-white/[0.1] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#E11D48]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleWatchSoloClick()}
                  className="w-full min-h-[50px] px-4 rounded-xl bg-[#E11D48] hover:bg-[#BE123C] text-white font-display font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>Watch Solo</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleCreateRoomClick()}
                  className="w-full min-h-[50px] px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-zinc-950 font-display font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>Create Room</span>
                </button>
              </div>

              {actionError && <p className="text-xs text-rose-400">{actionError}</p>}
            </div>

            <div className="pt-2 border-t border-white/[0.07] space-y-2.5">
              <p className="text-xs font-medium text-zinc-300">Join by Code</p>
              <form onSubmit={handleJoinSubmit} className="flex gap-2">
                <input
                  type="text"
                  maxLength={10}
                  value={joinCodeInput}
                  onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                  placeholder="TM4829"
                  className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-[#09090B] border border-white/[0.1] font-mono text-sm tracking-[0.18em] uppercase text-white focus:outline-none focus:border-[#E11D48]"
                />
                <button
                  type="submit"
                  className="min-h-[44px] px-4 rounded-xl bg-white/[0.12] hover:bg-white/[0.18] text-xs font-semibold text-white cursor-pointer"
                >
                  Join Room
                </button>
              </form>
              {joinError && <p className="text-xs text-rose-400">{joinError}</p>}
            </div>

            <button
              type="button"
              onClick={onGoToFriends}
              className="w-full min-h-[44px] px-5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Users className="w-4 h-4 text-cyan-400" />
              <span>See Friends Watching Live</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden pb-16 lg:pb-0">
      {/* Theater Subheader with Room Code & Copy Code button */}
      <div className="h-12 px-3 sm:px-6 border-b border-white/[0.07] bg-[#0C0C10] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Clapperboard className="w-4 h-4 text-[#E11D48] shrink-0" />
          <p className="text-xs font-medium text-zinc-200 truncate">{room.title}</p>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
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
                <span className="hidden md:inline">Ask to Join</span>
              </>
            ) : (
              <>
                <Unlock className="w-3 h-3" />
                <span className="hidden md:inline">Open to Friends</span>
              </>
            )}
          </button>

          <div className="flex items-center rounded-lg bg-[#16161F] border border-white/[0.1] overflow-hidden">
            <span className="px-2.5 text-[11px] font-mono font-bold tracking-wider text-white">
              {room.code}
            </span>
            <button
              type="button"
              onClick={() => void handleCopyCode()}
              className="min-h-[34px] px-2.5 bg-[#E11D48] hover:bg-[#BE123C] text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
            >
              {copiedCode ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{copiedCode ? 'Copied!' : 'Copy Code'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowInviteModal(true)}
            aria-label="Share invite link"
            className="min-h-[34px] min-w-[34px] rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 flex items-center justify-center cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => void onLeaveRoom()}
            aria-label="Leave theater"
            className="min-h-[34px] min-w-[34px] rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 flex items-center justify-center cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 3-Tab Real-Time Synced Theater + Live Screen Share + Live Video Call + Live Chat */}
      <SyncedTheaterStage
        room={room}
        messages={messages}
        myUid={profile.uid}
        myDisplayName={profile.displayName}
        myAvatarColor={profile.avatarColor}
        initialSearchQuery={initialSearchQuery}
        onClearInitialSearch={onClearInitialSearch}
        isFullscreen={isFullscreen}
        onToggleFullscreen={onToggleFullscreen}
        localScreenStream={localScreenStream}
        remoteScreenStream={remoteScreenStream}
        screenShareError={screenShareError}
        onStartScreenShare={onStartScreenShare}
        onStopScreenShare={onStopScreenShare}
        onSwitchTab={onSwitchTab}
        onLoadYouTubeLink={onLoadYouTubeLink}
        onSyncYouTubePlayback={onSyncYouTubePlayback}
        onLoadBrowserUrl={onLoadBrowserUrl}
        onSyncGoogleSearch={onSyncGoogleSearch}
        onLoadAnyLinkTogether={onLoadAnyLinkTogether}
        onToggleControlMode={onToggleControlMode}
        onSendMessage={onSendMessage}
        isInCall={isInCall}
        isJoiningCall={isJoiningCall}
        localCallStream={localCallStream}
        camEnabled={camEnabled}
        micEnabled={micEnabled}
        remoteFeeds={remoteFeeds}
        callParticipantCount={callParticipantCount}
        callError={callError}
        onClearCallError={onClearCallError}
        onJoinVideoCall={onJoinVideoCall}
        onLeaveVideoCall={onLeaveVideoCall}
        onToggleCam={onToggleCam}
        onToggleMic={onToggleMic}
      />

      {showInviteModal && (
        <InviteModal
          roomCode={room.code}
          mediaTitle={room.title}
          onClose={() => setShowInviteModal(false)}
        />
      )}
    </div>
  );
};
