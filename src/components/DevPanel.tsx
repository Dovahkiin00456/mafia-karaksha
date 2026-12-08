import React, { useEffect, useState } from 'react';
import { KeyRound, LogOut, ShieldAlert, Trash2, UserX, X, StopCircle, Save } from 'lucide-react';
import type { DevRoomSnapshot, RoomSettings } from '../types/game';
import { ROLES_META } from '../data/roles';
import { getSocket } from '../utils/socket';

interface DevPanelProps {
  open: boolean;
  onClose: () => void;
}

export const DevPanel: React.FC<DevPanelProps> = ({ open, onClose }) => {
  const [pin, setPin] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Ephemeral token kept strictly in React memory (never persisted to browser storage)
  const [devToken, setDevToken] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);

  const [rooms, setRooms] = useState<DevRoomSnapshot[]>([]);
  const [botCounts, setBotCounts] = useState<Record<string, number>>({});
  const [draftSettings, setDraftSettings] = useState<Record<string, RoomSettings>>({});
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!expiresAt) {
      setSecondsLeft(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
      setSecondsLeft(rem);
      if (rem === 0) {
        setDevToken(null);
        setExpiresAt(null);
        setRooms([]);
        setAuthError('انتهت مدة جلسة المطوّر المؤقتة.');
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [expiresAt]);

  useEffect(() => {
    const socket = getSocket();
    if (!open || !devToken) {
      socket.emit('dev:unsubscribe');
      return;
    }

    const handleDevRooms = (snapshot: DevRoomSnapshot[]) => {
      setRooms(snapshot);
      setDraftSettings((prev) => {
        const next = { ...prev };
        for (const r of snapshot) {
          if (!next[r.id]) {
            next[r.id] = JSON.parse(JSON.stringify(r.settings));
          }
        }
        return next;
      });
    };

    socket.on('dev:rooms', handleDevRooms);
    socket.emit('dev:subscribe', devToken, (res: { ok: boolean; error?: string }) => {
      if (!res?.ok) {
        setDevToken(null);
        setExpiresAt(null);
        setAuthError(res?.error || 'انتهت صلاحية الجلسة.');
      }
    });

    return () => {
      socket.off('dev:rooms', handleDevRooms);
      socket.emit('dev:unsubscribe');
    };
  }, [open, devToken]);

  if (!open) return null;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setLoading(true);
    try {
      const resp = await fetch('/api/dev/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        setAuthError(data.error || 'فشل التحقق.');
      } else {
        setDevToken(data.token);
        setExpiresAt(data.expiresAt);
        setPin('');
        setFeedback(null);
      }
    } catch {
      setAuthError('تعذر الاتصال بالخادم.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    if (devToken) {
      await fetch('/api/dev/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${devToken}` },
      }).catch(() => {});
    }
    setDevToken(null);
    setExpiresAt(null);
    setRooms([]);
    onClose();
  };

  const callDevApi = async (url: string, body?: unknown, successMsg?: string) => {
    if (!devToken) return;
    setFeedback(null);
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${devToken}`,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await resp.json();
      if (resp.status === 401) {
        setDevToken(null);
        setExpiresAt(null);
        setAuthError(data.error || 'انتهت الجلسة.');
        return;
      }
      if (!resp.ok || !data.ok) {
        setFeedback(data.error || 'ما تم الإجراء.');
      } else if (successMsg) {
        setFeedback(successMsg);
      }
    } catch {
      setFeedback('صار خطأ بالاتصال.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-4xl rounded-2xl border border-[#C9A86A]/40 bg-[#100F14] text-[#F5EFE4] shadow-2xl overflow-hidden my-auto">
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3 bg-[#151319]">
          <div className="flex items-center gap-2.5">
            <KeyRound className="w-5 h-5 text-[#C9A86A]" />
            <h2 className="font-display text-xl font-bold">لوحة المطوّر</h2>
            {devToken && (
              <span className="text-xs font-mono-num text-[#C9A86A]">
                · الجلسة تنتهي خلال {Math.floor(secondsLeft / 60)}:
                {String(secondsLeft % 60).padStart(2, '0')}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {devToken && (
              <button
                type="button"
                onClick={handleLogout}
                className="min-h-[40px] px-3 py-1.5 rounded-lg border border-white/15 text-xs text-[#E57380] hover:bg-white/5 flex items-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>تسجيل خروج</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="min-h-[40px] min-w-[40px] rounded-lg border border-white/15 flex items-center justify-center text-[#CFC8BC] hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {!devToken ? (
          <form onSubmit={handleLogin} className="p-6 max-w-sm mx-auto space-y-4">
            <div className="text-center space-y-1">
              <ShieldAlert className="w-8 h-8 text-[#C9A86A] mx-auto" />
              <p className="text-sm text-[#D4CDC2]">
                أدخل رمز الدخول السري (التحقق يتم على الخادم فقط).
              </p>
            </div>

            {authError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-[#2A0E14] border border-[#B83242]/60 text-xs text-[#F7C5CB] text-center"
              >
                {authError}
              </div>
            )}

            <input
              type="password"
              inputMode="numeric"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="رمز الدخول"
              dir="ltr"
              className="w-full min-h-[46px] px-4 py-2 rounded-xl bg-[#09080B] border border-white/15 text-center font-mono-num tracking-widest text-lg focus:outline-none focus:border-[#C9A86A]"
              autoFocus
            />

            <button
              type="submit"
              disabled={loading || !pin.trim()}
              className="w-full min-h-[46px] rounded-xl bg-[#C9A86A] text-[#0B0A0D] font-bold text-sm hover:bg-[#D8B97E] disabled:opacity-40"
            >
              {loading ? 'جاي نتحقق...' : 'دخول للوحة'}
            </button>
          </form>
        ) : (
          <div className="p-5 space-y-5 max-h-[75vh] overflow-y-auto">
            {feedback && (
              <div className="p-3 rounded-xl bg-[#1A1610] border border-[#C9A86A]/40 text-xs text-[#F2DFBC]">
                {feedback}
              </div>
            )}

            {rooms.length === 0 ? (
              <div className="py-12 text-center text-sm text-[#9E978D]">
                ماكو غرف نشطة حالياً على الخادم.
              </div>
            ) : (
              rooms.map((room) => {
                const draft = draftSettings[room.id] || room.settings;
                return (
                  <div
                    key={room.id}
                    className="rounded-xl border border-white/15 bg-[#0B0A0E] p-4 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
                      <div>
                        <h3 className="font-display text-lg font-bold text-[#FAF5EC]">
                          {room.name}
                        </h3>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#A59E93]">
                          <span dir="ltr" className="font-mono-num text-[#C9A86A]">
                            {room.code}
                          </span>
                          <span>·</span>
                          <span>{room.isPublic ? 'عامة' : 'خاصة'}</span>
                          <span>·</span>
                          <span>المرحلة: {room.phase}</span>
                          <span>·</span>
                          <span className="font-mono-num">الجولة {room.round}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {room.phase !== 'lobby' && room.phase !== 'game_over' && (
                          <button
                            type="button"
                            onClick={() =>
                              callDevApi(
                                `/api/dev/rooms/${room.id}/end`,
                                undefined,
                                `تم إنهاء اللعبة في غرفة ${room.code}`
                              )
                            }
                            className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#2C1B12] border border-[#C9A86A]/45 text-xs text-[#F2DFBC] flex items-center gap-1.5 hover:bg-[#3A2418]"
                          >
                            <StopCircle className="w-3.5 h-3.5" />
                            <span>إنهاء اللعبة</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            callDevApi(
                              `/api/dev/rooms/${room.id}/close`,
                              undefined,
                              `تم إغلاق غرفة ${room.code}`
                            )
                          }
                          className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#2D1016] border border-[#B83242]/50 text-xs text-[#F7C5CB] flex items-center gap-1.5 hover:bg-[#411720]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>إغلاق الغرفة</span>
                        </button>
                      </div>
                    </div>

                    {/* Bots (lobby only) */}
                    {room.phase === 'lobby' && (
                      <div className="flex flex-wrap items-center gap-2 text-xs p-3 rounded-lg border border-white/10 bg-[#101015]">
                        <span className="text-[#BDB6AB]">بوتات:</span>
                        <input
                          type="number"
                          min={1}
                          max={30}
                          value={botCounts[room.id] ?? 8}
                          onChange={(e) =>
                            setBotCounts((prev) => ({
                              ...prev,
                              [room.id]: Number(e.target.value),
                            }))
                          }
                          className="w-20 min-h-[38px] px-2.5 rounded-lg bg-[#141318] border border-white/15 font-mono-num"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            callDevApi(
                              `/api/dev/rooms/${room.id}/bots`,
                              { fillTo: botCounts[room.id] ?? 8 },
                              'تم إكمال العدد بالبوتات'
                            )
                          }
                          className="min-h-[38px] px-3 rounded-lg bg-[#C9A86A] text-[#0B0A0D] font-bold hover:bg-[#D8B97E]"
                        >
                          كمّل العدد إلى {botCounts[room.id] ?? 8} لاعب
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            callDevApi(
                              `/api/dev/rooms/${room.id}/bots`,
                              { count: botCounts[room.id] ?? 8 },
                              'تمت إضافة البوتات'
                            )
                          }
                          className="min-h-[38px] px-3 rounded-lg border border-white/15 bg-[#141318] text-[#DED7CA]"
                        >
                          أضف {botCounts[room.id] ?? 8} بوت
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            callDevApi(
                              `/api/dev/rooms/${room.id}/bots/remove`,
                              undefined,
                              'تم حذف البوتات'
                            )
                          }
                          className="min-h-[38px] px-3 rounded-lg bg-[#2A0E14] text-[#F4B4BC] hover:bg-[#3E161E]"
                        >
                          احذف كل البوتات
                        </button>
                      </div>
                    )}

                    {/* Players & Secret Roles Table */}
                    <div className="overflow-x-auto">
                      <table className="w-full text-right text-xs">
                        <thead>
                          <tr className="text-[#9E978D] border-b border-white/10">
                            <th className="py-2 pl-3">اللاعب</th>
                            <th className="py-2 pl-3">الشخصية الحقيقية</th>
                            <th className="py-2 pl-3">الحالة</th>
                            <th className="py-2 pl-3">
                              {room.phase === 'lobby' ? 'تعيين شخصية' : 'تعيين للجولة الجاية'}
                            </th>
                            <th className="py-2">إجراء</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5">
                          {room.players.map((p) => (
                            <tr key={p.id}>
                              <td className="py-2 pl-3 font-medium text-[#FAF5EC]">
                                {p.name}
                                {p.isHost ? ' (مضيف)' : ''}
                                {p.isBot ? ' 🤖' : ''}
                              </td>
                              <td className="py-2 pl-3 font-semibold text-[#C9A86A]">
                                {p.role ? ROLES_META[p.role].name : 'لم توزع بعد'}
                              </td>
                              <td className="py-2 pl-3 text-[#BDB6AB]">
                                {p.isSpectator ? 'مشرف' : p.alive ? 'حي' : 'ميت'} ·{' '}
                                {p.connected ? 'متصل' : 'منقطع'}
                                {p.isSilenced ? ' · مسكّت' : ''}
                              </td>
                              <td className="py-2 pl-3">
                                {p.isHost && room.settings.hostPlays === false ? (
                                  <span className="text-[#9E978D]">مشرف بس</span>
                                ) : (
                                  <select
                                    value={room.devAssignments?.[p.id] ?? ''}
                                    onChange={(e) =>
                                      callDevApi(
                                        `/api/dev/rooms/${room.id}/assign-role`,
                                        { playerId: p.id, role: e.target.value || null },
                                        e.target.value
                                          ? room.phase === 'lobby'
                                            ? `${p.name} راح ياخذ ${
                                                ROLES_META[e.target.value as keyof typeof ROLES_META].name
                                              } لما تبدي اللعبة`
                                            : `${p.name} راح ياخذ ${
                                                ROLES_META[e.target.value as keyof typeof ROLES_META].name
                                              } بالجولة الجاية (الحالية ما تتأثر)`
                                          : `انلغى تعيين ${p.name}`
                                      )
                                    }
                                    className="min-h-[32px] px-1.5 rounded-md bg-[#141318] border border-white/15 text-[11px] text-[#F5EFE4]"
                                  >
                                    <option value="">تلقائي</option>
                                    {(Object.keys(ROLES_META) as Array<keyof typeof ROLES_META>).map(
                                      (rid) => (
                                        <option key={rid} value={rid}>
                                          {ROLES_META[rid].name}
                                        </option>
                                      )
                                    )}
                                  </select>
                                )}
                              </td>
                              <td className="py-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    callDevApi(
                                      `/api/dev/rooms/${room.id}/kick`,
                                      { playerId: p.id },
                                      `تم طرد ${p.name}`
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-md bg-[#2A0E14] text-[#F4B4BC] hover:bg-[#3E161E] inline-flex items-center gap-1"
                                >
                                  <UserX className="w-3 h-3" />
                                  <span>طرد</span>
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Live Timers & Reveal Editor */}
                    <div className="pt-3 border-t border-white/10 grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end text-xs">
                      <label className="space-y-1">
                        <span className="text-[#9E978D] block">مؤقت الليل (ث)</span>
                        <input
                          type="number"
                          min={10}
                          max={120}
                          value={draft.timers.nightActionTime}
                          onChange={(e) =>
                            setDraftSettings((prev) => ({
                              ...prev,
                              [room.id]: {
                                ...draft,
                                timers: {
                                  ...draft.timers,
                                  nightActionTime: Number(e.target.value),
                                },
                              },
                            }))
                          }
                          className="w-full min-h-[38px] px-2.5 rounded-lg bg-[#141318] border border-white/15 font-mono-num"
                        />
                      </label>

                      <label className="space-y-1">
                        <span className="text-[#9E978D] block">وقت كل شخص بالنقاش (ث)</span>
                        <input
                          type="number"
                          min={10}
                          max={180}
                          value={draft.timers.discussionTime}
                          onChange={(e) =>
                            setDraftSettings((prev) => ({
                              ...prev,
                              [room.id]: {
                                ...draft,
                                timers: {
                                  ...draft.timers,
                                  discussionTime: Number(e.target.value),
                                },
                              },
                            }))
                          }
                          className="w-full min-h-[38px] px-2.5 rounded-lg bg-[#141318] border border-white/15 font-mono-num"
                        />
                      </label>

                      <label className="space-y-1">
                        <span className="text-[#9E978D] block">وقت التبرير (ث)</span>
                        <input
                          type="number"
                          min={10}
                          max={120}
                          value={draft.timers.defenseTime}
                          onChange={(e) =>
                            setDraftSettings((prev) => ({
                              ...prev,
                              [room.id]: {
                                ...draft,
                                timers: {
                                  ...draft.timers,
                                  defenseTime: Number(e.target.value),
                                },
                              },
                            }))
                          }
                          className="w-full min-h-[38px] px-2.5 rounded-lg bg-[#141318] border border-white/15 font-mono-num"
                        />
                      </label>

                      <label className="space-y-1">
                        <span className="text-[#9E978D] block">مؤقت التصويت (ث)</span>
                        <input
                          type="number"
                          min={15}
                          max={120}
                          value={draft.timers.votingTime}
                          onChange={(e) =>
                            setDraftSettings((prev) => ({
                              ...prev,
                              [room.id]: {
                                ...draft,
                                timers: {
                                  ...draft.timers,
                                  votingTime: Number(e.target.value),
                                },
                              },
                            }))
                          }
                          className="w-full min-h-[38px] px-2.5 rounded-lg bg-[#141318] border border-white/15 font-mono-num"
                        />
                      </label>

                      <button
                        type="button"
                        onClick={() =>
                          setDraftSettings((prev) => ({
                            ...prev,
                            [room.id]: {
                              ...draft,
                              revealRoleOnDeath: !draft.revealRoleOnDeath,
                            },
                          }))
                        }
                        className="min-h-[38px] px-3 rounded-lg border border-white/15 bg-[#141318] text-[#DED7CA]"
                      >
                        كشف الميت: {draft.revealRoleOnDeath ? 'نعم' : 'لا'}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setDraftSettings((prev) => ({
                            ...prev,
                            [room.id]: {
                              ...draft,
                              publicVoting: !draft.publicVoting,
                            },
                          }))
                        }
                        className="min-h-[38px] px-3 rounded-lg border border-white/15 bg-[#141318] text-[#DED7CA]"
                      >
                        التصويت: {draft.publicVoting ? 'علني' : 'مخفي'}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          callDevApi(
                            `/api/dev/rooms/${room.id}/settings`,
                            { settings: draft },
                            `تم حفظ إعدادات غرفة ${room.code}`
                          )
                        }
                        className="min-h-[38px] px-3 rounded-lg bg-[#C9A86A] text-[#0B0A0D] font-bold flex items-center justify-center gap-1.5 hover:bg-[#D8B97E]"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>حفظ</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </div>
  );
};
