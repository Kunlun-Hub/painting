// 2D 像素街区 WebSocket 客户端：游客只读观光 / 居民实时位置与聊天气泡 / 断线自动重连
import type { TownJukeboxEntry, TownNotice, TownWeatherState } from '@/api/client';

export type TownDir = 'up' | 'down' | 'left' | 'right';
export type TownSocketStatus = 'connecting' | 'online' | 'offline' | 'error';

export interface TownRemotePlayer {
  id: string;
  userId: number | null;
  nickname: string;
  x: number;
  y: number;
  dir: TownDir;
  moving: boolean;
  avatarColor: string;
  hat: string | null;
  title: string | null;
  aura: string | null;
  outfit: string | null;
  fishingApparel: string | null;
  vehicle: string | null;
  isGuest: boolean;
}

export interface TownLocalState {
  x: number;
  y: number;
  dir: TownDir;
  moving: boolean;
}

export interface TownSocketOptions {
  getState: () => TownLocalState;
  onJoined: (payload: {
    selfId: string;
    isGuest: boolean;
    self: TownRemotePlayer;
    players: TownRemotePlayer[];
    onlineCount: number;
    weather?: TownWeatherState;
  }) => void;
  onPlayers: (players: TownRemotePlayer[], onlineCount: number) => void;
  onChat: (msg: { id: string; nickname: string; text: string; at: number }) => void;
  onEmote: (msg: { id: string; key: string; at: number }) => void;
  onJukebox: (track: TownJukeboxEntry) => void;
  onBillboardUpdated: (slotId: string) => void;
  onNoticeAdded: (notice: TownNotice) => void;
  onWeatherUpdated?: (weather: TownWeatherState) => void;
  onMarketUpdated?: (payload: { action?: string; listingId?: number }) => void;
  onWalletUpdated?: (payload: { coins: number; delta: number; note: string; source?: string }) => void;
  onStatus: (status: TownSocketStatus, message?: string) => void;
  onServerError?: (code: string, message: string) => void;
}

export interface TownSocketClient {
  start(): void;
  stop(): void;
  reconnect(): void;
  sendStateNow(teleport?: boolean): void;
  sendChat(text: string): void;
  sendEmote(key: string): void;
}

const SEND_INTERVAL = 100;
const MAX_RETRY_DELAY = 15_000;
const PING_INTERVAL = 8_000;
const INBOUND_TIMEOUT = 20_000;
const WATCHDOG_INTERVAL = 4_000;

function socketUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/api/town/ws`;
}

export function createTownSocket(options: TownSocketOptions): TownSocketClient {
  let socket: WebSocket | null = null;
  let stopped = false;
  let joined = false;
  let isGuest = true;
  let selfId = '';
  let onlineCount = 1;
  let retry = 0;
  let retryTimer = 0;
  let sendTimer = 0;
  let heartbeatTimer = 0;
  let lastInboundAt = 0;
  let lastPingAt = 0;
  const roster = new Map<string, TownRemotePlayer>();

  const emitPlayers = (): void => {
    options.onPlayers([...roster.values()], onlineCount);
  };

  const send = (payload: unknown): void => {
    if (socket?.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(JSON.stringify(payload));
    } catch {
      // ignore
    }
  };

  const stopHeartbeat = (): void => {
    if (heartbeatTimer) {
      window.clearInterval(heartbeatTimer);
      heartbeatTimer = 0;
    }
  };

  const startHeartbeat = (ws: WebSocket): void => {
    stopHeartbeat();
    const ts = Date.now();
    lastInboundAt = ts;
    lastPingAt = ts;
    heartbeatTimer = window.setInterval(() => {
      if (socket !== ws || ws.readyState !== WebSocket.OPEN) return;
      const now = Date.now();
      if (now - lastInboundAt > INBOUND_TIMEOUT) {
        try {
          ws.close(4000, 'heartbeat timeout');
        } catch {
          // ignore
        }
        return;
      }
      if (now - lastPingAt >= PING_INTERVAL) {
        lastPingAt = now;
        send({ type: 'ping' });
      }
    }, WATCHDOG_INTERVAL);
  };

  const sendStateNow = (teleport = false): void => {
    if (!joined || socket?.readyState !== WebSocket.OPEN) return;
    const st = options.getState();
    send({
      type: 'state',
      x: st.x,
      y: st.y,
      dir: st.dir,
      moving: st.moving,
      ...(teleport ? { teleport: true } : {}),
    });
  };

  const scheduleReconnect = (): void => {
    if (stopped) return;
    if (retryTimer) {
      window.clearTimeout(retryTimer);
      retryTimer = 0;
    }
    const delay = Math.min(MAX_RETRY_DELAY, 1000 * 2 ** retry);
    retry += 1;
    retryTimer = window.setTimeout(() => {
      retryTimer = 0;
      connect();
    }, delay);
  };

  const tryImmediateReconnect = (): void => {
    if (stopped) return;
    if (
      socket &&
      (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    if (retryTimer) {
      window.clearTimeout(retryTimer);
      retryTimer = 0;
    }
    retry = 0;
    connect();
  };

  const onOnline = (): void => tryImmediateReconnect();
  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'visible') tryImmediateReconnect();
  };

  const handleMessage = (raw: unknown): void => {
    if (typeof raw !== 'string') return;
    let msg: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
      msg = parsed as Record<string, unknown>;
    } catch {
      return;
    }

    switch (msg.type) {
      case 'joined': {
        retry = 0;
        joined = true;
        roster.clear();
        selfId = typeof msg.selfId === 'string' ? msg.selfId : '';
        isGuest = msg.isGuest === true;
        onlineCount = typeof msg.onlineCount === 'number' ? msg.onlineCount : 1;
        const players = Array.isArray(msg.players) ? (msg.players as TownRemotePlayer[]) : [];
        for (const p of players) {
          if (p && typeof p.id === 'string' && p.id !== selfId) {
            roster.set(p.id, p);
          }
        }
        options.onStatus('online');
        options.onJoined({
          selfId,
          isGuest,
          self: msg.self as TownRemotePlayer,
          players: [...roster.values()],
          onlineCount,
          weather:
            msg.weather && typeof msg.weather === 'object'
              ? (msg.weather as TownWeatherState)
              : undefined,
        });
        sendStateNow(true);
        break;
      }
      case 'pong':
        break;
      case 'join': {
        if (typeof msg.onlineCount === 'number') onlineCount = msg.onlineCount;
        const p = msg.player as TownRemotePlayer | undefined;
        if (p && typeof p.id === 'string' && p.id !== selfId) {
          roster.set(p.id, p);
        }
        emitPlayers();
        break;
      }
      case 'leave': {
        if (typeof msg.onlineCount === 'number') onlineCount = msg.onlineCount;
        if (typeof msg.id === 'string') roster.delete(msg.id);
        emitPlayers();
        break;
      }
      case 'avatar_updated': {
        const p = msg.player as TownRemotePlayer | undefined;
        if (p && typeof p.id === 'string' && p.id !== selfId) {
          roster.set(p.id, p);
          emitPlayers();
        }
        break;
      }
      case 'states': {
        if (typeof msg.onlineCount === 'number') onlineCount = msg.onlineCount;
        roster.clear();
        const players = Array.isArray(msg.players) ? (msg.players as TownRemotePlayer[]) : [];
        for (const p of players) {
          if (p && typeof p.id === 'string' && p.id !== selfId) {
            roster.set(p.id, p);
          }
        }
        emitPlayers();
        break;
      }
      case 'chat': {
        if (typeof msg.id === 'string' && typeof msg.text === 'string') {
          options.onChat({
            id: msg.id,
            nickname: typeof msg.nickname === 'string' ? msg.nickname : '居民',
            text: msg.text,
            at: typeof msg.at === 'number' ? msg.at : Date.now(),
          });
        }
        break;
      }
      case 'emote': {
        if (typeof msg.id === 'string' && typeof msg.key === 'string') {
          options.onEmote({
            id: msg.id,
            key: msg.key,
            at: typeof msg.at === 'number' ? msg.at : Date.now(),
          });
        }
        break;
      }
      case 'jukebox': {
        if (msg.track && typeof msg.track === 'object') {
          options.onJukebox(msg.track as TownJukeboxEntry);
        }
        break;
      }
      case 'billboard_updated': {
        if (typeof msg.slotId === 'string') {
          options.onBillboardUpdated(msg.slotId);
        }
        break;
      }
      case 'notice_added': {
        if (msg.notice && typeof msg.notice === 'object') {
          options.onNoticeAdded(msg.notice as TownNotice);
        }
        break;
      }
      case 'weather_updated': {
        if (msg.weather && typeof msg.weather === 'object') {
          options.onWeatherUpdated?.(msg.weather as TownWeatherState);
        }
        break;
      }
      case 'market_updated': {
        options.onMarketUpdated?.({
          action: typeof msg.action === 'string' ? msg.action : undefined,
          listingId: typeof msg.listingId === 'number' ? msg.listingId : undefined,
        });
        break;
      }
      case 'wallet_updated': {
        if (typeof msg.coins === 'number' && typeof msg.delta === 'number') {
          options.onWalletUpdated?.({
            coins: msg.coins,
            delta: msg.delta,
            note: typeof msg.note === 'string' ? msg.note : '',
            source: typeof msg.source === 'string' ? msg.source : undefined,
          });
        }
        break;
      }
      case 'error': {
        const code = typeof msg.code === 'string' ? msg.code : 'ERROR';
        const message = typeof msg.message === 'string' ? msg.message : '操作未成功';
        options.onServerError?.(code, message);
        break;
      }
      default:
        break;
    }
  };

  const closeCurrentSocket = (): void => {
    stopHeartbeat();
    const ws = socket;
    socket = null;
    joined = false;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
      try {
        ws.close(1000, 'reconnect');
      } catch {
        // ignore
      }
    }
  };

  const connect = (): void => {
    if (stopped) return;
    closeCurrentSocket();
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
      startHeartbeat(ws);
    };

    ws.onmessage = (event) => {
      if (socket !== ws) return;
      lastInboundAt = Date.now();
      handleMessage(event.data);
    };

    ws.onclose = () => {
      if (socket !== ws) return;
      socket = null;
      joined = false;
      stopHeartbeat();
      if (stopped) return;
      options.onStatus('offline');
      roster.clear();
      emitPlayers();
      scheduleReconnect();
    };

    ws.onerror = () => {
      // close 事件统一处理重连
    };
  };

  const start = (): void => {
    if (socket || sendTimer) return;
    stopped = false;
    retry = 0;
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);
    connect();
    sendTimer = window.setInterval(() => sendStateNow(false), SEND_INTERVAL);
  };

  const stop = (): void => {
    stopped = true;
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    if (sendTimer) {
      window.clearInterval(sendTimer);
      sendTimer = 0;
    }
    if (retryTimer) {
      window.clearTimeout(retryTimer);
      retryTimer = 0;
    }
    closeCurrentSocket();
    roster.clear();
    emitPlayers();
  };

  const reconnect = (): void => {
    if (stopped) return;
    if (retryTimer) {
      window.clearTimeout(retryTimer);
      retryTimer = 0;
    }
    retry = 0;
    connect();
  };

  return {
    start,
    stop,
    reconnect,
    sendStateNow,
    sendChat: (text: string) => send({ type: 'chat', text }),
    sendEmote: (key: string) => send({ type: 'emote', key }),
  };
}
