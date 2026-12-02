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
  theme: PongThemeId;
  status: 'playing' | 'finished';
  player1: PongPlayerInfo; // Bottom paddle
  player2: PongPlayerInfo; // Top paddle
  p1X: number; // normalized 0..1 center
  p2X: number; // normalized 0..1 center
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
