export type AppTab = 'theater' | 'friends' | 'pong' | 'profile';

export type RoomPrivacy = 'ask' | 'open';

export interface UserProfile {
  uid: string;
  username: string;
  displayName: string;
  photoUrl: string;
  avatarColor: string;
  roomPrivacy: RoomPrivacy;
  pingPongWins: number;
  pingPongLosses: number;
  isOnline?: boolean;
  lastSeen?: unknown;
  currentRoomCode?: string;
  watchingTitle?: string;
  watchingSource?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FriendshipDoc {
  id: string;
  uid1: string;
  uid2: string;
  requesterUid: string;
  status: 'pending' | 'accepted';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FriendEntry {
  friendshipId: string;
  status: 'pending' | 'accepted';
  isIncomingRequest: boolean;
  profile: UserProfile;
}

export interface FriendPresence {
  uid: string;
  online: boolean;
  roomCode: string | null;
  roomPrivacy: RoomPrivacy;
  watchingTitle: string | null;
  watchingSource: 'youtube' | 'direct' | 'web' | 'screenshare' | null;
  inPongMatch: boolean;
  updatedAt: number;
}

export interface JoinRequestNotification {
  requestId: string;
  fromUid: string;
  fromName: string;
  fromUsername: string;
  fromPhotoUrl: string;
  fromColor: string;
  roomCode: string;
  createdAt: number;
}

export type PongThemeId = 'obsidian' | 'emerald' | 'gold' | 'cyber';

export interface PongChallengeNotification {
  challengeId: string;
  fromUid: string;
  fromName: string;
  fromUsername: string;
  fromPhotoUrl: string;
  fromColor: string;
  matchCode?: string;
  theme: PongThemeId;
  createdAt: number;
}

export interface PongPlayerInfo {
  uid: string;
  name: string;
  username: string;
  photoUrl: string;
  avatarColor: string;
  wins: number;
  losses: number;
  isBot?: boolean;
}

export interface PongHitEvent {
  id: string;
  x: number;
  y: number;
  kind: 'paddle' | 'wall' | 'score';
  color: string;
}

export interface PongMatchState {
  matchId: string;
  code?: string;
  isBotMatch?: boolean;
  theme: PongThemeId;
  status: 'waiting' | 'playing' | 'finished';
  player1: PongPlayerInfo; // Left paddle (Host)
  player2: PongPlayerInfo; // Right paddle (Guest / Bot)
  p1Y: number; // normalized 0..1 center
  p2Y: number; // normalized 0..1 center
  ballX: number; // normalized 0..1
  ballY: number; // normalized 0..1
  ballVX: number;
  ballVY: number;
  p1Score: number;
  p2Score: number;
  targetScore: number;
  winnerUid: string | null;
  hitEvent: PongHitEvent | null;
  rematchVotes: string[];
}

export type TheaterSyncTab = 'youtube' | 'browser' | 'search';

export interface FirestoreTheaterRoom {
  code: string;
  hostUid: string;
  hostName: string;
  isSolo: boolean;
  controlMode: 'shared' | 'host';
  activeTab: TheaterSyncTab;
  youtubeUrl: string;
  youtubeEmbedUrl: string;
  videoId: string;
  browserUrl: string;
  searchQuery?: string;
  googleSearchUrl?: string;
  title: string;
  isPlaying: boolean;
  currentTime: number;
  playbackRate: number;
  updatedBy?: string;
  eventId?: string;
  syncEpochMs?: number;
  updatedByUid: string;
  updatedByName: string;
  memberUids: string[];
  screenShareUid?: string;
  screenShareName?: string;
  screenShareSession?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WebRTCSignalDoc {
  id: string;
  roomCode: string;
  sharerUid: string;
  viewerUid: string;
  sessionNonce: string;
  offerSdp: string;
  offerType: 'offer';
  answerSdp: string;
  answerType: '' | 'answer';
  status: 'offering' | 'answered' | 'ended';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WebRTCIceCandidateDoc {
  id: string;
  roomCode: string;
  signalId: string;
  sharerUid: string;
  viewerUid: string;
  senderUid: string;
  role: 'offer' | 'answer';
  candidate: string;
  sdpMid: string;
  sdpMLineIndex: number;
  createdAt?: unknown;
}

export interface VideoCallParticipantDoc {
  kind: 'participant';
  uid: string;
  roomCode: string;
  displayName: string;
  avatarColor: string;
  photoUrl: string;
  camEnabled: boolean;
  micEnabled: boolean;
  sessionNonce: string;
  joinedAt?: unknown;
  updatedAt?: unknown;
}

export interface VideoCallSignalDoc {
  kind: 'signal';
  id: string;
  roomCode: string;
  callerUid: string;
  calleeUid: string;
  sessionNonce: string;
  offerSdp: string;
  offerType: 'offer';
  answerSdp: string;
  answerType: '' | 'answer';
  status: 'offering' | 'answered' | 'ended';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface VideoCallCandidateDoc {
  id: string;
  roomCode: string;
  signalId: string;
  callerUid: string;
  calleeUid: string;
  senderUid: string;
  role: 'offer' | 'answer';
  candidate: string;
  sdpMid: string;
  sdpMLineIndex: number;
  createdAt?: unknown;
}

export interface RemoteCallFeed {
  uid: string;
  displayName: string;
  avatarColor: string;
  photoUrl: string;
  camEnabled: boolean;
  micEnabled: boolean;
  stream: MediaStream | null;
}

export interface FirestoreTheaterMessage {
  id: string;
  roomCode: string;
  senderUid: string;
  senderName: string;
  senderColor: string;
  text: string;
  kind: 'chat' | 'system';
  createdAt?: unknown;
}

export interface FirestorePongRoom {
  code: string;
  hostUid: string;
  guestUid: string;
  status: 'waiting' | 'playing' | 'finished';
  theme: PongThemeId;
  player1Name: string;
  player1Username: string;
  player1Photo: string;
  player1Color: string;
  player1Wins: number;
  player1Losses: number;
  player2Name: string;
  player2Username: string;
  player2Photo: string;
  player2Color: string;
  player2Wins: number;
  player2Losses: number;
  p1Y: number;
  p2Y: number;
  ballX: number;
  ballY: number;
  ballVX: number;
  ballVY: number;
  p1Score: number;
  p2Score: number;
  targetScore: number;
  winnerUid: string;
  lastHitId: string;
  lastHitKind: 'none' | 'paddle' | 'wall' | 'score';
  lastHitX: number;
  lastHitY: number;
  lastHitColor: string;
  rematchVotes: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}
