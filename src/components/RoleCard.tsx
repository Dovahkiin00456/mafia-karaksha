import React, { useState } from 'react';
import type { RoleId } from '../types/game';
import { ROLES_META } from '../data/roles';

interface RoleCardProps {
  roleId: RoleId;
  compact?: boolean;
  extraNote?: string;
}

const RoleEmblemSvg: React.FC<{ roleId: RoleId; isMafia: boolean }> = ({
  roleId,
  isMafia,
}) => {
  const stroke = isMafia ? '#D85A6A' : '#C9A86A';
  return (
    <div className="w-full h-full flex items-center justify-center bg-gradient-to-b from-[#1A161A] via-[#121014] to-[#0B0A0D] relative overflow-hidden">
      <div
        className="absolute inset-0 opacity-25"
        style={{
          backgroundImage:
            'radial-gradient(circle at 50% 35%, rgba(201,168,106,0.28), transparent 65%)',
        }}
      />
      <svg viewBox="0 0 120 120" className="w-24 h-24 relative z-10">
        <circle
          cx="60"
          cy="60"
          r="46"
          fill="none"
          stroke={stroke}
          strokeOpacity="0.35"
          strokeWidth="1.2"
          strokeDasharray="4 4"
        />
        <circle
          cx="60"
          cy="60"
          r="38"
          fill="none"
          stroke={stroke}
          strokeOpacity="0.6"
          strokeWidth="1"
        />
        {roleId === 'mafia_normal' && (
          <g stroke={stroke} strokeWidth="2.2" fill="none" strokeLinecap="round">
            <path d="M36 74 L60 36 L84 74 Z" fill={stroke} fillOpacity="0.12" />
            <line x1="60" y1="48" x2="60" y2="66" />
            <circle cx="60" cy="70" r="1.5" fill={stroke} />
          </g>
        )}
        {roleId === 'mafia_silencer' && (
          <g stroke={stroke} strokeWidth="2.2" fill="none" strokeLinecap="round">
            <path d="M38 60 Q60 44 82 60 Q60 76 38 60 Z" fill={stroke} fillOpacity="0.12" />
            <line x1="42" y1="42" x2="78" y2="78" strokeWidth="3" />
          </g>
        )}
        {roleId === 'good_boy' && (
          <g stroke={stroke} strokeWidth="2.2" fill="none" strokeLinecap="round">
            <path
              d="M60 34 L66 50 L83 51 L70 62 L74 79 L60 69 L46 79 L50 62 L37 51 L54 50 Z"
              fill={stroke}
              fillOpacity="0.15"
            />
          </g>
        )}
        {roleId === 'citizen' && (
          <g stroke={stroke} strokeWidth="2.2" fill="none" strokeLinecap="round">
            <path d="M36 76 L36 56 L60 38 L84 56 L84 76 Z" fill={stroke} fillOpacity="0.12" />
            <rect x="53" y="61" width="14" height="15" />
          </g>
        )}
        {(roleId === 'mafia_boss' ||
          roleId === 'doctor' ||
          roleId === 'sniper' ||
          roleId === 'mayor' ||
          roleId === 'detective') && (
          <circle cx="60" cy="60" r="14" stroke={stroke} strokeWidth="2" fill="none" />
        )}
      </svg>
    </div>
  );
};

export const RoleCard: React.FC<RoleCardProps> = ({ roleId, compact = false, extraNote }) => {
  const meta = ROLES_META[roleId];
  const [imgFailed, setImgFailed] = useState(false);
  const isMafia = meta.faction === 'mafia';

  if (compact) {
    return (
      <div
        className={`flex items-center gap-3 p-3 rounded-xl border ${
          isMafia
            ? 'bg-[#1D1115]/90 border-[#8B1E2B]/45'
            : 'bg-[#141418]/90 border-[#C9A86A]/30'
        }`}
      >
        <div className="w-12 h-12 rounded-lg overflow-hidden shrink-0 border border-white/10">
          {meta.image && !imgFailed ? (
            <img
              src={meta.image}
              alt={meta.name}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <RoleEmblemSvg roleId={roleId} isMafia={isMafia} />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs text-[#B7B0A4]">
            <span className={isMafia ? 'text-[#E06D7A]' : 'text-[#C9A86A]'}>
              {meta.factionLabel}
            </span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{meta.tagline}</span>
          </div>
          <h4 className="font-display text-lg font-bold text-[#F5EFE4] truncate">
            {meta.name}
          </h4>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`overflow-hidden rounded-2xl border ${
        isMafia
          ? 'bg-[#170E12]/95 border-[#8B1E2B]/55'
          : 'bg-[#131217]/95 border-[#C9A86A]/40'
      }`}
    >
      <div className="relative aspect-[4/3] sm:aspect-square max-h-64 w-full overflow-hidden bg-[#0D0C10]">
        {meta.image && !imgFailed ? (
          <img
            src={meta.image}
            alt={meta.name}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover object-top"
          />
        ) : (
          <RoleEmblemSvg roleId={roleId} isMafia={isMafia} />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#131217] via-black/35 to-transparent" />
        <div className="absolute bottom-3 right-4 left-4">
          <div className="flex items-center gap-2 text-xs mb-1">
            <span className={isMafia ? 'text-[#E57380] font-semibold' : 'text-[#D6B87C] font-semibold'}>
              {meta.factionLabel}
            </span>
            <span aria-hidden="true" className="text-white/40">
              ·
            </span>
            <span className="text-[#D4CDC2]">{meta.tagline}</span>
          </div>
          <h3 className="font-display text-2xl sm:text-3xl font-bold text-[#FAF6EE]">
            {meta.name}
          </h3>
        </div>
      </div>

      <div className="p-4 sm:p-5 space-y-2">
        <p className="text-sm leading-relaxed text-[#D8D1C6]">{meta.description}</p>
        {extraNote && (
          <p className="text-xs leading-relaxed text-[#C9A86A] pt-2 border-t border-white/10">
            {extraNote}
          </p>
        )}
      </div>
    </div>
  );
};
