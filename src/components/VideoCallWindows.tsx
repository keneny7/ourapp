import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Mic,
  MicOff,
  PhoneOff,
  Video,
  VideoOff,
  Volume2,
} from 'lucide-react';
import type { RemoteCallFeed } from '../types/tmovies';

interface VideoFeedTileProps {
  stream: MediaStream | null;
  label: string;
  avatarColor: string;
  isLocal: boolean;
  camEnabled: boolean;
  micEnabled: boolean;
  compact?: boolean;
}

const VideoFeedTile: React.FC<VideoFeedTileProps> = ({
  stream,
  label,
  avatarColor,
  isLocal,
  camEnabled,
  micEnabled,
  compact = false,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [audioBlocked, setAudioBlocked] = useState(false);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (stream) {
      el.srcObject = stream;
      el.muted = isLocal;
      setAudioBlocked(false);
      el.play().catch(() => {
        if (!isLocal) {
          setAudioBlocked(true);
          el.muted = true;
          el.play().catch(() => {});
        }
      });
    } else {
      el.srcObject = null;
      setAudioBlocked(false);
    }
  }, [isLocal, stream]);

  const handleUnmuteRemote = () => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = false;
    el.play().catch(() => {});
    setAudioBlocked(false);
  };

  const showVideo = Boolean(stream) && camEnabled;

  return (
    <div
      className={`relative overflow-hidden rounded-xl bg-[#13131B] border border-white/[0.1] ${
        compact ? 'w-32 aspect-video shrink-0' : 'aspect-video w-full'
      }`}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={isLocal}
        className={`w-full h-full object-cover ${isLocal ? 'scale-x-[-1]' : ''} ${
          showVideo ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {!showVideo && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-[#12121A]">
          <div
            className={`${
              compact ? 'w-7 h-7 text-[10px]' : 'w-9 h-9 text-xs'
            } rounded-full flex items-center justify-center font-bold text-white border border-white/15`}
            style={{ backgroundColor: avatarColor || '#E11D48' }}
          >
            {label.slice(0, 2).toUpperCase()}
          </div>
          {!camEnabled && (
            <span className="text-[10px] text-zinc-400 flex items-center gap-1">
              <VideoOff className="w-2.5 h-2.5 text-zinc-500" />
              <span>Cam Off</span>
            </span>
          )}
        </div>
      )}

      {/* Top-right Mic / Cam Status Badges */}
      <div className="absolute top-1.5 right-1.5 flex items-center gap-1">
        {!camEnabled && (
          <span
            title="Camera Off"
            className="w-5 h-5 rounded-md bg-black/75 border border-white/10 flex items-center justify-center text-zinc-300"
          >
            <VideoOff className="w-3 h-3" />
          </span>
        )}
        <span
          title={micEnabled ? 'Mic Active' : 'Mic Muted'}
          className={`w-5 h-5 rounded-md border flex items-center justify-center ${
            micEnabled
              ? 'bg-black/65 border-white/10 text-emerald-400'
              : 'bg-rose-600/90 border-rose-400/50 text-white'
          }`}
        >
          {micEnabled ? <Mic className="w-3 h-3" /> : <MicOff className="w-3 h-3" />}
        </span>
      </div>

      {/* Tap to Unmute Fallback for Remote Friend Audio */}
      {!isLocal && audioBlocked && (
        <button
          type="button"
          onClick={handleUnmuteRemote}
          className="absolute inset-0 m-auto h-7 w-fit px-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-zinc-950 text-[10px] font-bold flex items-center gap-1 shadow-lg cursor-pointer"
        >
          <Volume2 className="w-3 h-3" />
          <span>Unmute</span>
        </button>
      )}

      {/* Bottom-left Name Label */}
      <div className="absolute bottom-1 left-1.5 px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-medium text-white truncate max-w-[82%]">
        {label}
      </div>
    </div>
  );
};

interface VideoCallWindowsProps {
  variant: 'sidebar' | 'floating';
  isInCall: boolean;
  isJoiningCall: boolean;
  localStream: MediaStream | null;
  localName: string;
  localColor: string;
  camEnabled: boolean;
  micEnabled: boolean;
  remoteFeeds: RemoteCallFeed[];
  onJoinCall: () => Promise<void>;
  onLeaveCall: () => Promise<void>;
  onToggleCam: () => Promise<void>;
  onToggleMic: () => Promise<void>;
}

export const VideoCallWindows: React.FC<VideoCallWindowsProps> = ({
  variant,
  isInCall,
  isJoiningCall,
  localStream,
  localName,
  localColor,
  camEnabled,
  micEnabled,
  remoteFeeds,
  onJoinCall,
  onLeaveCall,
  onToggleCam,
  onToggleMic,
}) => {
  const [collapsed, setCollapsed] = useState(false);

  const hasAnyParticipants = isInCall || remoteFeeds.length > 0;
  if (!hasAnyParticipants) return null;

  if (variant === 'floating') {
    return (
      <div className="fixed bottom-20 right-3 lg:bottom-4 lg:right-4 z-40 rounded-2xl bg-[#0D0D14]/95 backdrop-blur-xl border border-white/[0.14] shadow-2xl overflow-hidden max-w-[calc(100vw-24px)]">
        <div className="px-2.5 py-1.5 bg-[#151520] border-b border-white/[0.08] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-100">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            <span>Video Call ({(isInCall ? 1 : 0) + remoteFeeds.length})</span>
          </div>
          <div className="flex items-center gap-1">
            {isInCall ? (
              <>
                <button
                  type="button"
                  onClick={() => void onToggleCam()}
                  aria-label={camEnabled ? 'Turn camera off' : 'Turn camera on'}
                  className={`w-6 h-6 rounded-md flex items-center justify-center cursor-pointer ${
                    camEnabled ? 'bg-white/10 text-white' : 'bg-rose-600/80 text-white'
                  }`}
                >
                  {camEnabled ? <Video className="w-3 h-3" /> : <VideoOff className="w-3 h-3" />}
                </button>
                <button
                  type="button"
                  onClick={() => void onToggleMic()}
                  aria-label={micEnabled ? 'Mute microphone' : 'Unmute microphone'}
                  className={`w-6 h-6 rounded-md flex items-center justify-center cursor-pointer ${
                    micEnabled ? 'bg-white/10 text-white' : 'bg-rose-600/80 text-white'
                  }`}
                >
                  {micEnabled ? <Mic className="w-3 h-3" /> : <MicOff className="w-3 h-3" />}
                </button>
                <button
                  type="button"
                  onClick={() => void onLeaveCall()}
                  aria-label="Leave video call"
                  className="w-6 h-6 rounded-md bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center cursor-pointer"
                >
                  <PhoneOff className="w-3 h-3" />
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={isJoiningCall}
                onClick={() => void onJoinCall()}
                className="px-2 py-0.5 rounded-md bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-[10px] font-bold cursor-pointer"
              >
                Join Cam
              </button>
            )}
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              aria-label={collapsed ? 'Expand video feeds' : 'Collapse video feeds'}
              className="w-6 h-6 rounded-md bg-white/[0.08] text-zinc-300 flex items-center justify-center cursor-pointer"
            >
              {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {!collapsed && (
          <div className="p-2 flex items-center gap-2 overflow-x-auto">
            {remoteFeeds.map((feed) => (
              <VideoFeedTile
                key={feed.uid}
                stream={feed.stream}
                label={feed.displayName}
                avatarColor={feed.avatarColor}
                isLocal={false}
                camEnabled={feed.camEnabled}
                micEnabled={feed.micEnabled}
                compact
              />
            ))}
            {isInCall && (
              <VideoFeedTile
                stream={localStream}
                label={`${localName} (You)`}
                avatarColor={localColor}
                isLocal={true}
                camEnabled={camEnabled}
                micEnabled={micEnabled}
                compact
              />
            )}
          </div>
        )}
      </div>
    );
  }

  // Desktop Sidebar Top Video Windows (never blocks movie player)
  const totalFeeds = (isInCall ? 1 : 0) + remoteFeeds.length;

  return (
    <div className="p-3 border-b border-white/[0.07] bg-[#09090E] space-y-2 shrink-0">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-200">
          <span className="w-2 h-2 rounded-full bg-emerald-400" />
          <span>Live Video Call ({totalFeeds})</span>
        </div>

        <div className="flex items-center gap-1">
          {isInCall ? (
            <>
              <button
                type="button"
                onClick={() => void onToggleCam()}
                title={camEnabled ? 'Turn Camera Off' : 'Turn Camera On'}
                className={`h-7 px-2 rounded-lg text-[11px] font-medium flex items-center gap-1 cursor-pointer ${
                  camEnabled
                    ? 'bg-white/[0.08] hover:bg-white/[0.14] text-zinc-200'
                    : 'bg-rose-600/85 hover:bg-rose-500 text-white'
                }`}
              >
                {camEnabled ? <Video className="w-3 h-3" /> : <VideoOff className="w-3 h-3" />}
              </button>

              <button
                type="button"
                onClick={() => void onToggleMic()}
                title={micEnabled ? 'Mute Microphone' : 'Unmute Microphone'}
                className={`h-7 px-2 rounded-lg text-[11px] font-medium flex items-center gap-1 cursor-pointer ${
                  micEnabled
                    ? 'bg-white/[0.08] hover:bg-white/[0.14] text-zinc-200'
                    : 'bg-rose-600/85 hover:bg-rose-500 text-white'
                }`}
              >
                {micEnabled ? <Mic className="w-3 h-3" /> : <MicOff className="w-3 h-3" />}
              </button>

              <button
                type="button"
                onClick={() => void onLeaveCall()}
                title="Leave Video Call"
                className="h-7 px-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
              >
                <PhoneOff className="w-3 h-3" />
                <span>Leave</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={isJoiningCall}
              onClick={() => void onJoinCall()}
              className="h-7 px-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <Video className="w-3 h-3" />
              <span>Join Video / Cam</span>
            </button>
          )}
        </div>
      </div>

      <div className={`grid gap-2 ${totalFeeds > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {remoteFeeds.map((feed) => (
          <VideoFeedTile
            key={feed.uid}
            stream={feed.stream}
            label={feed.displayName}
            avatarColor={feed.avatarColor}
            isLocal={false}
            camEnabled={feed.camEnabled}
            micEnabled={feed.micEnabled}
          />
        ))}
        {isInCall && (
          <VideoFeedTile
            stream={localStream}
            label={`${localName} (You)`}
            avatarColor={localColor}
            isLocal={true}
            camEnabled={camEnabled}
            micEnabled={micEnabled}
          />
        )}
      </div>
    </div>
  );
};
