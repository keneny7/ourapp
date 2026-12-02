import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase';
import type {
  RemoteCallFeed,
  UserProfile,
  VideoCallCandidateDoc,
  VideoCallParticipantDoc,
  VideoCallSignalDoc,
} from '../types/tmovies';

const CALL_RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

interface PeerSessionEntry {
  pc: RTCPeerConnection;
  sessionKey: string;
  unsubs: Unsubscribe[];
  remoteStream: MediaStream;
}

export function useFirestoreVideoCall(roomCode: string | null, profile: UserProfile | null) {
  const [isInCall, setIsInCall] = useState(false);
  const [isJoiningCall, setIsJoiningCall] = useState(false);
  const [localCallStream, setLocalCallStream] = useState<MediaStream | null>(null);
  const [camEnabled, setCamEnabled] = useState(true);
  const [micEnabled, setMicEnabled] = useState(true);
  const [callParticipants, setCallParticipants] = useState<VideoCallParticipantDoc[]>([]);
  const [remoteCallStreams, setRemoteCallStreams] = useState<Record<string, MediaStream>>({});
  const [callError, setCallError] = useState<string | null>(null);

  const profileRef = useRef<UserProfile | null>(profile);
  const roomCodeRef = useRef<string | null>(roomCode);
  const localStreamRef = useRef<MediaStream | null>(null);
  const mySessionNonceRef = useRef<string>('');
  const peersRef = useRef<Map<string, PeerSessionEntry>>(new Map());

  profileRef.current = profile;
  roomCodeRef.current = roomCode;
  localStreamRef.current = localCallStream;

  const closeAllPeers = useCallback(() => {
    for (const entry of peersRef.current.values()) {
      entry.unsubs.forEach((u) => u());
      try {
        entry.pc.close();
      } catch {
        // ignore
      }
    }
    peersRef.current.clear();
    setRemoteCallStreams({});
  }, []);

  const cleanupSignalCandidates = useCallback(
    async (code: string, signalId: string, uid: string, roleField: 'callerUid' | 'calleeUid') => {
      try {
        const candQ = query(
          collection(db, 'rooms', code, 'videoCall', signalId, 'candidates'),
          where('roomCode', '==', code),
          where(roleField, '==', uid)
        );
        const snap = await getDocs(candQ);
        await Promise.all(snap.docs.map((d) => deleteDoc(d.ref).catch(() => {})));
      } catch {
        // ignore cleanup errors on missing permissions or empty subcollection
      }
    },
    []
  );

  const cleanupUserSignalingDocs = useCallback(
    async (code: string, uid: string) => {
      try {
        await deleteDoc(doc(db, 'rooms', code, 'videoCall', `peer_${uid}`)).catch(() => {});

        const callerQ = query(
          collection(db, 'rooms', code, 'videoCall'),
          where('roomCode', '==', code),
          where('kind', '==', 'signal'),
          where('callerUid', '==', uid)
        );
        const calleeQ = query(
          collection(db, 'rooms', code, 'videoCall'),
          where('roomCode', '==', code),
          where('kind', '==', 'signal'),
          where('calleeUid', '==', uid)
        );

        const [callerSnap, calleeSnap] = await Promise.all([
          getDocs(callerQ).catch(() => null),
          getDocs(calleeQ).catch(() => null),
        ]);

        const deletes: Array<Promise<void>> = [];
        callerSnap?.docs.forEach((d) => {
          deletes.push(cleanupSignalCandidates(code, d.id, uid, 'callerUid'));
          deletes.push(deleteDoc(d.ref).catch(() => {}));
        });
        calleeSnap?.docs.forEach((d) => {
          deletes.push(cleanupSignalCandidates(code, d.id, uid, 'calleeUid'));
          deletes.push(deleteDoc(d.ref).catch(() => {}));
        });
        await Promise.all(deletes);
      } catch {
        // ignore
      }
    },
    [cleanupSignalCandidates]
  );

  const leaveVideoCall = useCallback(async () => {
    const stream = localStreamRef.current;
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
    }
    localStreamRef.current = null;
    setLocalCallStream(null);
    setIsInCall(false);
    setCamEnabled(true);
    setMicEnabled(true);
    closeAllPeers();

    const code = roomCodeRef.current;
    const user = profileRef.current;
    mySessionNonceRef.current = '';

    if (code && user) {
      await cleanupUserSignalingDocs(code, user.uid);
    }
  }, [cleanupUserSignalingDocs, closeAllPeers]);

  // Listen to active call participants in rooms/{roomId}/videoCall
  useEffect(() => {
    if (!roomCode || !profile) {
      setCallParticipants([]);
      return;
    }

    const q = query(
      collection(db, 'rooms', roomCode, 'videoCall'),
      where('roomCode', '==', roomCode),
      where('kind', '==', 'participant')
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as VideoCallParticipantDoc)
          .filter((p) => Boolean(p && p.uid));
        setCallParticipants(list);
      },
      (err) => {
        console.error('Video call participant listener error:', err);
      }
    );

    return () => {
      unsub();
    };
  }, [roomCode, profile?.uid]); // eslint-disable-line react-hooks/exhaustive-deps

  // Automatically tear down local video call when leaving room or closing tab
  useEffect(() => {
    const handleBeforeUnload = () => {
      const code = roomCodeRef.current;
      const user = profileRef.current;
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (code && user && mySessionNonceRef.current) {
        void deleteDoc(doc(db, 'rooms', code, 'videoCall', `peer_${user.uid}`)).catch(() => {});
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, []);

  useEffect(() => {
    if (!roomCode || !profile) {
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      localStreamRef.current = null;
      setLocalCallStream(null);
      setIsInCall(false);
      closeAllPeers();
      mySessionNonceRef.current = '';
    }
  }, [closeAllPeers, profile, roomCode]);

  // Clean up on unmount if room was still active
  useEffect(() => {
    return () => {
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      closeAllPeers();
    };
  }, [closeAllPeers]);

  // Manage dedicated WebRTC RTCPeerConnections for every other participant in rooms/{roomId}/videoCall
  useEffect(() => {
    if (!isInCall || !localCallStream || !roomCode || !profile || !mySessionNonceRef.current) {
      closeAllPeers();
      return;
    }

    const myUid = profile.uid;
    const myNonce = mySessionNonceRef.current;
    const otherPeers = callParticipants.filter((p) => p.uid !== myUid && Boolean(p.sessionNonce));

    const expectedKeys = new Map<string, string>();
    otherPeers.forEach((p) => {
      const isCaller = myUid < p.uid;
      const sessionKey = isCaller
        ? `${myNonce}_${p.sessionNonce}`
        : `${p.sessionNonce}_${myNonce}`;
      expectedKeys.set(p.uid, sessionKey);
    });

    // Close peer connections whose user left or restarted their call session
    for (const [remoteUid, entry] of peersRef.current.entries()) {
      if (expectedKeys.get(remoteUid) !== entry.sessionKey) {
        entry.unsubs.forEach((u) => u());
        try {
          entry.pc.close();
        } catch {
          // ignore
        }
        peersRef.current.delete(remoteUid);
        setRemoteCallStreams((prev) => {
          if (!(remoteUid in prev)) return prev;
          const next = { ...prev };
          delete next[remoteUid];
          return next;
        });
      }
    }

    // Create dedicated peer connection for each active participant not yet connected
    otherPeers.forEach((peer) => {
      const sessionKey = expectedKeys.get(peer.uid)!;
      if (peersRef.current.has(peer.uid)) return;

      const isCaller = myUid < peer.uid;
      const callerUid = isCaller ? myUid : peer.uid;
      const calleeUid = isCaller ? peer.uid : myUid;
      const signalId = `call_${callerUid}_${calleeUid}`;
      const signalRef = doc(db, 'rooms', roomCode, 'videoCall', signalId);

      const pc = new RTCPeerConnection(CALL_RTC_CONFIG);
      const remoteStream = new MediaStream();
      const unsubs: Unsubscribe[] = [];
      peersRef.current.set(peer.uid, { pc, sessionKey, unsubs, remoteStream });

      localCallStream.getTracks().forEach((track) => {
        pc.addTrack(track, localCallStream);
      });

      pc.ontrack = (event) => {
        if (event.streams && event.streams[0]) {
          const incoming = event.streams[0];
          setRemoteCallStreams((prev) => ({
            ...prev,
            [peer.uid]: incoming,
          }));
        } else if (event.track) {
          remoteStream.addTrack(event.track);
          setRemoteCallStreams((prev) => ({
            ...prev,
            [peer.uid]: new MediaStream(remoteStream.getTracks()),
          }));
        }
      };

      const pendingRemoteIce: RTCIceCandidateInit[] = [];
      const pendingLocalIce: Array<{
        candId: string;
        docData: Omit<VideoCallCandidateDoc, 'createdAt'>;
      }> = [];
      const seenCandidateIds = new Set<string>();
      let remoteDescSet = false;
      let signalReadyForCandidates = false;
      let answerSent = false;

      const writeCandidate = (
        candId: string,
        docData: Omit<VideoCallCandidateDoc, 'createdAt'>
      ) => {
        void setDoc(
          doc(db, 'rooms', roomCode, 'videoCall', signalId, 'candidates', candId),
          {
            ...docData,
            createdAt: serverTimestamp(),
          }
        ).catch((err) => {
          console.error('Video call ICE candidate write failed:', err);
        });
      };

      const flushPendingLocalIce = () => {
        while (pendingLocalIce.length > 0) {
          const item = pendingLocalIce.shift();
          if (item) writeCandidate(item.candId, item.docData);
        }
      };

      pc.onicecandidate = (event) => {
        if (!event.candidate) return;
        const candId = `cand_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const candDoc: Omit<VideoCallCandidateDoc, 'createdAt'> = {
          id: candId,
          roomCode,
          signalId,
          callerUid,
          calleeUid,
          senderUid: myUid,
          role: isCaller ? 'offer' : 'answer',
          candidate: event.candidate.candidate.slice(0, 1950),
          sdpMid: (event.candidate.sdpMid || '').slice(0, 120),
          sdpMLineIndex:
            typeof event.candidate.sdpMLineIndex === 'number' && event.candidate.sdpMLineIndex >= 0
              ? event.candidate.sdpMLineIndex
              : 0,
        };
        if (signalReadyForCandidates) {
          writeCandidate(candId, candDoc);
        } else {
          pendingLocalIce.push({ candId, docData: candDoc });
        }
      };

      if (isCaller) {
        void (async () => {
          try {
            // Clear any old ICE candidates from previous session before creating fresh offer
            await cleanupSignalCandidates(roomCode, signalId, myUid, 'callerUid');

            const offer = await pc.createOffer();
            if (peersRef.current.get(peer.uid)?.sessionKey !== sessionKey) return;
            await pc.setLocalDescription(offer);

            const signalDoc: Omit<VideoCallSignalDoc, 'createdAt' | 'updatedAt'> = {
              kind: 'signal',
              id: signalId,
              roomCode,
              callerUid,
              calleeUid,
              sessionNonce: sessionKey,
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
            signalReadyForCandidates = true;
            flushPendingLocalIce();

            const unsubSignal = onSnapshot(
              signalRef,
              async (snap) => {
                if (!snap.exists()) return;
                const data = snap.data() as VideoCallSignalDoc;
                if (
                  data.kind === 'signal' &&
                  data.sessionNonce === sessionKey &&
                  data.status === 'answered' &&
                  data.answerSdp &&
                  !remoteDescSet
                ) {
                  try {
                    remoteDescSet = true;
                    await pc.setRemoteDescription({ type: 'answer', sdp: data.answerSdp });
                    while (pendingRemoteIce.length > 0) {
                      const c = pendingRemoteIce.shift();
                      if (c) await pc.addIceCandidate(c).catch(() => {});
                    }
                  } catch (err) {
                    remoteDescSet = false;
                    console.error('Video call caller setRemoteDescription error:', err);
                  }
                }
              },
              (err) => {
                console.error('Video call caller signal listener error:', err);
              }
            );

            const candQ = query(
              collection(db, 'rooms', roomCode, 'videoCall', signalId, 'candidates'),
              where('roomCode', '==', roomCode),
              where('callerUid', '==', myUid)
            );
            const unsubCands = onSnapshot(
              candQ,
              (snap) => {
                snap.docs.forEach((d) => {
                  if (seenCandidateIds.has(d.id)) return;
                  seenCandidateIds.add(d.id);
                  const c = d.data() as VideoCallCandidateDoc;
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
                console.error('Video call caller ICE listener error:', err);
              }
            );

            unsubs.push(unsubSignal, unsubCands);
          } catch (err) {
            console.error('Video call offer creation failed:', err);
          }
        })();
      } else {
        const unsubSignal = onSnapshot(
          signalRef,
          async (snap) => {
            if (!snap.exists()) return;
            const data = snap.data() as VideoCallSignalDoc;
            if (data.kind !== 'signal' || data.sessionNonce !== sessionKey) return;
            if (data.status === 'offering' && data.offerSdp && !remoteDescSet && !answerSent) {
              try {
                remoteDescSet = true;
                signalReadyForCandidates = true;
                await pc.setRemoteDescription({ type: 'offer', sdp: data.offerSdp });
                while (pendingRemoteIce.length > 0) {
                  const c = pendingRemoteIce.shift();
                  if (c) await pc.addIceCandidate(c).catch(() => {});
                }
                const answer = await pc.createAnswer();
                if (peersRef.current.get(peer.uid)?.sessionKey !== sessionKey) return;
                await pc.setLocalDescription(answer);
                answerSent = true;

                await updateDoc(signalRef, {
                  answerSdp: (answer.sdp || '').slice(0, 19500),
                  answerType: 'answer',
                  status: 'answered',
                  updatedAt: serverTimestamp(),
                });
                flushPendingLocalIce();
              } catch (err) {
                remoteDescSet = false;
                answerSent = false;
                console.error('Video call callee answer failed:', err);
              }
            }
          },
          (err) => {
            console.error('Video call callee signal listener error:', err);
          }
        );

        const candQ = query(
          collection(db, 'rooms', roomCode, 'videoCall', signalId, 'candidates'),
          where('roomCode', '==', roomCode),
          where('calleeUid', '==', myUid)
        );
        const unsubCands = onSnapshot(
          candQ,
          (snap) => {
            snap.docs.forEach((d) => {
              if (seenCandidateIds.has(d.id)) return;
              seenCandidateIds.add(d.id);
              const c = d.data() as VideoCallCandidateDoc;
              if (c.role !== 'offer' || !c.candidate) return;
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
            console.error('Video call callee ICE listener error:', err);
          }
        );

        unsubs.push(unsubSignal, unsubCands);
      }
    });
  }, [
    callParticipants,
    cleanupSignalCandidates,
    closeAllPeers,
    isInCall,
    localCallStream,
    profile,
    roomCode,
  ]);

  const joinVideoCall = useCallback(async () => {
    const code = roomCodeRef.current;
    const user = profileRef.current;
    if (!code || !user || isJoiningCall) return;

    setCallError(null);
    setIsJoiningCall(true);

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCallError('Camera and microphone access is not supported in this browser.');
        return;
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user' },
          audio: true,
        });
      } catch (err) {
        if (
          err instanceof DOMException &&
          (err.name === 'NotAllowedError' || err.name === 'SecurityError')
        ) {
          throw err;
        }
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ video: false, audio: true });
        }
      }

      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
      }

      const hasVideo = stream.getVideoTracks().length > 0;
      const hasAudio = stream.getAudioTracks().length > 0;
      const sessionNonce = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      mySessionNonceRef.current = sessionNonce;

      // Remove any leftover signaling docs from an earlier disconnected session before announcing presence
      await cleanupUserSignalingDocs(code, user.uid);

      const participantDoc: Omit<VideoCallParticipantDoc, 'joinedAt' | 'updatedAt'> = {
        kind: 'participant',
        uid: user.uid,
        roomCode: code,
        displayName: user.displayName.slice(0, 40) || 'Viewer',
        avatarColor: /^#[0-9A-Fa-f]{6}$/.test(user.avatarColor) ? user.avatarColor : '#E11D48',
        photoUrl: (user.photoUrl || '').slice(0, 250000),
        camEnabled: hasVideo,
        micEnabled: hasAudio,
        sessionNonce,
      };

      await setDoc(doc(db, 'rooms', code, 'videoCall', `peer_${user.uid}`), {
        ...participantDoc,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      localStreamRef.current = stream;
      setLocalCallStream(stream);
      setCamEnabled(hasVideo);
      setMicEnabled(hasAudio);
      setIsInCall(true);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        setCallError('Camera or microphone permission was denied. Allow access in your browser to join the call.');
      } else {
        setCallError(err instanceof Error ? err.message : 'Unable to start camera and microphone.');
      }
    } finally {
      setIsJoiningCall(false);
    }
  }, [cleanupUserSignalingDocs, isJoiningCall]);

  const toggleCam = useCallback(async () => {
    const stream = localStreamRef.current;
    const code = roomCodeRef.current;
    const user = profileRef.current;
    if (!stream || !code || !user) return;

    const videoTracks = stream.getVideoTracks();
    if (videoTracks.length === 0) {
      setCallError('No camera track detected on this device.');
      return;
    }

    const next = !camEnabled;
    videoTracks.forEach((t) => {
      t.enabled = next;
    });
    setCamEnabled(next);

    try {
      await updateDoc(doc(db, 'rooms', code, 'videoCall', `peer_${user.uid}`), {
        camEnabled: next,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // ignore non-fatal presence update errors
    }
  }, [camEnabled]);

  const toggleMic = useCallback(async () => {
    const stream = localStreamRef.current;
    const code = roomCodeRef.current;
    const user = profileRef.current;
    if (!stream || !code || !user) return;

    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) {
      setCallError('No microphone track detected on this device.');
      return;
    }

    const next = !micEnabled;
    audioTracks.forEach((t) => {
      t.enabled = next;
    });
    setMicEnabled(next);

    try {
      await updateDoc(doc(db, 'rooms', code, 'videoCall', `peer_${user.uid}`), {
        micEnabled: next,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // ignore
    }
  }, [micEnabled]);

  const remoteFeeds: RemoteCallFeed[] = useMemo(() => {
    const myUid = profile?.uid;
    return callParticipants
      .filter((p) => p.uid !== myUid)
      .map((p) => ({
        uid: p.uid,
        displayName: p.displayName,
        avatarColor: p.avatarColor,
        photoUrl: p.photoUrl,
        camEnabled: p.camEnabled,
        micEnabled: p.micEnabled,
        stream: remoteCallStreams[p.uid] || null,
      }));
  }, [callParticipants, profile?.uid, remoteCallStreams]);

  return {
    isInCall,
    isJoiningCall,
    localCallStream,
    camEnabled,
    micEnabled,
    remoteFeeds,
    callParticipantCount: callParticipants.length,
    callError,
    clearCallError: () => setCallError(null),
    joinVideoCall,
    leaveVideoCall,
    toggleCam,
    toggleMic,
  };
}
