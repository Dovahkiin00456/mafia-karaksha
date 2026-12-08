import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Crosshair,
  Crown,
  Eye,
  EyeOff,
  LogOut,
  Megaphone,
  MessageSquareOff,
  Moon,
  Send,
  ShieldPlus,
  Skull,
  Sun,
  Trophy,
  Vote,
} from 'lucide-react';
import type { ClientRoomState, NightPromptView } from '../types/game';
import { deathReasonLabel, ROLES_META } from '../data/roles';
import { NoirAvatar } from './Avatars';
import { RoleCard } from './RoleCard';

interface GameViewProps {
  room: ClientRoomState;
  onNightAction: (payload: {
    action:
      | 'lone_mafia'
      | 'silencer'
      | 'mafia_kill'
      | 'doctor'
      | 'sniper'
      | 'detective'
      | 'detective_ack';
    targetId?: string | null;
    silenceTargetId?: string | null;
  }) => Promise<string | null>;
  onSendChat: (text: string) => Promise<string | null>;
  onFinishTurn: () => Promise<string | null>;
  onRevealMayor: () => Promise<string | null>;
  onSubmitVote: (targetId: string) => Promise<string | null>;
  onRestartLobby: () => Promise<string | null>;
  onLeaveRoom: () => void;
  onOpenLeaderboard: () => void;
  onOpenProfile: (playerName: string) => void;
}

function useCountdown(targetTimestamp: number | null): number {
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (!targetTimestamp) {
      setSecondsLeft(0);
      return;
    }
    const update = () => {
      const diff = Math.max(0, Math.ceil((targetTimestamp - Date.now()) / 1000));
      setSecondsLeft(diff);
    };
    update();
    const id = setInterval(update, 500);
    return () => clearInterval(id);
  }, [targetTimestamp]);

  return secondsLeft;
}

function phaseTitle(phase: ClientRoomState['phase'], round: number): string {
  switch (phase) {
    case 'night':
      return `الليل ${round}`;
    case 'morning':
      return `صباح اليوم ${round}`;
    case 'day_discussion':
      return `نقاش النهار ${round}`;
    case 'day_defense':
      return `وقت التبرير ${round}`;
    case 'day_voting':
      return `التصويت السري ${round}`;
    case 'vote_result':
      return `نتيجة التصويت ${round}`;
    case 'game_over':
      return 'نهاية اللعبة';
    default:
      return 'الكراكشة';
  }
}

export const GameView: React.FC<GameViewProps> = ({
  room,
  onNightAction,
  onSendChat,
  onFinishTurn,
  onRevealMayor,
  onSubmitVote,
  onRestartLobby,
  onLeaveRoom,
  onOpenLeaderboard,
  onOpenProfile,
}) => {
  const [showRoleModal, setShowRoleModal] = useState(false);
  const [roleAutoShownRound, setRoleAutoShownRound] = useState<number>(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState('');
  const [selectedVoteId, setSelectedVoteId] = useState<string | null>(null);
  const [mySubmittedVote, setMySubmittedVote] = useState<string | null>(null);

  // Night selection local states
  const [nightTargetId, setNightTargetId] = useState<string | null>(null);
  const [loneSilenceTargetId, setLoneSilenceTargetId] = useState<string | null>(null);

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const phaseSeconds = useCountdown(room.phaseEndsAt);
  const nightTurnSeconds = useCountdown(room.nightPrompt ? room.nightPrompt.endsAt : null);

  // Auto-open personal role card on Round 1 Night start so every player sees their secret role
  useEffect(() => {
    if (room.round === 1 && room.phase === 'night' && roleAutoShownRound !== 1 && room.me.role) {
      setShowRoleModal(true);
      setRoleAutoShownRound(1);
    }
  }, [room.round, room.phase, room.me.role, roleAutoShownRound]);

  // Reset local selections when step or phase changes
  useEffect(() => {
    setActionError(null);
    setNightTargetId(room.nightPrompt?.myVoteTargetId ?? null);
    setLoneSilenceTargetId(room.nightPrompt?.mySilenceTargetId ?? null);
  }, [room.phase, room.round, room.nightPrompt?.step]);

  useEffect(() => {
    if (room.phase !== 'day_voting') {
      setSelectedVoteId(null);
      setMySubmittedVote(null);
    }
  }, [room.phase, room.round]);

  // Reset my selection when the final vote starts after the defense turns
  const isFinalVote = room.phase === 'day_voting' && room.isFinalVote;
  useEffect(() => {
    setSelectedVoteId(null);
    setMySubmittedVote(null);
  }, [isFinalVote]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [room.chatMessages.length]);

  const livingPlayers = useMemo(() => room.players.filter((p) => p.alive), [room.players]);
  const publicVoteCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    if (!room.publicVotes) return counts;
    for (const [voterId, choice] of Object.entries(room.publicVotes)) {
      if (choice === 'skip') continue;
      const voter = room.players.find((p) => p.id === voterId);
      counts[choice] = (counts[choice] || 0) + (voter?.mayorRevealed ? 3 : 1);
    }
    return counts;
  }, [room.publicVotes, room.players]);
  const deadPlayers = useMemo(
    () => room.players.filter((p) => !p.alive && !p.isSpectator),
    [room.players]
  );
  const gamePlayers = useMemo(() => room.players.filter((p) => !p.isSpectator), [room.players]);

  const myRoleMeta = room.me.role ? ROLES_META[room.me.role] : null;
  const mafiaAllyNote =
    room.me.mafiaAllies.length > 0
      ? `جماعتك بالمافيا: ${room.me.mafiaAllies.map((a) => a.name).join('، ')}`
      : undefined;

  const handleChatSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    const err = await onSendChat(chatInput);
    if (err) {
      setActionError(err);
    } else {
      setActionError(null);
      setChatInput('');
    }
  };


  const renderSpeechPanel = () => {
    if (!room.speaker) return null;
    const isMyTurn = room.speaker.id === room.me.id;
    const isDefense = room.speaker.kind === 'defense';
    return (
      <div className="rounded-xl border border-[#C9A86A]/40 bg-[#17130E] p-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <NoirAvatar avatarId={room.speaker.avatarId} name={room.speaker.name} size="sm" />
            <div className="min-w-0">
              <p className="text-[11px] text-[#9E978D]">
                {isDefense ? 'وقت التبرير' : 'الدور على'} ({room.speaker.position}/{room.speaker.total})
              </p>
              <p className="font-bold text-[#FAF5EC] truncate">
                {isMyTurn ? 'أنت!' : room.speaker.name}
              </p>
            </div>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-[#0A090D] border border-[#C9A86A]/40 font-mono-num text-lg font-bold text-[#C9A86A]">
            {phaseSeconds}ث
          </div>
        </div>

        {(isMyTurn || room.me.isHost) && (
          <button
            type="button"
            onClick={async () => {
              const err = await onFinishTurn();
              if (err) setActionError(err);
            }}
            className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#8B1E2B] hover:bg-[#A32434] text-white font-bold text-sm transition-colors"
          >
            {isMyTurn ? 'خلصت' : `تخطي دور ${room.speaker.name} (المضيف)`}
          </button>
        )}

        <div className="flex flex-wrap gap-1.5">
          {room.speechQueue.map((q) => (
            <span
              key={q.id}
              className={`px-2.5 py-1 rounded-full text-[11px] border ${
                q.current
                  ? 'bg-[#C9A86A] text-[#0B0A0D] border-[#C9A86A] font-bold'
                  : q.done
                  ? 'border-white/10 text-[#6E685F] line-through'
                  : 'border-white/15 text-[#CFC8BC]'
              }`}
            >
              {q.name}
            </span>
          ))}
        </div>
      </div>
    );
  };

  const handleVoteConfirm = async (targetId: string) => {
    const err = await onSubmitVote(targetId);
    if (err) {
      setActionError(err);
    } else {
      setActionError(null);
      setMySubmittedVote(targetId);
    }
  };

  const renderNightPrompt = (prompt: NightPromptView) => {
    // Detective Result Screen (Green / Red)
    if (prompt.step === 'detective' && prompt.detectiveResult) {
      const { targetName, isMafia } = prompt.detectiveResult;
      return (
        <div
          className={`rounded-2xl border p-6 sm:p-8 text-center space-y-5 transition-colors ${
            isMafia
              ? 'bg-emerald-950/90 border-emerald-400/60 text-emerald-50'
              : 'bg-rose-950/90 border-rose-400/60 text-rose-50'
          }`}
        >
          <p className="text-xs tracking-wide opacity-80 font-mono-num">
            نتيجة التحقيق · {nightTurnSeconds} ثانية
          </p>
          <div className="space-y-2">
            <p className="text-sm opacity-90">نتيجة فحص ({targetName}):</p>
            <h2 className="font-display text-4xl sm:text-5xl font-bold">
              {isMafia ? 'مافيا: نعم' : 'لا'}
            </h2>
            <p className="text-sm opacity-85">
              {isMafia ? 'هذا اللاعب من فريق المافيا!' : 'هذا اللاعب مو من المافيا.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNightAction({ action: 'detective_ack' })}
            className="min-h-[48px] px-8 py-3 rounded-xl bg-black/40 border border-white/25 text-white font-semibold text-sm hover:bg-black/60 transition-colors"
          >
            فهمت
          </button>
        </div>
      );
    }

    const stepHeading: Record<NightPromptView['step'], { title: string; desc: string }> = {
      lone_mafia: {
        title: 'دور المافيا الوحيد',
        desc: 'بقيت لحالك من المافيا، فصارت عندك القدرتين: اختار ضحية القتل، واختار شخص تسكّته (أو تخطى التسكيت).',
      },
      silencer: {
        title: 'دور مافيا التسكيت',
        desc: 'اختار لاعب تسكّته لجولة وحدة (ما يحچي بالنقاش بس يكدر يصوّت).',
      },
      mafia_kill: {
        title:
          room.me.role === 'mafia_boss'
            ? 'دور شيخ المافيا'
            : 'تصويت المافيا على الضحية',
        desc:
          room.me.role === 'mafia_boss'
            ? 'اختار ضحية المافيا لهذي الليلة.'
            : 'شيخ المافيا مات.. صوّتوا على ضحية الليلة والأكثرية تحسم (التعادل عشوائي).',
      },
      doctor: {
        title: 'دور الطبيب',
        desc: prompt.canSelfSave
          ? 'اختار لاعب تنقذه الليلة (تكدر تنقذ نفسك هاي الجولة).'
          : 'اختار لاعب تنقذه الليلة (أنقذت نفسك الجولة الفاتت، ما تكدر تنقذ نفسك هسة).',
      },
      sniper: {
        title: 'دور القناص',
        desc: 'عندك رصاصة وحدة بكل اللعبة. تكدر تضرب واحد هسة أو تحتفظ بالرصاصة.',
      },
      detective: {
        title: 'دور المحقق',
        desc: 'اختار لاعب حتى تتحقق إذا جان مافيا لو لا.',
      },
    };

    const info = stepHeading[prompt.step];

    return (
      <div className="rounded-2xl border border-[#C9A86A]/45 bg-[#131117]/95 p-5 sm:p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs text-[#C9A86A] font-medium">دورك بالليل الآن</p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#FAF5EC]">
              {info.title}
            </h2>
            <p className="text-sm text-[#C7C0B5] leading-relaxed">{info.desc}</p>
          </div>
          <div className="shrink-0 px-3.5 py-2 rounded-xl bg-[#0A090D] border border-[#C9A86A]/35 text-center">
            <p className="text-[11px] text-[#9E978D]">الوقت</p>
            <p className="font-mono-num text-xl font-bold text-[#C9A86A]">
              {nightTurnSeconds}ث
            </p>
          </div>
        </div>

        {/* Lone Mafia Dual Pick UI */}
        {prompt.step === 'lone_mafia' ? (
          <div className="space-y-5">
            <div className="space-y-2.5">
              <p className="text-sm font-semibold text-[#E57380] flex items-center gap-2">
                <Skull className="w-4 h-4" />
                <span>1. اختار ضحية القتل:</span>
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {prompt.candidates.filter((c) => c.id !== room.me.id).map((c) => {
                  const selected = nightTargetId === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setNightTargetId(c.id)}
                      className={`min-h-[54px] p-3 rounded-xl border flex items-center justify-between gap-3 text-right transition-colors ${
                        selected
                          ? 'bg-[#8B1E2B]/35 border-[#D85A6A] text-white'
                          : 'bg-[#0B0A0E] border-white/10 text-[#EAE3D7] hover:border-[#C9A86A]/50'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <NoirAvatar avatarId={c.avatarId} name={c.name} size="sm" />
                        <span className="font-medium truncate">{c.name}</span>
                      </div>
                      {selected && <Check className="w-4 h-4 text-[#E57380] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2.5 pt-3 border-t border-white/10">
              <p className="text-sm font-semibold text-[#C9A86A] flex items-center gap-2">
                <MessageSquareOff className="w-4 h-4" />
                <span>2. اختار لاعب للتسكيت (اختياري):</span>
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setLoneSilenceTargetId(null)}
                  className={`min-h-[54px] p-3 rounded-xl border text-sm font-medium text-right transition-colors ${
                    loneSilenceTargetId === null
                      ? 'bg-[#C9A86A]/20 border-[#C9A86A] text-[#F5E6C8]'
                      : 'bg-[#0B0A0E] border-white/10 text-[#B7B0A4]'
                  }`}
                >
                  بدون تسكيت هاي الجولة
                </button>
                {prompt.candidates.map((c) => {
                  const selected = loneSilenceTargetId === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setLoneSilenceTargetId(c.id)}
                      className={`min-h-[54px] p-3 rounded-xl border flex items-center justify-between gap-3 text-right transition-colors ${
                        selected
                          ? 'bg-[#C9A86A]/25 border-[#C9A86A] text-white'
                          : 'bg-[#0B0A0E] border-white/10 text-[#EAE3D7] hover:border-[#C9A86A]/50'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <NoirAvatar avatarId={c.avatarId} name={c.name} size="sm" />
                        <span className="font-medium truncate">
                          {c.name}
                          {c.id === room.me.id ? ' (أنت)' : ''}
                        </span>
                      </div>
                      {selected && <Check className="w-4 h-4 text-[#C9A86A] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              disabled={!nightTargetId}
              onClick={async () => {
                const err = await onNightAction({
                  action: 'lone_mafia',
                  targetId: nightTargetId,
                  silenceTargetId: loneSilenceTargetId,
                });
                if (err) setActionError(err);
              }}
              className="w-full min-h-[48px] px-6 py-3 rounded-xl bg-[#8B1E2B] text-white font-bold text-sm hover:bg-[#A32434] disabled:opacity-40 transition-colors"
            >
              تأكيد القتل والتسكيت
            </button>
          </div>
        ) : (
          /* Standard Single-Pick Night Action UI */
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {prompt.candidates.map((c) => {
                const selected = nightTargetId === c.id;
                const voteCount = prompt.mafiaVoteCounts?.[c.id] || 0;
                const disabled = Boolean(c.disabledReason);
                return (
                  <button
                    key={c.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => setNightTargetId(c.id)}
                    className={`min-h-[56px] p-3 rounded-xl border flex items-center justify-between gap-3 text-right transition-colors ${
                      disabled
                        ? 'bg-[#09080B] border-white/5 text-[#6E685F] cursor-not-allowed'
                        : selected
                        ? 'bg-[#8B1E2B]/30 border-[#C9A86A] text-white'
                        : 'bg-[#0B0A0E] border-white/10 text-[#EAE3D7] hover:border-[#C9A86A]/50'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <NoirAvatar avatarId={c.avatarId} name={c.name} size="sm" />
                      <div className="min-w-0">
                        <p className="font-medium truncate">
                          {c.name}
                          {c.id === room.me.id ? ' (أنت)' : ''}
                        </p>
                        {c.disabledReason && (
                          <p className="text-[11px] text-[#B86E74] truncate">
                            {c.disabledReason}
                          </p>
                        )}
                        {c.isMafiaAlly && (
                          <p className="text-[11px] text-[#C9A86A]">زميل بالمافيا</p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {voteCount > 0 && (
                        <span className="font-mono-num text-xs text-[#C9A86A]">
                          {voteCount} صوت
                        </span>
                      )}
                      {selected && <Check className="w-4 h-4 text-[#C9A86A]" />}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                disabled={!nightTargetId}
                onClick={async () => {
                  const err = await onNightAction({
                    action: prompt.step,
                    targetId: nightTargetId,
                  });
                  if (err) setActionError(err);
                }}
                className="flex-1 min-h-[48px] px-6 py-3 rounded-xl bg-[#C9A86A] text-[#0B0A0D] font-bold text-sm hover:bg-[#D8B97E] disabled:opacity-40 transition-colors"
              >
                {prompt.alreadySubmitted ? 'تحديث الاختيار' : 'تأكيد الاختيار'}
              </button>

              {(prompt.step === 'sniper' || prompt.step === 'silencer') && (
                <button
                  type="button"
                  onClick={async () => {
                    const err = await onNightAction({
                      action: prompt.step,
                      targetId: null,
                    });
                    if (err) setActionError(err);
                  }}
                  className="min-h-[48px] px-5 py-3 rounded-xl border border-white/15 bg-[#0B0A0E] text-[#D4CDC2] text-sm font-medium hover:border-[#C9A86A]/50 transition-colors"
                >
                  {prompt.step === 'sniper' ? 'احتفظ بالرصاصة' : 'تخطي التسكيت'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 py-4 sm:py-6 space-y-5 pb-12">
      {/* Compact Sticky-free Top Game Bar */}
      <div className="rounded-2xl border border-white/10 bg-[#121116]/90 backdrop-blur-md p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl border border-[#C9A86A]/35 bg-[#0B0A0D] flex items-center justify-center shrink-0">
            {room.phase === 'night' ? (
              <Moon className="w-5 h-5 text-[#C9A86A]" />
            ) : (
              <Sun className="w-5 h-5 text-[#C9A86A]" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-[#A59E93]">
              <span className="truncate">{room.name}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-num">{livingPlayers.length} أحياء</span>
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-[#FAF5EC] truncate">
              {phaseTitle(room.phase, room.round)}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {room.phase !== 'night' && room.phaseEndsAt && (
            <div className="px-3 py-1.5 rounded-xl bg-[#0A090D] border border-[#C9A86A]/30 font-mono-num text-sm font-bold text-[#C9A86A]">
              {phaseSeconds}ث
            </div>
          )}

          {room.me.role && (
            <button
              type="button"
              onClick={() => setShowRoleModal((v) => !v)}
              className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[#C9A86A]/45 bg-[#1B1713] text-[#F2E2C2] text-xs sm:text-sm font-semibold flex items-center gap-2 hover:bg-[#27211A] transition-colors whitespace-nowrap"
            >
              {showRoleModal ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              <span>شخصيتي</span>
            </button>
          )}

          <button
            type="button"
            onClick={onLeaveRoom}
            aria-label="خروج من الغرفة"
            className="min-h-[44px] min-w-[44px] px-3 py-2 rounded-xl border border-white/15 text-[#C2BAB0] hover:text-white flex items-center justify-center transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Dead Player Status Notice */}
      {room.me.isSpectator && room.phase !== 'game_over' && (
        <div className="rounded-xl border border-[#C9A86A]/40 bg-[#17130B]/90 px-4 py-3 text-sm text-[#EBD9B0] flex items-center gap-2.5">
          <Crown className="w-5 h-5 text-[#C9A86A] shrink-0" />
          <span>أنت المشرف بهاي الجولة: تتابع اللعبة بدون شخصية ولا تصويت.</span>
        </div>
      )}

      {!room.me.alive && !room.me.isSpectator && room.phase !== 'game_over' && (
        <div className="rounded-xl border border-[#8B1E2B]/50 bg-[#1B0D11]/90 px-4 py-3 text-sm text-[#F0C0C6] flex items-center gap-2.5">
          <Skull className="w-5 h-5 text-[#E57380] shrink-0" />
          <span>
            أنت طلعت من اللعبة. تكدر تراقب الأحداث بصمت لحد ما تخلص الجولة.
          </span>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="rounded-xl border border-[#B83242]/60 bg-[#2A0E14]/85 px-4 py-3 text-sm text-[#F7C5CB]"
        >
          {actionError}
        </div>
      )}

      {/* Personal Role Reveal Modal / Drawer */}
      {showRoleModal && myRoleMeta && (
        <div className="fixed inset-0 z-40 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md space-y-3">
            <RoleCard
              roleId={myRoleMeta.id}
              extraNote={
                [
                  mafiaAllyNote,
                  room.me.role === 'sniper'
                    ? `الرصاص المتبقي: ${room.me.sniperBullets}`
                    : undefined,
                ]
                  .filter(Boolean)
                  .join(' · ') || undefined
              }
            />
            <button
              type="button"
              onClick={() => setShowRoleModal(false)}
              className="w-full min-h-[48px] rounded-xl bg-[#C9A86A] text-[#0B0A0D] font-bold text-sm hover:bg-[#D8B97E] transition-colors"
            >
              إخفاء البطاقة السرية
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area by Phase */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-5">
          {/* NIGHT PHASE */}
          {room.phase === 'night' && (
            room.nightPrompt ? (
              renderNightPrompt(room.nightPrompt)
            ) : (
              /* Unified Waiting Screen — identical for ALL non-active players so zero info leaks */
              <div className="rounded-2xl border border-white/10 bg-[#100F14]/95 p-8 sm:p-12 text-center space-y-4">
                <div className="w-16 h-16 rounded-2xl border border-[#C9A86A]/30 bg-[#0A090D] flex items-center justify-center mx-auto">
                  <Moon className="w-8 h-8 text-[#C9A86A]" />
                </div>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#FAF5EC]">
                  الليل خيّم على الكراكشة
                </h2>
                <p className="text-sm sm:text-base text-[#B7B0A4] max-w-md mx-auto leading-relaxed">
                  المدينة نايمة هسة وأصحاب الليل جاي يتحركون بالظلام. انتظر الصبح يطلع...
                </p>
              </div>
            )
          )}

          {/* MORNING REPORT */}
          {room.phase === 'morning' && room.lastMorning && (
            <div className="rounded-2xl border border-[#C9A86A]/40 bg-[#141216]/95 p-6 sm:p-8 space-y-5">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#FAF5EC]">
                  أخبار الصبح
                </h2>
                <span className="font-mono-num text-sm text-[#C9A86A]">
                  النقاش يبدي خلال {phaseSeconds}ث
                </span>
              </div>

              {room.lastMorning.deaths.length === 0 ? (
                <div className="p-5 rounded-xl bg-[#0D1310] border border-emerald-500/25 text-emerald-100 text-base">
                  ليلة هادئة! محد انقتل البارحة بفضل يقظة أهل الكراكشة.
                </div>
              ) : (
                <div className="space-y-3">
                  {room.lastMorning.deaths.map((d) => (
                    <div
                      key={d.playerId}
                      className="p-4 rounded-xl bg-[#1E1014] border border-[#8B1E2B]/50 flex items-center justify-between gap-4"
                    >
                      <div className="space-y-0.5">
                        <p className="text-base font-bold text-[#FAF5EC]">{d.playerName}</p>
                        <p className="text-xs text-[#E49CA5]">
                          {deathReasonLabel(d.reason)}
                          {d.goodBoyDraggedBy ? ` (سحبه ${d.goodBoyDraggedBy})` : ''}
                        </p>
                      </div>
                      <span className="text-xs font-semibold text-[#C9A86A]">
                        {d.revealedRole
                          ? ROLES_META[d.revealedRole].name
                          : 'الشخصية مخفية'}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {room.lastMorning.goodBoyEvent && (
                <div className="p-4 rounded-xl bg-[#201610] border border-[#C9A86A]/45 text-sm text-[#F4E1BF]">
                  لعنة الولد الصالح: ({room.lastMorning.goodBoyEvent.goodBoyName}) سحب وياه (
                  {room.lastMorning.goodBoyEvent.victimName}) قبل ما يموت!
                </div>
              )}

              {room.lastMorning.silencedPlayerName && (
                <div className="p-4 rounded-xl bg-[#151319] border border-white/15 text-sm text-[#DDD5C7] flex items-center gap-2.5">
                  <MessageSquareOff className="w-4 h-4 text-[#C9A86A] shrink-0" />
                  <span>
                    المسكّت هاي الجولة: <strong>{room.lastMorning.silencedPlayerName}</strong>{' '}
                    (ما يحچي بالنقاش، بس يكدر يصوّت).
                  </span>
                </div>
              )}
            </div>
          )}

          {/* DAY DISCUSSION */}
          {room.phase === 'day_discussion' && (
            <div className="rounded-2xl border border-white/10 bg-[#121116]/95 p-4 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-2xl font-bold text-[#FAF5EC]">
                    ساحة النقاش
                  </h2>
                  <p className="text-xs text-[#9E978D]">
                    تحاوروا وكشفوا المافيا قبل انتهاء الوقت.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {room.me.alive && room.me.role === 'mayor' && !room.me.mayorRevealed && (
                    <button
                      type="button"
                      onClick={async () => {
                        const err = await onRevealMayor();
                        if (err) setActionError(err);
                      }}
                      className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#C9A86A] text-[#0B0A0D] text-xs font-bold flex items-center gap-1.5 hover:bg-[#D8B97E] transition-colors"
                    >
                      <Megaphone className="w-4 h-4" />
                      <span>اكشف نفسي كعمدة (×3 أصوات)</span>
                    </button>
                  )}

                </div>
              </div>

              {renderSpeechPanel()}

              {room.me.isSilenced && room.me.alive && (
                <div className="p-3.5 rounded-xl bg-[#261115] border border-[#8B1E2B]/60 text-sm text-[#F4C2C7] flex items-center gap-2.5">
                  <MessageSquareOff className="w-4 h-4 text-[#E57380] shrink-0" />
                  <span>أنت مسكّت هاي الجولة! ما تكدر تحچي بالنقاش بس تكدر تصوّت.</span>
                </div>
              )}

              {/* Chat Feed */}
              <div className="h-72 sm:h-80 overflow-y-auto rounded-xl bg-[#0A090D] border border-white/10 p-3.5 space-y-2.5">
                {room.chatMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`text-sm leading-relaxed ${
                      msg.isSystem
                        ? 'text-[#C9A86A] py-1.5 px-3 rounded-lg bg-[#171411] border border-[#C9A86A]/20'
                        : 'text-[#ECE6DA]'
                    }`}
                  >
                    {!msg.isSystem && (
                      <span className="font-semibold text-[#D6B87C] ml-2">
                        {msg.playerName}:
                      </span>
                    )}
                    <span>{msg.text}</span>
                  </div>
                ))}
                <div ref={chatEndRef} />
              </div>

              {/* Chat Input */}
              <form onSubmit={handleChatSubmit} className="flex items-center gap-2">
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  disabled={!room.me.alive || room.me.isSilenced}
                  placeholder={
                    !room.me.alive
                      ? 'الميتين ما يكدرون يكتبون...'
                      : room.me.isSilenced
                      ? 'أنت مسكّت هاي الجولة...'
                      : 'اكتب كلامك بالنقاش...'
                  }
                  maxLength={280}
                  className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-[#0A090D] border border-white/15 text-sm text-[#FAF5EC] placeholder:text-[#6B655D] disabled:opacity-45 focus:outline-none focus:border-[#C9A86A]"
                />
                <button
                  type="submit"
                  disabled={!room.me.alive || room.me.isSilenced || !chatInput.trim()}
                  aria-label="إرسال"
                  className="min-h-[46px] min-w-[46px] px-4 rounded-xl bg-[#C9A86A] text-[#0B0A0D] font-bold flex items-center justify-center disabled:opacity-35 hover:bg-[#D8B97E] transition-colors"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </div>
          )}

          {/* DAY DEFENSE */}
          {room.phase === 'day_defense' && (
            <div className="rounded-2xl border border-[#8B1E2B]/50 bg-[#121116]/95 p-4 sm:p-6 space-y-4">
              <div>
                <h2 className="font-display text-2xl font-bold text-[#FAF5EC]">
                  وقت التبرير
                </h2>
                <p className="text-xs text-[#9E978D]">
                  اللي جابوا أعلى عدد أصوات يدافعون عن نفسهم، وبعدها التصويت النهائي على الكل.
                </p>
              </div>
              {renderSpeechPanel()}
              {room.finalCandidateIds && (
                <div className="flex flex-wrap gap-2 text-xs text-[#E57380]">
                  {room.players
                    .filter((p) => room.finalCandidateIds?.includes(p.id))
                    .map((p) => (
                      <span key={p.id} className="px-2.5 py-1 rounded-full border border-[#8B1E2B]/60 bg-[#261115]">
                        {p.name}
                      </span>
                    ))}
                </div>
              )}
              {room.me.alive && room.me.role === 'mayor' && !room.me.mayorRevealed && (
                <button
                  type="button"
                  onClick={async () => {
                    const err = await onRevealMayor();
                    if (err) setActionError(err);
                  }}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#C9A86A] text-[#0B0A0D] text-xs font-bold flex items-center gap-2 hover:bg-[#D8B97E] transition-colors"
                >
                  <Megaphone className="w-4 h-4" />
                  <span>اكشف نفسي كعمدة (×3 أصوات)</span>
                </button>
              )}
            </div>
          )}

          {/* DAY VOTING */}
          {room.phase === 'day_voting' && (
            <div className="rounded-2xl border border-[#C9A86A]/35 bg-[#121116]/95 p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#FAF5EC] flex items-center gap-2">
                    <Vote className="w-6 h-6 text-[#C9A86A]" />
                    <span>
                      {isFinalVote
                        ? 'التصويت النهائي'
                        : room.settings.publicVoting
                        ? 'التصويت العلني'
                        : 'التصويت السري'}
                    </span>
                  </h2>
                  <p className="text-xs text-[#B7B0A4] mt-1">
                    {isFinalVote
                      ? 'التصويت النهائي مفتوح على كل الأحياء، مو بس اللي برروا. '
                      : ''}
                    {room.settings.publicVoting ? 'التصويت علني، الكل يشوف صوتك. ' : ''}
                    اختار الشخص اللي تشك بيه. التعادل يعني محد يطلع. إذا أغلب المصوتين سكبوا (Skip) يتم تسكيب الجولة.
                    {room.me.role === 'mayor' && room.me.mayorRevealed
                      ? ' (صوتك محسوب بـ 3 أصوات)'
                      : ''}
                  </p>
                </div>

                <div className="text-xs font-mono-num text-[#C9A86A]">
                  صوّت {room.votedCount} من {room.livingCount}
                </div>
              </div>

              {room.me.alive && room.me.role === 'mayor' && !room.me.mayorRevealed && (
                <button
                  type="button"
                  onClick={async () => {
                    const err = await onRevealMayor();
                    if (err) setActionError(err);
                  }}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#C9A86A] text-[#0B0A0D] text-xs font-bold flex items-center gap-2 hover:bg-[#D8B97E] transition-colors"
                >
                  <Megaphone className="w-4 h-4" />
                  <span>اكشف نفسي كعمدة هسة (صوتي يصير بـ 3 أصوات)</span>
                </button>
              )}

              {room.me.alive ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {livingPlayers
                      .filter((p) => p.id !== room.me.id)
                      .map((p) => {
                        const selected = selectedVoteId === p.id;
                        const confirmed = mySubmittedVote === p.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setSelectedVoteId(p.id)}
                            className={`min-h-[56px] p-3 rounded-xl border flex items-center justify-between gap-3 text-right transition-colors ${
                              confirmed
                                ? 'bg-[#8B1E2B]/40 border-[#D85A6A] text-white'
                                : selected
                                ? 'bg-[#C9A86A]/20 border-[#C9A86A] text-white'
                                : 'bg-[#0B0A0E] border-white/10 text-[#EAE3D7] hover:border-[#C9A86A]/50'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <NoirAvatar avatarId={p.avatarId} name={p.name} size="sm" />
                              <div className="min-w-0">
                                <p className="font-medium truncate">{p.name}</p>
                                {p.mayorRevealed && (
                                  <p className="text-[11px] text-[#C9A86A]">عمدة مكشوف</p>
                                )}
                                {isFinalVote && room.finalCandidateIds?.includes(p.id) && (
                                  <p className="text-[11px] text-[#E57380]">برّر عن نفسه</p>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {room.publicVotes && publicVoteCounts[p.id] > 0 && (
                                <span className="font-mono-num text-xs px-2 py-0.5 rounded-full bg-[#8B1E2B]/50 text-[#F4C9CF]">
                                  {publicVoteCounts[p.id]}
                                </span>
                              )}
                              {(selected || confirmed) && (
                                <Check className="w-4 h-4 text-[#C9A86A] shrink-0" />
                              )}
                            </div>
                          </button>
                        );
                      })}

                    <button
                      type="button"
                      onClick={() => setSelectedVoteId('skip')}
                      className={`min-h-[56px] p-3 rounded-xl border text-sm font-medium text-right flex items-center justify-between transition-colors ${
                        mySubmittedVote === 'skip' || selectedVoteId === 'skip'
                          ? 'bg-white/10 border-[#C9A86A] text-white'
                          : 'bg-[#0B0A0E] border-white/10 text-[#B7B0A4]'
                      }`}
                    >
                      <span>سكب (Skip)</span>
                      {(selectedVoteId === 'skip' || mySubmittedVote === 'skip') && (
                        <Check className="w-4 h-4 text-[#C9A86A]" />
                      )}
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={!selectedVoteId}
                    onClick={() => selectedVoteId && handleVoteConfirm(selectedVoteId)}
                    className="w-full min-h-[48px] px-6 py-3 rounded-xl bg-[#8B1E2B] text-white font-bold text-sm hover:bg-[#A32434] disabled:opacity-40 transition-colors"
                  >
                    {mySubmittedVote
                      ? 'تعديل التصويت'
                      : room.settings.publicVoting
                      ? 'تأكيد التصويت العلني'
                      : 'تأكيد التصويت السري'}
                  </button>
                </div>
              ) : (
                <div className="p-6 rounded-xl bg-[#0B0A0E] border border-white/10 text-center text-sm text-[#B7B0A4]">
                  بانتظار اللاعبين الأحياء يكملون التصويت...
                </div>
              )}

              {room.publicVotes && (
                <div className="space-y-2">
                  <p className="text-xs text-[#9E978D]">مين صوّت لمن:</p>
                  <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-[#0B0A0E] px-4">
                    {livingPlayers.map((voter) => {
                      const choice = room.publicVotes?.[voter.id];
                      const targetName =
                        choice === 'skip'
                          ? 'سكب'
                          : choice
                          ? room.players.find((x) => x.id === choice)?.name ?? '؟'
                          : null;
                      return (
                        <div
                          key={voter.id}
                          className="py-2 flex items-center justify-between text-sm"
                        >
                          <span className="text-[#EAE3D7]">{voter.name}</span>
                          <span className={targetName ? 'text-[#E5C98B]' : 'text-[#6E685F]'}>
                            {targetName ? `← ${targetName}` : 'ينتظر'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* VOTE RESULT */}
          {room.phase === 'vote_result' && room.lastVoteResult && (
            <div className="rounded-2xl border border-[#C9A86A]/40 bg-[#141216]/95 p-6 sm:p-8 space-y-5">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#FAF5EC]">
                  نتيجة التصويت
                </h2>
                <span className="font-mono-num text-sm text-[#C9A86A]">
                  الليل الجاي خلال {phaseSeconds}ث
                </span>
              </div>

              {room.lastVoteResult.eliminatedPlayerName ? (
                <div className="p-5 rounded-xl bg-[#1E1014] border border-[#8B1E2B]/55 space-y-1">
                  <p className="text-lg font-bold text-[#FAF5EC]">
                    انطرد ({room.lastVoteResult.eliminatedPlayerName}) من الكراكشة!
                  </p>
                  <p className="text-sm text-[#C9A86A]">
                    {room.lastVoteResult.revealedRole
                      ? `شخصيته الحقيقية: ${ROLES_META[room.lastVoteResult.revealedRole].name}`
                      : 'الشخصية مخفية حسب إعدادات المضيف'}
                  </p>
                </div>
              ) : (
                <div className="p-5 rounded-xl bg-[#111216] border border-white/15 text-base text-[#EAE3D7]">
                  {room.lastVoteResult.roundSkipped
                    ? 'تم تسكيب الجولة! أغلب المصوتين سكبوا وما أحد طلع اليوم.'
                    : 'صار تعادل بالأصوات.. ما أحد طلع اليوم!'}
                </div>
              )}

              {room.lastVoteResult.goodBoyEvent && (
                <div className="p-4 rounded-xl bg-[#201610] border border-[#C9A86A]/45 text-sm text-[#F4E1BF]">
                  لعنة الولد الصالح: ({room.lastVoteResult.goodBoyEvent.goodBoyName}) سحب وياه (
                  {room.lastVoteResult.goodBoyEvent.victimName})!
                </div>
              )}

              <div className="space-y-2">
                <p className="text-xs text-[#9E978D]">توزيع الأصوات:</p>
                <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-[#0B0A0E] px-4">
                  {room.lastVoteResult.tally.map((item) => (
                    <div
                      key={item.targetId}
                      className="py-2.5 flex items-center justify-between text-sm"
                    >
                      <span className="text-[#EAE3D7]">{item.targetName}</span>
                      <span className="font-mono-num font-bold text-[#C9A86A]">
                        {item.votes} صوت
                      </span>
                    </div>
                  ))}
                  <div className="py-2.5 flex items-center justify-between text-sm text-[#9E978D]">
                    <span>سكب</span>
                    <span className="font-mono-num">{room.lastVoteResult.skipVotes} صوت</span>
                  </div>
                </div>
              </div>

              {room.lastVoteResult.votes.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs text-[#9E978D]">مين صوّت لمن:</p>
                  <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-[#0B0A0E] px-4">
                    {room.lastVoteResult.votes.map((v) => (
                      <div
                        key={v.voterId}
                        className="py-2 flex items-center justify-between text-sm"
                      >
                        <span className="text-[#EAE3D7]">
                          {v.voterName}
                          {v.weight > 1 ? ` (×${v.weight})` : ''}
                        </span>
                        <span className="text-[#E5C98B]">← {v.targetName ?? 'سكب'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* GAME OVER */}
          {room.phase === 'game_over' && room.gameOver && (
            <div className="rounded-2xl border border-[#C9A86A]/50 bg-[#131116]/95 p-6 sm:p-8 space-y-6">
              <div className="text-center space-y-2 pb-4 border-b border-white/10">
                <p className="text-xs text-[#C9A86A] font-medium">انتهت المعركة</p>
                <h2
                  className={`font-display text-3xl sm:text-5xl font-bold ${
                    room.gameOver.winner === 'town'
                      ? 'text-[#E5C98B]'
                      : room.gameOver.winner === 'mafia'
                      ? 'text-[#E57380]'
                      : 'text-[#CFC8BC]'
                  }`}
                >
                  {room.gameOver.winner === 'town'
                    ? 'فازوا المواطنين!'
                    : room.gameOver.winner === 'mafia'
                    ? 'فازوا المافيا!'
                    : 'انتهت اللعبة'}
                </h2>
                <p className="text-sm text-[#D4CDC2]">{room.gameOver.reason}</p>
              </div>

              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-[#C9A86A]">
                  كشف كل الشخصيات بنهاية اللعبة
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {room.gameOver.players.map((p) => {
                    const roleMeta = ROLES_META[p.role];
                    const isMafia = roleMeta.faction === 'mafia';
                    return (
                      <button
                        type="button"
                        key={p.id}
                        onClick={() => onOpenProfile(p.name)}
                        className={`p-3 rounded-xl border flex items-center justify-between gap-3 text-right hover:border-[#C9A86A]/60 transition-colors ${
                          isMafia
                            ? 'bg-[#1D1014] border-[#8B1E2B]/45'
                            : 'bg-[#0E0E13] border-white/10'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <NoirAvatar
                            avatarId={p.avatarId}
                            name={p.name}
                            size="sm"
                            dead={!p.alive}
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[#F5EFE4] truncate">
                              {p.name}
                            </p>
                            <p className="text-xs text-[#9E978D]">
                              {p.alive ? 'بقى حي' : deathReasonLabel(p.deathReason)}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`text-xs font-bold shrink-0 ${
                            isMafia ? 'text-[#E57380]' : 'text-[#C9A86A]'
                          }`}
                        >
                          {roleMeta.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-3">
                {room.me.isHost ? (
                  <button
                    type="button"
                    onClick={onRestartLobby}
                    className="flex-1 min-h-[48px] px-6 py-3 rounded-xl bg-[#C9A86A] text-[#0B0A0D] font-bold text-sm hover:bg-[#D8B97E] transition-colors"
                  >
                    رجوع لصالة الانتظار (جولة جديدة)
                  </button>
                ) : (
                  <div className="flex-1 flex items-center justify-center min-h-[48px] px-4 rounded-xl border border-white/10 bg-[#0B0A0E] text-xs text-[#9E978D]">
                    انتظر المضيف يرجعكم لصالة الانتظار لجولة جديدة.
                  </div>
                )}

                <button
                  type="button"
                  onClick={onOpenLeaderboard}
                  className="min-h-[48px] px-5 py-3 rounded-xl border border-[#C9A86A]/45 bg-[#1B1713] text-[#F2E2C2] font-semibold text-sm flex items-center justify-center gap-2 hover:bg-[#27211A] transition-colors"
                >
                  <Trophy className="w-4 h-4 text-[#C9A86A]" />
                  <span>لوحة المتصدرين</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Side Roster Column (Living & Dead Players) */}
        <aside className="lg:col-span-4 rounded-2xl border border-white/10 bg-[#121116]/90 p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-xl font-bold text-[#FAF5EC]">
              أهل الكراكشة
            </h3>
            <span className="font-mono-num text-xs text-[#C9A86A]">
              {livingPlayers.length} أحياء · {deadPlayers.length} خارج اللعبة
            </span>
          </div>

          <div className="divide-y divide-white/10">
            {gamePlayers.map((p) => (
              <div key={p.id} className="py-2.5 flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <NoirAvatar
                    avatarId={p.avatarId}
                    name={p.name}
                    size="sm"
                    dead={!p.alive}
                  />
                  <div className="min-w-0">
                    <p
                      className={`text-sm font-medium truncate ${
                        p.alive ? 'text-[#F5EFE4]' : 'text-[#8C857C] line-through'
                      }`}
                    >
                      {p.name}
                      {p.id === room.me.id ? ' (أنت)' : ''}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#9E978D]">
                      {p.revealedRole && (
                        <span className="text-[#C9A86A] font-medium">
                          {ROLES_META[p.revealedRole].name}
                        </span>
                      )}
                      {p.isSilenced && p.alive && (
                        <span className="text-[#E57380]">مسكّت</span>
                      )}
                      {!p.connected && <span className="text-[#D69E73]">منقطع</span>}
                    </div>
                  </div>
                </div>

                <div className="text-xs shrink-0">
                  {room.phase === 'day_voting' && p.alive && (
                    <span className={p.hasVoted ? 'text-[#C9A86A]' : 'text-[#6E685F]'}>
                      {p.hasVoted ? 'صوّت' : 'ينتظر'}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Quick Role Ability Summary */}
          {myRoleMeta && (
            <div className="pt-3 border-t border-white/10 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#9E978D]">دورك الحالي</span>
                <span className="font-semibold text-[#C9A86A]">{myRoleMeta.name}</span>
              </div>
              {room.me.role === 'sniper' && (
                <div className="flex items-center justify-between text-xs text-[#CFC8BC]">
                  <span className="flex items-center gap-1">
                    <Crosshair className="w-3.5 h-3.5 text-[#C9A86A]" />
                    <span>رصاص القناص</span>
                  </span>
                  <span className="font-mono-num">{room.me.sniperBullets}</span>
                </div>
              )}
              {room.me.role === 'doctor' && (
                <div className="flex items-center gap-1.5 text-xs text-[#9E978D]">
                  <ShieldPlus className="w-3.5 h-3.5 text-[#C9A86A]" />
                  <span>تنقذ نفسك مرة كل جولتين</span>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
