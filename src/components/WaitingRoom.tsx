import React, { useState } from 'react';
import { Check, Copy, LogOut, Minus, Play, Plus, Settings2, Trophy, Users } from 'lucide-react';
import type { ClientRoomState, RoleConfig, RoleId, RoomSettings } from '../types/game';
import { CONFIGURABLE_ROLE_ORDER, ROLES_META } from '../data/roles';
import { NoirAvatar } from './Avatars';

interface WaitingRoomProps {
  room: ClientRoomState;
  onUpdateSettings: (settings: Partial<RoomSettings>) => Promise<string | null>;
  onAssignRole: (payload: {
    playerId?: string;
    role?: RoleId | null;
    clear?: boolean;
  }) => Promise<string | null>;
  onStartGame: () => Promise<string | null>;
  onLeaveRoom: () => void;
  onOpenLeaderboard: () => void;
  onOpenProfile: (playerName: string) => void;
}

export const WaitingRoom: React.FC<WaitingRoomProps> = ({
  room,
  onUpdateSettings,
  onAssignRole,
  onStartGame,
  onLeaveRoom,
  onOpenLeaderboard,
  onOpenProfile,
}) => {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const isHost = room.me.isHost;
  const hostPlays = room.settings.hostPlays !== false;
  // Players who actually get a role (admin-only host sits out)
  const totalPlayers = room.players.filter((p) => hostPlays || !p.isHost).length;
  const maxMafia = Math.max(0, Math.floor((totalPlayers - 1) / 2));
  const rc = room.settings.roles;
  const totalMafia = rc.mafia_boss + rc.mafia_silencer + rc.mafia_normal;
  const totalSpecialTown = rc.doctor + rc.sniper + rc.mayor + rc.good_boy + rc.detective;
  const totalAssigned = totalMafia + totalSpecialTown;
  const autoCitizens = Math.max(0, totalPlayers - totalAssigned);
  const manualMafia = room.manualAssignments
    ? Object.entries(room.manualAssignments).filter(
        ([pid, r]) =>
          (r === 'mafia_boss' || r === 'mafia_silencer' || r === 'mafia_normal') &&
          room.players.some((p) => p.id === pid && (hostPlays || !p.isHost))
      ).length
    : 0;

  const canStart =
    totalPlayers >= 5 &&
    (room.settings.manualRoles
      ? manualMafia <= maxMafia
      : totalMafia >= 1 && totalAssigned <= totalPlayers && totalMafia <= maxMafia);

  let validationMessage: string | null = null;
  if (totalPlayers < 5) {
    validationMessage = `محتاجين ${5 - totalPlayers} لاعبين إضافيين على الأقل (الحد الأدنى 5 لاعبين${
      hostPlays ? '' : '، والمضيف المشرف ما ينحسب'
    }).`;
  } else if (room.settings.manualRoles && manualMafia > maxMafia) {
    validationMessage = `عيّنت ${manualMafia} مافيا، والحد الأقصى المسموح لـ ${totalPlayers} لاعبين هو ${maxMafia} مافيا.`;
  } else if (!room.settings.manualRoles && totalMafia < 1) {
    validationMessage = 'لازم تضيف واحد مافيا على الأقل.';
  } else if (!room.settings.manualRoles && totalAssigned > totalPlayers) {
    validationMessage = `مجموع الشخصيات (${totalAssigned}) أكبر من عدد اللاعبين (${totalPlayers}).`;
  } else if (!room.settings.manualRoles && totalMafia > maxMafia) {
    validationMessage = `اخترت ${totalMafia} مافيا، والحد الأقصى المسموح لـ ${totalPlayers} لاعبين هو ${maxMafia} مافيا.`;
  }

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(room.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored cleanly
    }
  };

  const adjustRole = async (key: keyof RoleConfig, delta: number) => {
    if (!isHost) return;
    const nextVal = Math.max(0, rc[key] + delta);
    const nextRoles = { ...rc, [key]: nextVal };
    const err = await onUpdateSettings({ roles: nextRoles });
    if (err) setError(err);
    else setError(null);
  };

  const adjustTotalMafia = async (delta: number) => {
    if (!isHost) return;
    if (delta > 0) {
      // Adding to total mafia adds a normal mafia (or boss if none)
      const nextRoles =
        rc.mafia_boss === 0
          ? { ...rc, mafia_boss: 1 }
          : { ...rc, mafia_normal: rc.mafia_normal + 1 };
      const err = await onUpdateSettings({ roles: nextRoles });
      if (err) setError(err);
    } else if (totalMafia > 0) {
      // Reducing total mafia removes from normal -> silencer -> boss
      const nextRoles = { ...rc };
      if (nextRoles.mafia_normal > 0) nextRoles.mafia_normal -= 1;
      else if (nextRoles.mafia_silencer > 0) nextRoles.mafia_silencer -= 1;
      else if (nextRoles.mafia_boss > 0) nextRoles.mafia_boss -= 1;
      const err = await onUpdateSettings({ roles: nextRoles });
      if (err) setError(err);
    }
  };

  const adjustTimer = async (
    key: keyof RoomSettings['timers'],
    delta: number,
    min: number,
    max: number
  ) => {
    if (!isHost) return;
    const nextVal = Math.max(min, Math.min(max, room.settings.timers[key] + delta));
    const err = await onUpdateSettings({
      timers: { ...room.settings.timers, [key]: nextVal },
    });
    if (err) setError(err);
  };

  const toggleRevealOnDeath = async () => {
    if (!isHost) return;
    const err = await onUpdateSettings({
      revealRoleOnDeath: !room.settings.revealRoleOnDeath,
    });
    if (err) setError(err);
  };

  const togglePublicVoting = async () => {
    if (!isHost) return;
    const err = await onUpdateSettings({
      publicVoting: !room.settings.publicVoting,
    });
    if (err) setError(err);
  };

  const toggleHostPlays = async () => {
    if (!isHost) return;
    const err = await onUpdateSettings({ hostPlays: !hostPlays });
    if (err) setError(err);
  };

  const toggleManualRoles = async () => {
    if (!isHost) return;
    const err = await onUpdateSettings({ manualRoles: !room.settings.manualRoles });
    if (err) setError(err);
  };

  const handleAssignRole = async (playerId: string, value: string) => {
    if (!isHost) return;
    const err = await onAssignRole({
      playerId,
      role: value === '' ? null : (value as RoleId),
    });
    if (err) setError(err);
  };

  const handleClearAssignments = async () => {
    if (!isHost) return;
    const err = await onAssignRole({ clear: true });
    if (err) setError(err);
  };

  const handleStart = async () => {
    setError(null);
    setStarting(true);
    const err = await onStartGame();
    setStarting(false);
    if (err) setError(err);
  };

  return (
    <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-8 space-y-6 pb-24 sm:pb-10">
      {/* Room Header Card */}
      <div className="rounded-2xl border border-white/10 bg-[#121116]/90 backdrop-blur-md p-4 sm:p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#B7B0A4]">
            <span>{room.isPublic ? 'غرفة عامة' : 'غرفة خاصة'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-num">{totalPlayers} لاعبين بالانتظار</span>
            <span aria-hidden="true">·</span>
            <span>الحد الأدنى 5 لاعبين</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#FAF5EC]">
            {room.name}
          </h1>
        </div>

        <div className="flex items-center gap-2.5 w-full sm:w-auto">
          <button
            type="button"
            onClick={handleCopyCode}
            className="flex-1 sm:flex-initial min-h-[44px] px-4 py-2 rounded-xl border border-[#C9A86A]/45 bg-[#1B1814] text-[#F2E2C2] font-mono-num text-sm flex items-center justify-center gap-2 hover:bg-[#26211A] transition-colors"
          >
            <span dir="ltr" className="tracking-widest font-bold">
              {room.code}
            </span>
            {copied ? <Check className="w-4 h-4 text-[#C9A86A]" /> : <Copy className="w-4 h-4 text-[#C9A86A]" />}
          </button>

          <button
            type="button"
            onClick={onOpenLeaderboard}
            aria-label="لوحة المتصدرين"
            className="min-h-[44px] px-3.5 py-2 rounded-xl border border-white/15 text-xs sm:text-sm text-[#E5C98B] hover:border-[#C9A86A]/45 flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Trophy className="w-4 h-4" />
            <span className="hidden sm:inline">المتصدرين</span>
          </button>

          <button
            type="button"
            onClick={onLeaveRoom}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-white/15 text-xs sm:text-sm text-[#CFC8BC] hover:text-white hover:border-white/30 flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <LogOut className="w-4 h-4" />
            <span>خروج</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#B83242]/60 bg-[#2A0E14]/85 px-4 py-3 text-sm text-[#F7C5CB]"
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Players Roster */}
        <div className="lg:col-span-5 rounded-2xl border border-white/10 bg-[#121116]/90 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-xl font-bold text-[#FAF5EC] flex items-center gap-2">
              <Users className="w-5 h-5 text-[#C9A86A]" />
              <span>قائمة اللاعبين</span>
            </h2>
            <span className="text-xs text-[#C9A86A] font-mono-num">
              {totalPlayers} / مفتوح
            </span>
          </div>

          <div className="divide-y divide-white/10 max-h-[460px] overflow-y-auto">
            {room.players.map((p) => (
              <div key={p.id} className="py-3 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onOpenProfile(p.name)}
                  className="flex items-center gap-3 min-w-0 text-right hover:opacity-90 transition-opacity"
                >
                  <NoirAvatar avatarId={p.avatarId} name={p.name} size="md" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#F5EFE4] truncate hover:text-[#C9A86A]">
                      {p.name}
                      {p.id === room.me.id ? ' (أنت)' : ''}
                    </p>
                    <div className="flex items-center gap-2 text-xs text-[#9E978D]">
                      {p.isHost && <span className="text-[#C9A86A]">المضيف (يلعب)</span>}
                      {p.isHost && <span aria-hidden="true">·</span>}
                      {p.isBot && <span className="text-[#9FB3C8]">بوت 🤖</span>}
                      {p.isBot && <span aria-hidden="true">·</span>}
                      <span className={p.connected ? 'text-[#A8B5A0]' : 'text-[#D87A84]'}>
                        {p.connected ? 'متصل' : 'منقطع'}
                      </span>
                    </div>
                  </div>
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Host Settings & Role Distribution */}
        <div className="lg:col-span-7 rounded-2xl border border-white/10 bg-[#121116]/90 p-5 space-y-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-bold text-[#FAF5EC] flex items-center gap-2">
                <Settings2 className="w-5 h-5 text-[#C9A86A]" />
                <span>توزيع الشخصيات والإعدادات</span>
              </h2>
              <p className="text-xs text-[#9C958B] mt-0.5">
                {isHost
                  ? 'حدد عدد المافيا وكل شخصية براحتك، والباقي مواطنين. أنت كمضيف تلعب وياهم وتستلم شخصية سرية.'
                  : 'المضيف جاي يرتب الشخصيات والمؤقتات، ويلعب وياكم بنفس الجولة.'}
              </p>
            </div>
          </div>

          {/* Total Mafia & Auto Citizens Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-[#1A1014] border border-[#8B1E2B]/45 flex items-center justify-between gap-2">
              <div>
                <p className="text-xs text-[#E49CA5]">إجمالي المافيا</p>
                <p className="text-xl font-bold font-mono-num text-[#FAF5EC]">
                  {totalMafia}
                </p>
              </div>
              {isHost && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => adjustTotalMafia(-1)}
                    aria-label="تقليل المافيا"
                    className="w-9 h-9 rounded-lg border border-white/15 bg-black/40 flex items-center justify-center text-[#FAF5EC] hover:border-[#C9A86A]"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => adjustTotalMafia(1)}
                    aria-label="زيادة المافيا"
                    className="w-9 h-9 rounded-lg border border-white/15 bg-black/40 flex items-center justify-center text-[#FAF5EC] hover:border-[#C9A86A]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            <div className="p-3.5 rounded-xl bg-[#131419] border border-[#C9A86A]/30">
              <p className="text-xs text-[#C9A86A]">مواطنين تلقائياً</p>
              <p className="text-xl font-bold font-mono-num text-[#FAF5EC]">
                {autoCitizens}
              </p>
            </div>

            <div className="col-span-2 sm:col-span-1 p-3.5 rounded-xl bg-[#0D0C10] border border-white/10">
              <p className="text-xs text-[#A59E93]">مجموع كل اللاعبين</p>
              <p className="text-xl font-bold font-mono-num text-[#FAF5EC]">
                {totalPlayers}
              </p>
            </div>
          </div>

          {/* Individual Role Counters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {CONFIGURABLE_ROLE_ORDER.map((roleId) => {
              const meta = ROLES_META[roleId];
              const count = rc[roleId];
              const isMafia = meta.faction === 'mafia';
              return (
                <div
                  key={roleId}
                  className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${
                    isMafia
                      ? 'bg-[#170E12]/70 border-[#8B1E2B]/35'
                      : 'bg-[#0E0D12]/80 border-white/10'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#F5EFE4] truncate">
                      {meta.name}
                    </p>
                    <p className="text-xs text-[#9E978D] truncate">{meta.tagline}</p>
                  </div>

                  {isHost ? (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => adjustRole(roleId, -1)}
                        disabled={count <= 0}
                        aria-label={`تقليل ${meta.name}`}
                        className="min-w-[40px] min-h-[40px] rounded-lg border border-white/15 bg-[#09080B] flex items-center justify-center text-[#FAF5EC] disabled:opacity-30 hover:border-[#C9A86A]"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <span className="w-6 text-center font-mono-num text-sm font-bold text-[#FAF5EC]">
                        {count}
                      </span>
                      <button
                        type="button"
                        onClick={() => adjustRole(roleId, 1)}
                        aria-label={`زيادة ${meta.name}`}
                        className="min-w-[40px] min-h-[40px] rounded-lg border border-white/15 bg-[#09080B] flex items-center justify-center text-[#FAF5EC] hover:border-[#C9A86A]"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <span className="font-mono-num text-sm font-bold text-[#C9A86A] px-2">
                      {count}
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {/* Timers & Reveal Settings */}
          <div className="pt-4 border-t border-white/10 space-y-4">
            <h3 className="text-sm font-semibold text-[#EFE8DC]">
              المؤقتات وقوانين الكشف
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(
                [
                  {
                    key: 'nightActionTime' as const,
                    label: 'وقت أفعال الليل',
                    step: 5,
                    min: 10,
                    max: 120,
                  },
                  {
                    key: 'discussionTime' as const,
                    label: 'وقت كل شخص بالنقاش',
                    step: 5,
                    min: 10,
                    max: 180,
                  },
                  {
                    key: 'defenseTime' as const,
                    label: 'وقت التبرير (لكل متهم)',
                    step: 5,
                    min: 10,
                    max: 120,
                  },
                  {
                    key: 'votingTime' as const,
                    label: 'وقت التصويت',
                    step: 5,
                    min: 15,
                    max: 120,
                  },
                ] as const
              ).map((t) => (
                <div
                  key={t.key}
                  className="p-3 rounded-xl bg-[#0B0A0E] border border-white/10 flex items-center justify-between gap-2"
                >
                  <div>
                    <p className="text-xs text-[#A59E93]">{t.label}</p>
                    <p className="font-mono-num text-sm font-bold text-[#FAF5EC]">
                      {room.settings.timers[t.key]} ثانية
                    </p>
                  </div>
                  {isHost && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => adjustTimer(t.key, -t.step, t.min, t.max)}
                        className="w-9 h-9 rounded-lg border border-white/15 flex items-center justify-center text-[#FAF5EC] hover:border-[#C9A86A]"
                        aria-label={`تقليل ${t.label}`}
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustTimer(t.key, t.step, t.min, t.max)}
                        className="w-9 h-9 rounded-lg border border-white/15 flex items-center justify-center text-[#FAF5EC] hover:border-[#C9A86A]"
                        aria-label={`زيادة ${t.label}`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-[#0B0A0E] border border-white/10">
              <div>
                <p className="text-sm font-medium text-[#F5EFE4]">
                  كشف شخصية اللاعب بعد موته
                </p>
                <p className="text-xs text-[#9E978D]">
                  إذا مفعّل، تنعلن شخصية المقتول أو المطرود للكل.
                </p>
              </div>
              {isHost ? (
                <button
                  type="button"
                  onClick={toggleRevealOnDeath}
                  className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                    room.settings.revealRoleOnDeath
                      ? 'bg-[#C9A86A] text-[#0B0A0D]'
                      : 'bg-white/10 text-[#CFC8BC]'
                  }`}
                >
                  {room.settings.revealRoleOnDeath ? 'مفعّل (تنكشف)' : 'مخفي (ما تنكشف)'}
                </button>
              ) : (
                <span className="text-xs font-semibold text-[#C9A86A]">
                  {room.settings.revealRoleOnDeath ? 'تنكشف' : 'مخفية'}
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-[#0B0A0E] border border-white/10">
              <div>
                <p className="text-sm font-medium text-[#F5EFE4]">نوع التصويت</p>
                <p className="text-xs text-[#9E978D]">
                  علني: الكل يشوف مين صوّت لمن. مخفي: يطلع بس عدد الأصوات.
                </p>
              </div>
              {isHost ? (
                <button
                  type="button"
                  onClick={togglePublicVoting}
                  className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                    room.settings.publicVoting
                      ? 'bg-[#C9A86A] text-[#0B0A0D]'
                      : 'bg-white/10 text-[#CFC8BC]'
                  }`}
                >
                  {room.settings.publicVoting ? 'علني' : 'مخفي'}
                </button>
              ) : (
                <span className="text-xs font-semibold text-[#C9A86A]">
                  {room.settings.publicVoting ? 'علني' : 'مخفي'}
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-[#0B0A0E] border border-white/10">
              <div>
                <p className="text-sm font-medium text-[#F5EFE4]">دور المضيف</p>
                <p className="text-xs text-[#9E978D]">
                  {hostPlays
                    ? 'لاعب: المضيف ياخذ شخصية ويلعب ويا الكل.'
                    : 'مشرف بس: المضيف يدير الغرفة ويتفرج، بدون شخصية ولا تصويت.'}
                </p>
              </div>
              {isHost ? (
                <button
                  type="button"
                  onClick={toggleHostPlays}
                  className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                    hostPlays ? 'bg-[#C9A86A] text-[#0B0A0D]' : 'bg-white/10 text-[#CFC8BC]'
                  }`}
                >
                  {hostPlays ? 'لاعب' : 'مشرف بس'}
                </button>
              ) : (
                <span className="text-xs font-semibold text-[#C9A86A]">
                  {hostPlays ? 'لاعب' : 'مشرف بس'}
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-[#0B0A0E] border border-white/10">
              <div>
                <p className="text-sm font-medium text-[#F5EFE4]">اختيار الشخصيات يدوياً</p>
                <p className="text-xs text-[#9E978D]">
                  {room.settings.manualRoles
                    ? 'المضيف يحدد شخصية لاعبين معيّنين، والباقي عشوائي من الشخصيات المتبقية.'
                    : 'مطفي: كل الشخصيات توزع عشوائي بالكامل.'}
                </p>
              </div>
              {isHost ? (
                <button
                  type="button"
                  onClick={toggleManualRoles}
                  className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                    room.settings.manualRoles
                      ? 'bg-[#C9A86A] text-[#0B0A0D]'
                      : 'bg-white/10 text-[#CFC8BC]'
                  }`}
                >
                  {room.settings.manualRoles ? 'مشغّل' : 'مطفي'}
                </button>
              ) : (
                <span className="text-xs font-semibold text-[#C9A86A]">
                  {room.settings.manualRoles ? 'مشغّل' : 'مطفي'}
                </span>
              )}
            </div>

            {isHost && room.settings.manualRoles && room.manualAssignments && (
              <div className="p-3.5 rounded-xl bg-[#0B0A0E] border border-[#C9A86A]/30 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm font-medium text-[#F5EFE4]">شخصية كل لاعب</p>
                  <button
                    type="button"
                    onClick={handleClearAssignments}
                    className="text-xs px-3 py-1.5 rounded-lg bg-white/10 text-[#CFC8BC] hover:bg-white/15"
                  >
                    مسح الاختيارات
                  </button>
                </div>
                <p className="text-[11px] text-[#9E978D]">
                  اختيارك سري، محد غيرك يشوفه. "عشوائي" يعني اللاعب ياخذ شخصية من المتبقي.
                </p>
                <p className="text-[11px] text-[#C9A86A]">
                  الحد الأقصى للمافيا: {maxMafia} (عيّنت {manualMafia})
                </p>
                <div className="space-y-2">
                  {room.players.filter((p) => hostPlays || !p.isHost).map((p) => (
                    <div key={p.id} className="flex items-center justify-between gap-3">
                      <span className="text-sm text-[#EAE3D7] truncate">
                        {p.name}
                        {p.id === room.me.id ? ' (أنت)' : ''}
                        {p.isBot ? ' 🤖' : ''}
                      </span>
                      <select
                        value={room.manualAssignments?.[p.id] ?? ''}
                        onChange={(e) => handleAssignRole(p.id, e.target.value)}
                        className="min-h-[40px] px-2 rounded-lg bg-[#141318] border border-white/15 text-xs text-[#F5EFE4]"
                      >
                        <option value="">عشوائي</option>
                        {(Object.keys(ROLES_META) as RoleId[]).map((rid) => (
                          <option key={rid} value={rid}>
                            {ROLES_META[rid].name}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {validationMessage && (
            <p className="text-xs text-[#E5A073] bg-[#24160F]/80 border border-[#C9A86A]/30 rounded-xl px-4 py-2.5">
              {validationMessage}
            </p>
          )}

          {/* Desktop Start Action */}
          <div className="hidden sm:block pt-2">
            {isHost ? (
              <button
                type="button"
                disabled={!canStart || starting}
                onClick={handleStart}
                className="w-full min-h-[50px] px-6 py-3 rounded-xl bg-[#8B1E2B] text-[#FAF5EC] font-bold text-base flex items-center justify-center gap-2 hover:bg-[#A32434] disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                <Play className="w-5 h-5" />
                <span>{starting ? 'جاي نوزع الأدوار...' : 'ابدأ اللعبة'}</span>
              </button>
            ) : (
              <div className="text-center py-3 rounded-xl border border-white/10 bg-[#0B0A0E] text-sm text-[#BFB8AC]">
                بانتظار المضيف يضغط "ابدأ اللعبة"...
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mobile Sticky Bottom CTA */}
      <div className="sm:hidden fixed bottom-0 left-0 right-0 z-30 p-3 bg-gradient-to-t from-[#08080B] via-[#08080B]/95 to-transparent">
        {isHost ? (
          <button
            type="button"
            disabled={!canStart || starting}
            onClick={handleStart}
            className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#8B1E2B] text-[#FAF5EC] font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-40 shadow-lg"
          >
            <Play className="w-4 h-4" />
            <span>{starting ? 'جاي نوزع الأدوار...' : 'ابدأ اللعبة'}</span>
          </button>
        ) : (
          <div className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#121116] border border-white/10 text-center text-xs text-[#BFB8AC] flex items-center justify-center">
            بانتظار المضيف يبدي اللعبة...
          </div>
        )}
      </div>
    </div>
  );
};
