import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Gamepad2,
  KeyRound,
  Palette,
  RotateCcw,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  FriendEntry,
  FriendPresence,
  PongMatchState,
  PongThemeId,
  UserProfile,
} from '../types/tmovies';
import { triggerHaptic } from '../utils/imageUpload';
import { getInitials } from '../utils/mediaParser';
import { playPongSound } from '../utils/soundFx';
import { AvatarBadge } from './AvatarBadge';

interface ThemePalette {
  id: PongThemeId;
  label: string;
  bg: string;
  surface: string;
  line: string;
  net: string;
  p1Color: string;
  p2Color: string;
  ballColor: string;
}

const THEMES: Record<PongThemeId, ThemePalette> = {
  obsidian: {
    id: 'obsidian',
    label: 'Obsidian Neon',
    bg: '#09090D',
    surface: '#111118',
    line: 'rgba(225, 29, 72, 0.45)',
    net: 'rgba(6, 182, 212, 0.55)',
    p1Color: '#E11D48',
    p2Color: '#06B6D4',
    ballColor: '#FFFFFF',
  },
  emerald: {
    id: 'emerald',
    label: 'Emerald Club',
    bg: '#061D15',
    surface: '#0A2E22',
    line: 'rgba(255, 255, 255, 0.35)',
    net: 'rgba(52, 211, 153, 0.5)',
    p1Color: '#34D399',
    p2Color: '#FBBF24',
    ballColor: '#F8FAFC',
  },
  gold: {
    id: 'gold',
    label: 'Royal Gold',
    bg: '#0E0C14',
    surface: '#161320',
    line: 'rgba(245, 158, 11, 0.48)',
    net: 'rgba(245, 158, 11, 0.6)',
    p1Color: '#F59E0B',
    p2Color: '#E2E8F0',
    ballColor: '#FDE68A',
  },
  cyber: {
    id: 'cyber',
    label: 'Cyber Pulse',
    bg: '#060A17',
    surface: '#0C142B',
    line: 'rgba(56, 189, 248, 0.45)',
    net: 'rgba(236, 72, 153, 0.55)',
    p1Color: '#EC4899',
    p2Color: '#38BDF8',
    ballColor: '#E0F2FE',
  },
};

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
}

interface PingPongArenaTabProps {
  profile: UserProfile;
  friends: FriendEntry[];
  presenceMap: Record<string, FriendPresence>;
  activeMatch: PongMatchState | null;
  onChallengeFriend: (
    targetUid: string,
    theme: PongThemeId
  ) => Promise<{ ok: boolean; error?: string }>;
  onStartPractice: (theme: PongThemeId) => void;
  onCreatePongRoom: (theme: PongThemeId) => Promise<{ ok: boolean; code?: string; error?: string }>;
  onJoinPongRoom: (code: string) => Promise<{ ok: boolean; error?: string }>;
  onMovePaddle: (matchId: string, y: number) => void;
  onChangeTheme: (matchId: string, theme: PongThemeId) => void;
  onRematch: (matchId: string) => void;
  onLeaveMatch: (matchId: string) => void;
  onRecordResult: (input: {
    matchId: string;
    player1Uid: string;
    player2Uid: string;
    winnerUid: string;
    player1Score: number;
    player2Score: number;
    theme: PongThemeId;
    isPracticeBot: boolean;
  }) => Promise<void>;
}

export const PingPongArenaTab: React.FC<PingPongArenaTabProps> = ({
  profile,
  friends,
  presenceMap,
  activeMatch,
  onChallengeFriend,
  onStartPractice,
  onCreatePongRoom,
  onJoinPongRoom,
  onMovePaddle,
  onChangeTheme,
  onRematch,
  onLeaveMatch,
  onRecordResult,
}) => {
  const [selectedTheme, setSelectedTheme] = useState<PongThemeId>('obsidian');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [challengeStatus, setChallengeStatus] = useState<string | null>(null);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [roomError, setRoomError] = useState<string | null>(null);
  const [copiedMatchCode, setCopiedMatchCode] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const matchRef = useRef<PongMatchState | null>(activeMatch);
  const trailRef = useRef<Array<{ x: number; y: number }>>([]);
  const particlesRef = useRef<Particle[]>([]);
  const lastHitIdRef = useRef<string | null>(null);
  const recordedMatchKeyRef = useRef<string | null>(null);
  const avatarImgCacheRef = useRef<Record<string, HTMLImageElement>>({});

  matchRef.current = activeMatch;

  const acceptedOnlineFriends = friends.filter(
    (f) => f.status === 'accepted' && presenceMap[f.profile.uid]?.online
  );

  // Cache avatar images for crisp canvas paddle badges
  useEffect(() => {
    if (!activeMatch) return;
    [activeMatch.player1, activeMatch.player2].forEach((p) => {
      if (p.photoUrl && !avatarImgCacheRef.current[p.uid]) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.src = p.photoUrl;
        avatarImgCacheRef.current[p.uid] = img;
      }
    });
  }, [activeMatch]);

  // Process hit particles, sound effects, haptics, and match completion persistence
  useEffect(() => {
    if (!activeMatch) {
      trailRef.current = [];
      particlesRef.current = [];
      return;
    }

    const isP2 = activeMatch.player2.uid === profile.uid;
    const hit = activeMatch.hitEvent;
    if (hit && hit.id !== lastHitIdRef.current) {
      lastHitIdRef.current = hit.id;
      const hx = isP2 ? 1 - hit.x : hit.x;
      const hy = hit.y;

      for (let i = 0; i < 16; i++) {
        const angle = (Math.PI * 2 * i) / 16 + Math.random() * 0.3;
        const speed = 0.004 + Math.random() * 0.011;
        particlesRef.current.push({
          x: hx,
          y: hy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: 1,
          color: hit.color,
        });
      }

      if (soundEnabled) playPongSound(hit.kind);
      if (hit.kind === 'paddle') triggerHaptic(10);
      if (hit.kind === 'score') triggerHaptic([16, 28]);
    }

    if (activeMatch.status === 'finished' && activeMatch.winnerUid) {
      const key = `${activeMatch.matchId}_${activeMatch.p1Score}_${activeMatch.p2Score}`;
      if (recordedMatchKeyRef.current !== key) {
        recordedMatchKeyRef.current = key;
        void onRecordResult({
          matchId: activeMatch.matchId,
          player1Uid: activeMatch.player1.uid,
          player2Uid: activeMatch.player2.uid,
          winnerUid: activeMatch.winnerUid,
          player1Score: activeMatch.p1Score,
          player2Score: activeMatch.p2Score,
          theme: activeMatch.theme,
          isPracticeBot: Boolean(activeMatch.player2.isBot),
        });
      }
    }
  }, [activeMatch, onRecordResult, profile.uid, soundEnabled]);

  // Canvas 60fps Renderer (Horizontal Left-vs-Right Table, vertical paddle motion along Y)
  useEffect(() => {
    if (!activeMatch) return;
    let rafId = 0;

    const renderFrame = () => {
      const canvas = canvasRef.current;
      const match = matchRef.current;
      if (!canvas || !match) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }

      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(300, Math.floor(rect.width));
      const h = Math.max(260, Math.floor(rect.height));

      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      const palette = THEMES[match.theme] || THEMES.obsidian;
      const isP2 = match.player2.uid === profile.uid;

      // Table Surface
      ctx.fillStyle = palette.bg;
      ctx.fillRect(0, 0, w, h);

      const pad = 10;
      ctx.fillStyle = palette.surface;
      ctx.strokeStyle = palette.line;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(pad, pad, w - pad * 2, h - pad * 2, 18);
      ctx.fill();
      ctx.stroke();

      // Center horizontal guide line & vertical dashed net
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(pad, h / 2);
      ctx.lineTo(w - pad, h / 2);
      ctx.stroke();

      ctx.save();
      ctx.strokeStyle = palette.net;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(w / 2, pad);
      ctx.lineTo(w / 2, h - pad);
      ctx.stroke();
      ctx.restore();

      // Perspective transform: current user is ALWAYS on Left paddle (x = 0.065)
      const leftPlayer = isP2 ? match.player2 : match.player1;
      const rightPlayer = isP2 ? match.player1 : match.player2;
      const leftY = isP2 ? match.p2Y : match.p1Y;
      const rightY = isP2 ? match.p1Y : match.p2Y;
      const bx = isP2 ? 1 - match.ballX : match.ballX;
      const by = match.ballY;

      // Trail update
      if (match.status === 'playing') {
        trailRef.current.push({ x: bx, y: by });
        if (trailRef.current.length > 14) trailRef.current.shift();
      }

      // Draw Ball Motion Trail
      for (let i = 0; i < trailRef.current.length; i++) {
        const pt = trailRef.current[i];
        const ratio = (i + 1) / trailRef.current.length;
        ctx.fillStyle = palette.ballColor;
        ctx.globalAlpha = ratio * 0.25;
        ctx.beginPath();
        ctx.arc(pt.x * w, pt.y * h, 3.5 + ratio * 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Draw Glowing Ball
      ctx.save();
      ctx.shadowColor = palette.ballColor;
      ctx.shadowBlur = 16;
      ctx.fillStyle = palette.ballColor;
      ctx.beginPath();
      ctx.arc(bx * w, by * h, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Draw Vertical Paddles + Avatar Badges
      const paddleW = 12;
      const paddleH = h * 0.25;

      const drawPaddleWithBadge = (
        cxNorm: number,
        cyNorm: number,
        color: string,
        playerInfo: PongMatchState['player1']
      ) => {
        const px = cxNorm * w - paddleW / 2;
        const py = cyNorm * h - paddleH / 2;

        ctx.save();
        ctx.shadowColor = color;
        ctx.shadowBlur = 14;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.roundRect(px, py, paddleW, paddleH, 6);
        ctx.fill();
        ctx.restore();

        const badgeR = 12;
        const badgeX = cxNorm * w;
        const badgeY =
          py > pad + badgeR * 2 + 8 ? py - badgeR - 6 : py + paddleH + badgeR + 6;
        const img = avatarImgCacheRef.current[playerInfo.uid];

        ctx.save();
        ctx.beginPath();
        ctx.arc(badgeX, badgeY, badgeR, 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();

        if (img && img.complete && img.naturalWidth > 0) {
          ctx.drawImage(img, badgeX - badgeR, badgeY - badgeR, badgeR * 2, badgeR * 2);
        } else {
          ctx.fillStyle = playerInfo.avatarColor;
          ctx.fillRect(badgeX - badgeR, badgeY - badgeR, badgeR * 2, badgeR * 2);
          ctx.fillStyle = '#FFFFFF';
          ctx.font = 'bold 9px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(getInitials(playerInfo.name), badgeX, badgeY);
        }
        ctx.restore();

        ctx.strokeStyle = 'rgba(255,255,255,0.6)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(badgeX, badgeY, badgeR, 0, Math.PI * 2);
        ctx.stroke();
      };

      drawPaddleWithBadge(0.065, leftY, palette.p1Color, leftPlayer);
      drawPaddleWithBadge(0.935, rightY, palette.p2Color, rightPlayer);

      // Update & Draw Particle Sparks
      const nextParticles: Particle[] = [];
      for (const p of particlesRef.current) {
        p.x += p.vx;
        p.y += p.vy;
        p.life -= 0.05;
        if (p.life > 0) {
          nextParticles.push(p);
          ctx.save();
          ctx.globalAlpha = p.life;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x * w, p.y * h, 2.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
      particlesRef.current = nextParticles;

      ctx.restore();
      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [activeMatch, profile.uid]);

  // Keyboard vertical paddle controls (ArrowUp / ArrowDown / W / S)
  useEffect(() => {
    if (!activeMatch || activeMatch.status !== 'playing') return;
    const isP2 = activeMatch.player2.uid === profile.uid;
    let cur = isP2 ? activeMatch.p2Y : activeMatch.p1Y;

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        cur = Math.max(0.125, cur - 0.06);
        onMovePaddle(activeMatch.matchId, cur);
      } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        e.preventDefault();
        cur = Math.min(0.875, cur + 0.06);
        onMovePaddle(activeMatch.matchId, cur);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [activeMatch, onMovePaddle, profile.uid]);

  const handlePointerInput = (clientY: number) => {
    if (!activeMatch || !canvasRef.current || activeMatch.status !== 'playing') return;
    const rect = canvasRef.current.getBoundingClientRect();
    const normY = (clientY - rect.top) / rect.height;
    const clamped = Math.max(0.125, Math.min(0.875, normY));
    onMovePaddle(activeMatch.matchId, clamped);
  };

  const handleCopyMatchCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // Fallback ignored
    }
    setCopiedMatchCode(true);
    setTimeout(() => setCopiedMatchCode(false), 2000);
  };

  const handleCreateRoom = async () => {
    setRoomError(null);
    const res = await onCreatePongRoom(selectedTheme);
    if (!res.ok) {
      setRoomError(res.error || 'Could not create Ping-Pong room.');
    }
  };

  const handleJoinRoomSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRoomError(null);
    if (!joinCodeInput.trim()) {
      setRoomError('Enter a 6-character Ping-Pong match code.');
      return;
    }
    const res = await onJoinPongRoom(joinCodeInput);
    if (!res.ok) {
      setRoomError(res.error || 'Match not found.');
    } else {
      setJoinCodeInput('');
    }
  };

  if (activeMatch) {
    const isP2 = activeMatch.player2.uid === profile.uid;
    const myInfo = isP2 ? activeMatch.player2 : activeMatch.player1;
    const oppInfo = isP2 ? activeMatch.player1 : activeMatch.player2;
    const myScore = isP2 ? activeMatch.p2Score : activeMatch.p1Score;
    const oppScore = isP2 ? activeMatch.p1Score : activeMatch.p2Score;
    const didIWin = activeMatch.winnerUid === profile.uid;

    return (
      <div className="flex-1 flex flex-col max-w-3xl mx-auto w-full px-3 sm:px-6 py-3 pb-20 lg:pb-6 min-h-0">
        {/* Live VS Scoreboard with Both Players' Photos */}
        <div className="rounded-2xl bg-[#121216] border border-white/[0.08] px-4 py-3 mb-3 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <AvatarBadge
              name={myInfo.name}
              photoUrl={myInfo.photoUrl}
              color={myInfo.avatarColor}
              size="md"
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">{myInfo.name}</p>
              <p className="text-[11px] font-mono text-zinc-400 truncate">@{myInfo.username}</p>
            </div>
          </div>

          <div className="flex items-center gap-3 px-3 shrink-0">
            <span className="font-mono text-2xl font-bold text-[#FB7185] tabular-nums">
              {myScore}
            </span>
            <span className="text-xs font-semibold text-zinc-500">VS</span>
            <span className="font-mono text-2xl font-bold text-cyan-400 tabular-nums">
              {oppScore}
            </span>
          </div>

          <div className="flex items-center justify-end gap-2.5 min-w-0 flex-1">
            <div className="min-w-0 text-right">
              <p className="text-xs font-semibold text-white truncate">{oppInfo.name}</p>
              <p className="text-[11px] font-mono text-zinc-400 truncate">@{oppInfo.username}</p>
            </div>
            <AvatarBadge
              name={oppInfo.name}
              photoUrl={oppInfo.photoUrl}
              color={oppInfo.avatarColor}
              size="md"
            />
          </div>
        </div>

        {/* Table Controls Strip (Theme Picker + Match Code + Sound + Exit) */}
        <div className="flex items-center justify-between gap-2 mb-2.5 shrink-0">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {(Object.keys(THEMES) as PongThemeId[]).map((tId) => (
              <button
                key={tId}
                type="button"
                onClick={() => onChangeTheme(activeMatch.matchId, tId)}
                className={`min-h-[36px] px-3 rounded-xl text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  activeMatch.theme === tId
                    ? 'bg-[#E11D48] text-white'
                    : 'bg-[#121216] border border-white/[0.08] text-zinc-400 hover:text-white'
                }`}
              >
                {THEMES[tId].label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {activeMatch.code && (
              <button
                type="button"
                onClick={() => void handleCopyMatchCode(activeMatch.code!)}
                className="min-h-[36px] px-2.5 rounded-xl bg-[#16161F] border border-white/[0.1] text-white font-mono text-[11px] flex items-center gap-1.5 cursor-pointer"
              >
                <span>{activeMatch.code}</span>
                {copiedMatchCode ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-cyan-400" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => setSoundEnabled((s) => !s)}
              aria-label={soundEnabled ? 'Mute sound effects' : 'Enable sound effects'}
              className="min-h-[36px] min-w-[36px] rounded-xl bg-[#121216] border border-white/[0.08] text-zinc-300 flex items-center justify-center cursor-pointer"
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => onLeaveMatch(activeMatch.matchId)}
              aria-label="Leave Ping-Pong match"
              className="min-h-[36px] min-w-[36px] rounded-xl bg-[#121216] border border-white/[0.08] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Interactive Touch-Drag Table Canvas */}
        <div className="relative flex-1 min-h-[280px] rounded-3xl overflow-hidden border border-white/[0.1] bg-[#09090D]">
          <canvas
            ref={canvasRef}
            onPointerDown={(e) => handlePointerInput(e.clientY)}
            onPointerMove={(e) => {
              if (e.buttons > 0 || e.pointerType === 'touch' || e.pointerType === 'mouse') {
                handlePointerInput(e.clientY);
              }
            }}
            className="w-full h-full touch-none block cursor-ns-resize"
          />

          {/* Waiting for Opponent Overlay (6-character match code) */}
          {activeMatch.status === 'waiting' && (
            <div className="absolute inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-6">
              <div className="max-w-xs w-full rounded-3xl bg-[#14141C] border border-white/[0.12] p-6 text-center space-y-4">
                <Gamepad2 className="w-9 h-9 text-cyan-400 mx-auto" />
                <div>
                  <h3 className="font-display text-lg font-bold text-white">
                    Waiting for Opponent...
                  </h3>
                  <p className="text-xs text-zinc-400 mt-1">
                    Share this 6-character code so a friend can join the Ping-Pong match immediately.
                  </p>
                </div>

                {activeMatch.code && (
                  <div className="rounded-2xl bg-[#09090B] border border-white/[0.1] p-3.5 flex items-center justify-between gap-3">
                    <span className="font-mono text-xl font-bold tracking-[0.18em] text-white">
                      {activeMatch.code}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyMatchCode(activeMatch.code!)}
                      className="min-h-[38px] px-3.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-zinc-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedMatchCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedMatchCode ? 'Copied' : 'Copy Code'}</span>
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => onLeaveMatch(activeMatch.matchId)}
                  className="w-full min-h-[42px] rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-zinc-300 cursor-pointer"
                >
                  Cancel Match
                </button>
              </div>
            </div>
          )}

          {/* Match Over & Instant Rematch Overlay */}
          {activeMatch.status === 'finished' && (
            <div className="absolute inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center p-6">
              <div className="max-w-xs w-full rounded-3xl bg-[#14141C] border border-white/[0.12] p-6 text-center space-y-4">
                <Trophy
                  className={`w-10 h-10 mx-auto ${
                    didIWin ? 'text-amber-400' : 'text-zinc-400'
                  }`}
                />
                <div className="flex justify-center">
                  <AvatarBadge
                    name={didIWin ? myInfo.name : oppInfo.name}
                    photoUrl={didIWin ? myInfo.photoUrl : oppInfo.photoUrl}
                    color={didIWin ? myInfo.avatarColor : oppInfo.avatarColor}
                    size="lg"
                  />
                </div>
                <div>
                  <h3 className="font-display text-xl font-bold text-white">
                    {didIWin ? 'Victory!' : `${oppInfo.name} Wins`}
                  </h3>
                  <p className="text-xs font-mono text-zinc-400 mt-1 tabular-nums">
                    Final Score: {myScore} – {oppScore}
                  </p>
                </div>

                <div className="flex flex-col gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onRematch(activeMatch.matchId)}
                    className="w-full min-h-[46px] rounded-xl bg-[#E11D48] hover:bg-[#BE123C] text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>
                      {activeMatch.rematchVotes.includes(profile.uid)
                        ? 'Waiting for Opponent...'
                        : 'Instant Rematch'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onLeaveMatch(activeMatch.matchId)}
                    className="w-full min-h-[42px] rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-zinc-300 text-xs font-medium cursor-pointer"
                  >
                    Back to Arena
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <p className="text-[11px] text-zinc-500 text-center mt-2 shrink-0">
          Drag up/down on the table (or use Arrow Up/Down / W/S) to move your paddle.
        </p>
      </div>
    );
  }

  // Pre-Match Challenge Arena Lobby
  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 max-w-5xl mx-auto w-full space-y-6 pb-24 lg:pb-8">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left Arena Showcase */}
        <div className="lg:col-span-6 rounded-3xl overflow-hidden bg-[#121216] border border-white/[0.08] relative min-h-[300px] flex flex-col justify-end">
          <img
            src="/src/assets/images/pingpong_table_obsidian_1796170622028.jpg"
            alt="Obsidian neon Ping-Pong arena"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover opacity-80"
          />
          <div
            className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/70 to-transparent"
            aria-hidden="true"
          />
          <div className="relative z-10 p-6 space-y-3">
            <p className="text-xs font-medium text-cyan-300">
              60fps Real-Time Arena · First to 7
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
              1v1 Neon Ping-Pong
            </h1>
            <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
              Play solo vs AI Bot anytime, create a 6-character match code for a friend, or challenge an online friend directly.
            </p>

            <div className="flex flex-wrap gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => onStartPractice(selectedTheme)}
                className="min-h-[46px] px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-zinc-950 font-display font-bold text-xs inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Gamepad2 className="w-4 h-4" />
                <span>Practice vs Bot</span>
              </button>

              <button
                type="button"
                onClick={() => void handleCreateRoom()}
                className="min-h-[46px] px-4 rounded-xl bg-[#E11D48] hover:bg-[#BE123C] text-white font-display font-bold text-xs inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <KeyRound className="w-4 h-4" />
                <span>Create 1v1 Code</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Theme Picker + Join by Code + Challenge Online Friends */}
        <div className="lg:col-span-6 flex flex-col gap-5">
          {/* Join 1v1 Match by Code */}
          <section className="rounded-3xl bg-[#121216] border border-white/[0.08] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-white">
                Join 1v1 Match by Code
              </h2>
              <span className="text-[11px] font-mono text-zinc-400">e.g. PP4829</span>
            </div>
            <form onSubmit={handleJoinRoomSubmit} className="flex gap-2">
              <input
                type="text"
                maxLength={10}
                value={joinCodeInput}
                onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                placeholder="Enter Ping-Pong code..."
                className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-[#09090B] border border-white/[0.1] font-mono text-sm tracking-[0.16em] uppercase text-white focus:outline-none focus:border-cyan-500"
              />
              <button
                type="submit"
                className="min-h-[44px] px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-zinc-950 text-xs font-bold cursor-pointer"
              >
                Join Match
              </button>
            </form>
            {roomError && <p className="text-xs text-rose-400">{roomError}</p>}
          </section>

          {/* Table Skins */}
          <section className="rounded-3xl bg-[#121216] border border-white/[0.08] p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Palette className="w-4 h-4 text-[#FB7185]" />
              <h2 className="font-display text-sm font-semibold text-white">Table Skin</h2>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(THEMES) as PongThemeId[]).map((tId) => {
                const t = THEMES[tId];
                return (
                  <button
                    key={tId}
                    type="button"
                    onClick={() => setSelectedTheme(tId)}
                    className={`min-h-[46px] px-3.5 rounded-xl border text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                      selectedTheme === tId
                        ? 'bg-white/[0.1] border-[#E11D48] text-white'
                        : 'bg-[#09090B] border-white/[0.07] text-zinc-400 hover:text-white'
                    }`}
                  >
                    <span
                      className="w-4 h-4 rounded-full shrink-0 border border-white/20"
                      style={{ backgroundColor: t.p1Color }}
                    />
                    <span className="text-xs font-medium truncate">{t.label}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Challenge Online Friends */}
          <section className="flex-1 rounded-3xl bg-[#121216] border border-white/[0.08] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-white">
                Challenge Online Friends
              </h2>
              <span className="text-xs font-mono text-zinc-400 tabular-nums">
                {profile.pingPongWins}W – {profile.pingPongLosses}L
              </span>
            </div>

            {challengeStatus && (
              <p className="text-xs text-cyan-300 bg-cyan-500/10 border border-cyan-500/20 rounded-xl px-3.5 py-2.5">
                {challengeStatus}
              </p>
            )}

            {acceptedOnlineFriends.length === 0 ? (
              <div className="py-6 text-center space-y-1.5">
                <p className="text-xs font-medium text-zinc-300">
                  No friends online right now
                </p>
                <p className="text-xs text-zinc-500">
                  Start Practice vs Bot or create a 1v1 code to share with a friend.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {acceptedOnlineFriends.map((f) => (
                  <div
                    key={f.profile.uid}
                    className="p-3 rounded-2xl bg-[#09090B] border border-white/[0.07] flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <AvatarBadge
                        name={f.profile.displayName}
                        photoUrl={f.profile.photoUrl}
                        color={f.profile.avatarColor}
                        size="md"
                        online
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">
                          {f.profile.displayName}
                        </p>
                        <p className="text-xs font-mono text-zinc-400 tabular-nums">
                          {f.profile.pingPongWins}W · {f.profile.pingPongLosses}L
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={async () => {
                        triggerHaptic(12);
                        const res = await onChallengeFriend(f.profile.uid, selectedTheme);
                        if (res.ok) {
                          setChallengeStatus(`Challenge sent to ${f.profile.displayName}!`);
                        } else {
                          setChallengeStatus(res.error || 'Could not challenge friend.');
                        }
                      }}
                      className="min-h-[42px] px-4 rounded-xl bg-[#E11D48] hover:bg-[#BE123C] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Challenge
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
