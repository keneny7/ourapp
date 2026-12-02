import React from 'react';
import { getInitials } from '../utils/mediaParser';

interface AvatarBadgeProps {
  name: string;
  photoUrl?: string;
  color?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  online?: boolean;
}

const SIZE_CLASSES: Record<NonNullable<AvatarBadgeProps['size']>, string> = {
  sm: 'w-8 h-8 text-[11px]',
  md: 'w-11 h-11 text-xs',
  lg: 'w-14 h-14 text-sm',
  xl: 'w-20 h-20 text-lg',
};

export const AvatarBadge: React.FC<AvatarBadgeProps> = ({
  name,
  photoUrl,
  color = '#E11D48',
  size = 'md',
  online,
}) => {
  const sizeClass = SIZE_CLASSES[size];

  return (
    <div className={`relative shrink-0 ${sizeClass}`}>
      {photoUrl ? (
        <img
          src={photoUrl}
          alt={name}
          referrerPolicy="no-referrer"
          className="w-full h-full rounded-full object-cover border border-white/15 bg-[#181820]"
        />
      ) : (
        <div
          className="w-full h-full rounded-full flex items-center justify-center font-display font-bold text-white border border-white/15"
          style={{ backgroundColor: color }}
          aria-label={name}
        >
          {getInitials(name)}
        </div>
      )}

      {online !== undefined && (
        <span
          className={`absolute bottom-0 right-0 w-3 h-3 rounded-full border-2 border-[#09090B] ${
            online ? 'bg-emerald-400' : 'bg-zinc-600'
          }`}
          title={online ? 'Online' : 'Offline'}
        />
      )}
    </div>
  );
};
