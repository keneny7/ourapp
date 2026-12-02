import { useCallback, useEffect, useRef, useState } from 'react';
import {
  arrayUnion,
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  FirestorePongRoom,
  PongChallengeNotification,
  PongHitEvent,
  PongMatchState,
  PongThemeId,
  UserProfile,
} from '../types/tmovies';
import { triggerHaptic } from '../utils/imageUpload';
import { playPongSound } from '../utils/soundFx';
import { generateInviteCode, normalizeInviteCode } from './useFirestoreTheater';

const TARGET_SCORE = 7;
const PADDLE_HALF_H = 0.125;

function toMatchState(room: FirestorePongRoom): PongMatchState {
  const hitEvent: PongHitEvent | null =
    room.lastHitKind && room.lastHitKind !== 'none'
      ? {
          id: room.lastHitId,
          x: room.lastHitX,
          y: room.lastHitY,
          kind: room.lastHitKind,
          color: room.lastHitColor || '#FFFFFF',
        }
      : null;

  return {
    matchId: room.code,
    code: room.code,
    isBotMatch: false,
    theme: room.theme,
    status: room.status,
    player1: {
      uid: room.hostUid,
      name: room.player1Name,
      username: room.player1Username,
      photoUrl: room.player1Photo,
      avatarColor: room.player1Color,
      wins: room.player1Wins,
      losses: room.player1Losses,
    },
    player2: {
      uid: room.guestUid || 'waiting',
      name: room.player2Name || 'Waiting for Opponent...',
      username: room.player2Username || 'invite_code',
      photoUrl: room.player2Photo || '',
      avatarColor: room.player2Color || '#06B6D4',
      wins: room.player2Wins || 0,
      losses: room.player2Losses || 0,
    },
    p1Y: room.p1Y,
    p2Y: room.p2Y,
    ballX: room.ballX,
    ballY: room.ballY,
    ballVX: room.ballVX,
    ballVY: room.ballVY,
    p1Score: room.p1Score,
    p2Score: room.p2Score,
    targetScore: room.targetScore,
    winnerUid: room.winnerUid || null,
    hitEvent,
    rematchVotes: room.rematchVotes || [],
  };
}

export function useFirestorePingPong(
  profile: UserProfile | null,
  onEnterPongTab: () => void
) {
  const [activeMatch, setActiveMatch] = useState<PongMatchState | null>(null);
  const [activePongCode, setActivePongCode] = useState<string | null>(null);
  const [pongChallenges, setPongChallenges] = useState<PongChallengeNotification[]>([]);

  const profileRef = useRef<UserProfile | null>(profile);
  const matchRef = useRef<PongMatchState | null>(null);
  const localHostYRef = useRef(0.5);
  const localGuestYRef = useRef(0.5);
  const lastGuestSyncAtRef = useRef(0);
  const lastHostSyncAtRef = useRef(0);
  const lastSyncedGuestYRef = useRef(0.5);
  const onEnterPongRef = useRef(onEnterPongTab);

  profileRef.current = profile;
  matchRef.current = activeMatch;
  onEnterPongRef.current = onEnterPongTab;

  // Listen to incoming Ping-Pong challenges in real time via Firestore
  useEffect(() => {
    if (!profile) {
      setPongChallenges([]);
      return;
    }

    const q = query(
      collection(db, 'pongChallenges'),
      where('toUid', '==', profile.uid)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: PongChallengeNotification[] = [];
        snap.docs.forEach((d) => {
          const data = d.data() as {
            fromUid: string;
            fromName: string;
            fromUsername: string;
            fromPhotoUrl: string;
            fromColor: string;
            matchCode: string;
            theme: PongThemeId;
            status: string;
          };
          if (data.status === 'pending') {
            list.push({
              challengeId: d.id,
              fromUid: data.fromUid,
              fromName: data.fromName,
              fromUsername: data.fromUsername,
              fromPhotoUrl: data.fromPhotoUrl,
              fromColor: data.fromColor,
              matchCode: data.matchCode,
              theme: data.theme || 'obsidian',
              createdAt: Date.now(),
            });
          }
        });
        if (list.length > 0) {
          playPongSound('notify');
        }
        setPongChallenges(list);
      },
      (err) => {
        console.error('Pong challenges listener error:', err);
      }
    );
    return unsub;
  }, [profile?.uid]); // eslint-disable-line react-hooks/exhaustive-deps

  // Subscribe to active Firestore pongRooms/{code} document
  useEffect(() => {
    if (!activePongCode || !profile) return;

    const roomRef = doc(db, 'pongRooms', activePongCode);
    const unsub = onSnapshot(
      roomRef,
      (snap) => {
        if (!snap.exists()) {
          setActiveMatch(null);
          setActivePongCode(null);
          return;
        }

        const remote = toMatchState(snap.data() as FirestorePongRoom);
        const isHost = remote.player1.uid === profile.uid;

        setActiveMatch((prev) => {
          if (!prev || prev.matchId !== remote.matchId) {
            localHostYRef.current = remote.p1Y;
            localGuestYRef.current = remote.p2Y;
            return remote;
          }

          if (isHost) {
            // Host keeps its authoritative live physics while playing; pulls guest paddle, status transition, theme, rematchVotes
            if (prev.status === 'playing' && remote.status === 'playing') {
              return {
                ...prev,
                player2: remote.player2,
                p2Y: remote.p2Y,
                theme: remote.theme,
                rematchVotes: remote.rematchVotes,
              };
            }
            return remote;
          }

          // Guest pulls host ball/scores/p1Y while preserving its own instant local p2Y
          return {
            ...remote,
            p2Y: localGuestYRef.current,
          };
        });
      },
      (err) => {
        console.error('Pong room snapshot error:', err);
      }
    );

    return unsub;
  }, [activePongCode, profile?.uid]); // eslint-disable-line react-hooks/exhaustive-deps

  // 60fps Physics Loop:
  // - Practice Bot: local host physics + AI right paddle
  // - Online Host: authoritative physics + throttled Firestore writes (~95ms + immediate on hit/score)
  // - Online Guest: smooth local ball interpolation between snapshots
  useEffect(() => {
    if (!activeMatch || activeMatch.status !== 'playing' || !profile) return;

    const isBot = Boolean(activeMatch.isBotMatch);
    const isHost = isBot || activeMatch.player1.uid === profile.uid;

    let rafId = 0;
    let lastTime = performance.now();

    // Mutable physics state tracked across frames for smooth 60fps updates
    let ballX = activeMatch.ballX;
    let ballY = activeMatch.ballY;
    let ballVX = activeMatch.ballVX;
    let ballVY = activeMatch.ballVY;
    let p1Score = activeMatch.p1Score;
    let p2Score = activeMatch.p2Score;
    let p2YBot = activeMatch.p2Y;
    let serveDir = ballVX >= 0 ? 1 : -1;

    const resetBall = (dir: number) => {
      ballX = 0.5;
      ballY = 0.5;
      const angle = (Math.random() - 0.5) * 0.7;
      const speed = 0.58; // normalized units/sec
      ballVX = Math.cos(angle) * speed * dir;
      ballVY = Math.sin(angle) * speed;
    };

    // Ensure velocity is in normalized units/sec (~0.58)
    if (Math.abs(ballVX) < 0.1) {
      ballVX = 0.56 * serveDir;
      ballVY = 0.28;
    }

    const pushHostToFirestore = (
      nextStatus: 'playing' | 'finished',
      winnerUid: string,
      hit?: { kind: 'paddle' | 'wall' | 'score'; x: number; y: number; color: string }
    ) => {
      if (isBot || !activePongCode) return;
      const hitId = hit ? `hit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` : undefined;
      const updatePayload: Record<string, unknown> = {
        p1Y: localHostYRef.current,
        ballX,
        ballY,
        ballVX,
        ballVY,
        p1Score,
        p2Score,
        status: nextStatus,
        winnerUid,
        updatedAt: serverTimestamp(),
      };
      if (hit && hitId) {
        updatePayload.lastHitId = hitId;
        updatePayload.lastHitKind = hit.kind;
        updatePayload.lastHitX = hit.x;
        updatePayload.lastHitY = hit.y;
        updatePayload.lastHitColor = hit.color;
      }
      lastHostSyncAtRef.current = performance.now();
      void updateDoc(doc(db, 'pongRooms', activePongCode), updatePayload).catch(() => {});
    };

    const tick = (now: number) => {
      const dt = Math.min(0.04, Math.max(0.004, (now - lastTime) / 1000));
      lastTime = now;

      const latest = matchRef.current;
      if (!latest || latest.status !== 'playing') return;

      if (!isHost) {
        // Guest: smoothly extrapolate ball from latest snapshot values
        setActiveMatch((prev) => {
          if (!prev || prev.status !== 'playing') return prev;
          let nx = prev.ballX + prev.ballVX * dt;
          let ny = prev.ballY + prev.ballVY * dt;
          let nvy = prev.ballVY;
          if (ny < 0.04) {
            ny = 0.04;
            nvy = Math.abs(nvy);
          } else if (ny > 0.96) {
            ny = 0.96;
            nvy = -Math.abs(nvy);
          }
          nx = Math.max(0.03, Math.min(0.97, nx));
          return {
            ...prev,
            p2Y: localGuestYRef.current,
            ballX: nx,
            ballY: ny,
            ballVY: nvy,
          };
        });
        rafId = requestAnimationFrame(tick);
        return;
      }

      // Host / Bot physics
      const p1Y = localHostYRef.current;
      if (isBot) {
        // Smooth competitive AI paddle tracking ballY
        const diff = ballY - p2YBot;
        const maxBotStep = 0.72 * dt;
        p2YBot = Math.max(
          PADDLE_HALF_H,
          Math.min(1 - PADDLE_HALF_H, p2YBot + Math.sign(diff) * Math.min(Math.abs(diff), maxBotStep))
        );
      }
      const p2Y = isBot ? p2YBot : latest.p2Y;

      ballX += ballVX * dt;
      ballY += ballVY * dt;

      let hitEvent: { kind: 'paddle' | 'wall' | 'score'; x: number; y: number; color: string } | undefined;

      // Top / bottom wall bounce
      if (ballY <= 0.04) {
        ballY = 0.04;
        ballVY = Math.abs(ballVY);
        hitEvent = { kind: 'wall', x: ballX, y: ballY, color: '#94A3B8' };
      } else if (ballY >= 0.96) {
        ballY = 0.96;
        ballVY = -Math.abs(ballVY);
        hitEvent = { kind: 'wall', x: ballX, y: ballY, color: '#94A3B8' };
      }

      // Left paddle (Player 1 / Host) collision at x ~ 0.065
      if (ballVX < 0 && ballX <= 0.08 && ballX >= 0.035 && Math.abs(ballY - p1Y) <= PADDLE_HALF_H + 0.03) {
        ballX = 0.08;
        const rel = (ballY - p1Y) / PADDLE_HALF_H;
        const speed = Math.min(1.08, Math.hypot(ballVX, ballVY) * 1.05);
        const angle = rel * 0.95;
        ballVX = Math.cos(angle) * speed;
        ballVY = Math.sin(angle) * speed;
        hitEvent = { kind: 'paddle', x: ballX, y: ballY, color: '#E11D48' };
      }

      // Right paddle (Player 2 / Guest or Bot) collision at x ~ 0.935
      if (ballVX > 0 && ballX >= 0.92 && ballX <= 0.965 && Math.abs(ballY - p2Y) <= PADDLE_HALF_H + 0.03) {
        ballX = 0.92;
        const rel = (ballY - p2Y) / PADDLE_HALF_H;
        const speed = Math.min(1.08, Math.hypot(ballVX, ballVY) * 1.05);
        const angle = rel * 0.95;
        ballVX = -Math.cos(angle) * speed;
        ballVY = Math.sin(angle) * speed;
        hitEvent = { kind: 'paddle', x: ballX, y: ballY, color: '#06B6D4' };
      }

      let nextStatus: 'playing' | 'finished' = 'playing';
      let winnerUid = '';

      // Scoring
      if (ballX < 0.015) {
        p2Score += 1;
        hitEvent = { kind: 'score', x: 0.04, y: ballY, color: '#06B6D4' };
        serveDir = 1;
        if (p2Score >= TARGET_SCORE) {
          nextStatus = 'finished';
          winnerUid = latest.player2.uid;
        } else {
          resetBall(serveDir);
        }
      } else if (ballX > 0.985) {
        p1Score += 1;
        hitEvent = { kind: 'score', x: 0.96, y: ballY, color: '#E11D48' };
        serveDir = -1;
        if (p1Score >= TARGET_SCORE) {
          nextStatus = 'finished';
          winnerUid = latest.player1.uid;
        } else {
          resetBall(serveDir);
        }
      }

      const nextHitObj: PongHitEvent | null = hitEvent
        ? {
            id: `hit_${now}_${Math.random().toString(36).slice(2, 6)}`,
            ...hitEvent,
          }
        : latest.hitEvent;

      setActiveMatch((prev) =>
        prev
          ? {
              ...prev,
              p1Y,
              p2Y,
              ballX,
              ballY,
              ballVX,
              ballVY,
              p1Score,
              p2Score,
              status: nextStatus,
              winnerUid: winnerUid || null,
              hitEvent: nextHitObj,
            }
          : prev
      );

      // Sync to Firestore every ~95ms or immediately on hit/score/finish
      if (!isBot && (hitEvent || nextStatus === 'finished' || now - lastHostSyncAtRef.current >= 95)) {
        pushHostToFirestore(nextStatus, winnerUid, hitEvent);
      }

      if (nextStatus === 'playing') {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [activeMatch?.matchId, activeMatch?.status, activePongCode, profile?.uid]); // eslint-disable-line react-hooks/exhaustive-deps

  // Host handles automatic rematch reset once both players have voted
  useEffect(() => {
    if (
      !activeMatch ||
      !activePongCode ||
      activeMatch.isBotMatch ||
      !profile ||
      activeMatch.player1.uid !== profile.uid
    ) {
      return;
    }

    if (activeMatch.status === 'finished' && activeMatch.rematchVotes.length >= 2) {
      void updateDoc(doc(db, 'pongRooms', activePongCode), {
        status: 'playing',
        p1Score: 0,
        p2Score: 0,
        winnerUid: '',
        ballX: 0.5,
        ballY: 0.5,
        ballVX: 0.56,
        ballVY: 0.24,
        lastHitId: '',
        lastHitKind: 'none',
        rematchVotes: [],
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  }, [activeMatch, activePongCode, profile]);

  const startPractice = useCallback((theme: PongThemeId) => {
    const user = profileRef.current;
    if (!user) return;
    triggerHaptic(14);
    setActivePongCode(null);
    localHostYRef.current = 0.5;
    localGuestYRef.current = 0.5;

    setActiveMatch({
      matchId: `bot_${Date.now()}`,
      isBotMatch: true,
      theme,
      status: 'playing',
      player1: {
        uid: user.uid,
        name: user.displayName,
        username: user.username,
        photoUrl: user.photoUrl,
        avatarColor: user.avatarColor,
        wins: user.pingPongWins,
        losses: user.pingPongLosses,
      },
      player2: {
        uid: 'tmovies_bot',
        name: 'Tmovies AI Pro',
        username: 'ai_bot',
        photoUrl: '',
        avatarColor: '#06B6D4',
        wins: 99,
        losses: 12,
        isBot: true,
      },
      p1Y: 0.5,
      p2Y: 0.5,
      ballX: 0.5,
      ballY: 0.5,
      ballVX: 0.58,
      ballVY: 0.28,
      p1Score: 0,
      p2Score: 0,
      targetScore: TARGET_SCORE,
      winnerUid: null,
      hitEvent: null,
      rematchVotes: [],
    });
  }, []);

  const createPongRoom = useCallback(async (theme: PongThemeId): Promise<{ ok: boolean; code?: string; error?: string }> => {
    const user = profileRef.current;
    if (!user) return { ok: false, error: 'Sign in required.' };

    const code = generateInviteCode('PP');
    const roomDoc: FirestorePongRoom = {
      code,
      hostUid: user.uid,
      guestUid: '',
      status: 'waiting',
      theme,
      player1Name: user.displayName,
      player1Username: user.username,
      player1Photo: user.photoUrl,
      player1Color: user.avatarColor,
      player1Wins: user.pingPongWins,
      player1Losses: user.pingPongLosses,
      player2Name: 'Waiting for Opponent...',
      player2Username: 'invite_code',
      player2Photo: '',
      player2Color: '#06B6D4',
      player2Wins: 0,
      player2Losses: 0,
      p1Y: 0.5,
      p2Y: 0.5,
      ballX: 0.5,
      ballY: 0.5,
      ballVX: 0.58,
      ballVY: 0.28,
      p1Score: 0,
      p2Score: 0,
      targetScore: TARGET_SCORE,
      winnerUid: '',
      lastHitId: '',
      lastHitKind: 'none',
      lastHitX: 0.5,
      lastHitY: 0.5,
      lastHitColor: '#FFFFFF',
      rematchVotes: [],
    };

    localHostYRef.current = 0.5;
    localGuestYRef.current = 0.5;
    setActiveMatch(toMatchState(roomDoc));
    setActivePongCode(code);

    try {
      await setDoc(doc(db, 'pongRooms', code), {
        ...roomDoc,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { ok: true, code };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `pongRooms/${code}`);
    }
  }, []);

  const joinPongRoom = useCallback(async (rawCode: string): Promise<{ ok: boolean; error?: string }> => {
    const user = profileRef.current;
    if (!user) return { ok: false, error: 'Sign in required.' };

    const normalized = normalizeInviteCode(rawCode);
    if (normalized.length < 4) {
      return { ok: false, error: 'Enter a valid 6-character Ping-Pong code.' };
    }

    try {
      const ref = doc(db, 'pongRooms', normalized);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        return { ok: false, error: `Match "${normalized}" not found.` };
      }

      const data = snap.data() as FirestorePongRoom;
      if (data.hostUid === user.uid || data.guestUid === user.uid) {
        setActivePongCode(normalized);
        setActiveMatch(toMatchState(data));
        return { ok: true };
      }

      if (data.status !== 'waiting' || data.guestUid) {
        return { ok: false, error: 'This Ping-Pong match is already full.' };
      }

      await updateDoc(ref, {
        guestUid: user.uid,
        player2Name: user.displayName,
        player2Username: user.username,
        player2Photo: user.photoUrl,
        player2Color: user.avatarColor,
        player2Wins: user.pingPongWins,
        player2Losses: user.pingPongLosses,
        status: 'playing',
        updatedAt: serverTimestamp(),
      });

      localGuestYRef.current = 0.5;
      setActivePongCode(normalized);
      return { ok: true };
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `pongRooms/${normalized}`);
    }
  }, []);

  const challengeFriend = useCallback(
    async (targetUid: string, theme: PongThemeId): Promise<{ ok: boolean; error?: string }> => {
      const user = profileRef.current;
      if (!user) return { ok: false, error: 'Sign in required.' };
      const created = await createPongRoom(theme);
      if (!created.ok || !created.code) {
        return { ok: false, error: created.error || 'Could not create match.' };
      }

      const challengeId = `pch_${user.uid}_${targetUid}_${Date.now()}`;
      try {
        await setDoc(doc(db, 'pongChallenges', challengeId), {
          fromUid: user.uid,
          fromName: user.displayName,
          fromUsername: user.username,
          fromPhotoUrl: user.photoUrl,
          fromColor: user.avatarColor,
          toUid: targetUid,
          matchCode: created.code,
          theme,
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return { ok: true };
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `pongChallenges/${challengeId}`);
      }
    },
    [createPongRoom]
  );

  const respondChallenge = useCallback(
    async (challenge: PongChallengeNotification, accept: boolean) => {
      triggerHaptic(accept ? 16 : 8);
      try {
        await updateDoc(doc(db, 'pongChallenges', challenge.challengeId), {
          status: accept ? 'accepted' : 'declined',
          updatedAt: serverTimestamp(),
        });
        setPongChallenges((prev) =>
          prev.filter((c) => c.challengeId !== challenge.challengeId)
        );
        if (accept && challenge.matchCode) {
          const joined = await joinPongRoom(challenge.matchCode);
          if (joined.ok) {
            onEnterPongRef.current();
          }
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `pongChallenges/${challenge.challengeId}`);
      }
    },
    [joinPongRoom]
  );

  const movePaddle = useCallback(
    (matchId: string, y: number) => {
      const user = profileRef.current;
      const cur = matchRef.current;
      if (!user || !cur || cur.matchId !== matchId) return;

      const clamped = Math.max(PADDLE_HALF_H, Math.min(1 - PADDLE_HALF_H, y));
      const isHost = cur.isBotMatch || cur.player1.uid === user.uid;

      if (isHost) {
        localHostYRef.current = clamped;
        setActiveMatch((prev) => (prev ? { ...prev, p1Y: clamped } : prev));
      } else {
        localGuestYRef.current = clamped;
        setActiveMatch((prev) => (prev ? { ...prev, p2Y: clamped } : prev));
        const now = performance.now();
        if (
          activePongCode &&
          now - lastGuestSyncAtRef.current >= 85 &&
          Math.abs(clamped - lastSyncedGuestYRef.current) > 0.008
        ) {
          lastGuestSyncAtRef.current = now;
          lastSyncedGuestYRef.current = clamped;
          void updateDoc(doc(db, 'pongRooms', activePongCode), {
            p2Y: clamped,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      }
    },
    [activePongCode]
  );

  const changeTheme = useCallback(
    async (_matchId: string, theme: PongThemeId) => {
      setActiveMatch((prev) => (prev ? { ...prev, theme } : prev));
      if (activePongCode) {
        void updateDoc(doc(db, 'pongRooms', activePongCode), {
          theme,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    },
    [activePongCode]
  );

  const requestRematch = useCallback(
    (_matchId: string) => {
      const user = profileRef.current;
      const cur = matchRef.current;
      if (!user || !cur) return;
      triggerHaptic(14);

      if (cur.isBotMatch) {
        localHostYRef.current = 0.5;
        setActiveMatch({
          ...cur,
          status: 'playing',
          p1Score: 0,
          p2Score: 0,
          p1Y: 0.5,
          p2Y: 0.5,
          ballX: 0.5,
          ballY: 0.5,
          ballVX: 0.58,
          ballVY: 0.28,
          winnerUid: null,
          hitEvent: null,
          rematchVotes: [],
        });
        return;
      }

      if (activePongCode) {
        void updateDoc(doc(db, 'pongRooms', activePongCode), {
          rematchVotes: arrayUnion(user.uid),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    },
    [activePongCode]
  );

  const leaveMatch = useCallback((_matchId: string) => {
    setActivePongCode(null);
    setActiveMatch(null);
  }, []);

  return {
    activeMatch,
    pongChallenges,
    startPractice,
    createPongRoom,
    joinPongRoom,
    challengeFriend,
    respondChallenge,
    movePaddle,
    changeTheme,
    requestRematch,
    leaveMatch,
  };
}
