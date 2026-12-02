import React, { useRef, useState } from 'react';
import { Camera, Clapperboard, Gamepad2, LogIn, Users } from 'lucide-react';
import type { User } from 'firebase/auth';
import { sanitizeUsername } from '../hooks/useTmoviesAuthAndFriends';
import { cropAndCompressAvatar, triggerHaptic } from '../utils/imageUpload';
import { AvatarBadge } from './AvatarBadge';

const AVATAR_COLORS = [
  '#E11D48',
  '#06B6D4',
  '#D97706',
  '#059669',
  '#7C3AED',
  '#DB2777',
];

interface OnboardingViewProps {
  authUser: User | null;
  authError: string | null;
  onSignInGoogle: () => Promise<void>;
  onCompleteOnboarding: (input: {
    displayName: string;
    username: string;
    photoUrl: string;
    avatarColor: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}

export const OnboardingView: React.FC<OnboardingViewProps> = ({
  authUser,
  authError,
  onSignInGoogle,
  onCompleteOnboarding,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [displayName, setDisplayName] = useState(authUser?.displayName || '');
  const [username, setUsername] = useState(() =>
    sanitizeUsername((authUser?.displayName || '').replace(/\s+/g, '_'))
  );
  const [photoUrl, setPhotoUrl] = useState(authUser?.photoURL || '');
  const [avatarColor, setAvatarColor] = useState(AVATAR_COLORS[0]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const compressed = await cropAndCompressAvatar(file);
      setPhotoUrl(compressed);
      triggerHaptic(10);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process image.');
    }
  };

  const handleSubmitProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    const res = await onCompleteOnboarding({
      displayName,
      username,
      photoUrl,
      avatarColor,
    });
    setSaving(false);
    if (!res.ok) {
      setError(res.error || 'Could not save profile.');
    } else {
      triggerHaptic([12, 24]);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-[#09090B] text-[#F4F4F6] flex flex-col">
      <header className="h-14 border-b border-white/[0.07] px-4 sm:px-8 flex items-center justify-between">
        <div className="font-display text-lg font-bold tracking-tight text-white flex items-center gap-2.5">
          <Clapperboard className="w-5 h-5 text-[#E11D48]" aria-hidden="true" />
          <span>Tmovies</span>
        </div>
        <div className="hidden sm:flex items-center gap-4 text-xs text-zinc-400">
          <span>Social Cinema</span>
          <span aria-hidden="true">·</span>
          <span>Live Friends</span>
          <span aria-hidden="true">·</span>
          <span>1v1 Ping-Pong</span>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-6xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left Hero Cinema Card */}
          <div className="lg:col-span-7 relative rounded-3xl overflow-hidden bg-[#121216] border border-white/[0.08] min-h-[260px] sm:min-h-[420px] flex flex-col justify-end">
            <img
              src="/src/assets/images/tmovies_cinema_hero_1796170621667.jpg"
              alt="Tmovies private luxury screening theater"
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover opacity-80"
            />
            <div
              className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/55 to-transparent"
              aria-hidden="true"
            />

            <div className="relative z-10 p-6 sm:p-10 space-y-4">
              <p className="text-xs font-medium text-zinc-300">
                Private Screening Lounge · Real-Time Multiplayer
              </p>
              <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-white leading-[1.08] max-w-xl [text-wrap:balance]">
                Cinema nights &amp; 1v1 Ping-Pong with your crew.
              </h1>
              <p className="text-sm sm:text-base text-zinc-300 max-w-lg leading-relaxed">
                Add your friends once by @username, see what they&apos;re watching live, request
                to join their theater, or challenge them to a fast-paced neon Ping-Pong match.
              </p>
              <div className="pt-2 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-zinc-300">
                <span className="inline-flex items-center gap-1.5">
                  <Clapperboard className="w-3.5 h-3.5 text-[#E11D48]" />
                  <span>YouTube &amp; Web Theater</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Ask-to-Join Privacy</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Gamepad2 className="w-3.5 h-3.5 text-amber-400" />
                  <span>60fps 1v1 Ping-Pong</span>
                </span>
              </div>
            </div>
          </div>

          {/* Right Auth / Profile Setup Card */}
          <div className="lg:col-span-5 flex flex-col justify-center">
            <div className="rounded-3xl bg-[#121216] border border-white/[0.08] p-6 sm:p-8 shadow-2xl">
              {!authUser ? (
                <div className="space-y-6">
                  <div>
                    <h2 className="font-display text-2xl font-bold text-white">
                      Enter Tmovies
                    </h2>
                    <p className="text-sm text-zinc-400 mt-1.5 leading-relaxed">
                      Sign in with Google to claim your unique @username, keep a permanent friends
                      list, and save your Ping-Pong win/loss record.
                    </p>
                  </div>

                  {authError && (
                    <p
                      role="alert"
                      className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-4 py-3"
                    >
                      {authError}
                    </p>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(12);
                      void onSignInGoogle();
                    }}
                    className="w-full min-h-[52px] px-6 rounded-xl bg-[#E11D48] hover:bg-[#BE123C] text-white font-display font-semibold text-sm flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>Continue with Google</span>
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSubmitProfile} className="space-y-5">
                  <div>
                    <h2 className="font-display text-xl font-bold text-white">
                      Create Your Profile
                    </h2>
                    <p className="text-xs text-zinc-400 mt-1">
                      Friends will find you by @username and see your photo in Ping-Pong matches.
                    </p>
                  </div>

                  {/* Custom Avatar Photo Upload */}
                  <div className="flex items-center gap-4">
                    <AvatarBadge
                      name={displayName || 'User'}
                      photoUrl={photoUrl}
                      color={avatarColor}
                      size="xl"
                    />
                    <div className="space-y-2">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handlePhotoChange}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="min-h-[42px] px-4 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white inline-flex items-center gap-2 transition-colors cursor-pointer"
                      >
                        <Camera className="w-4 h-4" />
                        <span>{photoUrl ? 'Change Photo' : 'Upload Photo'}</span>
                      </button>
                      <div className="flex items-center gap-2">
                        {AVATAR_COLORS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setAvatarColor(c)}
                            aria-label={`Select badge color ${c}`}
                            className={`w-5 h-5 rounded-full cursor-pointer ${
                              avatarColor === c ? 'ring-2 ring-white ring-offset-2 ring-offset-[#121216]' : 'opacity-70'
                            }`}
                            style={{ backgroundColor: c }}
                          />
                        ))}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="onboard-display-name" className="block text-xs font-medium text-zinc-300 mb-1.5">
                      Display Name
                    </label>
                    <input
                      id="onboard-display-name"
                      type="text"
                      maxLength={40}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Alex Rivera"
                      className="w-full min-h-[46px] px-4 rounded-xl bg-[#09090B] border border-white/[0.1] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#E11D48]"
                    />
                  </div>

                  <div>
                    <label htmlFor="onboard-username" className="block text-xs font-medium text-zinc-300 mb-1.5">
                      Unique @username
                    </label>
                    <div className="relative">
                      <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm text-zinc-500 font-mono">
                        @
                      </span>
                      <input
                        id="onboard-username"
                        type="text"
                        maxLength={20}
                        value={username}
                        onChange={(e) => setUsername(sanitizeUsername(e.target.value))}
                        placeholder="alex_cinema"
                        className="w-full min-h-[46px] pl-8 pr-4 rounded-xl bg-[#09090B] border border-white/[0.1] text-sm font-mono text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#E11D48]"
                      />
                    </div>
                  </div>

                  {error && (
                    <p
                      role="alert"
                      className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3.5 py-2.5"
                    >
                      {error}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full min-h-[48px] rounded-xl bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-50 text-white font-display font-semibold text-sm transition-colors cursor-pointer"
                  >
                    {saving ? 'Saving Profile...' : 'Complete Setup'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
