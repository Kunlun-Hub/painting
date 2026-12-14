/**
 * 展厅同场客户端：WebSocket 连接、握手、10Hz 位置上报、访客名单。
 * 断线自动重连；鉴权/邀请失效等服务端错误不重连，交给页面提示。
 */
import type { RemotePlayerState } from '../engine/remotePlayers';

export type HallPresenceKind = 'public' | 'mine' | 'visit';
export type HallPresenceStatus = 'connecting' | 'online' | 'offline' | 'error';

export interface PresenceLocalState {
  position: [number, number, number];
  /** 弧度，0 = +Z */
  yaw: number;
  moving: boolean;
  airborne: boolean;
}

export interface HallPresenceOptions {
  hall: HallPresenceKind;
  invite?: string;
  /** 公开的私人展厅：房主用户 ID（与 invite 二选一） */
  owner?: number;
  getState: () => PresenceLocalState;
  onPlayers: (players: RemotePlayerState[]) => void;
  onStatus: (status: HallPresenceStatus, message?: string) => void;
}

export interface HallPresenceClient {
  start(): void;
  stop(): void;
}

const SEND_INTERVAL = 100;
const MAX_RETRY_DELAY = 15_000;
const PING_INTERVAL = 8_000;
const INBOUND_TIMEOUT = 20_000;
const WATCHDOG_INTERVAL = 4_000;

function socketUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/api/hall/ws`;
}

export function createHallPresence(options: HallPresenceOptions): HallPresenceClient {
  let socket: WebSocket | null = null;
  let stopped = false;
  let fatal = false;
  let joined = false;
  let retry = 0;
  let retryTimer = 0;
  let sendTimer = 0;
  let heartbeatTimer = 0;
  let lastInboundAt = 0;
  let lastPingAt = 0;
  let lastError = '';
  let selfId = '';
  const roster = new Map<string, RemotePlayerState>();

  const emitPlayers = (): void => {
    options.onPlayers([...roster.values()]);
  };

  const setStatus = (status: HallPresenceStatus, message?: string): void => {
    options.onStatus(status, message);
  };

  const send = (payload: unknown): void => {
    if (socket?.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(JSON.stringify(payload));
    } catch {
      // 连接刚好断开，交给 onclose 处理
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
    const nowTs = Date.now();
    lastInboundAt = nowTs;
    lastPingAt = nowTs;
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

  const sendState = (): void => {
    if (!joined || socket?.readyState !== WebSocket.OPEN) return;
    const state = options.getState();
    send({
      type: 'state',
      x: state.position[0],
      y: state.position[1],
      z: state.position[2],
      yaw: state.yaw,
      moving: state.moving,
      airborne: state.airborne,
    });
  };

  const scheduleReconnect = (): void => {
    if (stopped || fatal) return;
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
    if (stopped || fatal) return;
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      return;
    }
    if (retryTimer) {
      window.clearTimeout(retryTimer);
      retryTimer = 0;
    }
    retry = 0;
    connect();
  };

  const onOnline = (): void => {
    tryImmediateReconnect();
  };

  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'visible') {
      tryImmediateReconnect();
    }
  };

  const handleMessage = (raw: unknown): void => {
    if (typeof raw !== 'string') return;
    let message: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
      message = parsed as Record<string, unknown>;
    } catch {
      return;
    }

    switch (message.type) {
      case 'joined': {
        retry = 0;
        joined = true;
        roster.clear();
        selfId = typeof message.selfId === 'string' ? message.selfId : '';
        const players = Array.isArray(message.players) ? message.players : [];
        for (const player of players) {
          const entry = player as RemotePlayerState;
          if (entry && typeof entry.id === 'string' && entry.id !== selfId) {
            roster.set(entry.id, entry);
          }
        }
        setStatus('online');
        emitPlayers();
        sendState();
        break;
      }
      case 'pong':
        break;
      case 'join': {
        const entry = message.player as RemotePlayerState | undefined;
        if (entry && typeof entry.id === 'string' && entry.id !== selfId) {
          roster.set(entry.id, entry);
          emitPlayers();
        }
        break;
      }
      case 'leave': {
        if (typeof message.id === 'string' && roster.delete(message.id)) {
          emitPlayers();
        }
        break;
      }
      case 'states': {
        roster.clear();
        const players = Array.isArray(message.players) ? message.players : [];
        for (const player of players) {
          const entry = player as RemotePlayerState;
          if (entry && typeof entry.id === 'string' && entry.id !== selfId) {
            roster.set(entry.id, entry);
          }
        }
        emitPlayers();
        break;
      }
      case 'error': {
        fatal = true;
        lastError = typeof message.message === 'string' ? message.message : '同场连接失败';
        setStatus('error', lastError);
        socket?.close();
        break;
      }
      default:
        break;
    }
  };

  const connect = (): void => {
    if (stopped) return;
    joined = false;
    stopHeartbeat();
    setStatus('connecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(socketUrl());
    } catch {
      setStatus('offline');
      scheduleReconnect();
      return;
    }
    socket = ws;

    ws.onopen = () => {
      if (socket !== ws) return;
      startHeartbeat(ws);
      send({ type: 'hello', hall: options.hall, invite: options.invite, owner: options.owner });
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
      if (fatal) {
        setStatus('error', lastError || undefined);
        return;
      }
      setStatus('offline');
      roster.clear();
      emitPlayers();
      scheduleReconnect();
    };

    ws.onerror = () => {
      // 浏览器随后会触发 close，这里不重复处理
    };
  };

  const start = (): void => {
    if (socket || sendTimer) return;
    stopped = false;
    fatal = false;
    joined = false;
    lastError = '';
    retry = 0;
    setStatus('connecting');
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);
    connect();
    sendTimer = window.setInterval(sendState, SEND_INTERVAL);
  };

  const stop = (): void => {
    stopped = true;
    fatal = false;
    joined = false;
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    stopHeartbeat();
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
    roster.clear();
    emitPlayers();
  };

  return { start, stop };
}
