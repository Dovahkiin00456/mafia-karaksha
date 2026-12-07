import React, { useMemo, useState } from 'react';
import { DoorOpen, Lock, Plus, RefreshCw, Shield, Users, BookOpen, ChevronDown, ChevronUp, Trophy, User } from 'lucide-react';
import type { PublicRoomListing, SeatTicket } from '../types/game';
import { CONFIGURABLE_ROLE_ORDER, ROLES_META } from '../data/roles';
import { RoleCard } from './RoleCard';

interface LobbyHomeProps {
  publicRooms: PublicRoomListing[];
  savedTicket: SeatTicket | null;
  onReconnectSaved: () => void;
  onClearSavedTicket: () => void;
  onCreateRoom: (payload: {
    playerName: string;
    roomName: string;
    isPublic: boolean;
  }) => Promise<string | null>;
  onJoinRoom: (payload: { playerName: string; code: string }) => Promise<string | null>;
  onRefreshRooms: () => void;
  onOpenLeaderboard: () => void;
  onOpenProfile: (playerName: string) => void;
}

function validateNameClient(raw: string): string | null {
  const cleaned = raw.replace(/[<>]/g, '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return 'اكتب اسمك الثنائي أول شي.';
  const words = cleaned.split(' ').filter(Boolean);
  if (words.length < 2) {
    return 'لازم اسمك يكون ثنائي من كلمتين (مثلاً: علي حسن)، ما نقبل اسم من كلمة وحدة.';
  }
  if (words.length > 2) {
    return 'اكتب اسمك الثنائي من كلمتين فقط (مثلاً: علي حسن).';
  }
  if (words.some((w) => w.length < 2)) {
    return 'كل كلمة بالاسم لازم تكون من حرفين على الأقل.';
  }
  return null;
}

export const LobbyHome: React.FC<LobbyHomeProps> = ({
  publicRooms,
  savedTicket,
  onReconnectSaved,
  onClearSavedTicket,
  onCreateRoom,
  onJoinRoom,
  onRefreshRooms,
  onOpenLeaderboard,
  onOpenProfile,
}) => {
  const [playerName, setPlayerName] = useState(savedTicket?.playerName || '');
  const [mode, setMode] = useState<'join' | 'create'>('join');
  const [joinCode, setJoinCode] = useState('');
  const [roomName, setRoomName] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showGuide, setShowGuide] = useState(false);

  const nameHint = useMemo(() => {
    if (!playerName.trim()) return null;
    return validateNameClient(playerName);
  }, [playerName]);

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const nErr = validateNameClient(playerName);
    if (nErr) {
      setError(nErr);
      return;
    }
    if (!joinCode.trim()) {
      setError('اكتب رمز الغرفة حتى تفوت.');
      return;
    }
    setError(null);
    setSubmitting(true);
    const serverErr = await onJoinRoom({ playerName, code: joinCode.trim().toUpperCase() });
    setSubmitting(false);
    if (serverErr) setError(serverErr);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const nErr = validateNameClient(playerName);
    if (nErr) {
      setError(nErr);
      return;
    }
    setError(null);
    setSubmitting(true);
    const serverErr = await onCreateRoom({ playerName, roomName, isPublic });
    setSubmitting(false);
    if (serverErr) setError(serverErr);
  };

  const handleJoinPublicRoom = async (code: string) => {
    const nErr = validateNameClient(playerName);
    if (nErr) {
      setError(nErr);
      return;
    }
    setError(null);
    setSubmitting(true);
    const serverErr = await onJoinRoom({ playerName, code });
    setSubmitting(false);
    if (serverErr) setError(serverErr);
  };

  return (
    <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-8">
      {/* Hero Masthead */}
      <section className="text-center max-w-2xl mx-auto space-y-3 pt-2">
        <p className="text-xs tracking-wide text-[#C9A86A] font-medium">
          لعب جماعي أونلاين لحظي · بدون راوي · باللهجة العراقية
        </p>
        <h1 className="font-display text-4xl sm:text-6xl font-bold text-[#FAF5EC] leading-tight">
          مافيا الكراكشة
        </h1>
        <p className="text-sm sm:text-base text-[#C2BAB0] leading-relaxed">
          الليل يبدي والشكوك تشتغل. فوت لغرفة ويا جماعتك، استلم شخصيتك السرية على موبايلك،
          وكشفوا المافيا قبل ما يسيطرون على الكراكشة.
        </p>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={onOpenLeaderboard}
            className="min-h-[44px] px-5 py-2.5 rounded-xl border border-[#C9A86A]/45 bg-[#161317]/90 text-sm font-semibold text-[#F2E2C2] hover:bg-[#221D18] flex items-center gap-2 transition-colors"
          >
            <Trophy className="w-4 h-4 text-[#C9A86A]" />
            <span>لوحة المتصدرين</span>
          </button>

          {!validateNameClient(playerName) && (
            <button
              type="button"
              onClick={() => onOpenProfile(playerName.trim().replace(/\s+/g, ' '))}
              className="min-h-[44px] px-5 py-2.5 rounded-xl border border-white/15 bg-[#121116]/90 text-sm font-medium text-[#DED7CA] hover:border-[#C9A86A]/45 flex items-center gap-2 transition-colors"
            >
              <User className="w-4 h-4 text-[#C9A86A]" />
              <span>ملفي الشخصي</span>
            </button>
          )}
        </div>
      </section>

      {/* Reconnect Banner if previous active seat exists */}
      {savedTicket && (
        <div className="max-w-3xl mx-auto rounded-2xl border border-[#C9A86A]/45 bg-[#161317]/95 p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold text-[#F4ECE0]">
              عندك مقعد مفتوح باسم ({savedTicket.playerName})
            </p>
            <p className="text-xs text-[#B7B0A4] mt-0.5">
              إذا انقطع اتصالك أو طلعت بالغلط تكدر ترجع فوراً لنفس الغرفة ودورك.
            </p>
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={onReconnectSaved}
              className="flex-1 sm:flex-initial min-h-[44px] px-5 py-2 rounded-xl bg-[#C9A86A] text-[#0B0A0D] font-semibold text-sm hover:bg-[#D7B97E] transition-colors whitespace-nowrap"
            >
              رجوع للغرفة
            </button>
            <button
              type="button"
              onClick={onClearSavedTicket}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-white/15 text-xs text-[#C2BAB0] hover:text-white hover:border-white/30 transition-colors whitespace-nowrap"
            >
              تجاهل
            </button>
          </div>
        </div>
      )}

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Right Column (RTL): Registration + Create/Join */}
        <div className="lg:col-span-5 rounded-2xl border border-white/10 bg-[#121116]/90 backdrop-blur-md p-5 sm:p-6 space-y-5">
          {/* Player Two-Word Name */}
          <div className="space-y-2">
            <label htmlFor="player-name" className="block text-sm font-semibold text-[#EFE8DC]">
              اسمك الثنائي (لازم كلمتين)
            </label>
            <input
              id="player-name"
              type="text"
              value={playerName}
              onChange={(e) => {
                setPlayerName(e.target.value);
                if (error) setError(null);
              }}
              placeholder="مثلاً: علي حسن"
              maxLength={32}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#0A090D] border border-white/15 text-[#F6F1E7] placeholder:text-[#6B655D] focus:outline-none focus:border-[#C9A86A] transition-colors"
            />
            <p className="text-xs text-[#9C958B]">
              تنعطيك صورة شخصية عشوائية تلقائياً بدون رفع صور.
            </p>
            {nameHint && (
              <p className="text-xs text-[#E5A073]">{nameHint}</p>
            )}
          </div>

          {/* Segmented Mode Tabs */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#0A090D] border border-white/10">
            <button
              type="button"
              onClick={() => {
                setMode('join');
                setError(null);
              }}
              className={`min-h-[44px] px-3 py-2 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2 whitespace-nowrap ${
                mode === 'join'
                  ? 'bg-[#8B1E2B] text-[#FAF5EC]'
                  : 'text-[#B5AEA2] hover:text-[#FAF5EC]'
              }`}
            >
              <DoorOpen className="w-4 h-4" />
              <span>دخول برمز</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('create');
                setError(null);
              }}
              className={`min-h-[44px] px-3 py-2 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2 whitespace-nowrap ${
                mode === 'create'
                  ? 'bg-[#8B1E2B] text-[#FAF5EC]'
                  : 'text-[#B5AEA2] hover:text-[#FAF5EC]'
              }`}
            >
              <Plus className="w-4 h-4" />
              <span>سوي غرفة</span>
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-[#B83242]/60 bg-[#2A0E14]/80 px-4 py-3 text-sm text-[#F7C5CB]"
            >
              {error}
            </div>
          )}

          {mode === 'join' ? (
            <form onSubmit={handleJoinSubmit} className="space-y-4">
              <div className="space-y-2">
                <label htmlFor="room-code" className="block text-sm font-medium text-[#DED7CA]">
                  رمز الغرفة
                </label>
                <input
                  id="room-code"
                  type="text"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="مثلاً: K7M2P"
                  maxLength={8}
                  dir="ltr"
                  className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#0A090D] border border-white/15 text-[#F6F1E7] font-mono-num tracking-widest text-center uppercase placeholder:text-[#6B655D] focus:outline-none focus:border-[#C9A86A]"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#C9A86A] text-[#0A090D] font-bold text-sm hover:bg-[#D8B97E] active:scale-[0.99] transition-all disabled:opacity-50"
              >
                {submitting ? 'جاي نفوت...' : 'فوت للغرفة'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleCreateSubmit} className="space-y-4">
              <div className="space-y-2">
                <label htmlFor="room-name" className="block text-sm font-medium text-[#DED7CA]">
                  اسم الغرفة (اختياري)
                </label>
                <input
                  id="room-name"
                  type="text"
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                  placeholder="مثلاً: ديوانية الكرادة"
                  maxLength={36}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#0A090D] border border-white/15 text-[#F6F1E7] placeholder:text-[#6B655D] focus:outline-none focus:border-[#C9A86A]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setIsPublic(true)}
                  className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-medium flex items-center justify-center gap-2 transition-colors ${
                    isPublic
                      ? 'border-[#C9A86A] bg-[#C9A86A]/15 text-[#F4E7CC]'
                      : 'border-white/10 bg-[#0A090D] text-[#A69F95]'
                  }`}
                >
                  <Users className="w-4 h-4" />
                  <span>غرفة عامة</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsPublic(false)}
                  className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-medium flex items-center justify-center gap-2 transition-colors ${
                    !isPublic
                      ? 'border-[#C9A86A] bg-[#C9A86A]/15 text-[#F4E7CC]'
                      : 'border-white/10 bg-[#0A090D] text-[#A69F95]'
                  }`}
                >
                  <Lock className="w-4 h-4" />
                  <span>غرفة خاصة برمز</span>
                </button>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#8B1E2B] text-[#FAF5EC] font-bold text-sm hover:bg-[#A32434] active:scale-[0.99] transition-all disabled:opacity-50"
              >
                {submitting ? 'جاي نسوي الغرفة...' : 'افتح الغرفة وصر المضيف'}
              </button>
            </form>
          )}
        </div>

        {/* Left Column (RTL): Public Rooms Directory */}
        <div className="lg:col-span-7 rounded-2xl border border-white/10 bg-[#121116]/90 backdrop-blur-md p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-2xl font-bold text-[#FAF5EC]">
                الغرف العامة المتاحة
              </h2>
              <p className="text-xs text-[#9C958B] mt-0.5">
                اكتب اسمك الثنائي أولاً، وبعدها اختار أي غرفة مفتوحة حتى تنضم إلها.
              </p>
            </div>
            <button
              type="button"
              onClick={onRefreshRooms}
              aria-label="تحديث قائمة الغرف"
              className="min-h-[44px] min-w-[44px] rounded-xl border border-white/10 bg-[#0A090D] flex items-center justify-center text-[#C9A86A] hover:border-[#C9A86A]/50 transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>

          {publicRooms.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-white/10 rounded-xl space-y-2">
              <Shield className="w-8 h-8 text-[#C9A86A]/50 mx-auto" />
              <p className="text-sm text-[#CFC8BC]">ماكو غرف عامة مفتوحة هسة.</p>
              <p className="text-xs text-[#8D867D]">
                تكدر تسوي غرفة جديدة وتدز الرمز لأصدقائك.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/10">
              {publicRooms.map((room) => {
                const inLobby = room.phase === 'lobby';
                return (
                  <div
                    key={room.id}
                    className="py-3.5 flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <h3 className="text-base font-semibold text-[#F5EFE4] truncate">
                        {room.name}
                      </h3>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#A59E93]">
                        <span>المضيف: {room.hostName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">{room.playerCount} لاعبين</span>
                        <span aria-hidden="true">·</span>
                        <span className={inLobby ? 'text-[#C9A86A]' : 'text-[#B5AEA2]'}>
                          {inLobby ? 'بانتظار اللاعبين' : 'اللعبة شغالة'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num" dir="ltr">
                          {room.code}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={!inLobby || submitting}
                      onClick={() => handleJoinPublicRoom(room.code)}
                      className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        inLobby
                          ? 'bg-[#C9A86A] text-[#0B0A0D] hover:bg-[#D8B97E]'
                          : 'bg-white/5 text-[#756F67] cursor-not-allowed'
                      }`}
                    >
                      {inLobby ? 'دخول' : 'بدت'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Collapsible Roles & Rules Guide */}
      <section className="rounded-2xl border border-white/10 bg-[#121116]/85 overflow-hidden">
        <button
          type="button"
          onClick={() => setShowGuide((v) => !v)}
          className="w-full min-h-[52px] px-5 py-3.5 flex items-center justify-between text-right hover:bg-white/[0.02] transition-colors"
        >
          <span className="flex items-center gap-2.5 text-sm sm:text-base font-semibold text-[#EFE8DC]">
            <BookOpen className="w-4 h-4 text-[#C9A86A]" />
            <span>دليل الشخصيات وقوانين الكراكشة (10 شخصيات)</span>
          </span>
          {showGuide ? (
            <ChevronUp className="w-5 h-5 text-[#C9A86A]" />
          ) : (
            <ChevronDown className="w-5 h-5 text-[#C9A86A]" />
          )}
        </button>

        {showGuide && (
          <div className="p-5 pt-2 border-t border-white/10 space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs sm:text-sm text-[#CFC8BC]">
              <div className="p-3.5 rounded-xl bg-[#0B0A0E] border border-white/10 space-y-1">
                <p className="font-semibold text-[#C9A86A]">شروط البدء والفوز</p>
                <p>
                  الحد الأدنى 5 لاعبين بدون حد أقصى. المواطنين يفوزون إذا خلصوا كل المافيا،
                  والمافيا يفوزون إذا تساوى عددهم ويا المواطنين.
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-[#0B0A0E] border border-white/10 space-y-1">
                <p className="font-semibold text-[#C9A86A]">ترتيب حسم الليل</p>
                <p>
                  التسكيت أولاً، بعده إنقاذ الطبيب، ثم قتل المافيا، ثم رصاصة القناص، وأخيراً
                  المحقق. إذا انقتل الولد الصالح تنفذ قدرته فوراً.
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-[#0B0A0E] border border-white/10 space-y-1">
                <p className="font-semibold text-[#C9A86A]">قانون المافيا الوحيد</p>
                <p>
                  إذا مات شيخ المافيا، المافيا العاديين يصوتون على الضحية. وإذا بقى أي مافيا
                  لحاله، تصير عنده قدرتي القتل والتسكيت.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {[...CONFIGURABLE_ROLE_ORDER, 'citizen' as const].map((roleId) => {
                const meta = ROLES_META[roleId];
                return (
                  <div key={roleId} className="space-y-2">
                    <RoleCard roleId={roleId} compact />
                    <p className="text-xs text-[#BDB6AB] px-1 leading-relaxed">
                      {meta.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
