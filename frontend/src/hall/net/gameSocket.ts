/**
 * 小游戏 WebSocket 客户端：加入房间、10Hz 位置上报、断线重连。
 */
import type { GameItem } from '../game/colors';

export type ArenaGameKind = 'graffiti' | 'lts';
export type GamePhase = 'waiting' | 'countdown' | 'playing' | 'results';

export interface RoomPlayer {
  user_id: number;
  nickname: string;
  color: string;
  connected: boolean;
}

export interface RoomInfo {
  id: string;
  game: ArenaGameKind;
  host_id: number;
  host_nickname: string;
  max_players: number;
  duration: number;
  layers: number;
  phase: GamePhase;
  players: RoomPlayer[];
}

export interface RosterPlayer {
  userId: number;
  nickname: string;
  colorIndex: number;
  color: string;
  connected: boolean;
}

export interface ArenaTile {
  id: number;
  x: number;
  y: number;
  z: number;
  state: 'solid' | 'warning' | 'gone';
}

export interface SnapshotPlayer {
  userId: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  moving: boolean;
  airborne: boolean;
  alive: boolean;
  hidden: boolean;
  cells: number;
}

export interface SelfState {
  inventory: GameItem[];
  shieldUntil: number;
  invisibleUntil: number;
  blindUntil: number;
  freezeUntil: number;
  alive: boolean;
  cells: number;
}

export interface ResultItem {
  user_id: number;
  nickname: string;
  rank: number;
  score: number;
  color: string;
}

export type GameServerMessage =
  | {
      type: 'joined';
      selfId: number;
      room: RoomInfo;
      startAt: number;
      players: RosterPlayer[];
      tiles: ArenaTile[];
    }
  | { type: 'roster'; hostId: number; phase: GamePhase; players: RosterPlayer[] }
  | { type: 'countdown'; startAt: number }
  | {
      type: 'gameStart';
      game: ArenaGameKind;
      startedAt: number;
      endsAt: number;
      spawns: Record<string, { x: number; y: number; z: number; yaw: number }>;
      players: RosterPlayer[];
      tiles: ArenaTile[];
    }
  | {
      type: 'snapshot';
      now: number;
      phase: GamePhase;
      timeLeft: number;
      players: SnapshotPlayer[];
      paint: Array<[number, number]>;
      boxes: Array<{ id: number; x: number; z: number }>;
      tiles: { warn: number[]; gone: number[] };
      you: SelfState;
    }
  | { type: 'inventory'; items: GameItem[] }
  | {
      type: 'effect';
      effect: 'blind' | 'freeze' | 'shield' | 'invis' | 'blocked';
      until?: number;
      item?: GameItem;
    }
  | { type: 'notice'; message: string }
  | { type: 'itemUsed'; by: number; item: GameItem; target: number; blocked: boolean }
  | { type: 'results'; game: ArenaGameKind; winnerId: number; items: ResultItem[]; resetAt: number }
  | { type: 'reset' }
  | { type: 'error'; code: string; message: string };

export type GameSocketStatus = 'connecting' | 'online' | 'offline' | 'error';

export interface GameSocketOptions {
  roomId: string;
  getState: () => {
    x: number;
    y: number;
    z: number;
    yaw: number;
    moving: boolean;
    airborne: boolean;
  } | null;
  onMessage: (message: GameServerMessage) => void;
  onStatus: (status: GameSocketStatus, message?: string) => void;
}

export interface GameSocketClient {
  start(): void;
  stop(): void;
  useItem(): void;
  requestStart(): void;
  requestRestart(): void;
  sendChat?: (text: string) => void;
}

const SEND_INTERVAL = 100;
const MAX_RETRY_DELAY = 12_000;

function socketUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/api/hall/game/ws`;
}

export function createGameSocket(options: GameSocketOptions): GameSocketClient {
  let socket: WebSocket | null = null;
  let stopped = false;
  let fatal = false;
  let lastError = '';
  let retry = 0;
  let retryTimer = 0;
  let sendTimer = 0;

  const send = (payload: unknown): void => {
    if (socket?.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(JSON.stringify(payload));
    } catch {
      // 交给 close 处理
    }
  };

  const sendState = (): void => {
    if (socket?.readyState !== WebSocket.OPEN) return;
    const state = options.getState();
    if (!state) return;
    send({ type: 'state', ...state });
  };

  const scheduleReconnect = (): void => {
    if (stopped || fatal) return;
    const delay = Math.min(MAX_RETRY_DELAY, 800 * 2 ** retry);
    retry += 1;
    retryTimer = window.setTimeout(() => {
      retryTimer = 0;
      connect();
    }, delay);
  };

  const connect = (): void => {
    if (stopped) return;
    options.onStatus('connecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(socketUrl());
    } catch {
      options.onStatus('offline');
      scheduleReconnect();
      return;
    }
    socket = ws;

    ws.onopen = () => {
      if (socket !== ws) return;
      retry = 0;
      send({ type: 'hello', roomId: options.roomId });
      sendState();
    };

    ws.onmessage = (event) => {
      if (socket !== ws) return;
      if (typeof event.data !== 'string') return;
      let message: GameServerMessage;
      try {
        const parsed: unknown = JSON.parse(event.data);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
        message = parsed as GameServerMessage;
      } catch {
        return;
      }
      if (message.type === 'error') {
        fatal = true;
        lastError = message.message || '房间连接失败';
        options.onStatus('error', lastError);
        options.onMessage(message);
        ws.close();
        return;
      }
      options.onStatus('online');
      // 表现层异常（例如 WebGL 资源问题）不能打断 WebSocket 的消息循环，
      // 否则会出现“场景卡住、后续状态全都不再更新”。
      try {
        options.onMessage(message);
      } catch (error) {
        console.error('[game] 处理房间消息失败', error);
      }
    };

    ws.onclose = () => {
      if (socket !== ws) return;
      socket = null;
      if (stopped) return;
      if (fatal) {
        options.onStatus('error', lastError || undefined);
        return;
      }
      options.onStatus('offline');
      scheduleReconnect();
    };

    ws.onerror = () => {
      // close 会跟着触发
    };
  };

  const start = (): void => {
    if (socket || sendTimer) return;
    stopped = false;
    fatal = false;
    lastError = '';
    retry = 0;
    options.onStatus('connecting');
    connect();
    sendTimer = window.setInterval(sendState, SEND_INTERVAL);
  };

  const stop = (): void => {
    stopped = true;
    fatal = false;
    if (sendTimer) {
      window.clearInterval(sendTimer);
      sendTimer = 0;
    }
    if (retryTimer) {
      window.clearTimeout(retryTimer);
      retryTimer = 0;
    }
    const ws = socket;
    socket = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
      try {
        ws.close(1000, 'leave');
      } catch {
        // ignore
      }
    }
  };

  return {
    start,
    stop,
    useItem(): void {
      send({ type: 'useItem' });
    },
    requestStart(): void {
      send({ type: 'start' });
    },
    requestRestart(): void {
      send({ type: 'restart' });
    },
  };
}
