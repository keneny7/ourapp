import React from 'react';
import { Check, Gamepad2, Video, X } from 'lucide-react';
import type {
  JoinRequestNotification,
  PongChallengeNotification,
} from '../types/tmovies';
import { AvatarBadge } from './AvatarBadge';

interface FloatingNotificationsProps {
  joinRequests: JoinRequestNotification[];
  pongChallenges: PongChallengeNotification[];
  onRespondJoin: (req: JoinRequestNotification, accept: boolean) => void;
  onRespondPong: (challenge: PongChallengeNotification, accept: boolean) => void;
}

export const FloatingNotifications: React.FC<FloatingNotificationsProps> = ({
  joinRequests,
  pongChallenges,
  onRespondJoin,
  onRespondPong,
}) => {
  if (joinRequests.length === 0 && pongChallenges.length === 0) {
    return null;
  }

  return (
    <div className="fixed top-16 left-3 right-3 sm:left-auto sm:right-5 sm:w-96 z-50 space-y-2.5 pointer-events-none">
      {joinRequests.map((req) => (
        <div
          key={req.requestId}
          className="pointer-events-auto rounded-2xl bg-[#14141B]/95 backdrop-blur-xl border border-white/[0.14] p-3.5 shadow-2xl flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3 min-w-0">
            <AvatarBadge
              name={req.fromName}
              photoUrl={req.fromPhotoUrl}
              color={req.fromColor}
              size="md"
              online
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">
                {req.fromName}{' '}
                <span className="font-mono text-zinc-400 font-normal">@{req.fromUsername}</span>
              </p>
              <p className="text-xs text-zinc-300 mt-0.5 flex items-center gap-1.5">
                <Video className="w-3.5 h-3.5 text-[#E11D48] shrink-0" />
                <span>Wants to join your theater</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onRespondJoin(req, false)}
              aria-label={`Decline ${req.fromName}`}
              className="min-h-[40px] px-3 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-zinc-300 cursor-pointer"
            >
              Decline
            </button>
            <button
              type="button"
              onClick={() => onRespondJoin(req, true)}
              aria-label={`Allow ${req.fromName}`}
              className="min-h-[40px] px-3.5 rounded-xl bg-[#E11D48] hover:bg-[#BE123C] text-xs font-semibold text-white cursor-pointer"
            >
              Allow
            </button>
          </div>
        </div>
      ))}

      {pongChallenges.map((ch) => (
        <div
          key={ch.challengeId}
          className="pointer-events-auto rounded-2xl bg-[#14141B]/95 backdrop-blur-xl border border-cyan-500/30 p-3.5 shadow-2xl flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3 min-w-0">
            <AvatarBadge
              name={ch.fromName}
              photoUrl={ch.fromPhotoUrl}
              color={ch.fromColor}
              size="md"
              online
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">
                {ch.fromName}
              </p>
              <p className="text-xs text-cyan-300 mt-0.5 flex items-center gap-1.5">
                <Gamepad2 className="w-3.5 h-3.5 shrink-0" />
                <span>1v1 Ping-Pong Challenge</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onRespondPong(ch, false)}
              aria-label="Decline Ping-Pong challenge"
              className="min-h-[40px] min-w-[40px] rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-zinc-300 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onRespondPong(ch, true)}
              className="min-h-[40px] px-3.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-zinc-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Play</span>
            </button>
          </div>
        </div>
      ))}
    </div>
  );
};
