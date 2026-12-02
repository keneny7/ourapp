import React, { useState } from 'react';
import { Check, Copy, Link2, Share2, X } from 'lucide-react';

interface InviteModalProps {
  roomCode: string;
  mediaTitle: string;
  onClose: () => void;
}

export const InviteModal: React.FC<InviteModalProps> = ({
  roomCode,
  mediaTitle,
  onClose,
}) => {
  const [copiedField, setCopiedField] = useState<'code' | 'link' | null>(null);

  const shareUrl = (() => {
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomCode);
    return url.toString();
  })();

  const shareText = `Join my KinoRoom watch party (${roomCode}) — watching ${mediaTitle}`;

  const handleCopy = async (value: string, field: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const handleNativeShare = async () => {
    if (!navigator.share) {
      await handleCopy(shareUrl, 'link');
      return;
    }
    try {
      await navigator.share({
        title: `KinoRoom · ${roomCode}`,
        text: shareText,
        url: shareUrl,
      });
    } catch {
      // User cancelled share sheet
    }
  };

  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(`${shareText}\n${shareUrl}`)}`;
  const telegramHref = `https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(shareText)}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="invite-modal-title"
    >
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-[#111117] border border-white/[0.1] p-6 shadow-2xl">
        <div className="w-10 h-1 rounded-full bg-zinc-700 mx-auto mb-4 sm:hidden" aria-hidden="true" />

        <div className="flex items-center justify-between gap-4 mb-5">
          <div>
            <h2 id="invite-modal-title" className="font-display text-lg font-bold text-white">
              Invite Friends
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Anyone with this code or link joins the theater instantly.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close invite modal"
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Room Code Box */}
        <div className="rounded-2xl bg-[#070709] border border-white/[0.08] p-4 flex items-center justify-between gap-4 mb-4">
          <div>
            <p className="text-xs text-zinc-400">Room Code</p>
            <p className="font-mono text-2xl font-semibold tracking-[0.22em] text-white mt-0.5 tabular-nums">
              {roomCode}
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleCopy(roomCode, 'code')}
            className="min-h-[44px] px-4 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-white text-xs font-medium flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedField === 'code' ? (
              <>
                <Check className="w-4 h-4 text-emerald-400" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" />
                <span>Copy Code</span>
              </>
            )}
          </button>
        </div>

        {/* Shareable Link */}
        <div className="rounded-2xl bg-[#070709] border border-white/[0.08] p-3 flex items-center justify-between gap-3 mb-5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link2 className="w-4 h-4 text-zinc-400 shrink-0" aria-hidden="true" />
            <span className="text-xs text-zinc-300 truncate font-mono">{shareUrl}</span>
          </div>
          <button
            type="button"
            onClick={() => handleCopy(shareUrl, 'link')}
            className="min-h-[40px] px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-white shrink-0 cursor-pointer"
          >
            {copiedField === 'link' ? 'Copied' : 'Copy Link'}
          </button>
        </div>

        {/* Native Share Sheet + Quick Messengers */}
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={handleNativeShare}
            className="w-full min-h-[48px] px-5 rounded-xl bg-[#E11D48] hover:bg-[#BE123C] text-white font-display font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Share2 className="w-4 h-4" />
            <span>Open Share Sheet</span>
          </button>

          <div className="grid grid-cols-2 gap-2.5">
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-4 rounded-xl bg-[#181820] hover:bg-[#22222C] border border-white/[0.08] text-xs font-medium text-zinc-200 flex items-center justify-center transition-colors"
            >
              Send via WhatsApp
            </a>
            <a
              href={telegramHref}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-4 rounded-xl bg-[#181820] hover:bg-[#22222C] border border-white/[0.08] text-xs font-medium text-zinc-200 flex items-center justify-center transition-colors"
            >
              Send via Telegram
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
