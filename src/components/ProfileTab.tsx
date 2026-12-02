import React, { useRef, useState } from 'react';
import { Camera, Check, Lock, LogOut, Trophy, Unlock } from 'lucide-react';
import type { RoomPrivacy, UserProfile } from '../types/tmovies';
import { sanitizeUsername } from '../hooks/useTmoviesAuthAndFriends';
import { cropAndCompressAvatar, triggerHaptic } from '../utils/imageUpload';
import { AvatarBadge } from './AvatarBadge';
import { PWAInstallButton } from './PWAInstallButton';

interface ProfileTabProps {
  profile: UserProfile;
  onUpdateProfile: (patch: {
    displayName?: string;
    username?: string;
    photoUrl?: string;
    roomPrivacy?: RoomPrivacy;
  }) => Promise<{ ok: boolean; error?: string }>;
  onPrivacyChange: (privacy: RoomPrivacy) => void;
  onSignOut: () => Promise<void>;
}

export const ProfileTab: React.FC<ProfileTabProps> = ({
  profile,
  onUpdateProfile,
  onPrivacyChange,
  onSignOut,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [username, setUsername] = useState(profile.username);
  const [photoUrl, setPhotoUrl] = useState(profile.photoUrl);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    try {
      const compressed = await cropAndCompressAvatar(file);
      setPhotoUrl(compressed);
      const res = await onUpdateProfile({ photoUrl: compressed });
      if (res.ok) {
        setStatusMsg('Profile photo updated.');
        triggerHaptic(12);
      } else {
        setErrorMsg(res.error || 'Could not save photo.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Image upload error.');
    }
  };

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    setErrorMsg(null);
    const res = await onUpdateProfile({ displayName, username });
    setSaving(false);
    if (res.ok) {
      setStatusMsg('Profile saved.');
      triggerHaptic(10);
    } else {
      setErrorMsg(res.error || 'Could not update profile.');
    }
  };

  const handleTogglePrivacy = async (next: RoomPrivacy) => {
    triggerHaptic(10);
    onPrivacyChange(next);
    await onUpdateProfile({ roomPrivacy: next });
  };

  const totalMatches = profile.pingPongWins + profile.pingPongLosses;
  const winRate =
    totalMatches > 0 ? Math.round((profile.pingPongWins / totalMatches) * 100) : 0;

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 max-w-3xl mx-auto w-full space-y-6 pb-24 lg:pb-8">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <h1 className="font-display text-2xl font-bold text-white">Profile &amp; Privacy</h1>
        <div className="flex items-center gap-2.5">
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="min-h-[42px] px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-zinc-300 flex items-center gap-2 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      {/* Avatar + Ping-Pong Record */}
      <section className="rounded-3xl bg-[#121216] border border-white/[0.08] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
        <div className="flex items-center gap-4">
          <AvatarBadge
            name={profile.displayName}
            photoUrl={photoUrl}
            color={profile.avatarColor}
            size="xl"
            online
          />
          <div className="space-y-1.5">
            <p className="font-display text-lg font-bold text-white">{profile.displayName}</p>
            <p className="text-xs font-mono text-zinc-400">@{profile.username}</p>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handlePhotoSelect}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[38px] px-3.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Upload Photo</span>
            </button>
          </div>
        </div>

        <div className="rounded-2xl bg-[#09090B] border border-white/[0.07] px-5 py-4 flex items-center gap-5 shrink-0">
          <Trophy className="w-5 h-5 text-amber-400 shrink-0" />
          <div className="flex items-center gap-5 text-center">
            <div>
              <p className="font-mono text-lg font-bold text-white tabular-nums">
                {profile.pingPongWins}
              </p>
              <p className="text-[11px] text-zinc-400">Wins</p>
            </div>
            <div>
              <p className="font-mono text-lg font-bold text-white tabular-nums">
                {profile.pingPongLosses}
              </p>
              <p className="text-[11px] text-zinc-400">Losses</p>
            </div>
            <div>
              <p className="font-mono text-lg font-bold text-cyan-400 tabular-nums">
                {winRate}%
              </p>
              <p className="text-[11px] text-zinc-400">Win Rate</p>
            </div>
          </div>
        </div>
      </section>

      {/* Room Join Privacy Setting */}
      <section className="rounded-3xl bg-[#121216] border border-white/[0.08] p-6 space-y-3">
        <div>
          <h2 className="font-display text-base font-semibold text-white">
            Theater Join Permission
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Control what happens when a friend taps &ldquo;Join&rdquo; next to your name in Friends Live.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => void handleTogglePrivacy('ask')}
            className={`min-h-[58px] p-4 rounded-2xl border text-left transition-colors cursor-pointer ${
              profile.roomPrivacy === 'ask'
                ? 'bg-[#E11D48]/15 border-[#E11D48] text-white'
                : 'bg-[#09090B] border-white/[0.08] text-zinc-400 hover:text-white'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold flex items-center gap-2">
                <Lock className="w-4 h-4 text-[#FB7185]" />
                <span>Ask to Join (Default)</span>
              </span>
              {profile.roomPrivacy === 'ask' && <Check className="w-4 h-4 text-[#FB7185]" />}
            </div>
            <p className="text-xs text-zinc-400 mt-1">
              Show a floating Allow / Decline popup before friends enter.
            </p>
          </button>

          <button
            type="button"
            onClick={() => void handleTogglePrivacy('open')}
            className={`min-h-[58px] p-4 rounded-2xl border text-left transition-colors cursor-pointer ${
              profile.roomPrivacy === 'open'
                ? 'bg-emerald-500/15 border-emerald-500 text-white'
                : 'bg-[#09090B] border-white/[0.08] text-zinc-400 hover:text-white'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold flex items-center gap-2">
                <Unlock className="w-4 h-4 text-emerald-400" />
                <span>Open to All Friends</span>
              </span>
              {profile.roomPrivacy === 'open' && <Check className="w-4 h-4 text-emerald-400" />}
            </div>
            <p className="text-xs text-zinc-400 mt-1">
              Accepted friends jump straight into your theater immediately.
            </p>
          </button>
        </div>
      </section>

      {/* Edit Name & @username */}
      <section className="rounded-3xl bg-[#121216] border border-white/[0.08] p-6">
        <form onSubmit={handleSaveDetails} className="space-y-4">
          <h2 className="font-display text-base font-semibold text-white">Account Details</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="profile-display-name" className="block text-xs text-zinc-400 mb-1.5">
                Display Name
              </label>
              <input
                id="profile-display-name"
                type="text"
                maxLength={40}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full min-h-[46px] px-4 rounded-xl bg-[#09090B] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-[#E11D48]"
              />
            </div>

            <div>
              <label htmlFor="profile-username" className="block text-xs text-zinc-400 mb-1.5">
                @username
              </label>
              <input
                id="profile-username"
                type="text"
                maxLength={20}
                value={username}
                onChange={(e) => setUsername(sanitizeUsername(e.target.value))}
                className="w-full min-h-[46px] px-4 rounded-xl bg-[#09090B] border border-white/[0.1] text-sm font-mono text-white focus:outline-none focus:border-[#E11D48]"
              />
            </div>
          </div>

          {statusMsg && <p className="text-xs text-emerald-400">{statusMsg}</p>}
          {errorMsg && <p className="text-xs text-rose-400">{errorMsg}</p>}

          <button
            type="submit"
            disabled={saving}
            className="min-h-[46px] px-6 rounded-xl bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </form>
      </section>
    </div>
  );
};
