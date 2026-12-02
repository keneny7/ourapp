import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Film,
  Gamepad2,
  Loader2,
  Search,
  UserPlus,
  Users,
  X,
  Youtube,
} from 'lucide-react';
import { extractFirestoreErrorMessage } from '../hooks/useTmoviesAuthAndFriends';
import type {
  FriendEntry,
  FriendPresence,
  PongThemeId,
  UserProfile,
} from '../types/tmovies';
import { triggerHaptic } from '../utils/imageUpload';
import { AvatarBadge } from './AvatarBadge';

interface FriendsLiveTabProps {
  friends: FriendEntry[];
  presenceMap: Record<string, FriendPresence>;
  onSearchUsername: (handle: string) => Promise<{ user: UserProfile | null; error?: string }>;
  onSendFriendRequest: (targetUid: string) => Promise<{ ok: boolean; error?: string }>;
  onAcceptRequest: (friendshipId: string) => Promise<void>;
  onDeclineOrRemove: (friendshipId: string) => Promise<void>;
  onRequestJoinFriend: (
    targetUid: string
  ) => Promise<{ ok: boolean; status?: 'approved' | 'pending'; error?: string }>;
  onChallengePong: (
    targetUid: string,
    theme: PongThemeId
  ) => Promise<{ ok: boolean; error?: string }>;
}

interface ToastMessage {
  id: number;
  kind: 'success' | 'info' | 'error';
  text: string;
}

function describeWatching(p?: FriendPresence): string {
  if (!p?.online) return 'Offline';
  if (p.inPongMatch) return 'Playing 1v1 Ping-Pong';
  if (!p.roomCode) return 'Online · In Lounge';
  if (p.watchingSource === 'youtube') {
    return `Watching on YouTube · ${p.watchingTitle || 'Video'}`;
  }
  if (p.watchingSource === 'screenshare') {
    return `Screen Broadcast · ${p.watchingTitle || 'Live Stream'}`;
  }
  return `Watching a Movie · ${p.watchingTitle || 'Stream'}`;
}

export const FriendsLiveTab: React.FC<FriendsLiveTabProps> = ({
  friends,
  presenceMap,
  onSearchUsername,
  onSendFriendRequest,
  onAcceptRequest,
  onDeclineOrRemove,
  onRequestJoinFriend,
  onChallengePong,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [addingFriend, setAddingFriend] = useState(false);
  const [foundUser, setFoundUser] = useState<UserProfile | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [pendingJoinUids, setPendingJoinUids] = useState<Record<string, boolean>>({});
  const [busyFriendshipIds, setBusyFriendshipIds] = useState<Record<string, boolean>>({});

  const showToast = (kind: ToastMessage['kind'], text: string) => {
    setToast({ id: Date.now(), kind, text });
  };

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  const pendingEntries = friends.filter((f) => f.status === 'pending');
  const acceptedEntries = friends.filter((f) => f.status === 'accepted');

  // Sort online & watching friends to top
  const sortedFriends = [...acceptedEntries].sort((a, b) => {
    const pa = presenceMap[a.profile.uid];
    const pb = presenceMap[b.profile.uid];
    const scoreA = (pa?.roomCode ? 2 : 0) + (pa?.online ? 1 : 0);
    const scoreB = (pb?.roomCode ? 2 : 0) + (pb?.online ? 1 : 0);
    return scoreB - scoreA;
  });

  const existingFriendshipForFound = foundUser
    ? friends.find((f) => f.profile.uid === foundUser.uid)
    : undefined;

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setSearchError(null);
    setFeedback(null);
    setFoundUser(null);
    setSearching(true);
    try {
      const res = await onSearchUsername(searchQuery);
      if (res.error) {
        setSearchError(res.error);
        showToast('error', res.error);
      } else if (res.user) {
        setFoundUser(res.user);
      } else {
        const msg = 'No matching user found.';
        setSearchError(msg);
        showToast('error', msg);
      }
    } catch (err) {
      const msg = extractFirestoreErrorMessage(err);
      setSearchError(msg);
      showToast('error', msg);
    } finally {
      setSearching(false);
    }
  };

  const handleAddFound = async () => {
    if (!foundUser || addingFriend) return;
    triggerHaptic(12);
    setSearchError(null);
    setFeedback(null);

    if (existingFriendshipForFound?.status === 'accepted') {
      const msg = `Already friends with @${foundUser.username}`;
      setFeedback(msg);
      showToast('info', msg);
      return;
    }
    if (existingFriendshipForFound?.status === 'pending') {
      const msg = existingFriendshipForFound.isIncomingRequest
        ? `@${foundUser.username} already sent you a friend request — tap Accept below.`
        : `Friend request already pending for @${foundUser.username}`;
      setFeedback(msg);
      showToast('info', msg);
      return;
    }

    setAddingFriend(true);
    try {
      const res = await onSendFriendRequest(foundUser.uid);
      if (res.ok) {
        const msg = `Friend request sent to @${foundUser.username}!`;
        setFeedback(msg);
        showToast('success', msg);
        setFoundUser(null);
        setSearchQuery('');
      } else {
        const msg = res.error || 'Could not send friend request.';
        setSearchError(msg);
        showToast('error', msg);
      }
    } catch (err) {
      const msg = extractFirestoreErrorMessage(err);
      setSearchError(msg);
      showToast('error', msg);
    } finally {
      setAddingFriend(false);
    }
  };

  const handleAccept = async (entry: FriendEntry) => {
    triggerHaptic(12);
    setBusyFriendshipIds((prev) => ({ ...prev, [entry.friendshipId]: true }));
    try {
      await onAcceptRequest(entry.friendshipId);
      const msg = `You and @${entry.profile.username} are now permanent friends!`;
      setFeedback(msg);
      showToast('success', msg);
    } catch (err) {
      const msg = extractFirestoreErrorMessage(err);
      setSearchError(msg);
      showToast('error', msg);
    } finally {
      setBusyFriendshipIds((prev) => ({ ...prev, [entry.friendshipId]: false }));
    }
  };

  const handleDeclineOrRemove = async (entry: FriendEntry) => {
    setBusyFriendshipIds((prev) => ({ ...prev, [entry.friendshipId]: true }));
    try {
      await onDeclineOrRemove(entry.friendshipId);
      const msg = entry.isIncomingRequest
        ? `Declined request from @${entry.profile.username}`
        : `Cancelled request to @${entry.profile.username}`;
      setFeedback(msg);
      showToast('info', msg);
    } catch (err) {
      const msg = extractFirestoreErrorMessage(err);
      setSearchError(msg);
      showToast('error', msg);
    } finally {
      setBusyFriendshipIds((prev) => ({ ...prev, [entry.friendshipId]: false }));
    }
  };

  const handleJoinClick = async (friendUid: string, displayName: string) => {
    triggerHaptic(12);
    setPendingJoinUids((prev) => ({ ...prev, [friendUid]: true }));
    try {
      const res = await onRequestJoinFriend(friendUid);
      if (res.ok && res.status === 'pending') {
        const msg = `Ask-to-Join request sent to ${displayName}`;
        setFeedback(msg);
        showToast('info', msg);
      } else if (!res.ok) {
        const msg = res.error || 'Could not join right now.';
        setSearchError(msg);
        showToast('error', msg);
      }
    } catch (err) {
      const msg = extractFirestoreErrorMessage(err);
      setSearchError(msg);
      showToast('error', msg);
    } finally {
      setTimeout(() => {
        setPendingJoinUids((prev) => ({ ...prev, [friendUid]: false }));
      }, 3000);
    }
  };

  const handleChallengeClick = async (friendUid: string, displayName: string) => {
    triggerHaptic(14);
    try {
      const res = await onChallengePong(friendUid, 'obsidian');
      if (res.ok) {
        const msg = `Sent 1v1 Ping-Pong challenge to ${displayName}`;
        setFeedback(msg);
        showToast('success', msg);
      } else {
        const msg = res.error || 'Friend is offline.';
        setSearchError(msg);
        showToast('error', msg);
      }
    } catch (err) {
      const msg = extractFirestoreErrorMessage(err);
      setSearchError(msg);
      showToast('error', msg);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 max-w-4xl mx-auto w-full space-y-6 pb-24 lg:pb-8">
      {/* Visible Floating Toast */}
      {toast && (
        <div
          role={toast.kind === 'error' ? 'alert' : 'status'}
          className={`fixed top-4 right-4 left-4 sm:left-auto sm:max-w-sm z-50 rounded-2xl px-4 py-3 border shadow-2xl backdrop-blur-xl flex items-start gap-2.5 ${
            toast.kind === 'success'
              ? 'bg-emerald-950/95 border-emerald-500/40 text-emerald-200'
              : toast.kind === 'info'
                ? 'bg-amber-950/95 border-amber-500/40 text-amber-200'
                : 'bg-rose-950/95 border-rose-500/40 text-rose-200'
          }`}
        >
          {toast.kind === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle
              className={`w-4 h-4 shrink-0 mt-0.5 ${
                toast.kind === 'info' ? 'text-amber-400' : 'text-rose-400'
              }`}
            />
          )}
          <p className="text-xs font-medium flex-1 leading-relaxed">{toast.text}</p>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="text-zinc-400 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div>
        <h1 className="font-display text-2xl font-bold text-white">Friends Live</h1>
        <p className="text-xs text-zinc-400 mt-1">
          Add friends once by @username (case-insensitive, with or without @), see what they are watching live, and tap Join.
        </p>
      </div>

      {/* Add Friend by @username */}
      <section className="rounded-3xl bg-[#121216] border border-white/[0.08] p-5 space-y-4">
        <form onSubmit={handleSearch} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Enter @username or username..."
              className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-[#09090B] border border-white/[0.1] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#E11D48]"
            />
          </div>
          <button
            type="submit"
            disabled={searching || !searchQuery.trim()}
            className="min-h-[46px] px-5 rounded-xl bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5"
          >
            {searching && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{searching ? 'Finding...' : 'Find'}</span>
          </button>
        </form>

        {searchError && (
          <p
            role="alert"
            className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-xl px-3.5 py-2.5 flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
            <span>{searchError}</span>
          </p>
        )}

        {feedback && (
          <p
            role="status"
            className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3.5 py-2.5 flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            <span>{feedback}</span>
          </p>
        )}

        {foundUser && (
          <div className="p-3.5 rounded-2xl bg-[#181820] border border-white/[0.08] flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <AvatarBadge
                name={foundUser.displayName}
                photoUrl={foundUser.photoUrl}
                color={foundUser.avatarColor}
                size="md"
              />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white truncate">
                  {foundUser.displayName}
                </p>
                <p className="text-xs font-mono text-zinc-400">@{foundUser.username}</p>
              </div>
            </div>
            <button
              type="button"
              disabled={addingFriend}
              onClick={handleAddFound}
              className="min-h-[42px] px-4 rounded-xl bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {addingFriend ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <UserPlus className="w-4 h-4" />
              )}
              <span>
                {addingFriend
                  ? 'Sending...'
                  : existingFriendshipForFound?.status === 'accepted'
                    ? 'Already Friends'
                    : existingFriendshipForFound?.status === 'pending'
                      ? 'Pending'
                      : 'Add Friend'}
              </span>
            </button>
          </div>
        )}
      </section>

      {/* Pending Friend Requests */}
      {pendingEntries.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-xs font-semibold text-zinc-400">
            Friend Requests ({pendingEntries.length})
          </h2>
          <div className="space-y-2">
            {pendingEntries.map((entry) => {
              const busy = Boolean(busyFriendshipIds[entry.friendshipId]);
              return (
                <div
                  key={entry.friendshipId}
                  className="rounded-2xl bg-[#121216] border border-white/[0.08] p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <AvatarBadge
                      name={entry.profile.displayName}
                      photoUrl={entry.profile.photoUrl}
                      color={entry.profile.avatarColor}
                      size="md"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">
                        {entry.profile.displayName}
                      </p>
                      <p className="text-xs font-mono text-zinc-400">
                        @{entry.profile.username}
                        {!entry.isIncomingRequest ? ' · Sent' : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {entry.isIncomingRequest ? (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeclineOrRemove(entry)}
                          aria-label="Decline friend request"
                          className="min-h-[40px] min-w-[40px] rounded-xl bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-50 text-zinc-300 flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleAccept(entry)}
                          className="min-h-[40px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Accept</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDeclineOrRemove(entry)}
                        className="min-h-[40px] px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-50 text-xs text-zinc-400 cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Permanent Friends List */}
      <section className="space-y-3">
        <h2 className="text-xs font-semibold text-zinc-400">
          Permanent Friends ({sortedFriends.length})
        </h2>

        {sortedFriends.length === 0 ? (
          <div className="rounded-3xl bg-[#121216] border border-white/[0.07] p-8 text-center space-y-2">
            <Users className="w-8 h-8 text-zinc-600 mx-auto" />
            <p className="text-sm font-medium text-zinc-300">No friends added yet</p>
            <p className="text-xs text-zinc-500 max-w-sm mx-auto">
              Search a friend&apos;s @username above to add them permanently. Once accepted,
              you&apos;ll always see what they&apos;re watching and can join with one tap.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {sortedFriends.map((entry) => {
              const p = presenceMap[entry.profile.uid];
              const isOnline = Boolean(p?.online);
              const isWatching = Boolean(p?.online && p?.roomCode);
              const isRequestPending = Boolean(pendingJoinUids[entry.profile.uid]);

              return (
                <div
                  key={entry.friendshipId}
                  className="rounded-2xl bg-[#121216] border border-white/[0.08] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <AvatarBadge
                      name={entry.profile.displayName}
                      photoUrl={entry.profile.photoUrl}
                      color={entry.profile.avatarColor}
                      size="md"
                      online={isOnline}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold text-white truncate">
                          {entry.profile.displayName}
                        </p>
                        <span className="text-xs font-mono text-zinc-500">
                          @{entry.profile.username}
                        </span>
                      </div>

                      <p
                        className={`text-xs mt-0.5 truncate flex items-center gap-1.5 ${
                          isWatching
                            ? 'text-[#FB7185]'
                            : isOnline
                              ? 'text-emerald-400'
                              : 'text-zinc-500'
                        }`}
                      >
                        {p?.watchingSource === 'youtube' ? (
                          <Youtube className="w-3.5 h-3.5 shrink-0" />
                        ) : isWatching ? (
                          <Film className="w-3.5 h-3.5 shrink-0" />
                        ) : null}
                        <span className="truncate">{describeWatching(p)}</span>
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {isWatching && (
                      <button
                        type="button"
                        disabled={isRequestPending}
                        onClick={() =>
                          void handleJoinClick(entry.profile.uid, entry.profile.displayName)
                        }
                        className="min-h-[42px] px-4 rounded-xl bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {isRequestPending
                          ? 'Asked...'
                          : p?.roomPrivacy === 'open'
                            ? 'Join Now'
                            : 'Join'}
                      </button>
                    )}

                    {isOnline && (
                      <button
                        type="button"
                        onClick={() =>
                          void handleChallengeClick(entry.profile.uid, entry.profile.displayName)
                        }
                        className="min-h-[42px] px-3.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.13] text-cyan-300 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Gamepad2 className="w-3.5 h-3.5" />
                        <span>Ping-Pong</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
