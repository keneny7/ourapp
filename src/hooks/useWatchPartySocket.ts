import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  BrowserClickPayload,
  BrowserScrollPayload,
  ChatMessage,
  ControlMode,
  FloatingReaction,
  MediaState,
  Participant,
  RemoteCommandAction,
  RemoteCommandPayload,
  RoomState,
  UserAgentMode,
} from '../types/watchparty';
import type {
  FriendPresence,
  JoinRequestNotification,
  PongChallengeNotification,
  PongMatchState,
  PongThemeId,
  RoomPrivacy,
  UserProfile,
} from '../types/tmovies';
import { triggerHaptic } from '../utils/imageUpload';
import { playPongSound } from '../utils/soundFx';

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export interface UserSessionProfile {
  name: string;
  avatarColor: string;
}

export function useWatchPartySocket(
  currentUserProfile: UserProfile | null,
  acceptedFriendUids: string[],
  onAutoEnterRoom?: (roomCode: string) => void,
  onEnterPongMatch?: () => void
) {
  const socketRef = useRef<Socket | null>(null);
  const profileRef = useRef<UserSessionProfile | null>(null);
  const currentUserRef = useRef<UserProfile | null>(currentUserProfile);
  const roomCodeRef = useRef<string | null>(null);
  const onAutoEnterRoomRef = useRef(onAutoEnterRoom);
  const onEnterPongMatchRef = useRef(onEnterPongMatch);

  currentUserRef.current = currentUserProfile;
  onAutoEnterRoomRef.current = onAutoEnterRoom;
  onEnterPongMatchRef.current = onEnterPongMatch;

  // WebRTC refs
  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const viewerPeerRef = useRef<RTCPeerConnection | null>(null);

  const [connected, setConnected] = useState(false);
  const [latencyMs, setLatencyMs] = useState<number>(18);
  const [mySocketId, setMySocketId] = useState<string>('');
  const [room, setRoom] = useState<RoomState | null>(null);
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [remoteScreenStream, setRemoteScreenStream] = useState<MediaStream | null>(null);
  const [latestBrowserScroll, setLatestBrowserScroll] = useState<BrowserScrollPayload | null>(null);
  const [latestBrowserClick, setLatestBrowserClick] = useState<BrowserClickPayload | null>(null);
  const [latestRemoteCommand, setLatestRemoteCommand] = useState<RemoteCommandPayload | null>(null);

  // Tmovies Presence, Permission Join & Ping-Pong states
  const [friendPresence, setFriendPresence] = useState<Record<string, FriendPresence>>({});
  const [joinRequests, setJoinRequests] = useState<JoinRequestNotification[]>([]);
  const [pongChallenges, setPongChallenges] = useState<PongChallengeNotification[]>([]);
  const [activePongMatch, setActivePongMatch] = useState<PongMatchState | null>(null);

  const showNotice = useCallback((text: string) => {
    setSyncNotice(text);
  }, []);

  useEffect(() => {
    if (!syncNotice) return;
    const t = setTimeout(() => setSyncNotice(null), 2600);
    return () => clearTimeout(t);
  }, [syncNotice]);

  const cleanupWebRTC = useCallback(() => {
    peersRef.current.forEach((pc) => pc.close());
    peersRef.current.clear();

    if (viewerPeerRef.current) {
      viewerPeerRef.current.close();
      viewerPeerRef.current = null;
    }

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }

    setLocalScreenStream(null);
    setRemoteScreenStream(null);
  }, []);

  const createOfferForViewer = useCallback(async (viewerId: string) => {
    const socket = socketRef.current;
    const stream = localStreamRef.current;
    if (!socket || !stream) return;

    const existing = peersRef.current.get(viewerId);
    if (existing) existing.close();

    const pc = new RTCPeerConnection(ICE_SERVERS);
    peersRef.current.set(viewerId, pc);

    stream.getTracks().forEach((track) => {
      pc.addTrack(track, stream);
    });

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        socket.emit('webrtc:ice', { targetId: viewerId, candidate: e.candidate });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        peersRef.current.delete(viewerId);
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit('webrtc:offer', { targetId: viewerId, sdp: offer });
  }, []);

  const joinRoom = useCallback(
    (
      code: string,
      profile: UserSessionProfile
    ): Promise<{ ok: boolean; error?: string; code?: string }> => {
      profileRef.current = profile;
      const cleanCode = code.trim().toUpperCase();
      return new Promise((resolve) => {
        const socket = socketRef.current;
        if (!socket) {
          resolve({ ok: false, error: 'Connection not ready yet.' });
          return;
        }
        socket.emit(
          'room:join',
          { code: cleanCode, ...profile },
          (res: { ok: boolean; room?: RoomState; error?: string }) => {
            if (res?.ok && res.room) {
              roomCodeRef.current = res.room.code;
              setRoom(res.room);
              const url = new URL(window.location.href);
              url.searchParams.set('room', res.room.code);
              window.history.replaceState({}, '', url.toString());

              if (
                res.room.media.sourceType === 'screenshare' &&
                res.room.media.screenShareHostId &&
                res.room.media.screenShareHostId !== socket.id
              ) {
                socket.emit('screenshare:request_offer', {
                  broadcasterId: res.room.media.screenShareHostId,
                });
              }

              resolve({ ok: true, code: res.room.code });
            } else {
              resolve({ ok: false, error: res?.error || 'Room not found.' });
            }
          }
        );
      });
    },
    []
  );

  useEffect(() => {
    const socket = io({
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 12,
      reconnectionDelay: 1000,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      setMySocketId(socket.id || '');

      const u = currentUserRef.current;
      if (u) {
        socket.emit('presence:register', {
          uid: u.uid,
          username: u.username,
          displayName: u.displayName,
          photoUrl: u.photoUrl,
          avatarColor: u.avatarColor,
          roomPrivacy: u.roomPrivacy,
          wins: u.pingPongWins,
          losses: u.pingPongLosses,
        });
      }

      if (roomCodeRef.current && profileRef.current) {
        socket.emit(
          'room:join',
          {
            code: roomCodeRef.current,
            name: profileRef.current.name,
            avatarColor: profileRef.current.avatarColor,
          },
          (res: { ok: boolean; room?: RoomState }) => {
            if (res?.ok && res.room) setRoom(res.room);
          }
        );
      }
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    // Presence events
    socket.on('presence:friends_snapshot', (snapshot: Record<string, FriendPresence>) => {
      setFriendPresence(snapshot || {});
    });

    socket.on('presence:friend_update', (update: FriendPresence) => {
      setFriendPresence((prev) => ({
        ...prev,
        [update.uid]: update,
      }));
    });

    // Permission-based Live Join notifications
    socket.on('join_request:incoming', (req: JoinRequestNotification) => {
      triggerHaptic([15, 30, 15]);
      playPongSound('notify');
      setJoinRequests((prev) => {
        if (prev.some((r) => r.requestId === req.requestId)) return prev;
        return [...prev, req];
      });
    });

    socket.on(
      'join_request:approved',
      async (payload: { roomCode: string; hostName: string }) => {
        triggerHaptic(18);
        const u = currentUserRef.current;
        if (!u) return;
        const res = await joinRoom(payload.roomCode, {
          name: u.displayName,
          avatarColor: u.avatarColor,
        });
        if (res.ok) {
          showNotice(`Joined ${payload.hostName}'s theater`);
          onAutoEnterRoomRef.current?.(payload.roomCode);
        }
      }
    );

    socket.on('join_request:declined', (payload: { hostName: string }) => {
      showNotice(`${payload.hostName} declined the join request`);
    });

    // Ping-Pong Events
    socket.on('pong:incoming_challenge', (challenge: PongChallengeNotification) => {
      triggerHaptic([20, 40, 20]);
      playPongSound('notify');
      setPongChallenges((prev) => {
        if (prev.some((c) => c.challengeId === challenge.challengeId)) return prev;
        return [...prev, challenge];
      });
    });

    socket.on('pong:challenge_declined', (payload: { byName: string }) => {
      showNotice(`${payload.byName} declined your Ping-Pong challenge`);
    });

    socket.on('pong:match_started', (match: PongMatchState) => {
      triggerHaptic(20);
      setActivePongMatch(match);
      onEnterPongMatchRef.current?.();
    });

    socket.on('pong:state', (match: PongMatchState) => {
      setActivePongMatch(match);
    });

    socket.on('pong:opponent_left', () => {
      setActivePongMatch(null);
      showNotice('Opponent left the Ping-Pong match');
    });

    // Theater Room Sync Events
    socket.on('room:state_sync', (syncedRoom: RoomState) => {
      setRoom(syncedRoom);
      showNotice('Re-synced with theater host');
    });

    socket.on(
      'room:control_mode_updated',
      (payload: { controlMode: ControlMode; actorName: string }) => {
        setRoom((prev) => (prev ? { ...prev, controlMode: payload.controlMode } : prev));
        showNotice(
          payload.controlMode === 'host'
            ? `${payload.actorName} locked controls to Host Only`
            : `${payload.actorName} enabled Shared Controls`
        );
      }
    );

    socket.on(
      'room:participant_joined',
      (payload: { participant: Participant; participants: Participant[] }) => {
        setRoom((prev) => (prev ? { ...prev, participants: payload.participants } : prev));
        showNotice(`${payload.participant.name} joined`);
      }
    );

    socket.on(
      'room:participant_left',
      (payload: { participantId: string; participants: Participant[]; hostId: string }) => {
        setRoom((prev) =>
          prev ? { ...prev, participants: payload.participants, hostId: payload.hostId } : prev
        );
      }
    );

    socket.on(
      'media:playback_updated',
      (payload: { media: MediaState; actorName: string; senderId?: string }) => {
        if (payload.senderId && payload.senderId === socket.id) return;
        setRoom((prev) => (prev ? { ...prev, media: payload.media } : prev));
        showNotice(`${payload.actorName} ${payload.media.isPlaying ? 'pressed play' : 'paused'}`);
      }
    );

    socket.on(
      'media:seeked',
      (payload: { currentTime: number; updatedAt: number; actorName: string; senderId?: string }) => {
        if (payload.senderId && payload.senderId === socket.id) return;
        setRoom((prev) =>
          prev
            ? {
                ...prev,
                media: {
                  ...prev.media,
                  currentTime: payload.currentTime,
                  updatedAt: payload.updatedAt,
                },
              }
            : prev
        );
        showNotice(`${payload.actorName} scrubbed timeline`);
      }
    );

    socket.on(
      'media:volume_updated',
      (payload: { volume: number; muted: boolean; senderId?: string }) => {
        if (payload.senderId && payload.senderId === socket.id) return;
        setRoom((prev) =>
          prev
            ? { ...prev, media: { ...prev.media, volume: payload.volume, muted: payload.muted } }
            : prev
        );
      }
    );

    socket.on(
      'media:changed',
      (payload: { media: MediaState; actorName: string; senderId?: string }) => {
        setRoom((prev) => (prev ? { ...prev, media: payload.media } : prev));
        if (payload.media.sourceType !== 'screenshare') {
          if (viewerPeerRef.current) {
            viewerPeerRef.current.close();
            viewerPeerRef.current = null;
          }
          setRemoteScreenStream(null);
        } else if (
          payload.media.screenShareHostId &&
          payload.media.screenShareHostId !== socket.id
        ) {
          socket.emit('screenshare:request_offer', {
            broadcasterId: payload.media.screenShareHostId,
          });
        }
        showNotice(`${payload.actorName} loaded ${payload.media.title}`);
      }
    );

    socket.on(
      'browser:navigated',
      (payload: { media: MediaState; senderId: string; actorName: string }) => {
        setRoom((prev) => (prev ? { ...prev, media: payload.media } : prev));
        if (payload.senderId !== socket.id) {
          showNotice(`${payload.actorName} navigated browser`);
        }
      }
    );

    socket.on('browser:scrolled', (payload: BrowserScrollPayload) => {
      if (payload.senderId === socket.id) return;
      setLatestBrowserScroll(payload);
    });

    socket.on('browser:clicked', (payload: BrowserClickPayload) => {
      if (payload.senderId === socket.id) return;
      setLatestBrowserClick(payload);
    });

    socket.on('browser:popup_count', (payload: { blockedPopups: number }) => {
      setRoom((prev) =>
        prev && prev.media.browser
          ? {
              ...prev,
              media: {
                ...prev.media,
                browser: { ...prev.media.browser, blockedPopups: payload.blockedPopups },
              },
            }
          : prev
      );
    });

    socket.on('browser:execute_command', (cmd: RemoteCommandPayload) => {
      setLatestRemoteCommand(cmd);
      showNotice(`${cmd.actorName}: ${cmd.action.replace('_', ' ')}`);
    });

    socket.on('browser:command_notice', (cmd: RemoteCommandPayload) => {
      if (cmd.senderId === socket.id) return;
      showNotice(`${cmd.actorName} sent ${cmd.action.replace('_', ' ')}`);
    });

    socket.on('chat:message', (message: ChatMessage) => {
      setRoom((prev) => {
        if (!prev) return prev;
        if (prev.messages.some((m) => m.id === message.id)) return prev;
        return { ...prev, messages: [...prev.messages.slice(-149), message] };
      });
    });

    socket.on('reaction:received', (reaction: FloatingReaction) => {
      setReactions((prev) => {
        if (prev.some((r) => r.id === reaction.id)) return prev;
        return [...prev.slice(-18), reaction];
      });
      setTimeout(() => {
        setReactions((prev) => prev.filter((r) => r.id !== reaction.id));
      }, 2500);
    });

    socket.on('screenshare:viewer_joined', ({ viewerId }: { viewerId: string }) => {
      createOfferForViewer(viewerId).catch((err) =>
        console.error('Failed to create screen offer:', err)
      );
    });

    socket.on(
      'screenshare:broadcaster_ready',
      ({ broadcasterId }: { broadcasterId: string }) => {
        if (broadcasterId !== socket.id) {
          socket.emit('screenshare:request_offer', { broadcasterId });
        }
      }
    );

    socket.on(
      'webrtc:offer',
      async ({ fromId, sdp }: { fromId: string; sdp: RTCSessionDescriptionInit }) => {
        try {
          if (viewerPeerRef.current) viewerPeerRef.current.close();
          const pc = new RTCPeerConnection(ICE_SERVERS);
          viewerPeerRef.current = pc;

          pc.ontrack = (event) => {
            const [stream] = event.streams;
            if (stream) setRemoteScreenStream(stream);
          };

          pc.onicecandidate = (e) => {
            if (e.candidate) {
              socket.emit('webrtc:ice', { targetId: fromId, candidate: e.candidate });
            }
          };

          await pc.setRemoteDescription(new RTCSessionDescription(sdp));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          socket.emit('webrtc:answer', { targetId: fromId, sdp: answer });
        } catch (err) {
          console.error('Error handling WebRTC offer:', err);
        }
      }
    );

    socket.on(
      'webrtc:answer',
      async ({ fromId, sdp }: { fromId: string; sdp: RTCSessionDescriptionInit }) => {
        const pc = peersRef.current.get(fromId);
        if (!pc) return;
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        } catch {
          // ignore
        }
      }
    );

    socket.on(
      'webrtc:ice',
      async ({ fromId, candidate }: { fromId: string; candidate: RTCIceCandidateInit }) => {
        const pc = peersRef.current.get(fromId) || viewerPeerRef.current;
        if (!pc) return;
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch {
          // ignore
        }
      }
    );

    return () => {
      cleanupWebRTC();
      socket.disconnect();
    };
  }, [cleanupWebRTC, createOfferForViewer, joinRoom, showNotice]);

  // Real-time RTT latency meter for the ● LIVE SYNCED HUD badge
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !connected) return;
    const measure = () => {
      const sent = Date.now();
      socket.emit('sync:ping', sent, (res: { clientTs: number; serverTs: number }) => {
        if (res?.clientTs) {
          setLatencyMs(Math.max(1, Math.round((Date.now() - res.clientTs) / 2)));
        }
      });
    };
    measure();
    const timer = setInterval(measure, 4500);
    return () => clearInterval(timer);
  }, [connected]);

  // Register / re-register profile with presence server whenever profile updates
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !connected || !currentUserProfile) return;
    socket.emit('presence:register', {
      uid: currentUserProfile.uid,
      username: currentUserProfile.username,
      displayName: currentUserProfile.displayName,
      photoUrl: currentUserProfile.photoUrl,
      avatarColor: currentUserProfile.avatarColor,
      roomPrivacy: currentUserProfile.roomPrivacy,
      wins: currentUserProfile.pingPongWins,
      losses: currentUserProfile.pingPongLosses,
    });
  }, [connected, currentUserProfile]);

  // Subscribe to accepted friends' live presence
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !connected || !currentUserProfile) return;
    socket.emit('presence:subscribe', { friendUids: acceptedFriendUids });
  }, [acceptedFriendUids, connected, currentUserProfile]);

  const createRoom = useCallback(
    (profile: UserSessionProfile): Promise<{ ok: boolean; error?: string; code?: string }> => {
      profileRef.current = profile;
      return new Promise((resolve) => {
        const socket = socketRef.current;
        if (!socket) {
          resolve({ ok: false, error: 'Connection not ready yet.' });
          return;
        }
        socket.emit('room:create', profile, (res: { ok: boolean; room?: RoomState; error?: string }) => {
          if (res?.ok && res.room) {
            roomCodeRef.current = res.room.code;
            setRoom(res.room);
            const url = new URL(window.location.href);
            url.searchParams.set('room', res.room.code);
            window.history.replaceState({}, '', url.toString());
            resolve({ ok: true, code: res.room.code });
          } else {
            resolve({ ok: false, error: res?.error || 'Could not create room.' });
          }
        });
      });
    },
    []
  );

  const leaveRoom = useCallback(() => {
    cleanupWebRTC();
    socketRef.current?.emit('room:leave');
    roomCodeRef.current = null;
    setRoom(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    window.history.replaceState({}, '', url.toString());
  }, [cleanupWebRTC]);

  const syncPlayback = useCallback(
    (isPlaying: boolean, currentTime: number, playbackRate = 1) => {
      setRoom((prev) =>
        prev
          ? {
              ...prev,
              media: {
                ...prev.media,
                isPlaying,
                currentTime,
                playbackRate,
                updatedAt: Date.now(),
              },
            }
          : prev
      );
      socketRef.current?.emit('media:playback', { isPlaying, currentTime, playbackRate });
    },
    []
  );

  const syncSeek = useCallback((currentTime: number) => {
    setRoom((prev) =>
      prev
        ? { ...prev, media: { ...prev.media, currentTime, updatedAt: Date.now() } }
        : prev
    );
    socketRef.current?.emit('media:seek', { currentTime });
  }, []);

  const syncVolume = useCallback((volume: number, muted: boolean) => {
    setRoom((prev) =>
      prev ? { ...prev, media: { ...prev.media, volume, muted } } : prev
    );
    socketRef.current?.emit('media:volume', { volume, muted });
  }, []);

  const changeMedia = useCallback(
    (payload: {
      sourceType: MediaState['sourceType'];
      url: string;
      videoId?: string;
      title: string;
    }) => {
      if (localStreamRef.current) cleanupWebRTC();
      socketRef.current?.emit('media:change', payload);
    },
    [cleanupWebRTC]
  );

  const setControlMode = useCallback((controlMode: ControlMode) => {
    socketRef.current?.emit('room:control_mode', { controlMode });
  }, []);

  const navigateBrowser = useCallback(
    (url: string, title?: string, userAgentMode?: UserAgentMode) => {
      if (localStreamRef.current) cleanupWebRTC();
      socketRef.current?.emit('browser:navigate', { url, title, userAgentMode });
    },
    [cleanupWebRTC]
  );

  const browserBack = useCallback(() => {
    socketRef.current?.emit('browser:back');
  }, []);

  const browserForward = useCallback(() => {
    socketRef.current?.emit('browser:forward');
  }, []);

  const toggleBrowserUserAgent = useCallback((userAgentMode: UserAgentMode) => {
    socketRef.current?.emit('browser:user_agent', { userAgentMode });
  }, []);

  const syncBrowserScroll = useCallback(
    (scrollX: number, scrollY: number, scrollPercentY: number) => {
      socketRef.current?.emit('browser:scroll', { scrollX, scrollY, scrollPercentY });
    },
    []
  );

  const syncBrowserClick = useCallback(
    (selector: string, xPercent: number, yPercent: number, label?: string) => {
      socketRef.current?.emit('browser:click', { selector, xPercent, yPercent, label });
    },
    []
  );

  const reportPopupBlocked = useCallback(() => {
    socketRef.current?.emit('browser:popup_blocked');
  }, []);

  const sendRemoteCommand = useCallback((action: RemoteCommandAction, value?: number) => {
    socketRef.current?.emit('browser:remote_command', { action, value });
  }, []);

  const forceResync = useCallback(() => {
    triggerHaptic(10);
    socketRef.current?.emit('room:sync_request');
  }, []);

  const sendChatMessage = useCallback((text: string) => {
    const clean = text.trim();
    if (!clean || !socketRef.current) return;
    const id = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    socketRef.current.emit('chat:send', { id, text: clean });
  }, []);

  const sendReaction = useCallback((emoji: string) => {
    if (!socketRef.current) return;
    triggerHaptic(10);
    const id = `react_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    socketRef.current.emit('reaction:send', { id, emoji });
  }, []);

  const startScreenShare = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      return {
        ok: false,
        error: 'Screen broadcasting is not supported in this browser.',
      };
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30, max: 60 } },
        audio: true,
      });

      localStreamRef.current = stream;
      setLocalScreenStream(stream);

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          cleanupWebRTC();
          socketRef.current?.emit('screenshare:stop');
        };
      }

      socketRef.current?.emit('screenshare:start');
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Screen share permission was cancelled.'
            : 'Unable to start screen broadcast.',
      };
    }
  }, [cleanupWebRTC]);

  const stopScreenShare = useCallback(() => {
    cleanupWebRTC();
    socketRef.current?.emit('screenshare:stop');
  }, [cleanupWebRTC]);

  // Permission-based live join actions
  const sendJoinRequest = useCallback(
    (targetUid: string): Promise<{ ok: boolean; status?: 'approved' | 'pending'; roomCode?: string; error?: string }> => {
      return new Promise((resolve) => {
        const socket = socketRef.current;
        if (!socket) {
          resolve({ ok: false, error: 'Offline' });
          return;
        }
        socket.emit(
          'join_request:send',
          { targetUid },
          async (res: { ok: boolean; status?: 'approved' | 'pending'; roomCode?: string; error?: string }) => {
            if (res?.ok && res.status === 'approved' && res.roomCode && currentUserRef.current) {
              const joined = await joinRoom(res.roomCode, {
                name: currentUserRef.current.displayName,
                avatarColor: currentUserRef.current.avatarColor,
              });
              if (joined.ok) {
                onAutoEnterRoomRef.current?.(res.roomCode);
              }
            }
            resolve(res);
          }
        );
      });
    },
    [joinRoom]
  );

  const respondJoinRequest = useCallback(
    (req: JoinRequestNotification, accept: boolean) => {
      triggerHaptic(accept ? 15 : 8);
      socketRef.current?.emit('join_request:respond', {
        requestId: req.requestId,
        fromUid: req.fromUid,
        roomCode: req.roomCode,
        accept,
      });
      setJoinRequests((prev) => prev.filter((r) => r.requestId !== req.requestId));
    },
    []
  );

  const setPrivacyPresence = useCallback((roomPrivacy: RoomPrivacy) => {
    socketRef.current?.emit('presence:privacy', { roomPrivacy });
  }, []);

  // Ping-Pong 1v1 actions
  const sendPongChallenge = useCallback(
    (targetUid: string, theme: PongThemeId): Promise<{ ok: boolean; error?: string }> => {
      return new Promise((resolve) => {
        const socket = socketRef.current;
        if (!socket) {
          resolve({ ok: false, error: 'Not connected.' });
          return;
        }
        socket.emit('pong:challenge', { targetUid, theme }, (res: { ok: boolean; error?: string }) => {
          resolve(res || { ok: false });
        });
      });
    },
    []
  );

  const respondPongChallenge = useCallback(
    (challenge: PongChallengeNotification, accept: boolean) => {
      triggerHaptic(accept ? 18 : 8);
      socketRef.current?.emit('pong:challenge_respond', {
        challengeId: challenge.challengeId,
        fromUid: challenge.fromUid,
        accept,
        theme: challenge.theme,
      });
      setPongChallenges((prev) =>
        prev.filter((c) => c.challengeId !== challenge.challengeId)
      );
    },
    []
  );

  const startPongPractice = useCallback((theme: PongThemeId) => {
    triggerHaptic(14);
    socketRef.current?.emit('pong:start_practice', { theme });
  }, []);

  const movePongPaddle = useCallback((matchId: string, x: number) => {
    socketRef.current?.emit('pong:paddle_move', { matchId, x });
  }, []);

  const changePongTheme = useCallback((matchId: string, theme: PongThemeId) => {
    socketRef.current?.emit('pong:theme', { matchId, theme });
  }, []);

  const requestPongRematch = useCallback((matchId: string) => {
    triggerHaptic(14);
    socketRef.current?.emit('pong:rematch', { matchId });
  }, []);

  const leavePongMatch = useCallback((matchId: string) => {
    socketRef.current?.emit('pong:leave', { matchId });
    setActivePongMatch(null);
  }, []);

  return {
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
    friendPresence,
    joinRequests,
    pongChallenges,
    activePongMatch,
    createRoom,
    joinRoom,
    leaveRoom,
    syncPlayback,
    syncSeek,
    syncVolume,
    changeMedia,
    setControlMode,
    navigateBrowser,
    browserBack,
    browserForward,
    toggleBrowserUserAgent,
    syncBrowserScroll,
    syncBrowserClick,
    reportPopupBlocked,
    sendRemoteCommand,
    forceResync,
    sendChatMessage,
    sendReaction,
    startScreenShare,
    stopScreenShare,
    sendJoinRequest,
    respondJoinRequest,
    setPrivacyPresence,
    sendPongChallenge,
    respondPongChallenge,
    startPongPractice,
    movePongPaddle,
    changePongTheme,
    requestPongRematch,
    leavePongMatch,
  };
}
