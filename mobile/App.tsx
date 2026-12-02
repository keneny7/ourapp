import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { io, type Socket } from 'socket.io-client';
import { FriendsLiveScreen, type MobileFriendItem } from './src/screens/FriendsLiveScreen';
import { LobbyScreen } from './src/screens/LobbyScreen';
import { PingPongScreen } from './src/screens/PingPongScreen';
import { ProfileScreen } from './src/screens/ProfileScreen';
import { TheaterScreen } from './src/screens/TheaterScreen';
import type {
  BrowserClickPayload,
  BrowserScrollPayload,
  ChatMessage,
  ControlMode,
  FloatingReaction,
  FriendPresence,
  PongMatchState,
  RemoteCommandAction,
  RemoteCommandPayload,
  RoomPrivacy,
  RoomState,
  UserAgentMode,
  UserProfile,
} from './src/types/watchparty';

const SERVER_URL = process.env.EXPO_PUBLIC_SERVER_URL || 'http://localhost:3000';

type MobileTab = 'theater' | 'friends' | 'pong' | 'profile';

export default function App() {
  const socketRef = useRef<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [latencyMs, setLatencyMs] = useState(18);
  const [mySocketId, setMySocketId] = useState('');
  const [activeTab, setActiveTab] = useState<MobileTab>('theater');
  const [room, setRoom] = useState<RoomState | null>(null);
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);
  const [initialRoomCode, setInitialRoomCode] = useState('');
  const [latestBrowserScroll, setLatestBrowserScroll] = useState<BrowserScrollPayload | null>(null);
  const [latestBrowserClick, setLatestBrowserClick] = useState<BrowserClickPayload | null>(null);
  const [latestRemoteCommand, setLatestRemoteCommand] = useState<RemoteCommandPayload | null>(null);

  const [profile, setProfile] = useState<UserProfile>({
    uid: `mobile_${Math.random().toString(36).slice(2, 10)}`,
    username: 'tmovies_player',
    displayName: 'Tmovies Guest',
    photoUrl: '',
    avatarColor: '#E11D48',
    roomPrivacy: 'ask',
    pingPongWins: 0,
    pingPongLosses: 0,
  });

  const [friends] = useState<MobileFriendItem[]>([]);
  const [presenceMap, setPresenceMap] = useState<Record<string, FriendPresence>>({});
  const [activePongMatch, setActivePongMatch] = useState<PongMatchState | null>(null);
  const [incomingJoin, setIncomingJoin] = useState<{
    requestId: string;
    fromUid: string;
    fromName: string;
    roomCode: string;
  } | null>(null);

  useEffect(() => {
    Linking.getInitialURL().then((url) => {
      if (!url) return;
      const parsed = Linking.parse(url);
      const code = parsed.queryParams?.room;
      if (typeof code === 'string') setInitialRoomCode(code.toUpperCase().slice(0, 6));
    });
  }, []);

  useEffect(() => {
    const socket = io(SERVER_URL, { transports: ['websocket', 'polling'] });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      setMySocketId(socket.id || '');
      socket.emit('presence:register', profile);
    });

    socket.on('disconnect', () => setConnected(false));

    socket.on('presence:friend_update', (u: FriendPresence) => {
      setPresenceMap((prev) => ({ ...prev, [u.uid]: u }));
    });

    socket.on('join_request:incoming', (req) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setIncomingJoin(req);
    });

    socket.on('join_request:approved', ({ roomCode }) => {
      socket.emit(
        'room:join',
        { code: roomCode, name: profile.displayName, avatarColor: profile.avatarColor },
        (res: { ok: boolean; room?: RoomState }) => {
          if (res?.ok && res.room) {
            setRoom(res.room);
            setActiveTab('theater');
          }
        }
      );
    });

    socket.on('pong:match_started', (m: PongMatchState) => {
      setActivePongMatch(m);
      setActiveTab('pong');
    });

    socket.on('pong:state', (m: PongMatchState) => {
      setActivePongMatch(m);
    });

    socket.on('room:state_sync', (syncedRoom: RoomState) => {
      setRoom(syncedRoom);
    });

    socket.on('room:control_mode_updated', ({ controlMode }: { controlMode: ControlMode }) => {
      setRoom((prev) => (prev ? { ...prev, controlMode } : prev));
    });

    socket.on('media:playback_updated', ({ media, senderId }) => {
      if (senderId && senderId === socket.id) return;
      setRoom((prev) => (prev ? { ...prev, media } : prev));
    });
    socket.on('media:seeked', ({ currentTime, updatedAt, senderId }) => {
      if (senderId && senderId === socket.id) return;
      setRoom((prev) =>
        prev ? { ...prev, media: { ...prev.media, currentTime, updatedAt } } : prev
      );
    });
    socket.on('media:volume_updated', ({ volume, muted, senderId }) => {
      if (senderId && senderId === socket.id) return;
      setRoom((prev) =>
        prev ? { ...prev, media: { ...prev.media, volume, muted } } : prev
      );
    });
    socket.on('media:changed', ({ media }) =>
      setRoom((prev) => (prev ? { ...prev, media } : prev))
    );
    socket.on('browser:navigated', ({ media }) =>
      setRoom((prev) => (prev ? { ...prev, media } : prev))
    );
    socket.on('browser:scrolled', (payload: BrowserScrollPayload) => {
      if (payload.senderId === socket.id) return;
      setLatestBrowserScroll(payload);
    });
    socket.on('browser:clicked', (payload: BrowserClickPayload) => {
      if (payload.senderId === socket.id) return;
      setLatestBrowserClick(payload);
    });
    socket.on('browser:popup_count', ({ blockedPopups }: { blockedPopups: number }) => {
      setRoom((prev) =>
        prev && prev.media.browser
          ? {
              ...prev,
              media: {
                ...prev.media,
                browser: { ...prev.media.browser, blockedPopups },
              },
            }
          : prev
      );
    });
    socket.on('browser:execute_command', (cmd: RemoteCommandPayload) => {
      setLatestRemoteCommand(cmd);
    });
    socket.on('chat:message', (message: ChatMessage) =>
      setRoom((prev) =>
        prev && !prev.messages.some((m) => m.id === message.id)
          ? { ...prev, messages: [...prev.messages.slice(-149), message] }
          : prev
      )
    );
    socket.on('reaction:received', (reaction: FloatingReaction) => {
      setReactions((prev) => [...prev.slice(-14), reaction]);
      setTimeout(() => setReactions((prev) => prev.filter((r) => r.id !== reaction.id)), 2400);
    });

    return () => {
      socket.disconnect();
    };
  }, []);

  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !connected) return;
    const ping = () => {
      const sent = Date.now();
      socket.emit('sync:ping', sent, (res: { clientTs: number }) => {
        if (res?.clientTs) {
          setLatencyMs(Math.max(1, Math.round((Date.now() - res.clientTs) / 2)));
        }
      });
    };
    ping();
    const timer = setInterval(ping, 4500);
    return () => clearInterval(timer);
  }, [connected]);

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <View style={styles.root}>
        {incomingJoin && (
          <View style={styles.floatingPopup}>
            <Text style={styles.popupText}>{incomingJoin.fromName} wants to join</Text>
            <View style={styles.popupBtns}>
              <Pressable
                style={styles.declineBtn}
                onPress={() => {
                  socketRef.current?.emit('join_request:respond', {
                    ...incomingJoin,
                    accept: false,
                  });
                  setIncomingJoin(null);
                }}
              >
                <Text style={styles.btnLabel}>Decline</Text>
              </Pressable>
              <Pressable
                style={styles.allowBtn}
                onPress={() => {
                  socketRef.current?.emit('join_request:respond', {
                    ...incomingJoin,
                    accept: true,
                  });
                  setIncomingJoin(null);
                }}
              >
                <Text style={styles.btnLabel}>Allow</Text>
              </Pressable>
            </View>
          </View>
        )}

        <View style={styles.screenBody}>
          {activeTab === 'theater' &&
            (!room ? (
              <LobbyScreen
                connected={connected}
                initialRoomCode={initialRoomCode}
                onCreateRoom={(p) =>
                  new Promise((resolve) => {
                    setProfile((prev) => ({
                      ...prev,
                      displayName: p.name,
                      avatarColor: p.avatarColor,
                    }));
                    socketRef.current?.emit('room:create', p, (res: { ok: boolean; room?: RoomState; error?: string }) => {
                      if (res?.ok && res.room) {
                        setRoom(res.room);
                        resolve(null);
                      } else {
                        resolve(res?.error || 'Could not create room');
                      }
                    });
                  })
                }
                onJoinRoom={(code, p) =>
                  new Promise((resolve) => {
                    socketRef.current?.emit(
                      'room:join',
                      { code, ...p },
                      (res: { ok: boolean; room?: RoomState; error?: string }) => {
                        if (res?.ok && res.room) {
                          setRoom(res.room);
                          resolve(null);
                        } else {
                          resolve(res?.error || 'Room not found');
                        }
                      }
                    );
                  })
                }
              />
            ) : (
              <TheaterScreen
                serverUrl={SERVER_URL}
                socket={socketRef.current}
                room={room}
                mySocketId={mySocketId}
                latencyMs={latencyMs}
                reactions={reactions}
                latestBrowserScroll={latestBrowserScroll}
                latestBrowserClick={latestBrowserClick}
                latestRemoteCommand={latestRemoteCommand}
                onLeave={() => {
                  socketRef.current?.emit('room:leave');
                  setRoom(null);
                }}
                onSyncPlayback={(isPlaying, currentTime, playbackRate = 1) =>
                  socketRef.current?.emit('media:playback', { isPlaying, currentTime, playbackRate })
                }
                onSyncSeek={(currentTime) =>
                  socketRef.current?.emit('media:seek', { currentTime })
                }
                onSyncVolume={(volume, muted) =>
                  socketRef.current?.emit('media:volume', { volume, muted })
                }
                onChangeMedia={(payload) => socketRef.current?.emit('media:change', payload)}
                onSetControlMode={(controlMode: ControlMode) =>
                  socketRef.current?.emit('room:control_mode', { controlMode })
                }
                onNavigateBrowser={(url: string, title?: string, userAgentMode?: UserAgentMode) =>
                  socketRef.current?.emit('browser:navigate', { url, title, userAgentMode })
                }
                onBrowserBack={() => socketRef.current?.emit('browser:back')}
                onBrowserForward={() => socketRef.current?.emit('browser:forward')}
                onToggleBrowserUA={(userAgentMode: UserAgentMode) =>
                  socketRef.current?.emit('browser:user_agent', { userAgentMode })
                }
                onSyncBrowserScroll={(scrollX, scrollY, scrollPercentY) =>
                  socketRef.current?.emit('browser:scroll', { scrollX, scrollY, scrollPercentY })
                }
                onSyncBrowserClick={(selector, xPercent, yPercent, label) =>
                  socketRef.current?.emit('browser:click', { selector, xPercent, yPercent, label })
                }
                onReportPopupBlocked={() => socketRef.current?.emit('browser:popup_blocked')}
                onSendRemoteCommand={(action: RemoteCommandAction, value?: number) =>
                  socketRef.current?.emit('browser:remote_command', { action, value })
                }
                onForceResync={() => socketRef.current?.emit('room:sync_request')}
                onSendMessage={(text) =>
                  socketRef.current?.emit('chat:send', {
                    id: `msg_${Date.now()}`,
                    text,
                  })
                }
                onSendReaction={(emoji) =>
                  socketRef.current?.emit('reaction:send', {
                    id: `react_${Date.now()}`,
                    emoji,
                  })
                }
              />
            ))}

          {activeTab === 'friends' && (
            <FriendsLiveScreen
              friends={friends}
              presenceMap={presenceMap}
              onSearchAndAdd={async () => null}
              onAcceptRequest={() => {}}
              onJoinFriend={(targetUid) =>
                socketRef.current?.emit('join_request:send', { targetUid })
              }
              onChallengePong={(targetUid, theme) =>
                socketRef.current?.emit('pong:challenge', { targetUid, theme })
              }
            />
          )}

          {activeTab === 'pong' && (
            <PingPongScreen
              profile={profile}
              activeMatch={activePongMatch}
              onStartPractice={(theme) =>
                socketRef.current?.emit('pong:start_practice', { theme })
              }
              onMovePaddle={(matchId, x) =>
                socketRef.current?.emit('pong:paddle_move', { matchId, x })
              }
              onChangeTheme={(matchId, theme) =>
                socketRef.current?.emit('pong:theme', { matchId, theme })
              }
              onRematch={(matchId) => socketRef.current?.emit('pong:rematch', { matchId })}
              onLeave={(matchId) => {
                socketRef.current?.emit('pong:leave', { matchId });
                setActivePongMatch(null);
              }}
            />
          )}

          {activeTab === 'profile' && (
            <ProfileScreen
              profile={profile}
              onUpdatePhoto={(photoUrl) => setProfile((p) => ({ ...p, photoUrl }))}
              onTogglePrivacy={(roomPrivacy: RoomPrivacy) => {
                setProfile((p) => ({ ...p, roomPrivacy }));
                socketRef.current?.emit('presence:privacy', { roomPrivacy });
              }}
              onSignOut={() => setRoom(null)}
            />
          )}
        </View>

        {/* Bottom 4-Tab Bar */}
        <View style={styles.tabBar}>
          {(
            [
              { id: 'theater', label: 'Theater', icon: 'film' },
              { id: 'friends', label: 'Friends Live', icon: 'people' },
              { id: 'pong', label: 'Ping-Pong', icon: 'game-controller' },
              { id: 'profile', label: 'Profile', icon: 'person' },
            ] as const
          ).map((t) => {
            const active = activeTab === t.id;
            return (
              <Pressable
                key={t.id}
                style={styles.tabBtn}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setActiveTab(t.id);
                }}
              >
                <Ionicons
                  name={t.icon}
                  size={20}
                  color={active ? '#FB7185' : '#A1A1AA'}
                />
                <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#09090B' },
  screenBody: { flex: 1 },
  tabBar: {
    height: 64,
    backgroundColor: '#09090B',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)',
    flexDirection: 'row',
    alignItems: 'center',
  },
  tabBtn: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4 },
  tabLabel: { color: '#A1A1AA', fontSize: 10, fontWeight: '600' },
  tabLabelActive: { color: '#FB7185' },
  floatingPopup: {
    position: 'absolute',
    top: 52,
    left: 14,
    right: 14,
    zIndex: 100,
    backgroundColor: '#14141C',
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  popupText: { color: '#FFFFFF', fontSize: 13, fontWeight: '600', flex: 1 },
  popupBtns: { flexDirection: 'row', gap: 8 },
  declineBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.09)',
  },
  allowBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#E11D48',
  },
  btnLabel: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
});
