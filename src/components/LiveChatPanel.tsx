import React, { useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import type { ChatMessage, Participant } from '../types/watchparty';

const QUICK_REACTIONS = ['❤️', '🔥', '😂', '😮', '👏', '🍿'];

interface LiveChatPanelProps {
  participants: Participant[];
  messages: ChatMessage[];
  mySocketId: string;
  onSendMessage: (text: string) => void;
  onSendReaction: (emoji: string) => void;
  translucent?: boolean;
  topSlot?: React.ReactNode;
}

function formatMessageTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export const LiveChatPanel: React.FC<LiveChatPanelProps> = ({
  participants,
  messages,
  mySocketId,
  onSendMessage,
  onSendReaction,
  translucent = false,
  topSlot,
}) => {
  const [draft, setDraft] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    onSendMessage(draft);
    setDraft('');
  };

  return (
    <div
      className={`flex flex-col h-full min-h-0 ${
        translucent ? 'bg-black/75 backdrop-blur-xl' : 'bg-[#0C0C11]'
      }`}
    >
      {topSlot}

      {/* Active Viewers Header */}
      <div className="px-4 py-3 border-b border-white/[0.07] shrink-0 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0 overflow-x-auto">
          <div className="flex -space-x-2 shrink-0">
            {participants.slice(0, 6).map((p) => (
              <div
                key={p.id}
                title={`${p.name}${p.isHost ? ' (Host)' : ''}`}
                className="w-7 h-7 rounded-full border-2 border-[#0C0C11] flex items-center justify-center text-[10px] font-bold text-white"
                style={{ backgroundColor: p.avatarColor }}
              >
                {p.avatarInitials}
              </div>
            ))}
          </div>
          <span className="text-xs text-zinc-400 truncate">
            <span className="tabular-nums text-zinc-200 font-medium">{participants.length}</span>{' '}
            {participants.length === 1 ? 'viewer' : 'viewers'} in theater
          </span>
        </div>
      </div>

      {/* Scrollable Chat History */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 min-h-0">
        {messages.map((msg) => {
          if (msg.kind === 'system') {
            return (
              <div key={msg.id} className="text-center py-0.5">
                <span className="text-[11px] text-zinc-500">{msg.text}</span>
              </div>
            );
          }

          const isMe = msg.senderId === mySocketId;
          return (
            <div
              key={msg.id}
              className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
            >
              <div className="flex items-center gap-1.5 mb-1 px-1">
                {!isMe && (
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: msg.senderColor }}
                    aria-hidden="true"
                  />
                )}
                <span className="text-[11px] font-medium text-zinc-400">
                  {isMe ? 'You' : msg.senderName}
                </span>
                <span className="text-[10px] text-zinc-600 tabular-nums">
                  {formatMessageTime(msg.timestamp)}
                </span>
              </div>

              <div
                className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed break-words ${
                  isMe
                    ? 'bg-[#E11D48] text-white rounded-br-sm'
                    : 'bg-[#181822] text-zinc-100 border border-white/[0.06] rounded-bl-sm'
                }`}
              >
                {msg.text}
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      {/* Quick Reactions + Thumb-Zone Input */}
      <div className="p-3 border-t border-white/[0.07] shrink-0 space-y-2.5 bg-[#0A0A0F]/80">
        <div className="flex items-center justify-between gap-1">
          {QUICK_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => onSendReaction(emoji)}
              aria-label={`React with ${emoji}`}
              className="min-h-[40px] flex-1 rounded-xl bg-white/[0.04] hover:bg-white/[0.1] active:scale-95 text-base flex items-center justify-center transition-transform cursor-pointer"
            >
              {emoji}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={500}
            placeholder="Say something to the room..."
            className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#14141C] border border-white/[0.09] text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#E11D48]"
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            aria-label="Send message"
            className="min-h-[44px] min-w-[44px] rounded-xl bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-40 text-white flex items-center justify-center transition-colors shrink-0 cursor-pointer"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
};
