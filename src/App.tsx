import { useCallback, useEffect, useState } from 'react';
import type {
  ClientRoomState,
  PublicRoomListing,
  RoomSettings,
  SeatTicket,
} from './types/game';
import { getSocket } from './utils/socket';
import { Atmosphere } from './components/Atmosphere';
import { LobbyHome } from './components/LobbyHome';
import { WaitingRoom } from './components/WaitingRoom';
import { GameView } from './components/GameView';
import { DevPanel } from './components/DevPanel';
import { LeaderboardAndProfile } from './components/LeaderboardAndProfile';

const SEAT_TICKET_KEY = 'karaksha_seat_ticket_v1';

function readSeatTicket(): SeatTicket | null {
  try {
    const raw = window.localStorage.getItem(SEAT_TICKET_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SeatTicket;
    if (parsed?.roomId && parsed?.playerId && parsed?.reconnectToken) {
      return parsed;
    }
  } catch {
    // Ignore malformed storage
  }
  return null;
}

function saveSeatTicket(ticket: SeatTicket | null): void {
  try {
    if (!ticket) {
      window.localStorage.removeItem(SEAT_TICKET_KEY);
    } else {
      window.localStorage.setItem(SEAT_TICKET_KEY, JSON.stringify(ticket));
    }
  } catch {
    // Ignore storage quota issues
  }
}

export default function App() {
  const [publicRooms, setPublicRooms] = useState<PublicRoomListing[]>([]);
  const [roomState, setRoomState] = useState<ClientRoomState | null>(null);
  const [savedTicket, setSavedTicket] = useState<SeatTicket | null>(() => readSeatTicket());
  const [notice, setNotice] = useState<string | null>(null);
  const [devPanelOpen, setDevPanelOpen] = useState(false);
  const [statsView, setStatsView] = useState<{ open: boolean; playerName: string | null }>({
    open: false,
    playerName: null,
  });

  useEffect(() => {
    const socket = getSocket();

    const onConnect = () => {
      socket.emit('rooms:get', (list: PublicRoomListing[]) => {
        if (Array.isArray(list)) setPublicRooms(list);
      });
      // Auto-rejoin active game seat if player dropped and reconnected
      const ticket = readSeatTicket();
      if (ticket) {
        socket.emit('room:reconnect', ticket, (res: { ok: boolean }) => {
          if (!res?.ok) {
            saveSeatTicket(null);
            setSavedTicket(null);
          }
        });
      }
    };

    const onRoomsList = (list: PublicRoomListing[]) => {
      if (Array.isArray(list)) setPublicRooms(list);
    };

    const onRoomState = (state: ClientRoomState) => {
      setRoomState(state);
    };

    const onRoomClosed = (payload: { reason?: string }) => {
      setRoomState(null);
      saveSeatTicket(null);
      setSavedTicket(null);
      setNotice(payload?.reason || 'انغلقت الغرفة.');
    };

    const onRoomKicked = (payload: { reason?: string }) => {
      setRoomState(null);
      saveSeatTicket(null);
      setSavedTicket(null);
      setNotice(payload?.reason || 'انطردت من الغرفة.');
    };

    socket.on('connect', onConnect);
    socket.on('rooms:list', onRoomsList);
    socket.on('room:state', onRoomState);
    socket.on('room:closed', onRoomClosed);
    socket.on('room:kicked', onRoomKicked);

    if (socket.connected) {
      onConnect();
    }

    return () => {
      socket.off('connect', onConnect);
      socket.off('rooms:list', onRoomsList);
      socket.off('room:state', onRoomState);
      socket.off('room:closed', onRoomClosed);
      socket.off('room:kicked', onRoomKicked);
    };
  }, []);

  const emitAck = useCallback(
    <T extends { ok: boolean; error?: string }>(event: string, payload?: unknown) => {
      return new Promise<T>((resolve) => {
        const socket = getSocket();
        if (payload !== undefined) {
          socket.emit(event, payload, (res: T) => resolve(res));
        } else {
          socket.emit(event, (res: T) => resolve(res));
        }
      });
    },
    []
  );

  const handleCreateRoom = async (payload: {
    playerName: string;
    roomName: string;
    isPublic: boolean;
  }): Promise<string | null> => {
    setNotice(null);
    const res = await emitAck<{
      ok: boolean;
      error?: string;
      roomId?: string;
      playerId?: string;
      reconnectToken?: string;
    }>('room:create', payload);

    if (!res.ok || !res.roomId || !res.playerId || !res.reconnectToken) {
      return res.error || 'تعذر فتح الغرفة.';
    }
    const ticket: SeatTicket = {
      roomId: res.roomId,
      playerId: res.playerId,
      reconnectToken: res.reconnectToken,
      playerName: payload.playerName.trim().replace(/\s+/g, ' '),
    };
    saveSeatTicket(ticket);
    setSavedTicket(ticket);
    return null;
  };

  const handleJoinRoom = async (payload: {
    playerName: string;
    code: string;
  }): Promise<string | null> => {
    setNotice(null);
    const res = await emitAck<{
      ok: boolean;
      error?: string;
      roomId?: string;
      playerId?: string;
      reconnectToken?: string;
    }>('room:join', payload);

    if (!res.ok || !res.roomId || !res.playerId || !res.reconnectToken) {
      return res.error || 'تعذر الدخول للغرفة.';
    }
    const ticket: SeatTicket = {
      roomId: res.roomId,
      playerId: res.playerId,
      reconnectToken: res.reconnectToken,
      playerName: payload.playerName.trim().replace(/\s+/g, ' '),
    };
    saveSeatTicket(ticket);
    setSavedTicket(ticket);
    return null;
  };

  const handleReconnectSaved = async () => {
    if (!savedTicket) return;
    const res = await emitAck<{ ok: boolean; error?: string }>(
      'room:reconnect',
      savedTicket
    );
    if (!res.ok) {
      setNotice(res.error || 'انتهت صلاحية المقعد.');
      saveSeatTicket(null);
      setSavedTicket(null);
    }
  };

  const handleClearSavedTicket = () => {
    saveSeatTicket(null);
    setSavedTicket(null);
  };

  const handleLeaveRoom = () => {
    const socket = getSocket();
    socket.emit('room:leave');
    setRoomState(null);
    saveSeatTicket(null);
    setSavedTicket(null);
  };

  const handleRefreshRooms = () => {
    const socket = getSocket();
    socket.emit('rooms:get', (list: PublicRoomListing[]) => {
      if (Array.isArray(list)) setPublicRooms(list);
    });
  };

  const currentPhase = roomState ? roomState.phase : 'home';

  return (
    <div dir="rtl" className="min-h-screen flex flex-col relative text-[#F1EDE4]">
      <Atmosphere phase={currentPhase} round={roomState?.round || 0} />

      <main className="flex-1 relative z-10 flex flex-col">
        {notice && (
          <div className="max-w-3xl mx-auto w-full px-4 pt-4">
            <div className="rounded-xl border border-[#C9A86A]/45 bg-[#1B1713]/95 px-4 py-3 text-sm text-[#F4E1BF] flex items-center justify-between gap-3">
              <span>{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-xs text-[#C9A86A] hover:underline shrink-0"
              >
                إغلاق
              </button>
            </div>
          </div>
        )}

        {statsView.open ? (
          <LeaderboardAndProfile
            initialPlayerName={statsView.playerName}
            onBack={() => setStatsView({ open: false, playerName: null })}
          />
        ) : !roomState ? (
          <LobbyHome
            publicRooms={publicRooms}
            savedTicket={savedTicket}
            onReconnectSaved={handleReconnectSaved}
            onClearSavedTicket={handleClearSavedTicket}
            onCreateRoom={handleCreateRoom}
            onJoinRoom={handleJoinRoom}
            onRefreshRooms={handleRefreshRooms}
            onOpenLeaderboard={() => setStatsView({ open: true, playerName: null })}
            onOpenProfile={(name) => setStatsView({ open: true, playerName: name })}
          />
        ) : roomState.phase === 'lobby' ? (
          <WaitingRoom
            room={roomState}
            onUpdateSettings={async (settings: Partial<RoomSettings>) => {
              const res = await emitAck<{ ok: boolean; error?: string }>(
                'room:updateSettings',
                settings
              );
              return res.ok ? null : res.error || 'تعذر تحديث الإعدادات.';
            }}
            onAssignRole={async (payload) => {
              const res = await emitAck<{ ok: boolean; error?: string }>(
                'room:assignRole',
                payload
              );
              return res.ok ? null : res.error || 'تعذر تحديد الشخصية.';
            }}
            onStartGame={async () => {
              const res = await emitAck<{ ok: boolean; error?: string }>('room:start');
              return res.ok ? null : res.error || 'تعذر بدء اللعبة.';
            }}
            onLeaveRoom={handleLeaveRoom}
            onOpenLeaderboard={() => setStatsView({ open: true, playerName: null })}
            onOpenProfile={(name) => setStatsView({ open: true, playerName: name })}
          />
        ) : (
          <GameView
            room={roomState}
            onNightAction={async (payload) => {
              const res = await emitAck<{ ok: boolean; error?: string }>(
                'night:action',
                payload
              );
              return res.ok ? null : res.error || 'تعذر تنفيذ الإجراء.';
            }}
            onSendChat={async (text) => {
              const res = await emitAck<{ ok: boolean; error?: string }>('day:chat', text);
              return res.ok ? null : res.error || 'تعذر إرسال الرسالة.';
            }}
            onFinishTurn={async () => {
              const res = await emitAck<{ ok: boolean; error?: string }>('day:finishTurn');
              return res.ok ? null : res.error || 'تعذر إنهاء الدور.';
            }}
            onRevealMayor={async () => {
              const res = await emitAck<{ ok: boolean; error?: string }>(
                'day:revealMayor'
              );
              return res.ok ? null : res.error || 'تعذر كشف العمدة.';
            }}
            onSubmitVote={async (targetId) => {
              const res = await emitAck<{ ok: boolean; error?: string }>(
                'day:vote',
                targetId
              );
              return res.ok ? null : res.error || 'تعذر تسجيل الصوت.';
            }}
            onRestartLobby={async () => {
              const res = await emitAck<{ ok: boolean; error?: string }>(
                'room:restartLobby'
              );
              return res.ok ? null : res.error || 'تعذر الرجوع لصالة الانتظار.';
            }}
            onLeaveRoom={handleLeaveRoom}
            onOpenLeaderboard={() => setStatsView({ open: true, playerName: null })}
            onOpenProfile={(name) => setStatsView({ open: true, playerName: name })}
          />
        )}
      </main>

      <footer className="relative z-10 py-4 px-5 text-xs text-[#7D766D]">
        <span>مافيا الكراكشة</span>
      </footer>

      {/* Developer Panel button: visible, fixed in the bottom-left corner */}
      <button
        type="button"
        onClick={() => setDevPanelOpen(true)}
        aria-label="لوحة المطوّر"
        title="لوحة المطوّر"
        style={{
          left: 'calc(env(safe-area-inset-left, 0px) + 12px)',
          bottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)',
        }}
        className="fixed z-30 h-11 px-4 rounded-full flex items-center gap-2 text-sm font-semibold bg-[#C9A86A] text-[#08080B] shadow-lg shadow-black/50 active:scale-95 transition-transform"
      >
        <span aria-hidden="true">◆</span>
        <span>المطوّر</span>
      </button>

      <DevPanel open={devPanelOpen} onClose={() => setDevPanelOpen(false)} />
    </div>
  );
}
