export type MediaSourceType = 'youtube' | 'direct' | 'web' | 'screenshare';
export type ControlMode = 'shared' | 'host';
export type UserAgentMode = 'mobile' | 'desktop';

export interface BrowserState {
  url: string;
  userAgentMode: UserAgentMode;
  scrollY: number;
  scrollX: number;
  scrollPercentY: number;
  historyIndex: number;
  historyLength: number;
  blockedPopups: number;
  lastActorName?: string;
  updatedAt: number;
}

export interface MediaState {
  sourceType: MediaSourceType;
  url: string;
  videoId?: string;
  title: string;
  isPlaying: boolean;
  currentTime: number;
  updatedAt: number;
  volume: number;
  muted: boolean;
  playbackRate: number;
  screenShareHostId?: string | null;
  screenShareHostName?: string | null;
  browser?: BrowserState;
}

export interface BrowserScrollPayload {
  senderId: string;
  scrollX: number;
  scrollY: number;
  scrollPercentY: number;
  updatedAt: number;
}

export interface BrowserClickPayload {
  senderId: string;
  selector: string;
  xPercent: number;
  yPercent: number;
  label?: string;
  updatedAt: number;
}

export type RemoteCommandAction =
  | 'play'
  | 'pause'
  | 'toggle_play'
  | 'seek_delta'
  | 'seek_to'
  | 'rate'
  | 'resync';

export interface RemoteCommandPayload {
  senderId: string;
  actorName: string;
  action: RemoteCommandAction;
  value?: number;
  updatedAt: number;
}

export interface Participant {
  id: string;
  name: string;
  avatarColor: string;
  avatarInitials: string;
  isHost: boolean;
  joinedAt: number;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderColor: string;
  text: string;
  timestamp: number;
  kind: 'chat' | 'system';
}

export interface FloatingReaction {
  id: string;
  emoji: string;
  senderName: string;
  xPercent: number;
}

export interface RoomState {
  code: string;
  createdAt: number;
  hostId: string;
  controlMode: ControlMode;
  media: MediaState;
  participants: Participant[];
  messages: ChatMessage[];
}

export interface YouTubeSearchResult {
  videoId: string;
  title: string;
  author: string;
  duration: string;
  thumbnail: string;
  views: string;
}

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
  displayUrl: string;
}
