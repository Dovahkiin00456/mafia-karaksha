import React from 'react';

interface NoirAvatarProps {
  avatarId: number;
  name?: string;
  size?: 'sm' | 'md' | 'lg';
  dead?: boolean;
}

const AVATAR_STYLES = [
  { bg: '#1D181E', coat: '#381B22', accent: '#C9A86A', prop: 'fedora' },
  { bg: '#161A20', coat: '#24303D', accent: '#D6B87C', prop: 'glasses' },
  { bg: '#1B1917', coat: '#3A2E25', accent: '#B88D52', prop: 'scarf' },
  { bg: '#19151B', coat: '#4A1925', accent: '#D9BC82', prop: 'cigar' },
  { bg: '#141918', coat: '#21332E', accent: '#C4A56E', prop: 'monocle' },
  { bg: '#1C1719', coat: '#32262B', accent: '#E0C088', prop: 'collar' },
  { bg: '#18181D', coat: '#272736', accent: '#C79F59', prop: 'beret' },
  { bg: '#1D1916', coat: '#3D2A1F', accent: '#D2B070', prop: 'pipe' },
  { bg: '#15181C', coat: '#1E2A38', accent: '#BFA065', prop: 'fedora' },
  { bg: '#1E1518', coat: '#521B28', accent: '#DFC28D', prop: 'glasses' },
  { bg: '#171A17', coat: '#283328', accent: '#C8AA6F', prop: 'scarf' },
  { bg: '#1A1619', coat: '#392634', accent: '#D4B47A', prop: 'monocle' },
  { bg: '#16181A', coat: '#262F34', accent: '#C9A86A', prop: 'collar' },
  { bg: '#1B1615', coat: '#442620', accent: '#DBBE87', prop: 'cigar' },
  { bg: '#18161E', coat: '#2D273B', accent: '#CAA764', prop: 'beret' },
  { bg: '#1B191B', coat: '#372E35', accent: '#D5B880', prop: 'pipe' },
] as const;

export const NoirAvatar: React.FC<NoirAvatarProps> = ({
  avatarId,
  name,
  size = 'md',
  dead = false,
}) => {
  const idx = Math.abs(avatarId || 0) % AVATAR_STYLES.length;
  const style = AVATAR_STYLES[idx];

  const dims =
    size === 'sm' ? 'w-9 h-9' : size === 'lg' ? 'w-14 h-14' : 'w-11 h-11';

  return (
    <div
      className={`${dims} relative shrink-0 overflow-hidden rounded-xl border border-[#C9A86A]/25 select-none ${
        dead ? 'grayscale opacity-55' : ''
      }`}
      style={{ backgroundColor: style.bg }}
      aria-label={name || 'صورة اللاعب'}
    >
      <svg viewBox="0 0 64 64" className="w-full h-full">
        <defs>
          <radialGradient id={`glow-${idx}`} cx="50%" cy="28%" r="65%">
            <stop offset="0%" stopColor={style.accent} stopOpacity="0.24" />
            <stop offset="100%" stopColor="#08080B" stopOpacity="0.9" />
          </radialGradient>
        </defs>
        <rect width="64" height="64" fill={`url(#glow-${idx})`} />
        {/* Shoulders & Trench Coat */}
        <path
          d="M10 64 C11 48, 20 43, 32 43 C44 43, 53 48, 54 64 Z"
          fill={style.coat}
        />
        <path d="M26 43 L32 56 L38 43" fill="#0B0B0F" opacity="0.65" />
        {/* Neck & Head silhouette */}
        <rect x="28" y="34" width="8" height="11" rx="3" fill="#2A2322" />
        <ellipse cx="32" cy="27" rx="9.5" ry="11.5" fill="#352B29" />
        {/* Dramatic half-shadow */}
        <path
          d="M32 15.5 C37.5 15.5, 41.5 20.5, 41.5 27 C41.5 33.5, 37.5 38.5, 32 38.5 Z"
          fill="#151214"
          opacity="0.72"
        />

        {/* Prop variations */}
        {style.prop === 'fedora' && (
          <g>
            <ellipse cx="32" cy="18" rx="16" ry="3.2" fill="#141317" stroke={style.accent} strokeOpacity="0.45" strokeWidth="0.8" />
            <path d="M21 18 L24 9 C26 7.5, 38 7.5, 40 9 L43 18 Z" fill="#18171C" />
            <rect x="22" y="15.5" width="20" height="2" fill={style.accent} opacity="0.7" />
          </g>
        )}

        {style.prop === 'beret' && (
          <path
            d="M20 18 C20 10, 40 8, 44 15 C42 18, 24 19, 20 18 Z"
            fill="#1D171B"
            stroke={style.accent}
            strokeOpacity="0.4"
            strokeWidth="0.8"
          />
        )}

        {style.prop === 'glasses' && (
          <g stroke={style.accent} strokeWidth="1.2" fill="#0B0B0E" fillOpacity="0.75">
            <rect x="23.5" y="23.5" width="7" height="4.5" rx="1.5" />
            <rect x="33.5" y="23.5" width="7" height="4.5" rx="1.5" />
            <line x1="30.5" y1="25.5" x2="33.5" y2="25.5" />
          </g>
        )}

        {style.prop === 'monocle' && (
          <g>
            <circle cx="27.5" cy="25.5" r="3.5" fill="#0D1014" fillOpacity="0.55" stroke={style.accent} strokeWidth="1.2" />
            <path d="M24 27 Q22 36 25 46" fill="none" stroke={style.accent} strokeWidth="0.7" strokeOpacity="0.7" />
          </g>
        )}

        {style.prop === 'scarf' && (
          <path
            d="M21 40 Q32 48 43 40 L41 47 Q32 53 23 47 Z"
            fill="#8B1E2B"
            opacity="0.85"
          />
        )}

        {style.prop === 'collar' && (
          <path
            d="M21 44 L26 35 L32 45 L38 35 L43 44"
            fill="none"
            stroke={style.accent}
            strokeOpacity="0.6"
            strokeWidth="1.4"
          />
        )}

        {style.prop === 'cigar' && (
          <g>
            <line x1="34" y1="33" x2="46" y2="31" stroke="#A67C52" strokeWidth="1.8" strokeLinecap="round" />
            <circle cx="46.5" cy="30.9" r="1.1" fill="#D94E34" />
            <path d="M46 29 Q48 24 45 19" fill="none" stroke="#E5E0D5" strokeOpacity="0.35" strokeWidth="1.1" />
          </g>
        )}

        {style.prop === 'pipe' && (
          <g>
            <path d="M34 33 L42 36 C44 37, 45 35, 45 32 L43 32" fill="none" stroke="#8C5E3C" strokeWidth="2" strokeLinecap="round" />
            <path d="M44 30 Q47 25 44 20" fill="none" stroke="#E5E0D5" strokeOpacity="0.35" strokeWidth="1.1" />
          </g>
        )}
      </svg>

      {dead && (
        <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
          <span className="text-[#B83242] font-bold text-lg leading-none">✕</span>
        </div>
      )}
    </div>
  );
};
