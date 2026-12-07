import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight, RefreshCw, Search, Trophy, User } from 'lucide-react';
import type {
  LeaderboardEntry,
  PlayerProfileData,
  RecentMatchEntry,
} from '../types/game';
import { deathReasonLabel, ROLES_META } from '../data/roles';
import { NoirAvatar } from './Avatars';
import { getSocket } from '../utils/socket';

interface LeaderboardAndProfileProps {
  initialPlayerName?: string | null;
  onBack: () => void;
}

function formatDateTime(ts: number): string {
  try {
    return new Intl.DateTimeFormat('ar-IQ', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

export const LeaderboardAndProfile: React.FC<LeaderboardAndProfileProps> = ({
  initialPlayerName = null,
  onBack,
}) => {
  const [selectedPlayerName, setSelectedPlayerName] = useState<string | null>(
    initialPlayerName
  );
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [recentMatches, setRecentMatches] = useState<RecentMatchEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<LeaderboardEntry[] | null>(null);
  const [loadingBoard, setLoadingBoard] = useState(true);

  const [profile, setProfile] = useState<PlayerProfileData | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);

  const fetchLeaderboard = useCallback(async () => {
    setLoadingBoard(true);
    try {
      const resp = await fetch('/api/leaderboard');
      const data = await resp.json();
      if (data?.ok) {
        setLeaderboard(data.leaderboard || []);
        setRecentMatches(data.recentMatches || []);
      }
    } catch {
      // Ignore transient network errors
    } finally {
      setLoadingBoard(false);
    }
  }, []);

  const fetchProfile = useCallback(async (name: string) => {
    setLoadingProfile(true);
    setProfileError(null);
    setProfile(null);
    try {
      const resp = await fetch(`/api/players/${encodeURIComponent(name)}`);
      const data = await resp.json();
      if (!resp.ok || !data?.ok) {
        setProfileError(data?.error || 'ما لكينا سجل لهذا اللاعب بعد.');
      } else {
        setProfile(data.profile);
      }
    } catch {
      setProfileError('تعذر تحميل ملف اللاعب.');
    } finally {
      setLoadingProfile(false);
    }
  }, []);

  useEffect(() => {
    fetchLeaderboard();
    const socket = getSocket();
    const onUpdated = () => {
      fetchLeaderboard();
      if (selectedPlayerName) {
        fetchProfile(selectedPlayerName);
      }
    };
    socket.on('leaderboard:updated', onUpdated);
    return () => {
      socket.off('leaderboard:updated', onUpdated);
    };
  }, [fetchLeaderboard, fetchProfile, selectedPlayerName]);

  useEffect(() => {
    if (selectedPlayerName) {
      fetchProfile(selectedPlayerName);
    } else {
      setProfile(null);
      setProfileError(null);
    }
  }, [selectedPlayerName, fetchProfile]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = searchQuery.trim();
    if (!clean) {
      setSearchResults(null);
      return;
    }
    try {
      const resp = await fetch(`/api/players/search?q=${encodeURIComponent(clean)}`);
      const data = await resp.json();
      if (data?.ok) {
        setSearchResults(data.results || []);
      }
    } catch {
      // Ignore
    }
  };

  const rowsToShow = searchResults !== null ? searchResults : leaderboard;

  if (selectedPlayerName) {
    return (
      <div className="w-full max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setSelectedPlayerName(null)}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-white/15 bg-[#121116] text-sm text-[#EFE8DC] hover:border-[#C9A86A]/50 flex items-center gap-2 transition-colors"
          >
            <ArrowRight className="w-4 h-4" />
            <span>رجوع للوحة المتصدرين</span>
          </button>

          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-white/15 text-xs sm:text-sm text-[#C2BAB0] hover:text-white transition-colors"
          >
            رجوع للعبة
          </button>
        </div>

        {loadingProfile ? (
          <div className="rounded-2xl border border-white/10 bg-[#121116]/90 p-10 text-center text-sm text-[#B7B0A4]">
            جاي نحمّل إحصائيات اللاعب...
          </div>
        ) : profileError ? (
          <div className="rounded-2xl border border-white/10 bg-[#121116]/90 p-8 text-center space-y-3">
            <User className="w-9 h-9 text-[#C9A86A]/60 mx-auto" />
            <h2 className="font-display text-2xl font-bold text-[#FAF5EC]">
              {selectedPlayerName}
            </h2>
            <p className="text-sm text-[#C2BAB0]">{profileError}</p>
            <p className="text-xs text-[#8D867D]">
              الإحصائيات تتسجل تلقائياً بعد انتهاء أول مباراة كاملة يشارك بيها اللاعب.
            </p>
          </div>
        ) : profile ? (
          <div className="space-y-6">
            {/* Profile Hero Card */}
            <div className="rounded-2xl border border-[#C9A86A]/35 bg-[#121116]/95 p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <NoirAvatar avatarId={profile.avatarId} name={profile.playerName} size="lg" />
                  <div>
                    <div className="flex items-center gap-2 text-xs text-[#A59E93]">
                      <span>ملف لاعب الكراكشة</span>
                      <span aria-hidden="true">·</span>
                      <span>آخر مباراة: {formatDateTime(profile.lastPlayedAt)}</span>
                    </div>
                    <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#FAF5EC]">
                      {profile.playerName}
                    </h1>
                  </div>
                </div>
                <div className="text-left">
                  <p className="text-xs text-[#9E978D]">نسبة الفوز</p>
                  <p className="font-mono-num text-3xl font-bold text-[#C9A86A]">
                    {profile.winRate}%
                  </p>
                </div>
              </div>

              {/* 4-column Summary KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-white/10">
                <div className="p-3.5 rounded-xl bg-[#0B0A0E] border border-white/10">
                  <p className="text-xs text-[#9E978D]">المباريات / الفوز</p>
                  <p className="font-mono-num text-xl font-bold text-[#FAF5EC] mt-0.5">
                    {profile.wins} / {profile.gamesPlayed}
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-[#0B0A0E] border border-white/10">
                  <p className="text-xs text-[#9E978D]">مرات النجاة</p>
                  <p className="font-mono-num text-xl font-bold text-[#FAF5EC] mt-0.5">
                    {profile.survivedGames}
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-[#0B0A0E] border border-[#C9A86A]/25">
                  <p className="text-xs text-[#C9A86A]">فوز كمواطن</p>
                  <p className="font-mono-num text-xl font-bold text-[#FAF5EC] mt-0.5">
                    {profile.townWins} / {profile.townGames}
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-[#180E12] border border-[#8B1E2B]/40">
                  <p className="text-xs text-[#E49CA5]">فوز كمافيا</p>
                  <p className="font-mono-num text-xl font-bold text-[#FAF5EC] mt-0.5">
                    {profile.mafiaWins} / {profile.mafiaGames}
                  </p>
                </div>
              </div>
            </div>

            {/* Roles Performance & Match History */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-5 rounded-2xl border border-white/10 bg-[#121116]/90 p-5 space-y-4">
                <h2 className="font-display text-xl font-bold text-[#FAF5EC]">
                  الأداء حسب الشخصية
                </h2>
                <div className="divide-y divide-white/10">
                  {profile.roleStats.map((rs) => {
                    const meta = ROLES_META[rs.role];
                    const isMafia = meta.faction === 'mafia';
                    const rate = rs.games > 0 ? Math.round((rs.wins / rs.games) * 100) : 0;
                    return (
                      <div key={rs.role} className="py-3 flex items-center justify-between gap-3">
                        <div>
                          <p
                            className={`text-sm font-semibold ${
                              isMafia ? 'text-[#E57380]' : 'text-[#E5C98B]'
                            }`}
                          >
                            {meta.name}
                          </p>
                          <p className="text-xs text-[#9E978D] font-mono-num">
                            {rs.games} لعب · نجاة {rs.survived}
                          </p>
                        </div>
                        <div className="text-left font-mono-num">
                          <p className="text-sm font-bold text-[#FAF5EC]">{rs.wins} فوز</p>
                          <p className="text-xs text-[#9E978D]">{rate}%</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="lg:col-span-7 rounded-2xl border border-white/10 bg-[#121116]/90 p-5 space-y-4">
                <h2 className="font-display text-xl font-bold text-[#FAF5EC]">
                  سجل المباريات الأخيرة
                </h2>
                <div className="divide-y divide-white/10">
                  {profile.recentMatches.map((m) => {
                    const meta = ROLES_META[m.role];
                    return (
                      <div
                        key={m.matchId}
                        className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-xs font-bold ${
                                m.won ? 'text-[#84D69D]' : 'text-[#E57380]'
                              }`}
                            >
                              {m.won ? 'فوز' : 'خسارة'}
                            </span>
                            <span aria-hidden="true" className="text-white/30">
                              ·
                            </span>
                            <span className="text-sm font-semibold text-[#FAF5EC]">
                              {meta.name}
                            </span>
                            <span aria-hidden="true" className="text-white/30">
                              ·
                            </span>
                            <span className="text-xs text-[#B7B0A4]">{m.roomName}</span>
                          </div>
                          <p className="text-xs text-[#9E978D]">
                            {m.survived ? 'بقى حي للنهاية' : deathReasonLabel(m.deathReason)}{' '}
                            · <span className="font-mono-num">{m.rounds} جولات</span> ·{' '}
                            {formatDateTime(m.finishedAt)}
                          </p>
                        </div>
                        <span className="text-xs text-[#C9A86A] shrink-0">
                          {m.winner === 'town' ? 'انتصار المواطنين' : 'انتصار المافيا'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs text-[#C9A86A] font-medium">سجل الكراكشة الدائم</p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#FAF5EC] flex items-center gap-2.5">
            <Trophy className="w-7 h-7 text-[#C9A86A]" />
            <span>لوحة المتصدرين</span>
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={fetchLeaderboard}
            aria-label="تحديث المتصدرين"
            className="min-h-[44px] min-w-[44px] rounded-xl border border-white/15 bg-[#121116] flex items-center justify-center text-[#C9A86A] hover:border-[#C9A86A]/50"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-white/15 bg-[#121116] text-sm text-[#EFE8DC] hover:border-[#C9A86A]/50 flex items-center gap-2"
          >
            <ArrowRight className="w-4 h-4" />
            <span>رجوع للعبة</span>
          </button>
        </div>
      </div>

      {/* Player Search Bar */}
      <form
        onSubmit={handleSearch}
        className="rounded-2xl border border-white/10 bg-[#121116]/90 p-3.5 flex flex-col sm:flex-row gap-2.5"
      >
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#9E978D] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (!e.target.value.trim()) setSearchResults(null);
            }}
            placeholder="ابحث عن اسم لاعب حتى تشوف ملفه الشخصي..."
            className="w-full min-h-[44px] pr-10 pl-4 py-2 rounded-xl bg-[#0A090D] border border-white/15 text-sm text-[#FAF5EC] placeholder:text-[#6B655D] focus:outline-none focus:border-[#C9A86A]"
          />
        </div>
        <button
          type="submit"
          className="min-h-[44px] px-5 py-2 rounded-xl bg-[#C9A86A] text-[#0B0A0D] font-bold text-sm hover:bg-[#D8B97E] transition-colors whitespace-nowrap"
        >
          بحث
        </button>
        {searchResults !== null && (
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setSearchResults(null);
            }}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-white/15 text-xs text-[#C2BAB0] hover:text-white"
          >
            عرض الكل
          </button>
        )}
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Leaderboard Table */}
        <div className="lg:col-span-8 rounded-2xl border border-white/10 bg-[#121116]/90 p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-xl font-bold text-[#FAF5EC]">
              {searchResults !== null ? 'نتائج البحث' : 'أفضل اللاعبين'}
            </h2>
            <span className="text-xs text-[#9E978D]">
              اضغط على أي اسم لفتح ملفه الشخصي
            </span>
          </div>

          {loadingBoard ? (
            <div className="py-12 text-center text-sm text-[#9E978D]">
              جاي نحمّل السجلات...
            </div>
          ) : rowsToShow.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-white/10 rounded-xl space-y-2">
              <Trophy className="w-8 h-8 text-[#C9A86A]/45 mx-auto" />
              <p className="text-sm text-[#CFC8BC]">
                {searchResults !== null
                  ? 'ماكو لاعب بهذا الاسم مسجل بقاعدة البيانات.'
                  : 'ماكو مباريات مكتملة مسجلة بعد. العبوا أول جولة حتى تبدأ القائمة!'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-sm">
                <thead>
                  <tr className="text-xs text-[#9E978D] border-b border-white/10">
                    <th className="py-2.5 pl-2">#</th>
                    <th className="py-2.5 pl-3">اللاعب</th>
                    <th className="py-2.5 pl-3">الفوز</th>
                    <th className="py-2.5 pl-3">المباريات</th>
                    <th className="py-2.5 pl-3">النسبة</th>
                    <th className="py-2.5 hidden sm:table-cell">مافيا / مواطنين</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {rowsToShow.map((row, idx) => (
                    <tr
                      key={row.playerName}
                      className="hover:bg-white/[0.03] transition-colors"
                    >
                      <td className="py-3 pl-2 font-mono-num font-bold text-[#C9A86A]">
                        {idx + 1}
                      </td>
                      <td className="py-3 pl-3">
                        <button
                          type="button"
                          onClick={() => setSelectedPlayerName(row.playerName)}
                          className="flex items-center gap-2.5 text-right hover:text-[#C9A86A] transition-colors min-h-[40px]"
                        >
                          <NoirAvatar
                            avatarId={row.avatarId}
                            name={row.playerName}
                            size="sm"
                          />
                          <span className="font-semibold text-[#FAF5EC] hover:text-[#C9A86A]">
                            {row.playerName}
                          </span>
                        </button>
                      </td>
                      <td className="py-3 pl-3 font-mono-num font-bold text-[#FAF5EC]">
                        {row.wins}
                      </td>
                      <td className="py-3 pl-3 font-mono-num text-[#C2BAB0]">
                        {row.gamesPlayed}
                      </td>
                      <td className="py-3 pl-3 font-mono-num text-[#C9A86A]">
                        {row.winRate}%
                      </td>
                      <td className="py-3 hidden sm:table-cell font-mono-num text-xs text-[#A59E93]">
                        {row.mafiaWins} / {row.townWins}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Recent Matches Feed */}
        <aside className="lg:col-span-4 rounded-2xl border border-white/10 bg-[#121116]/90 p-4 sm:p-5 space-y-4">
          <h2 className="font-display text-xl font-bold text-[#FAF5EC]">
            آخر المباريات
          </h2>
          {recentMatches.length === 0 ? (
            <p className="text-xs text-[#9E978D] py-6 text-center">
              تظهر هنا نتائج آخر المباريات المكتملة.
            </p>
          ) : (
            <div className="divide-y divide-white/10">
              {recentMatches.map((m) => (
                <div key={m.id} className="py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-[#F5EFE4] truncate">
                      {m.roomName}
                    </p>
                    <span
                      className={`text-xs font-bold shrink-0 ${
                        m.winner === 'town' ? 'text-[#E5C98B]' : 'text-[#E57380]'
                      }`}
                    >
                      {m.winner === 'town' ? 'المواطنين' : 'المافيا'}
                    </span>
                  </div>
                  <p className="text-xs text-[#9E978D] font-mono-num">
                    {m.playerCount} لاعبين · {m.rounds} جولات · {formatDateTime(m.finishedAt)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
