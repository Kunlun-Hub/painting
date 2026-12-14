<script setup lang="ts">
/**
 * 小游戏房间：等待大厅 → 倒计时 → 对局 → 结算。
 *
 * 服务端是权威状态（涂色面积、蜂窝块、道具、淘汰），这里只负责
 * 场地表现、输入上报和 HUD。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, HttpError, type HallGameStats } from '@/api/client';
import { authState } from '@/state/auth';
import {
  createArenaScene,
  GRAFFITI_TOTAL_CELLS,
  LTS_BASE_Y,
  LTS_LAYER_GAP,
  type ArenaScene,
} from '@/hall/game/arena';
import { ITEM_HINTS, ITEM_NAMES, type GameItem } from '@/hall/game/colors';
import {
  detectHallQuality,
  HALL_QUALITY_LABELS,
  isHallQuality,
  loadFpsCap,
  loadHallQuality,
  saveFpsCap,
  saveHallQuality,
  type FpsCap,
  type HallQuality,
} from '@/hall/engine/quality';
import { isGamePath, isHallPath, previousPath } from '@/hall/nav';
import {
  createGameSocket,
  type ArenaGameKind,
  type GamePhase,
  type GameServerMessage,
  type GameSocketClient,
  type GameSocketStatus,
  type ResultItem,
  type RoomInfo,
  type RosterPlayer,
  type SnapshotPlayer,
} from '@/hall/net/gameSocket';

const route = useRoute();
const router = useRouter();

// ---------- 画质与 30fps 省电 ----------
const QUALITY_LEVELS: HallQuality[] = ['high', 'medium', 'low'];
const qualityLabels = HALL_QUALITY_LABELS;
function urlQuality(): HallQuality | null {
  const value = new URLSearchParams(window.location.search).get('quality');
  return isHallQuality(value) ? value : null;
}
const quality = ref<HallQuality>(urlQuality() ?? loadHallQuality() ?? detectHallQuality());
const qualityAuto = ref(!urlQuality() && !loadHallQuality());
const fpsCap = ref<FpsCap>(loadFpsCap());

const roomId = computed(() => String(route.params.roomId ?? '').trim().toUpperCase());
const canvasRef = ref<HTMLCanvasElement | null>(null);
const canvasKey = ref(0);

const loading = ref(true);
const progress = ref(0);
const ready = ref(false);
const locked = ref(false);
const error = ref('');
const socketStatus = ref<GameSocketStatus>('connecting');
const socketNote = ref('');

const room = ref<RoomInfo | null>(null);
const phase = ref<GamePhase>('waiting');
const selfId = ref(0);
const hostId = ref(0);
const roster = ref<RosterPlayer[]>([]);
const startAt = ref(0);
const timeLeft = ref(0);
const snapshotPlayers = ref<SnapshotPlayer[]>([]);
const topTileY = ref(0);

const inventory = ref<GameItem[]>([]);
const alive = ref(true);
const shieldUntil = ref(0);
const invisibleUntil = ref(0);
const blindUntil = ref(0);
const freezeUntil = ref(0);

const results = ref<{
  game: ArenaGameKind;
  winnerId: number;
  items: ResultItem[];
  resetAt: number;
} | null>(null);
const gameStats = ref<HallGameStats | null>(null);
const noticeText = ref('');
const nowTick = ref(Date.now());

let scene: ArenaScene | null = null;
let socket: GameSocketClient | null = null;
let unsubscribeLock: (() => void) | null = null;
let unsubscribeQuality: (() => void) | null = null;
let noticeTimer = 0;
let clockTimer = 0;
let bootToken = 0;

const game = computed<ArenaGameKind>(() => room.value?.game ?? 'graffiti');
const gameTitle = computed(() => (game.value === 'graffiti' ? '涂鸦大战' : '站到最后'));
const arenaCode = computed(() => (game.value === 'graffiti' ? 'ARENA 01' : 'ARENA 02'));
const phaseTitle = computed(() => {
  if (phase.value === 'waiting') return '等待开局';
  if (phase.value === 'countdown') return '即将开战';
  if (phase.value === 'results') return '本局结束';
  return game.value === 'graffiti' ? '限时涂色' : '蜂窝生存';
});
const isHost = computed(() => selfId.value > 0 && selfId.value === hostId.value);
const connectedCount = computed(() => roster.value.filter((player) => player.connected).length);
const canStart = computed(
  () => isHost.value && phase.value === 'waiting' && connectedCount.value >= 2,
);

const countdownValue = computed(() => {
  if (phase.value !== 'countdown') return 0;
  return Math.max(1, Math.ceil((startAt.value - nowTick.value) / 1000));
});
const timeLabel = computed(() => {
  const seconds = Math.max(0, Math.ceil(timeLeft.value / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
});
const resetLeft = computed(() => {
  if (!results.value) return 0;
  return Math.max(0, Math.ceil((results.value.resetAt - nowTick.value) / 1000));
});

const isBlind = computed(() => nowTick.value < blindUntil.value);
const blindLeft = computed(() => Math.max(0, Math.ceil((blindUntil.value - nowTick.value) / 1000)));

const activeEffects = computed<Array<{ key: string; label: string; seconds: number }>>(() => {
  const list: Array<{ key: string; label: string; seconds: number }> = [];
  if (shieldUntil.value > nowTick.value) {
    list.push({
      key: 'shield',
      label: '盾牌',
      seconds: Math.ceil((shieldUntil.value - nowTick.value) / 1000),
    });
  }
  if (invisibleUntil.value > nowTick.value) {
    list.push({
      key: 'invis',
      label: '隐身',
      seconds: Math.ceil((invisibleUntil.value - nowTick.value) / 1000),
    });
  }
  if (freezeUntil.value > nowTick.value) {
    list.push({
      key: 'freeze',
      label: '冰冻',
      seconds: Math.ceil((freezeUntil.value - nowTick.value) / 1000),
    });
  }
  return list;
});

const mySnapshot = computed(
  () => snapshotPlayers.value.find((player) => player.userId === selfId.value) ?? null,
);
const itemSlots = computed<Array<GameItem | null>>(() => [
  inventory.value[0] ?? null,
  inventory.value[1] ?? null,
]);
const nextItem = computed<GameItem | null>(() => inventory.value[0] ?? null);
const nextItemHint = computed(() =>
  nextItem.value
    ? ITEM_HINTS[nextItem.value]
    : '触碰场上的发光奖励箱会自动拾取道具，最多携带 2 个。',
);
const coverage = computed(() => {
  const cells = mySnapshot.value?.cells ?? 0;
  return ((cells / GRAFFITI_TOTAL_CELLS) * 100).toFixed(1);
});
const aliveCount = computed(() => {
  if (game.value !== 'lts') return 0;
  if (phase.value === 'playing') {
    return snapshotPlayers.value.filter((player) => player.alive).length;
  }
  return roster.value.filter((player) => player.connected).length;
});
/** 站在第几层（1 开始）；服务器 y 已含角色中心偏移 1.05 */
const myLayer = computed(() => {
  if (game.value !== 'lts') return 0;
  const snap = mySnapshot.value;
  const total = room.value?.layers ?? 0;
  if (!snap || total === 0) return 0;
  const layer = Math.round((snap.y - 1.05 - LTS_BASE_Y) / LTS_LAYER_GAP) + 1;
  return Math.min(total, Math.max(1, layer));
});
const scoreboard = computed(() => {
  const list = [...snapshotPlayers.value];
  if (game.value === 'graffiti') {
    return list.sort((a, b) => b.cells - a.cells || b.y - a.y);
  }
  return list.sort((a, b) => Number(b.alive) - Number(a.alive) || b.y - a.y);
});
const winnerName = computed(() => {
  const top = results.value?.items[0];
  return top ? top.nickname : '';
});
const showPlayGate = computed(
  () => ready.value && !locked.value && phase.value === 'playing' && !results.value,
);
const showWaiting = computed(() => phase.value === 'waiting' && !results.value && ready.value);

function showNotice(message: string): void {
  noticeText.value = message;
  if (noticeTimer) window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => {
    noticeText.value = '';
    noticeTimer = 0;
  }, 2600);
}

function changeQuality(next: HallQuality): void {
  if (quality.value === next) return;
  quality.value = next;
  qualityAuto.value = false;
  scene?.setQuality(next);
  saveHallQuality(next);
  showNotice(`画质已切换为「${qualityLabels[next]}」`);
}

function toggleFpsCap(): void {
  const next: FpsCap = fpsCap.value === 30 ? 0 : 30;
  fpsCap.value = next;
  scene?.setFpsCap(next);
  saveFpsCap(next);
  showNotice(next === 30 ? '已开启 30fps 省电模式' : '已关闭 30fps 帧率限制');
}

function describeError(err: unknown): string {
  if (err instanceof HttpError) {
    if (err.status === 401) return '登录状态已失效，请重新登录。';
    if (err.status === 403) return '账号审核通过后才能参与游戏。';
    if (err.status === 404) return '房间不存在或已解散。';
    return err.message;
  }
  return err instanceof Error ? err.message : '房间连接失败。';
}

/** 正常加入；按钮/刷新时若已在对局中且自己是成员，按重连处理 */
async function resolveRoom(): Promise<{ room: RoomInfo; reconnect: boolean }> {
  try {
    const res = await api.joinGameRoom(roomId.value);
    return { room: res.room, reconnect: false };
  } catch (err) {
    if (err instanceof HttpError && err.status === 409) {
      try {
        const res = await api.gameRoom(roomId.value);
        const uid = authState.user?.id;
        if (uid && res.room.players.some((player) => player.user_id === uid)) {
          return { room: res.room, reconnect: true };
        }
      } catch {
        // 继续抛原始错误
      }
    }
    throw err;
  }
}

function waitingPosition(target: RoomInfo): [number, number, number] {
  if (target.game === 'lts') {
    const top = LTS_BASE_Y + (Math.max(1, target.layers) - 1) * LTS_LAYER_GAP + 0.2;
    return [0, top, 0];
  }
  return [0, 0, 6];
}

function placeWaiting(target: RoomInfo | null): void {
  if (!scene || !target) return;
  scene.teleport(waitingPosition(target), target.game === 'lts' ? 0 : 180);
  scene.setFrozen(true);
}

function playerName(userId: number): string {
  return roster.value.find((player) => player.userId === userId)?.nickname ?? '玩家';
}

function playerColor(userId: number): string {
  return roster.value.find((player) => player.userId === userId)?.color ?? '#d8d2c4';
}

function itemName(item: GameItem | null): string {
  return item ? ITEM_NAMES[item] : '空';
}

function durationLabel(seconds?: number): string {
  if (!seconds) return '—';
  if (seconds % 60 === 0) return `${seconds / 60} 分钟`;
  return `${seconds} 秒`;
}

async function refreshStats(): Promise<void> {
  try {
    const res = await api.hallStats();
    gameStats.value = res.games[game.value];
  } catch {
    // 结算页没拿到统计不影响对局
  }
}

function handleMessage(message: GameServerMessage): void {
  switch (message.type) {
    case 'joined': {
      selfId.value = message.selfId;
      room.value = message.room;
      hostId.value = message.room.host_id;
      roster.value = message.players;
      phase.value = message.room.phase;
      startAt.value = message.startAt;
      timeLeft.value =
        message.room.phase === 'playing' && message.endsAt
          ? Math.max(0, message.endsAt - message.now)
          : 0;

      if (message.room.game === 'graffiti') {
        scene?.resetPaint();
        if (message.paint.length > 0) scene?.paint(message.paint);
        scene?.setBoxes(message.boxes);
      } else if (message.tiles.length > 0) {
        scene?.setTiles(message.tiles);
        topTileY.value = Math.max(...message.tiles.map((tile) => tile.y));
        if (message.room.phase === 'waiting') {
          scene?.teleport([0, topTileY.value + 0.2, 0], 0);
        }
      }

      if (message.room.phase === 'playing') {
        results.value = null;
        alive.value = message.selfAlive;
        if (!message.selfAlive && message.room.game === 'lts') {
          const fallbackTop =
            topTileY.value ||
            LTS_BASE_Y + (Math.max(1, message.room.layers) - 1) * LTS_LAYER_GAP;
          scene?.teleport([0, fallbackTop + 9, 12], 0);
          scene?.setFrozen(true);
        } else {
          if (message.selfPos) {
            const rawFeetY = message.selfPos.y - 1.05;
            const feetY = message.room.game === 'graffiti' ? Math.max(0, rawFeetY) : rawFeetY;
            const yawDeg = (message.selfPos.yaw * 180) / Math.PI;
            scene?.teleport([message.selfPos.x, feetY, message.selfPos.z], yawDeg);
          }
          scene?.setFrozen(false);
        }
      } else if (message.room.phase === 'results') {
        inventory.value = [];
        results.value = message.results
          ? {
              game: message.results.game,
              winnerId: message.results.winnerId,
              items: message.results.items,
              resetAt: message.resetAt || message.results.resetAt,
            }
          : null;
        scene?.setFrozen(true);
        if (document.pointerLockElement) document.exitPointerLock();
        void refreshStats();
      } else {
        results.value = null;
        scene?.setFrozen(true);
      }
      break;
    }
    case 'roster':
      hostId.value = message.hostId;
      roster.value = message.players;
      phase.value = message.phase;
      if (message.phase === 'waiting') {
        scene?.setFrozen(true);
      }
      break;
    case 'countdown':
      phase.value = 'countdown';
      startAt.value = message.startAt;
      scene?.setFrozen(true);
      break;
    case 'gameStart':
      applyGameStart(message);
      break;
    case 'snapshot':
      applySnapshot(message);
      break;
    case 'inventory':
      inventory.value = message.items;
      break;
    case 'effect':
      applyEffect(message);
      break;
    case 'notice':
      showNotice(message.message);
      break;
    case 'itemUsed':
      if (message.by === selfId.value && message.target !== selfId.value) {
        if (message.blocked) {
          showNotice(`「${ITEM_NAMES[message.item]}」被 ${playerName(message.target)} 的盾牌挡下了`);
        } else {
          showNotice(`「${ITEM_NAMES[message.item]}」命中了 ${playerName(message.target)}`);
        }
      }
      break;
    case 'results':
      phase.value = 'results';
      results.value = {
        game: message.game,
        winnerId: message.winnerId,
        items: message.items,
        resetAt: message.resetAt,
      };
      inventory.value = [];
      scene?.setFrozen(true);
      if (document.pointerLockElement) document.exitPointerLock();
      void refreshStats();
      break;
    case 'reset':
      applyReset();
      break;
    case 'error':
      error.value = message.message || '房间连接失败。';
      break;
    default:
      break;
  }
}

function applyGameStart(message: Extract<GameServerMessage, { type: 'gameStart' }>): void {
  phase.value = 'playing';
  roster.value = message.players;
  results.value = null;
  alive.value = true;
  inventory.value = [];
  shieldUntil.value = 0;
  invisibleUntil.value = 0;
  blindUntil.value = 0;
  freezeUntil.value = 0;
  startAt.value = message.startedAt;
  timeLeft.value = Math.max(0, message.endsAt - Date.now());
  snapshotPlayers.value = [];
  scene?.setRemotePlayers([]);
  scene?.setBoxes([]);
  if (message.game === 'lts') {
    scene?.setTiles(message.tiles);
    if (message.tiles.length > 0) {
      topTileY.value = Math.max(...message.tiles.map((tile) => tile.y));
    }
  } else {
    scene?.setTiles([]);
    scene?.resetPaint();
  }
  const spawn = message.spawns[String(selfId.value)];
  if (spawn) scene?.teleport([spawn.x, spawn.y, spawn.z], (spawn.yaw * 180) / Math.PI);
  scene?.setFrozen(false);
}

function applySnapshot(message: Extract<GameServerMessage, { type: 'snapshot' }>): void {
  timeLeft.value = message.timeLeft;
  snapshotPlayers.value = message.players;
  inventory.value = message.you.inventory;
  shieldUntil.value = message.you.shieldUntil;
  invisibleUntil.value = message.you.invisibleUntil;
  blindUntil.value = message.you.blindUntil;
  freezeUntil.value = message.you.freezeUntil;

  if (game.value === 'graffiti') {
    if (message.paint.length > 0) scene?.paint(message.paint);
  } else {
    scene?.tileDelta(message.tiles.warn, message.tiles.gone);
  }
  scene?.setBoxes(message.boxes);

  const remote = message.players
    .filter((player) => player.userId !== selfId.value)
    .map((player) => ({
      id: String(player.userId),
      nickname: playerName(player.userId),
      x: player.x,
      y: player.y,
      z: player.z,
      yaw: player.yaw,
      moving: player.moving,
      airborne: player.airborne,
      hidden: player.hidden,
      coatColor: playerColor(player.userId),
    }));
  scene?.setRemotePlayers(remote);

  // 淘汰后留在高处观战，避免镜头跟着掉进深渊
  if (alive.value && !message.you.alive && game.value === 'lts') {
    alive.value = false;
    scene?.teleport([0, topTileY.value + 9, 12], 0);
    showNotice('你已淘汰，等待本局结束');
  } else if (!alive.value && message.you.alive) {
    alive.value = true;
  }

  const frozen =
    message.phase !== 'playing' || !message.you.alive || message.you.freezeUntil > message.now;
  scene?.setFrozen(frozen);
}

function applyEffect(message: Extract<GameServerMessage, { type: 'effect' }>): void {
  const until = message.until ?? 0;
  if (message.effect === 'shield') {
    shieldUntil.value = until;
    showNotice('盾牌已展开，可挡下一次负面道具');
  } else if (message.effect === 'invis') {
    invisibleUntil.value = until;
    showNotice('已隐身 5 秒，其他玩家看不到你');
  } else if (message.effect === 'blind') {
    blindUntil.value = until;
    showNotice('你被致盲了');
  } else if (message.effect === 'freeze') {
    freezeUntil.value = until;
    scene?.setFrozen(true);
    showNotice('你被冰冻了');
  } else if (message.effect === 'blocked') {
    shieldUntil.value = 0;
    showNotice('盾牌挡下了一次道具');
  }
}

function applyReset(): void {
  phase.value = 'waiting';
  results.value = null;
  inventory.value = [];
  alive.value = true;
  shieldUntil.value = 0;
  invisibleUntil.value = 0;
  blindUntil.value = 0;
  freezeUntil.value = 0;
  timeLeft.value = 0;
  startAt.value = 0;
  snapshotPlayers.value = [];
  scene?.setRemotePlayers([]);
  scene?.setBoxes([]);
  scene?.setTiles([]);
  scene?.resetPaint();
  placeWaiting(room.value);
}

function requestLock(): void {
  scene?.requestLock();
}

function onCanvasClick(): void {
  if (phase.value === 'playing' && !results.value) requestLock();
}

function startGame(): void {
  if (!canStart.value) return;
  // 由点击手势申请指针锁，倒计时结束时刚好可以行动
  scene?.requestLock();
  socket?.requestStart();
}

function restartGame(): void {
  socket?.requestRestart();
}

function copyRoomLink(): void {
  const link = `${window.location.origin}/hall/game/${room.value?.id ?? roomId.value}`;
  void navigator.clipboard
    .writeText(link)
    .then(() => showNotice('房间链接已复制，发给好友即可加入'))
    .catch(() => showNotice('复制失败，请手动复制浏览器地址'));
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.code !== 'KeyQ' || event.repeat) return;
  if (!ready.value || phase.value !== 'playing' || game.value !== 'graffiti') return;
  if (!scene?.isLocked()) return;
  socket?.useItem();
}

function leave(): void {
  socket?.stop();
  const back = previousPath();
  // 从展厅走进来：后退一步，把游戏房间从历史栈里弹掉，
  // 否则之后在展厅点「离开展厅」会又退回游戏房间。
  if (back && isHallPath(back) && !isGamePath(back)) {
    router.back();
    return;
  }
  // 直接打开的房间链接：替换掉游戏页，免得后退又回到房间
  void router.replace('/hall');
}

function teardown(): void {
  socket?.stop();
  socket = null;
  unsubscribeLock?.();
  unsubscribeLock = null;
  unsubscribeQuality?.();
  unsubscribeQuality = null;
  scene?.destroy();
  scene = null;
}

async function boot(): Promise<void> {
  const token = ++bootToken;
  teardown();
  loading.value = true;
  ready.value = false;
  locked.value = false;
  progress.value = 0;
  error.value = '';
  room.value = null;
  results.value = null;
  inventory.value = [];
  roster.value = [];
  snapshotPlayers.value = [];
  socketStatus.value = 'connecting';

  if (!/^[A-Z0-9]{4,8}$/.test(roomId.value)) {
    error.value = '房间号无效，请从展厅的光圈重新进入。';
    loading.value = false;
    return;
  }

  try {
    const resolved = await resolveRoom();
    if (token !== bootToken) return;
    room.value = resolved.room;
    phase.value = resolved.room.phase;
    hostId.value = resolved.room.host_id;

    await nextTick();
    canvasKey.value += 1;
    await nextTick();
    const canvas = canvasRef.value;
    if (!canvas) throw new Error('画布初始化失败。');

    const created = await createArenaScene({
      canvas,
      game: resolved.room.game,
      layers: resolved.room.layers,
      quality: quality.value,
      autoQuality: qualityAuto.value,
      fpsCap: fpsCap.value,
      onProgress: (value) => {
        if (token === bootToken) progress.value = value;
      },
    });
    if (token !== bootToken) {
      created.destroy();
      return;
    }
    scene = created;
    if (created.getQuality() !== quality.value) created.setQuality(quality.value);
    if (created.getFpsCap() !== fpsCap.value) created.setFpsCap(fpsCap.value);
    created.setFrozen(true);
    unsubscribeLock = created.onLockChange((value) => {
      locked.value = value;
    });
    unsubscribeQuality = created.onQualityChange((next, auto) => {
      quality.value = next;
      if (auto) showNotice(`帧率偏低，已自动切换为「${qualityLabels[next]}」画质`);
    });
    if (resolved.room.phase === 'waiting' || resolved.room.phase === 'countdown') {
      placeWaiting(resolved.room);
    }
    ready.value = true;
    void refreshStats();

    socket = createGameSocket({
      roomId: roomId.value,
      getState: () => {
        const state = scene?.getState();
        if (!state) return null;
        return {
          x: state.position[0],
          y: state.position[1],
          z: state.position[2],
          yaw: state.yaw,
          moving: state.moving,
          airborne: state.airborne,
        };
      },
      onMessage: handleMessage,
      onStatus: (status, message) => {
        socketStatus.value = status;
        socketNote.value = message ?? '';
        if (status === 'error' && message) error.value = message;
      },
    });
    socket.start();
  } catch (err) {
    if (token === bootToken) error.value = describeError(err);
  } finally {
    if (token === bootToken) loading.value = false;
  }
}

const socketLabel = computed(() => {
  if (socketStatus.value === 'online') return '已连接';
  if (socketStatus.value === 'connecting') return '连接中…';
  if (socketStatus.value === 'error') return '连接失败';
  return '重连中…';
});

// 仅在倒计时、结算或存在限时道具效果时按 250ms 驱动时钟，等待期停表零空转
const needsClockTick = computed(() => {
  if (phase.value === 'countdown' || phase.value === 'results') return true;
  const maxEffectUntil = Math.max(
    shieldUntil.value,
    invisibleUntil.value,
    blindUntil.value,
    freezeUntil.value,
  );
  return maxEffectUntil > nowTick.value;
});

function syncClockTimer(active: boolean): void {
  if (active) {
    nowTick.value = Date.now();
    if (!clockTimer) {
      clockTimer = window.setInterval(() => {
        nowTick.value = Date.now();
      }, 250);
    }
  } else if (clockTimer) {
    window.clearInterval(clockTimer);
    clockTimer = 0;
  }
}

watch(needsClockTick, (active) => {
  syncClockTimer(active);
});

watch(roomId, (next, prev) => {
  if (next !== prev) {
    void boot();
  }
});

onMounted(() => {
  syncClockTimer(needsClockTick.value);
  window.addEventListener('keydown', onKeyDown, true);
  void boot();
});

onBeforeUnmount(() => {
  bootToken += 1;
  window.removeEventListener('keydown', onKeyDown, true);
  if (clockTimer) window.clearInterval(clockTimer);
  if (noticeTimer) window.clearTimeout(noticeTimer);
  teardown();
});
</script>

<template>
  <div
    class="game-view"
    :class="game === 'graffiti' ? 'game-graffiti' : 'game-lts'"
    :data-quality="quality"
  >
    <canvas
      :key="canvasKey"
      ref="canvasRef"
      class="game-canvas"
      aria-label="小游戏场地，点击锁定鼠标后使用 WASD 移动"
      @click="onCanvasClick"
    ></canvas>
    <div class="game-vignette" aria-hidden="true"></div>

    <header class="game-top">
      <button class="game-back" type="button" @click="leave">← 离开展厅</button>
      <div class="game-heading">
        <span class="game-kicker">{{ arenaCode }} · {{ gameTitle }}</span>
        <h1>{{ phaseTitle }}</h1>
        <p v-if="room">
          {{ room.max_players }} 人房 · {{ durationLabel(room.duration) }}
          <template v-if="game === 'lts'"> · {{ room.layers }} 层</template>
        </p>
      </div>
      <div class="game-tools">
        <div class="game-seg game-quality" role="group" aria-label="画质与节能">
          <span class="game-quality-label">画质</span>
          <button
            v-for="level in QUALITY_LEVELS"
            :key="level"
            type="button"
            :class="{ on: quality === level }"
            :title="`切换到${qualityLabels[level]}画质`"
            @click="changeQuality(level)"
          >
            {{ qualityLabels[level] }}
          </button>
          <span class="game-quality-sep" aria-hidden="true"></span>
          <button
            type="button"
            class="game-fps-btn"
            :class="{ on: fpsCap === 30 }"
            :aria-pressed="fpsCap === 30"
            title="开启/关闭 30fps 省电模式"
            @click="toggleFpsCap"
          >
            30fps
          </button>
        </div>
        <button class="game-code" type="button" @click="copyRoomLink" title="复制房间链接">
          房间 {{ room?.id ?? roomId }} <span aria-hidden="true">⧉</span>
        </button>
        <span class="game-net" :class="socketStatus" :title="socketNote || socketLabel">
          <span class="game-net-dot" aria-hidden="true"></span>{{ socketLabel }}
        </span>
      </div>
    </header>

    <!-- 对局中：计时 / 存活 / 个人数据 -->
    <div v-if="phase === 'playing' && !results" class="game-timer">
      <template v-if="game === 'lts'">
        <span class="game-timer-main">{{ aliveCount }}</span>
        <span class="game-timer-label">人存活</span>
      </template>
      <template v-else>
        <span class="game-timer-main">{{ timeLabel }}</span>
        <span class="game-timer-label">剩余时间</span>
      </template>
      <span class="game-timer-side" v-if="game === 'graffiti'">我的涂色 {{ coverage }}%</span>
      <span class="game-timer-side" v-else>
        {{ timeLabel }} 后强制结算
        <template v-if="myLayer > 0"> · 第 {{ myLayer }}/{{ room?.layers }} 层</template>
      </span>
    </div>

    <!-- 实时榜 -->
    <aside
      v-if="phase === 'playing' && !results && scoreboard.length > 0"
      class="game-board"
      aria-label="实时排名"
    >
      <span class="game-board-title">{{ game === 'graffiti' ? '涂色榜' : '存活榜' }}</span>
      <div
        v-for="(player, index) in scoreboard"
        :key="player.userId"
        class="game-board-row"
        :class="{ me: player.userId === selfId, dead: !player.alive }"
      >
        <span class="game-board-no">{{ index + 1 }}</span>
        <span class="game-board-dot" :style="{ background: playerColor(player.userId) }"></span>
        <span class="game-board-name">{{ playerName(player.userId) }}</span>
        <b class="game-board-value">
          {{
            game === 'graffiti'
              ? `${((player.cells / GRAFFITI_TOTAL_CELLS) * 100).toFixed(1)}%`
              : player.alive
                ? '存活'
                : '淘汰'
          }}
        </b>
      </div>
    </aside>

    <!-- 道具栏 -->
    <div v-if="phase === 'playing' && !results && game === 'graffiti'" class="game-inventory">
      <div class="game-effects" v-if="activeEffects.length > 0">
        <span v-for="effect in activeEffects" :key="effect.key" class="game-effect" :class="effect.key">
          {{ effect.label }} {{ effect.seconds }}s
        </span>
      </div>
      <div class="game-slots">
        <div
          v-for="(item, index) in itemSlots"
          :key="index"
          class="game-slot"
          :class="{
            next: index === 0 && item,
            empty: !item,
          }"
        >
          <template v-if="item">
            <span class="game-slot-name">{{ itemName(item) }}</span>
            <span class="game-slot-tag">{{ index === 0 ? 'Q 使用' : '待用' }}</span>
          </template>
          <template v-else>
            <span class="game-slot-name">空</span>
            <span class="game-slot-tag">奖励箱</span>
          </template>
        </div>
      </div>
      <p class="game-item-hint">{{ nextItemHint }}</p>
    </div>

    <!-- 等待大厅 -->
    <div v-if="showWaiting" class="game-overlay game-waiting">
      <div class="game-card">
        <span class="game-kicker">{{ arenaCode }} · 等待开局</span>
        <h2>{{ gameTitle }}</h2>
        <p class="game-card-text">
          {{
            game === 'graffiti'
              ? '在场地里走动即可涂色，限时结束时颜色占比最高的人获胜。奖励箱随机刷新。'
              : '踩过的蜂窝块会延迟消失，掉出场地即淘汰，最后留在场上的人获胜。'
          }}
        </p>
        <div class="game-room-meta" v-if="room">
          <span>{{ connectedCount }}/{{ room.max_players }} 人</span>
          <span>{{ durationLabel(room.duration) }}</span>
          <span v-if="room.game === 'lts'">{{ room.layers }} 层</span>
          <span class="game-room-id">房间号 {{ room.id }}</span>
        </div>
        <ul class="game-roster">
          <li v-for="player in roster" :key="player.userId" :class="{ offline: !player.connected }">
            <span class="game-node" :style="{ background: player.color }"></span>
            <span class="game-roster-name">{{ player.nickname }}</span>
            <span v-if="player.userId === hostId" class="game-badge">房主</span>
            <span v-if="player.userId === selfId" class="game-badge me">我</span>
            <span v-if="!player.connected" class="game-badge off">断线</span>
          </li>
        </ul>
        <div class="game-card-actions">
          <button
            v-if="isHost"
            class="game-btn primary"
            type="button"
            :disabled="!canStart"
            @click="startGame"
          >
            {{ connectedCount < 2 ? '至少需要 2 人' : '开始游戏' }}
          </button>
          <span v-else class="game-card-wait">
            {{ connectedCount < 2 ? '等待更多玩家加入…' : '等待房主开始…' }}
          </span>
          <button class="game-btn" type="button" @click="copyRoomLink">复制邀请链接</button>
          <button class="game-btn" type="button" @click="leave">离开展厅</button>
        </div>
        <p class="game-card-tip">好友打开同一链接即可加入。开始后每局 3 秒倒计时。</p>
      </div>
    </div>

    <!-- 倒计时 -->
    <div
      v-if="phase === 'countdown' && !results"
      class="game-countdown"
      @click="requestLock"
    >
      <span class="game-countdown-num">{{ countdownValue }}</span>
      <p>{{ locked ? '准备行动…' : '点击画面锁定鼠标' }}</p>
    </div>

    <!-- 鼠标释放 -->
    <div v-if="showPlayGate" class="game-overlay game-gate" @click.self="requestLock">
      <div class="game-card game-card-small">
        <span class="game-kicker">PAUSED</span>
        <h2>点击继续</h2>
        <p class="game-card-text">鼠标已释放。锁定鼠标后回到场地继续行动。</p>
        <div class="game-card-actions">
          <button class="game-btn primary" type="button" @click="requestLock">锁定鼠标</button>
          <button class="game-btn" type="button" @click="leave">离开展厅</button>
        </div>
      </div>
    </div>

    <!-- 结算 -->
    <div v-if="results" class="game-overlay game-results">
      <div class="game-card game-card-wide">
        <span class="game-kicker">RESULTS · {{ gameTitle }}</span>
        <h2>{{ winnerName }} 获胜</h2>
        <ol class="game-result-list">
          <li
            v-for="item in results.items"
            :key="item.user_id"
            :class="{ me: item.user_id === selfId, winner: item.rank === 1 }"
          >
            <span class="game-result-rank">{{ item.rank }}</span>
            <span class="game-result-dot" :style="{ background: item.color }"></span>
            <span class="game-result-name">{{ item.nickname }}</span>
            <span class="game-result-score">
              {{ game === 'graffiti' ? `${item.score}% 涂色` : `存活 ${item.score} 秒` }}
            </span>
          </li>
        </ol>
        <div v-if="gameStats" class="game-result-stats">
          <span>累计参加 <b>{{ gameStats.plays }}</b> 次</span>
          <span>升级 <b>{{ gameStats.level_ups }}</b> 次</span>
          <span>胜率 <b>{{ gameStats.win_rate }}%</b></span>
          <span>等级 <b>Lv.{{ gameStats.level }}</b></span>
        </div>
        <div class="game-card-actions">
          <button v-if="isHost" class="game-btn primary" type="button" @click="restartGame">
            再来一局
          </button>
          <span v-else class="game-card-wait">{{ resetLeft }} 秒后回到房间…</span>
          <button class="game-btn" type="button" @click="leave">离开展厅</button>
        </div>
      </div>
    </div>

    <!-- 已淘汰观战 -->
    <div v-if="phase === 'playing' && !alive && !results" class="game-spectate">
      你已淘汰 · 观战中
    </div>

    <!-- 提示 -->
    <transition name="game-fade">
      <div v-if="noticeText && !isBlind" class="game-notice">{{ noticeText }}</div>
    </transition>

    <!-- 致盲 -->
    <div v-if="isBlind" class="game-blind" role="alert">
      <span>致盲</span>
      <b>{{ blindLeft }}s</b>
    </div>

    <!-- 加载 -->
    <div v-if="loading" class="game-block">
      <div class="game-loading-inner">
        <span class="game-kicker">{{ arenaCode }}</span>
        <h2>正在进场</h2>
        <p>检查蜂窝结构，补充涂鸦颜料…</p>
        <div class="game-progress">
          <span :style="{ width: `${Math.round(progress * 100)}%` }"></span>
        </div>
        <span class="game-progress-num">{{ Math.round(progress * 100) }}%</span>
      </div>
    </div>

    <!-- 进房失败 -->
    <div v-if="!loading && error" class="game-block">
      <div class="game-card game-card-small">
        <span class="game-kicker">ROOM ERROR</span>
        <h2>没能进入房间</h2>
        <p class="game-card-text">{{ error }}</p>
        <div class="game-card-actions">
          <button class="game-btn primary" type="button" @click="boot">再试一次</button>
          <button class="game-btn" type="button" @click="leave">返回展厅</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped src="./GameView.css"></style>
