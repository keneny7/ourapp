import { useEffect, useMemo, useRef, useState } from 'react';
import { Clapperboard, Gamepad2, User, Users } from 'lucide-react';
import { AvatarBadge } from './components/AvatarBadge';
import { FloatingNotifications } from './components/FloatingNotifications';
import { FriendsLiveTab } from './components/FriendsLiveTab';
import { OnboardingView } from './components/OnboardingView';
import { PingPongArenaTab } from './components/PingPongArenaTab';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { ProfileTab } from './components/ProfileTab';
import { TheaterTab } from './components/TheaterTab';
import { useTmoviesAuthAndFriends } from './hooks/useTmoviesAuthAndFriends';
import { useWatchPartySocket } from './hooks/useWatchPartySocket';
import type { AppTab, RoomPrivacy } from './types/tmovies';
import { triggerHaptic } from './utils/imageUpload';
import { looksLikeUrl, parseMediaUrl } from './utils/mediaParser';

export default function App() {
  const {
    authReady,
    authUser,
    profile,
    profileLoaded,
    friends,
    authError,
    signInWithGoogle,
    signOutUser,
    completeOnboarding,
    updateProfile,
    searchByUsername,
    sendFriendRequest,
    acceptFriendRequest,
    declineOrRemoveFriend,
    recordPingPongResult,
  } = useTmoviesAuthAndFriends();

  const [activeTab, setActiveTab] = useState<AppTab>('theater');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const autoJoinedUrlRef = useRef(false);

  const acceptedFriendUids = useMemo(
    () => friends.filter((f) => f.status === 'accepted').map((f) => f.profile.uid),
    [friends]
  );

  const {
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
  } = useWatchPartySocket(
    profile,
    acceptedFriendUids,
    () => setActiveTab('theater'),
    () => setActiveTab('pong')
  );

  // Auto-join room if URL contains ?room=CODE once profile is ready
  useEffect(() => {
    if (!profile || !connected || room || autoJoinedUrlRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const code = (params.get('room') || '').trim().toUpperCase();
    if (code.length >= 4) {
      autoJoinedUrlRef.current = true;
      void joinRoom(code, {
        name: profile.displayName,
        avatarColor: profile.avatarColor,
      });
    }
  }, [connected, joinRoom, profile, room]);

  const handleToggleFullscreen = async () => {
    const next = !isFullscreen;
    setIsFullscreen(next);
    try {
      if (next && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      } else if (!next && document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // Fallback CSS fixed fullscreen works on iOS Safari and iframes
    }
  };

  const handleTogglePrivacy = async (next: RoomPrivacy) => {
    setPrivacyPresence(next);
    await updateProfile({ roomPrivacy: next });
  };

  if (!authReady || (authUser && !profileLoaded)) {
    return (
      <div className="min-h-[100dvh] bg-[#09090B] text-white flex items-center justify-center">
        <div className="text-center space-y-3">
          <Clapperboard className="w-8 h-8 text-[#E11D48] mx-auto" />
          <p className="text-xs text-zinc-400">Loading Tmovies...</p>
        </div>
      </div>
    );
  }

  if (!authUser || !profile) {
    return (
      <OnboardingView
        authUser={authUser}
        authError={authError}
        onSignInGoogle={signInWithGoogle}
        onCompleteOnboarding={completeOnboarding}
      />
    );
  }

  const pendingIncomingFriends = friends.filter(
    (f) => f.status === 'pending' && f.isIncomingRequest
  ).length;
  const liveWatchingCount = acceptedFriendUids.filter(
    (uid) => friendPresence[uid]?.online && friendPresence[uid]?.roomCode
  ).length;

  const navItems: Array<{
    id: AppTab;
    label: string;
    mobileLabel: string;
    icon: typeof Clapperboard;
    badge?: number;
  }> = [
    { id: 'theater', label: 'Theater', mobileLabel: 'Theater', icon: Clapperboard },
    {
      id: 'friends',
      label: 'Friends Live',
      mobileLabel: 'Friends',
      icon: Users,
      badge: pendingIncomingFriends || liveWatchingCount || undefined,
    },
    { id: 'pong', label: 'Ping-Pong 1v1', mobileLabel: 'Ping-Pong', icon: Gamepad2 },
    { id: 'profile', label: 'Profile', mobileLabel: 'Profile', icon: User },
  ];

  return (
    <div className="h-[100dvh] bg-[#09090B] text-[#F4F4F6] flex flex-col overflow-hidden">
      {/* Desktop Top Navigation Bar (3-zone contract) */}
      <header className="hidden lg:flex h-14 px-8 border-b border-white/[0.07] bg-[#09090B]/95 backdrop-blur-md items-center justify-between gap-8 shrink-0">
        <button
          type="button"
          onClick={() => setActiveTab('theater')}
          className="font-display text-lg font-bold tracking-tight text-white flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Clapperboard className="w-5 h-5 text-[#E11D48]" aria-hidden="true" />
          <span>Tmovies</span>
        </button>

        <nav className="flex items-center gap-7" aria-label="Primary navigation">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  triggerHaptic(8);
                  setActiveTab(item.id);
                }}
                className={`text-sm font-medium whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
                  active
                    ? 'text-white border-[#E11D48]'
                    : 'text-zinc-400 border-transparent hover:text-zinc-200'
                }`}
              >
                <span>{item.label}</span>
                {item.badge ? (
                  <span className="text-[11px] font-mono text-[#FB7185] tabular-nums">
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <PWAInstallButton compact />
          <button
            type="button"
            onClick={() => setActiveTab('profile')}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer hover:opacity-90"
          >
            <AvatarBadge
              name={profile.displayName}
              photoUrl={profile.photoUrl}
              color={profile.avatarColor}
              size="sm"
              online={connected}
            />
            <span className="text-xs font-medium text-zinc-200">@{profile.username}</span>
          </button>
        </div>
      </header>

      {/* Active Tab Content */}
      <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {activeTab === 'theater' && (
          <TheaterTab
            profile={profile}
            connected={connected}
            latencyMs={latencyMs}
            mySocketId={mySocketId}
            room={room}
            reactions={reactions}
            syncNotice={syncNotice}
            localScreenStream={localScreenStream}
            remoteScreenStream={remoteScreenStream}
            latestBrowserScroll={latestBrowserScroll}
            latestBrowserClick={latestBrowserClick}
            latestRemoteCommand={latestRemoteCommand}
            isFullscreen={isFullscreen}
            onToggleFullscreen={handleToggleFullscreen}
            onCreateRoom={async (initialMediaInput?: string) => {
              triggerHaptic(12);
              const res = await createRoom({
                name: profile.displayName,
                avatarColor: profile.avatarColor,
              });
              if (!res.ok) return res;

              const raw = (initialMediaInput || '').trim();
              if (raw) {
                if (looksLikeUrl(raw)) {
                  changeMedia(parseMediaUrl(raw));
                } else {
                  navigateBrowser(
                    `https://www.google.com/search?q=${encodeURIComponent(raw)}`,
                    `Google: ${raw}`
                  );
                }
              }
              return res;
            }}
            onJoinCode={(code) =>
              joinRoom(code, {
                name: profile.displayName,
                avatarColor: profile.avatarColor,
              })
            }
            onLeaveRoom={leaveRoom}
            onSyncPlayback={syncPlayback}
            onSyncSeek={syncSeek}
            onSyncVolume={syncVolume}
            onChangeMedia={changeMedia}
            onSetControlMode={setControlMode}
            onNavigateBrowser={navigateBrowser}
            onBrowserBack={browserBack}
            onBrowserForward={browserForward}
            onToggleBrowserUA={toggleBrowserUserAgent}
            onSyncBrowserScroll={syncBrowserScroll}
            onSyncBrowserClick={syncBrowserClick}
            onReportPopupBlocked={reportPopupBlocked}
            onSendRemoteCommand={sendRemoteCommand}
            onForceResync={forceResync}
            onStartScreenShare={startScreenShare}
            onStopScreenShare={stopScreenShare}
            onSendMessage={sendChatMessage}
            onSendReaction={sendReaction}
            onTogglePrivacy={handleTogglePrivacy}
            onGoToFriends={() => setActiveTab('friends')}
          />
        )}

        {activeTab === 'friends' && (
          <FriendsLiveTab
            friends={friends}
            presenceMap={friendPresence}
            onSearchUsername={searchByUsername}
            onSendFriendRequest={sendFriendRequest}
            onAcceptRequest={acceptFriendRequest}
            onDeclineOrRemove={declineOrRemoveFriend}
            onRequestJoinFriend={sendJoinRequest}
            onChallengePong={sendPongChallenge}
          />
        )}

        {activeTab === 'pong' && (
          <PingPongArenaTab
            profile={profile}
            friends={friends}
            presenceMap={friendPresence}
            activeMatch={activePongMatch}
            onChallengeFriend={sendPongChallenge}
            onStartPractice={startPongPractice}
            onMovePaddle={movePongPaddle}
            onChangeTheme={changePongTheme}
            onRematch={requestPongRematch}
            onLeaveMatch={leavePongMatch}
            onRecordResult={recordPingPongResult}
          />
        )}

        {activeTab === 'profile' && (
          <ProfileTab
            profile={profile}
            onUpdateProfile={updateProfile}
            onPrivacyChange={setPrivacyPresence}
            onSignOut={async () => {
              leaveRoom();
              await signOutUser();
            }}
          />
        )}
      </main>

      {/* Mobile Bottom 4-Tab Bar */}
      {!isFullscreen && (
        <nav
          aria-label="Mobile tabs"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-[#09090B]/92 backdrop-blur-xl border-t border-white/[0.08] grid grid-cols-4 items-center"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  triggerHaptic(8);
                  setActiveTab(item.id);
                }}
                className={`min-h-[48px] flex flex-col items-center justify-center relative cursor-pointer ${
                  active ? 'text-[#FB7185]' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {item.badge ? (
                    <span className="absolute -top-1 -right-2 min-w-[14px] h-[14px] px-1 rounded-full bg-[#E11D48] text-white text-[9px] font-bold flex items-center justify-center tabular-nums">
                      {item.badge}
                    </span>
                  ) : null}
                </div>
                <span className="text-[10px] font-medium tracking-tight mt-1 whitespace-nowrap">
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Non-intrusive Floating Allow/Decline & Ping-Pong Challenge Popups */}
      <FloatingNotifications
        joinRequests={joinRequests}
        pongChallenges={pongChallenges}
        onRespondJoin={respondJoinRequest}
        onRespondPong={respondPongChallenge}
      />
      <OfflineIndicator />
    </div>
  );
}
