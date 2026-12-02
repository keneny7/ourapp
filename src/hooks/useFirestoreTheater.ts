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
import { toTimestampMillis } from './useTmoviesAuthAndFriends';
import type {
  FirestoreTheaterMessage,
  FirestoreTheaterRoom,
  JoinRequestNotification,
  RoomPrivacy,
  TheaterSyncTab,
  UserProfile,
} from '../types/tmovies';
import { extractYouTubeId, isDirectVideoUrl, looksLikeUrl } from '../utils/mediaParser';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateInviteCode(prefix = 'TM'): string {
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return `${prefix}${suffix}`;
}

export function normalizeInviteCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s-]+/g, '');
}

export function normalizeExternalUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'https://www.wikipedia.org';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function useFirestoreTheater(
  profile: UserProfile | null,
  onUpdateUserRoomPresence: (roomCode: string, watchingTitle: string, watchingSource: string) => Promise<void>,
  onAutoEnterTheater: () => void
) {
  const [room, setRoom] = useState<FirestoreTheaterRoom | null>(null);
  const [messages, setMessages] = useState<FirestoreTheaterMessage[]>([]);
  const [activeCode, setActiveCode] = useState<string | null>(null);
  const [pendingSearchQuery, setPendingSearchQuery] = useState<string>('');
  const [joinRequests, setJoinRequests] = useState<JoinRequestNotification[]>([]);
  const [roomError, setRoomError] = useState<string | null>(null);

  const profileRef = useRef<UserProfile | null>(profile);
  const onEnterRef = useRef(onAutoEnterTheater);
  profileRef.current = profile;
  onEnterRef.current = onAutoEnterTheater;

  // Listen to active theater room document in real time
  useEffect(() => {
    if (!activeCode || !profile) {
      setRoom(null);
      setMessages([]);
      return;
    }

    const roomRef = doc(db, 'rooms', activeCode);
    const unsubRoom = onSnapshot(
      roomRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as FirestoreTheaterRoom;
          setRoom(data);
          const sourceLabel =
            data.activeTab === 'youtube'
              ? 'youtube'
              : data.activeTab === 'browser' && isDirectVideoUrl(data.browserUrl)
                ? 'direct'
                : 'web';
          void onUpdateUserRoomPresence(data.code, data.title || 'Theater Room', sourceLabel);
        } else {
          setRoom(null);
        }
      },
      (err) => {
        console.error('Room snapshot error:', err);
      }
    );

    const msgQuery = query(
      collection(db, 'rooms', activeCode, 'messages'),
      where('roomCode', '==', activeCode)
    );
    const unsubMsgs = onSnapshot(
      msgQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as FirestoreTheaterMessage)
          .sort((a, b) => {
            const ta = toTimestampMillis(a.createdAt);
            const tb = toTimestampMillis(b.createdAt);
            if (ta !== tb) return ta - tb;
            return a.id.localeCompare(b.id);
          })
          .slice(-100);
        setMessages(list);
      },
      (err) => {
        console.error('Messages snapshot error:', err);
      }
    );

    return () => {
      unsubRoom();
      unsubMsgs();
    };
  }, [activeCode, Boolean(profile)]); // eslint-disable-line react-hooks/exhaustive-deps

  // Listen to incoming Ask-to-Join requests (as host) and approved join requests (as requester)
  useEffect(() => {
    if (!profile) {
      setJoinRequests([]);
      return;
    }

    const incomingQ = query(
      collection(db, 'joinRequests'),
      where('toUid', '==', profile.uid)
    );
    const unsubIn = onSnapshot(
      incomingQ,
      (snap) => {
        const list: JoinRequestNotification[] = [];
        snap.docs.forEach((d) => {
          const data = d.data() as {
            fromUid: string;
            fromName: string;
            fromUsername: string;
            fromPhotoUrl: string;
            fromColor: string;
            roomCode: string;
            status: string;
          };
          if (data.status === 'pending') {
            list.push({
              requestId: d.id,
              fromUid: data.fromUid,
              fromName: data.fromName,
              fromUsername: data.fromUsername,
              fromPhotoUrl: data.fromPhotoUrl,
              fromColor: data.fromColor,
              roomCode: data.roomCode,
              createdAt: Date.now(),
            });
          }
        });
        setJoinRequests(list);
      },
      (err) => {
        console.error('Join requests listener error:', err);
      }
    );

    const approvedSeen = new Set<string>();
    const outgoingQ = query(
      collection(db, 'joinRequests'),
      where('fromUid', '==', profile.uid)
    );
    const unsubOut = onSnapshot(
      outgoingQ,
      (snap) => {
        snap.docs.forEach((d) => {
          const data = d.data() as { roomCode: string; status: string };
          if (data.status === 'approved' && !approvedSeen.has(d.id)) {
            approvedSeen.add(d.id);
            setActiveCode(data.roomCode);
            onEnterRef.current();
          }
        });
      },
      (err) => {
        console.error('Outgoing join requests error:', err);
      }
    );

    return () => {
      unsubIn();
      unsubOut();
    };
  }, [profile?.uid]); // eslint-disable-line react-hooks/exhaustive-deps

  const createRoomInFirestore = useCallback(
    async (options: { isSolo: boolean; initialInput?: string }): Promise<{ ok: boolean; code?: string; error?: string }> => {
      const user = profileRef.current;
      if (!user) return { ok: false, error: 'Please sign in first.' };

      const code = generateInviteCode('TM');
      const raw = (options.initialInput || '').trim();

      let activeTab: TheaterSyncTab = 'youtube';
      let youtubeUrl = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
      let youtubeEmbedUrl = 'https://www.youtube.com/embed/aqz-KE-bpKQ';
      let videoId = 'aqz-KE-bpKQ';
      let browserUrl = 'https://archive.org/details/feature_films';
      let title = options.isSolo ? 'Solo Screening Room' : `Room ${code}`;
      let isPlaying = false;

      if (raw) {
        const ytId = extractYouTubeId(raw);
        if (ytId) {
          activeTab = 'youtube';
          videoId = ytId;
          youtubeUrl = `https://www.youtube.com/watch?v=${ytId}`;
          youtubeEmbedUrl = `https://www.youtube.com/embed/${ytId}`;
          title = `YouTube Video (${ytId})`;
          isPlaying = true;
        } else if (looksLikeUrl(raw)) {
          activeTab = 'browser';
          browserUrl = normalizeExternalUrl(raw);
          title = browserUrl.replace(/^https?:\/\/(www\.)?/, '').slice(0, 80);
          isPlaying = isDirectVideoUrl(browserUrl);
        } else {
          activeTab = 'search';
          title = `Search: ${raw.slice(0, 80)}`;
          setPendingSearchQuery(raw);
        }
      }

      const payload: FirestoreTheaterRoom = {
        code,
        hostUid: user.uid,
        hostName: user.displayName,
        isSolo: options.isSolo,
        controlMode: 'shared',
        activeTab,
        youtubeUrl,
        youtubeEmbedUrl,
        videoId,
        browserUrl,
        title,
        isPlaying,
        currentTime: 0,
        playbackRate: 1,
        updatedByUid: user.uid,
        updatedByName: user.displayName,
        memberUids: [user.uid],
      };

      // Optimistically open theater immediately so UI is instant
      setRoomError(null);
      setRoom(payload);
      setActiveCode(code);

      try {
        await setDoc(doc(db, 'rooms', code), {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        const url = new URL(window.location.href);
        url.searchParams.set('room', code);
        window.history.replaceState({}, '', url.toString());

        await onUpdateUserRoomPresence(
          code,
          title,
          activeTab === 'youtube' ? 'youtube' : 'web'
        );

        return { ok: true, code };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to create room in Firestore.';
        setRoomError(msg);
        handleFirestoreError(err, OperationType.CREATE, `rooms/${code}`);
      }
    },
    [onUpdateUserRoomPresence]
  );

  const openSoloTheater = useCallback(
    (initialInput?: string) => createRoomInFirestore({ isSolo: true, initialInput }),
    [createRoomInFirestore]
  );

  const createInviteRoom = useCallback(
    (initialInput?: string) => createRoomInFirestore({ isSolo: false, initialInput }),
    [createRoomInFirestore]
  );

  const joinRoomByCode = useCallback(
    async (rawCode: string): Promise<{ ok: boolean; code?: string; error?: string }> => {
      const user = profileRef.current;
      if (!user) return { ok: false, error: 'Please sign in first.' };

      const normalized = normalizeInviteCode(rawCode);
      const rawUpper = rawCode.trim().toUpperCase();
      if (normalized.length < 4) {
        return { ok: false, error: 'Enter a valid 6-character room code.' };
      }

      setRoomError(null);
      try {
        let targetCode = normalized;
        let snap = await getDoc(doc(db, 'rooms', targetCode));
        if (!snap.exists() && rawUpper !== normalized) {
          targetCode = rawUpper;
          snap = await getDoc(doc(db, 'rooms', targetCode));
        }

        if (!snap.exists()) {
          return { ok: false, error: `Room "${rawUpper}" not found.` };
        }

        const data = snap.data() as FirestoreTheaterRoom;
        await updateDoc(doc(db, 'rooms', targetCode), {
          memberUids: arrayUnion(user.uid),
          updatedAt: serverTimestamp(),
        });

        setRoom(data);
        setActiveCode(targetCode);

        const url = new URL(window.location.href);
        url.searchParams.set('room', targetCode);
        window.history.replaceState({}, '', url.toString());

        await onUpdateUserRoomPresence(
          targetCode,
          data.title || `Room ${targetCode}`,
          data.activeTab === 'youtube' ? 'youtube' : 'web'
        );

        return { ok: true, code: targetCode };
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `rooms/${normalized}`);
      }
    },
    [onUpdateUserRoomPresence]
  );

  const leaveRoom = useCallback(async () => {
    setActiveCode(null);
    setRoom(null);
    setMessages([]);
    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    window.history.replaceState({}, '', url.toString());
    await onUpdateUserRoomPresence('', '', '');
  }, [onUpdateUserRoomPresence]);

  const updateRoomFields = useCallback(
    async (patch: Partial<FirestoreTheaterRoom>) => {
      const user = profileRef.current;
      const code = activeCode;
      if (!user || !code) return;

      // Optimistic local state update
      setRoom((prev) =>
        prev
          ? {
              ...prev,
              ...patch,
              updatedByUid: user.uid,
              updatedByName: user.displayName,
            }
          : prev
      );

      try {
        await updateDoc(doc(db, 'rooms', code), {
          ...patch,
          updatedByUid: user.uid,
          updatedByName: user.displayName,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `rooms/${code}`);
      }
    },
    [activeCode]
  );

  const switchTheaterTab = useCallback(
    async (tab: TheaterSyncTab) => {
      await updateRoomFields({ activeTab: tab });
    },
    [updateRoomFields]
  );

  const loadYouTubeLink = useCallback(
    async (rawInput: string, customTitle?: string): Promise<{ ok: boolean; error?: string }> => {
      const ytId = extractYouTubeId(rawInput);
      if (!ytId) {
        return {
          ok: false,
          error: 'Invalid YouTube URL. Paste a youtube.com/watch?v=..., youtu.be/..., or shorts/... link.',
        };
      }
      const youtubeUrl = `https://www.youtube.com/watch?v=${ytId}`;
      const youtubeEmbedUrl = `https://www.youtube.com/embed/${ytId}`;
      const title = (customTitle || `YouTube Video (${ytId})`).slice(0, 140);
      await updateRoomFields({
        activeTab: 'youtube',
        youtubeUrl,
        youtubeEmbedUrl,
        videoId: ytId,
        title,
        isPlaying: true,
        currentTime: 0,
      });
      return { ok: true };
    },
    [updateRoomFields]
  );

  const syncYouTubePlayback = useCallback(
    async (isPlaying: boolean, currentTime: number) => {
      await updateRoomFields({
        isPlaying,
        currentTime: Math.max(0, currentTime),
      });
    },
    [updateRoomFields]
  );

  const loadBrowserUrl = useCallback(
    async (rawInput: string, customTitle?: string) => {
      const normalized = normalizeExternalUrl(rawInput);
      const title = (customTitle || normalized.replace(/^https?:\/\/(www\.)?/, '')).slice(0, 140);
      await updateRoomFields({
        activeTab: 'browser',
        browserUrl: normalized,
        title,
        isPlaying: isDirectVideoUrl(normalized),
        currentTime: 0,
      });
    },
    [updateRoomFields]
  );

  const toggleControlMode = useCallback(async () => {
    if (!room) return;
    await updateRoomFields({
      controlMode: room.controlMode === 'shared' ? 'host' : 'shared',
    });
  }, [room, updateRoomFields]);

  const sendRoomMessage = useCallback(
    async (text: string) => {
      const user = profileRef.current;
      const code = activeCode;
      const clean = text.trim().slice(0, 500);
      if (!user || !code || !clean) return;
      const id = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      try {
        await setDoc(doc(db, 'rooms', code, 'messages', id), {
          id,
          roomCode: code,
          senderUid: user.uid,
          senderName: user.displayName,
          senderColor: user.avatarColor,
          text: clean,
          kind: 'chat',
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `rooms/${code}/messages/${id}`);
      }
    },
    [activeCode]
  );

  const requestJoinFriendRoom = useCallback(
    async (
      targetUid: string,
      targetRoomCode: string,
      targetPrivacy: RoomPrivacy
    ): Promise<{ ok: boolean; status?: 'approved' | 'pending'; error?: string }> => {
      const user = profileRef.current;
      if (!user) return { ok: false, error: 'Sign in required.' };
      if (!targetRoomCode) return { ok: false, error: 'Friend is not in a theater room.' };

      if (targetPrivacy === 'open') {
        const joined = await joinRoomByCode(targetRoomCode);
        if (joined.ok) {
          onEnterRef.current();
          return { ok: true, status: 'approved' };
        }
        return { ok: false, error: joined.error };
      }

      const requestId = `jreq_${user.uid}_${targetUid}_${Date.now()}`;
      try {
        await setDoc(doc(db, 'joinRequests', requestId), {
          fromUid: user.uid,
          fromName: user.displayName,
          fromUsername: user.username,
          fromPhotoUrl: user.photoUrl,
          fromColor: user.avatarColor,
          toUid: targetUid,
          roomCode: targetRoomCode,
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return { ok: true, status: 'pending' };
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `joinRequests/${requestId}`);
      }
    },
    [joinRoomByCode]
  );

  const respondJoinRequest = useCallback(
    async (req: JoinRequestNotification, accept: boolean) => {
      try {
        await updateDoc(doc(db, 'joinRequests', req.requestId), {
          status: accept ? 'approved' : 'declined',
          updatedAt: serverTimestamp(),
        });
        setJoinRequests((prev) => prev.filter((r) => r.requestId !== req.requestId));
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `joinRequests/${req.requestId}`);
      }
    },
    []
  );

  return {
    room,
    messages,
    roomError,
    pendingSearchQuery,
    setPendingSearchQuery,
    joinRequests,
    openSoloTheater,
    createInviteRoom,
    joinRoomByCode,
    leaveRoom,
    switchTheaterTab,
    loadYouTubeLink,
    syncYouTubePlayback,
    loadBrowserUrl,
    toggleControlMode,
    sendRoomMessage,
    requestJoinFriendRoom,
    respondJoinRequest,
  };
}
