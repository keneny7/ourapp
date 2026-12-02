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
  type Unsubscribe,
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
  WebRTCIceCandidateDoc,
  WebRTCSignalDoc,
} from '../types/tmovies';
import {
  buildGoogleSearchIguUrl,
  extractStreamFromPageUrl,
  extractYouTubeId,
  isDirectVideoUrl,
  isProxyStreamUrl,
  looksLikeUrl,
  normalizeExternalUrl,
  unwrapProxiedUrl,
} from '../utils/mediaParser';

export { buildGoogleSearchIguUrl, normalizeExternalUrl };

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export function generateInviteCode(prefix = 'TM'): string {
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return `${prefix}${suffix}`;
}

export function generateEventId(): string {
  return `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function normalizeInviteCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s-]+/g, '');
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

  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [remoteScreenStream, setRemoteScreenStream] = useState<MediaStream | null>(null);
  const [screenShareError, setScreenShareError] = useState<string | null>(null);

  const profileRef = useRef<UserProfile | null>(profile);
  const onEnterRef = useRef(onAutoEnterTheater);
  const localScreenStreamRef = useRef<MediaStream | null>(null);
  const activeCodeRef = useRef<string | null>(null);
  const sharerSessionRef = useRef<string>('');
  const broadcasterPcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const broadcasterUnsubsRef = useRef<Map<string, Unsubscribe[]>>(new Map());

  profileRef.current = profile;
  onEnterRef.current = onAutoEnterTheater;
  localScreenStreamRef.current = localScreenStream;
  activeCodeRef.current = activeCode;

  const cleanupBroadcasterPeers = useCallback(() => {
    for (const pc of broadcasterPcsRef.current.values()) {
      try {
        pc.close();
      } catch {
        // ignore
      }
    }
    broadcasterPcsRef.current.clear();

    for (const unsubs of broadcasterUnsubsRef.current.values()) {
      unsubs.forEach((u) => u());
    }
    broadcasterUnsubsRef.current.clear();
  }, []);

  // Listen to active theater room document & chat messages in real time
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
          const sourceLabel = data.screenShareUid
            ? 'screenshare'
            : data.activeTab === 'youtube'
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

  // Broadcaster WebRTC effect: whenever local user is sharing screen, create offer+ICE for each room member
  useEffect(() => {
    if (!room || !profile || !localScreenStream) {
      cleanupBroadcasterPeers();
      return;
    }
    if (room.screenShareUid !== profile.uid || !room.screenShareSession) {
      return;
    }

    const code = room.code;
    const sessionNonce = room.screenShareSession;
    const targetViewers = room.memberUids.filter((uid) => uid && uid !== profile.uid);

    // Clean up any peers for users who left
    for (const [key, pc] of broadcasterPcsRef.current.entries()) {
      const stillNeeded = targetViewers.some((vUid) => key === `${vUid}_${sessionNonce}`);
      if (!stillNeeded) {
        try {
          pc.close();
        } catch {
          // ignore
        }
        broadcasterPcsRef.current.delete(key);
        const unsubs = broadcasterUnsubsRef.current.get(key) || [];
        unsubs.forEach((u) => u());
        broadcasterUnsubsRef.current.delete(key);
      }
    }

    targetViewers.forEach((viewerUid) => {
      const peerKey = `${viewerUid}_${sessionNonce}`;
      if (broadcasterPcsRef.current.has(peerKey)) return;

      const signalId = `${profile.uid}_${viewerUid}_${sessionNonce}`;
      const pc = new RTCPeerConnection(RTC_CONFIG);
      broadcasterPcsRef.current.set(peerKey, pc);

      localScreenStream.getTracks().forEach((track) => {
        pc.addTrack(track, localScreenStream);
      });

      const pendingRemoteIce: RTCIceCandidateInit[] = [];
      const pendingLocalIce: Array<{
        candId: string;
        docData: Omit<WebRTCIceCandidateDoc, 'createdAt'>;
      }> = [];
      const seenCandidateIds = new Set<string>();
      let signalCreated = false;
      let remoteDescSet = false;

      const writeCandidate = (candId: string, docData: Omit<WebRTCIceCandidateDoc, 'createdAt'>) => {
        void setDoc(doc(db, 'rooms', code, 'signals', signalId, 'candidates', candId), {
          ...docData,
          createdAt: serverTimestamp(),
        }).catch((err) => {
          console.error('Failed to write offer ICE candidate:', err);
        });
      };

      pc.onicecandidate = (event) => {
        if (!event.candidate) return;
        const candId = `cand_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const candDoc: Omit<WebRTCIceCandidateDoc, 'createdAt'> = {
          id: candId,
          roomCode: code,
          signalId,
          sharerUid: profile.uid,
          viewerUid,
          senderUid: profile.uid,
          role: 'offer',
          candidate: event.candidate.candidate.slice(0, 1950),
          sdpMid: (event.candidate.sdpMid || '').slice(0, 120),
          sdpMLineIndex:
            typeof event.candidate.sdpMLineIndex === 'number' && event.candidate.sdpMLineIndex >= 0
              ? event.candidate.sdpMLineIndex
              : 0,
        };
        if (signalCreated) {
          writeCandidate(candId, candDoc);
        } else {
          pendingLocalIce.push({ candId, docData: candDoc });
        }
      };

      const signalRef = doc(db, 'rooms', code, 'signals', signalId);
      const unsubs: Unsubscribe[] = [];
      broadcasterUnsubsRef.current.set(peerKey, unsubs);

      void (async () => {
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);

          const signalDoc: Omit<WebRTCSignalDoc, 'createdAt' | 'updatedAt'> = {
            id: signalId,
            roomCode: code,
            sharerUid: profile.uid,
            viewerUid,
            sessionNonce,
            offerSdp: (offer.sdp || '').slice(0, 19500),
            offerType: 'offer',
            answerSdp: '',
            answerType: '',
            status: 'offering',
          };

          await setDoc(signalRef, {
            ...signalDoc,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          signalCreated = true;

          while (pendingLocalIce.length > 0) {
            const item = pendingLocalIce.shift();
            if (item) writeCandidate(item.candId, item.docData);
          }

          const unsubSignal = onSnapshot(
            signalRef,
            async (snap) => {
              if (!snap.exists()) return;
              const data = snap.data() as WebRTCSignalDoc;
              if (data.status === 'answered' && data.answerSdp && !remoteDescSet) {
                try {
                  remoteDescSet = true;
                  await pc.setRemoteDescription({ type: 'answer', sdp: data.answerSdp });
                  while (pendingRemoteIce.length > 0) {
                    const c = pendingRemoteIce.shift();
                    if (c) await pc.addIceCandidate(c).catch(() => {});
                  }
                } catch (err) {
                  remoteDescSet = false;
                  console.error('Broadcaster setRemoteDescription failed:', err);
                }
              }
            },
            (err) => {
              console.error('Broadcaster signal snapshot error:', err);
            }
          );

          const candQ = query(
            collection(db, 'rooms', code, 'signals', signalId, 'candidates'),
            where('sharerUid', '==', profile.uid)
          );
          const unsubCands = onSnapshot(
            candQ,
            (snap) => {
              snap.docs.forEach((d) => {
                if (seenCandidateIds.has(d.id)) return;
                seenCandidateIds.add(d.id);
                const c = d.data() as WebRTCIceCandidateDoc;
                if (c.role !== 'answer' || !c.candidate) return;
                const init: RTCIceCandidateInit = {
                  candidate: c.candidate,
                  sdpMid: c.sdpMid || null,
                  sdpMLineIndex: c.sdpMLineIndex,
                };
                if (remoteDescSet) {
                  void pc.addIceCandidate(init).catch(() => {});
                } else {
                  pendingRemoteIce.push(init);
                }
              });
            },
            (err) => {
              console.error('Broadcaster candidate listener error:', err);
            }
          );

          unsubs.push(unsubSignal, unsubCands);
        } catch (err) {
          console.error('WebRTC broadcaster offer creation failed:', err);
        }
      })();
    });
  }, [cleanupBroadcasterPeers, localScreenStream, profile, room]);

  // Viewer WebRTC effect: whenever another user in the room is sharing screen, accept offer & receive stream
  useEffect(() => {
    if (!room || !profile || !room.screenShareUid || room.screenShareUid === profile.uid || !room.screenShareSession) {
      setRemoteScreenStream(null);
      return;
    }

    const code = room.code;
    const sharerUid = room.screenShareUid;
    const sessionNonce = room.screenShareSession;
    const signalId = `${sharerUid}_${profile.uid}_${sessionNonce}`;
    const signalRef = doc(db, 'rooms', code, 'signals', signalId);

    const pc = new RTCPeerConnection(RTC_CONFIG);
    const incomingStream = new MediaStream();
    const pendingOfferIce: RTCIceCandidateInit[] = [];
    const seenCandidateIds = new Set<string>();
    let remoteOfferApplied = false;
    let answerSent = false;

    pc.ontrack = (event) => {
      if (event.streams && event.streams[0]) {
        setRemoteScreenStream(event.streams[0]);
      } else if (event.track) {
        incomingStream.addTrack(event.track);
        setRemoteScreenStream(new MediaStream(incomingStream.getTracks()));
      }
    };

    pc.onicecandidate = (event) => {
      if (!event.candidate) return;
      const candId = `cand_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const candDoc: Omit<WebRTCIceCandidateDoc, 'createdAt'> = {
        id: candId,
        roomCode: code,
        signalId,
        sharerUid,
        viewerUid: profile.uid,
        senderUid: profile.uid,
        role: 'answer',
        candidate: event.candidate.candidate.slice(0, 1950),
        sdpMid: (event.candidate.sdpMid || '').slice(0, 120),
        sdpMLineIndex:
          typeof event.candidate.sdpMLineIndex === 'number' && event.candidate.sdpMLineIndex >= 0
            ? event.candidate.sdpMLineIndex
            : 0,
      };
      void setDoc(doc(db, 'rooms', code, 'signals', signalId, 'candidates', candId), {
        ...candDoc,
        createdAt: serverTimestamp(),
      }).catch((err) => {
        console.error('Failed to write answer ICE candidate:', err);
      });
    };

    const unsubSignal = onSnapshot(
      signalRef,
      async (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as WebRTCSignalDoc;
        if (data.status === 'ended') {
          setRemoteScreenStream(null);
          return;
        }
        if (data.offerSdp && !remoteOfferApplied && !answerSent) {
          try {
            remoteOfferApplied = true;
            await pc.setRemoteDescription({ type: 'offer', sdp: data.offerSdp });
            while (pendingOfferIce.length > 0) {
              const c = pendingOfferIce.shift();
              if (c) await pc.addIceCandidate(c).catch(() => {});
            }
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            answerSent = true;

            await updateDoc(signalRef, {
              answerSdp: (answer.sdp || '').slice(0, 19500),
              answerType: 'answer',
              status: 'answered',
              updatedAt: serverTimestamp(),
            });
          } catch (err) {
            remoteOfferApplied = false;
            answerSent = false;
            console.error('Viewer SDP answer failed:', err);
          }
        }
      },
      (err) => {
        console.error('Viewer signal snapshot error:', err);
      }
    );

    const candQ = query(
      collection(db, 'rooms', code, 'signals', signalId, 'candidates'),
      where('viewerUid', '==', profile.uid)
    );
    const unsubCands = onSnapshot(
      candQ,
      (snap) => {
        snap.docs.forEach((d) => {
          if (seenCandidateIds.has(d.id)) return;
          seenCandidateIds.add(d.id);
          const c = d.data() as WebRTCIceCandidateDoc;
          if (c.role !== 'offer' || !c.candidate) return;
          const init: RTCIceCandidateInit = {
            candidate: c.candidate,
            sdpMid: c.sdpMid || null,
            sdpMLineIndex: c.sdpMLineIndex,
          };
          if (remoteOfferApplied) {
            void pc.addIceCandidate(init).catch(() => {});
          } else {
            pendingOfferIce.push(init);
          }
        });
      },
      (err) => {
        console.error('Viewer candidate listener error:', err);
      }
    );

    return () => {
      unsubSignal();
      unsubCands();
      try {
        pc.close();
      } catch {
        // ignore
      }
      setRemoteScreenStream(null);
    };
  }, [profile, room?.code, room?.screenShareSession, room?.screenShareUid]); // eslint-disable-line react-hooks/exhaustive-deps

  const stopScreenShare = useCallback(async () => {
    const stream = localScreenStreamRef.current;
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      setLocalScreenStream(null);
    }
    cleanupBroadcasterPeers();

    const user = profileRef.current;
    const code = activeCodeRef.current;
    if (user && code) {
      try {
        await updateDoc(doc(db, 'rooms', code), {
          screenShareUid: '',
          screenShareName: '',
          screenShareSession: '',
          updatedBy: user.uid,
          updatedByUid: user.uid,
          updatedByName: user.displayName,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        console.error('Failed to clear screen share state:', err);
      }
    }
    sharerSessionRef.current = '';
  }, [cleanupBroadcasterPeers]);

  const startScreenShare = useCallback(async () => {
    const user = profileRef.current;
    const code = activeCodeRef.current;
    if (!user || !code) return;
    setScreenShareError(null);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      setScreenShareError('Screen sharing is not supported on this mobile browser. Use desktop Chrome/Edge/Safari or Android Chrome.');
      return;
    }

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });
      } catch (audioErr) {
        if (audioErr instanceof DOMException && audioErr.name === 'NotAllowedError') {
          throw audioErr;
        }
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: false,
        });
      }

      if (localScreenStreamRef.current) {
        localScreenStreamRef.current.getTracks().forEach((t) => t.stop());
      }

      const sessionNonce = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      sharerSessionRef.current = sessionNonce;

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          void stopScreenShare();
        };
      }

      setLocalScreenStream(stream);

      await updateDoc(doc(db, 'rooms', code), {
        screenShareUid: user.uid,
        screenShareName: user.displayName.slice(0, 40),
        screenShareSession: sessionNonce,
        updatedBy: user.uid,
        updatedByUid: user.uid,
        updatedByName: user.displayName,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        setScreenShareError('Screen share permission cancelled.');
      } else {
        setScreenShareError(err instanceof Error ? err.message : 'Could not start screen sharing.');
      }
    }
  }, [stopScreenShare]);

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
      let searchQuery = 'watch free movies public domain';
      let googleSearchUrl = buildGoogleSearchIguUrl(searchQuery);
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
          const candidateUrl = normalizeExternalUrl(raw);
          let isRawBlockedHost = false;
          let extractedQ = '';
          try {
            const parsed = new URL(candidateUrl);
            const h = parsed.hostname.toLowerCase();
            if (
              h === 'google.com' ||
              h.endsWith('.google.com') ||
              h === 'youtube.com' ||
              h.endsWith('.youtube.com') ||
              h === 'youtu.be'
            ) {
              isRawBlockedHost = true;
              extractedQ = parsed.searchParams.get('q') || parsed.searchParams.get('search_query') || 'youtube';
            }
          } catch {
            // ignore
          }
          if (isRawBlockedHost) {
            activeTab = 'search';
            searchQuery = extractedQ.slice(0, 300);
            googleSearchUrl = buildGoogleSearchIguUrl(searchQuery);
            title = `Search: ${searchQuery.slice(0, 80)}`;
            setPendingSearchQuery(searchQuery);
          } else {
            activeTab = 'browser';
            browserUrl = candidateUrl;
            title = unwrapProxiedUrl(browserUrl).replace(/^https?:\/\/(www\.)?/, '').slice(0, 80);
            isPlaying = isDirectVideoUrl(browserUrl);

            if (!isPlaying && !isProxyStreamUrl(candidateUrl)) {
              const extracted = await extractStreamFromPageUrl(candidateUrl);
              if (extracted.ok && extracted.proxiedUrl) {
                browserUrl = extracted.proxiedUrl;
                title = (extracted.title || title).slice(0, 80);
                isPlaying = true;
              }
            }
          }
        } else {
          activeTab = 'search';
          searchQuery = raw.slice(0, 300);
          googleSearchUrl = buildGoogleSearchIguUrl(searchQuery);
          title = `Google: ${raw.slice(0, 80)}`;
          setPendingSearchQuery(raw);
        }
      }

      const nowEpoch = Date.now();
      const evtId = generateEventId();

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
        searchQuery,
        googleSearchUrl,
        title,
        isPlaying,
        currentTime: 0,
        playbackRate: 1,
        updatedBy: user.uid,
        eventId: evtId,
        syncEpochMs: nowEpoch,
        updatedByUid: user.uid,
        updatedByName: user.displayName,
        memberUids: [user.uid],
        screenShareUid: '',
        screenShareName: '',
        screenShareSession: '',
      };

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
    if (localScreenStreamRef.current) {
      await stopScreenShare();
    } else {
      cleanupBroadcasterPeers();
    }
    setRemoteScreenStream(null);
    setActiveCode(null);
    setRoom(null);
    setMessages([]);
    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    window.history.replaceState({}, '', url.toString());
    await onUpdateUserRoomPresence('', '', '');
  }, [cleanupBroadcasterPeers, onUpdateUserRoomPresence, stopScreenShare]);

  const updateRoomFields = useCallback(
    async (patch: Partial<FirestoreTheaterRoom>) => {
      const user = profileRef.current;
      const code = activeCode;
      if (!user || !code) return;

      const evtId = generateEventId();
      const nowEpoch = Date.now();

      setRoom((prev) =>
        prev
          ? {
              ...prev,
              ...patch,
              updatedBy: user.uid,
              eventId: evtId,
              syncEpochMs: nowEpoch,
              updatedByUid: user.uid,
              updatedByName: user.displayName,
            }
          : prev
      );

      try {
        await updateDoc(doc(db, 'rooms', code), {
          ...patch,
          updatedBy: user.uid,
          eventId: evtId,
          syncEpochMs: nowEpoch,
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
        currentTime: Math.max(0, Number.isFinite(currentTime) ? currentTime : 0),
      });
    },
    [updateRoomFields]
  );

  const syncGoogleSearch = useCallback(
    async (rawQuery: string) => {
      const clean = rawQuery.trim().slice(0, 300);
      const googleSearchUrl = buildGoogleSearchIguUrl(clean);
      const title = (clean ? `Google: ${clean}` : 'Google Search').slice(0, 140);
      await updateRoomFields({
        activeTab: 'search',
        searchQuery: clean,
        googleSearchUrl,
        title,
      });
    },
    [updateRoomFields]
  );

  const loadBrowserUrl = useCallback(
    async (rawInput: string, customTitle?: string) => {
      const trimmed = rawInput.trim();
      if (!trimmed) return;

      const ytId = extractYouTubeId(trimmed);
      if (ytId) {
        await loadYouTubeLink(trimmed, customTitle);
        return;
      }

      if (!looksLikeUrl(trimmed)) {
        await syncGoogleSearch(trimmed);
        return;
      }

      const normalized = normalizeExternalUrl(trimmed);
      try {
        const parsed = new URL(normalized);
        const host = parsed.hostname.toLowerCase();
        if (
          host === 'google.com' ||
          host.endsWith('.google.com') ||
          host === 'youtube.com' ||
          host.endsWith('.youtube.com') ||
          host === 'youtu.be'
        ) {
          const q = parsed.searchParams.get('q') || parsed.searchParams.get('search_query') || 'youtube';
          await syncGoogleSearch(q);
          return;
        }
      } catch {
        // ignore URL parse failure
      }

      const cleanSource = unwrapProxiedUrl(normalized);
      const title = (customTitle || cleanSource.replace(/^https?:\/\/(www\.)?/, '')).slice(0, 140);
      await updateRoomFields({
        activeTab: 'browser',
        browserUrl: normalized,
        title,
        isPlaying: isDirectVideoUrl(normalized),
        currentTime: 0,
      });
    },
    [loadYouTubeLink, syncGoogleSearch, updateRoomFields]
  );

  const loadAnyLinkTogether = useCallback(
    async (rawInput: string, customTitle?: string): Promise<{ ok: boolean; error?: string }> => {
      const trimmed = rawInput.trim();
      if (!trimmed) {
        return { ok: false, error: 'Paste a video link, website domain, or search phrase first.' };
      }
      const ytId = extractYouTubeId(trimmed);
      if (ytId) {
        return loadYouTubeLink(trimmed, customTitle);
      }

      if (!looksLikeUrl(trimmed)) {
        await syncGoogleSearch(trimmed);
        return { ok: true };
      }

      const normalized = normalizeExternalUrl(trimmed);
      if (isDirectVideoUrl(normalized) || isProxyStreamUrl(normalized)) {
        await loadBrowserUrl(normalized, customTitle);
        return { ok: true };
      }

      try {
        const parsed = new URL(normalized);
        const host = parsed.hostname.toLowerCase();
        if (
          host === 'google.com' ||
          host.endsWith('.google.com') ||
          host === 'youtube.com' ||
          host.endsWith('.youtube.com') ||
          host === 'youtu.be'
        ) {
          const q = parsed.searchParams.get('q') || parsed.searchParams.get('search_query') || 'youtube';
          await syncGoogleSearch(q);
          return { ok: true };
        }
      } catch {
        // continue to stream extraction
      }

      const extracted = await extractStreamFromPageUrl(normalized);
      if (extracted.ok && extracted.proxiedUrl) {
        await loadBrowserUrl(
          extracted.proxiedUrl,
          customTitle || extracted.title || normalized.replace(/^https?:\/\/(www\.)?/, '')
        );
        return { ok: true };
      }

      await loadBrowserUrl(normalized, customTitle);
      return { ok: true };
    },
    [loadBrowserUrl, loadYouTubeLink, syncGoogleSearch]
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
    localScreenStream,
    remoteScreenStream,
    screenShareError,
    openSoloTheater,
    createInviteRoom,
    joinRoomByCode,
    leaveRoom,
    switchTheaterTab,
    loadYouTubeLink,
    syncYouTubePlayback,
    loadBrowserUrl,
    syncGoogleSearch,
    loadAnyLinkTogether,
    toggleControlMode,
    sendRoomMessage,
    requestJoinFriendRoom,
    respondJoinRequest,
    startScreenShare,
    stopScreenShare,
  };
}
