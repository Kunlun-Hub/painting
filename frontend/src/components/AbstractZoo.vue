<script setup lang="ts">
/**
 * 抽象动物园
 *
 * 数据：服务端返回每只生物的透明底 webp + 点赞数 / 点踩数。
 * 交互：
 *   - 点赞最多的那只成为「涂鸦之王」：头戴王冠 + 呼吸金光 + 金色粒子
 *   - 王与其它生物碰撞时，把对方一脚踢飞
 *   - 被踩最多的那只头顶乌云下雨：任何其它涂鸦撞到它，都会把它踢飞
 *   - 被踢飞的生物旋转飞出，落地回弹，然后眩晕几秒
 *   - 互动栏的「王的祝福」：点击后鼠标变成法杖，再点涂鸦，套上 20 小时的金色圣盾，
 *     期间不会被任何其它角色踢飞
 *   - 「驱散」：点击带圣盾的涂鸦，立即解除祝福
 *   - 「王的跟班」：头顶出现侍从铃铛，主动去找王贴贴；贴贴后获得 40 秒金光，
 *     金光期间会主动追着其它涂鸦踢，金光结束后再次去找王，持续 20 小时
 *   - 王者移动速度全场最慢，跟班比王者稍快
 */
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  triggerRef,
  watch,
} from 'vue';
import { useRouter } from 'vue-router';
import { api, HttpError } from '@/api/client';
import { authState } from '@/state/auth';
import { openAuth } from '@/ui/authModal';
import { toast } from '@/ui/toast';
import AppIcon from '@/components/AppIcon.vue';

interface ZooItem {
  id: number;
  title: string;
  author: string;
  like_count: number;
  dislike_count: number;
  blessed_until: number | null;
  follower_until: number | null;
  image_url: string;
}

type CreatureState = 'walk' | 'flying' | 'stunned';

interface Creature {
  id: number;
  title: string;
  author: string;
  imageUrl: string;
  likeCount: number;
  /** 是否王者（赞最多） */
  isKing: boolean;
  /** 是否乌云倒霉蛋（踩最多） */
  isCursed: boolean;
  dislikeCount: number;

  /** 是否处于「王的祝福」保护中 */
  blessed: boolean;
  /** 祝福到期时间（毫秒）；0 表示没有 */
  blessedUntil: number;

  /** 是否是「王的跟班」 */
  isFollower: boolean;
  /** 跟班到期时间（毫秒）；0 表示不是 */
  followerUntil: number;
  /** 贴贴后的 40 秒金光是否生效 */
  followerGlow: boolean;
  /** 金光结束时间（毫秒） */
  glowUntil: number;
  /** 金光结束后先离开王身边，避免原地无缝续光 */
  cuddleCooldown: number;
  /** 金光期间锁定的追击目标 id */
  followTargetId: number | null;

  w: number;
  h: number;
  /** 当前坐标（板内像素，左上角） */
  x: number;
  y: number;
  /** 巡逻速度（px/s） */
  vx: number;
  /** 朝向：1 向右，-1 向左 */
  dir: 1 | -1;

  /** 果冻挤压相位 */
  phase: number;
  bobPhase: number;
  bobSpeed: number;

  state: CreatureState;

  // ---- 飞行（抛物线飞向随机落点）----
  /** 飞行起点 */
  flyFromX: number;
  flyFromY: number;
  /** 飞行终点（随机落点） */
  flyToX: number;
  flyToY: number;
  /** 飞行总时长（秒） */
  flyDuration: number;
  /** 已飞行时间 */
  flyElapsed: number;
  /** 飞行最高点额外抬升（px） */
  flyArc: number;
  /** 旋转 */
  spin: number;
  spinV: number;

  /** 眩晕剩余秒数 */
  stunLeft: number;
  /** 眩晕总时长（用于进度） */
  stunTotal: number;
  /** 落地回弹的压扁量 */
  landSquash: number;
  /** 被踢冷却（避免连续踢同一只） */
  kickCooldown: number;
  /** 王者当前锁定的目标 id（避免每帧换目标导致来回横跳） */
  targetId: number | null;

  // ---- 踢击动作（王者踢出瞬间的拉伸）----
  /** 踢击动作剩余秒数（0 表示没有在踢） */
  kickAnimLeft: number;
  /** 踢击方向：1 向右，-1 向左 */
  kickAnimDir: number;
}

/** 王者速度：全场最慢 */
const KING_SPEED = 14;
/** 跟班速度：比王者稍快，能追上王贴贴 */
const FOLLOWER_SPEED = 18;
/** 贴贴后的金光持续 40 秒 */
const FOLLOWER_GLOW_MS = 40_000;

const router = useRouter();
const boardEl = ref<HTMLDivElement | null>(null);

const items = ref<ZooItem[]>([]);
const loading = ref(true);
const error = ref('');
const creatures = shallowRef<Creature[]>([]);
/** 王者的 id（赞最多，没有王者时为 null） */
const kingId = ref<number | null>(null);
/** 乌云倒霉蛋的 id（踩最多且至少 1 踩，没有时为 null） */
const cursedId = ref<number | null>(null);

// ---------- 王的祝福 / 跟班 / 驱散 ----------
type CastMode = 'bless' | 'follow' | 'dispel';

/** 当前施法模式：null 表示普通浏览 */
const castMode = ref<CastMode | null>(null);
/** 请求进行中，避免连点 */
const castBusy = ref(false);
/** 今日剩余次数（未登录时仅作为展示默认值，真正操作由服务端校验） */
const blessRemaining = ref(3);
const followRemaining = ref(3);
const dispelRemaining = ref(3);

/** 法杖光标位置（板内坐标） */
const wandX = ref(0);
const wandY = ref(0);
const pointerInside = ref(false);

const isActiveUser = computed(() => authState.user?.status === 'active');

/**
 * 王者粒子：预先算好每个光点的方向、距离、延迟、大小。
 *
 * 关键：位移不能用 % —— translate 的百分比相对「元素自身尺寸」，
 * 粒子只有几 px，56% 就是 2px，几乎不动。
 * 也不宜用固定 px —— 生物尺寸在不同屏幕上差别很大。
 *
 *  solución：用 CSS 自定义属性 --r（粒子散射半径，由生物尺寸决定），
 * 粒子位移用 calc() 结合三角函数算出的方向系数。
 */
function buildParticleList(
  count = 56,
  size: { min: number; max: number } = { min: 4, max: 8 },
) {
  const list: Array<{ id: number; style: Record<string, string> }> = [];
  for (let i = 0; i < count; i += 1) {
    // 围绕圆周均匀分布，再加随机抖动
    const angle = (360 / count) * i + (Math.random() - 0.5) * 14;
    const rad = (angle * Math.PI) / 180;
    // 方向系数（-1 ~ 1），长度系数 0.65 ~ 1.1 个半径
    const len = 0.65 + Math.random() * 0.45;
    const cx = Math.cos(rad) * len;
    const cy = Math.sin(rad) * len;

    list.push({
      id: i,
      style: {
        // 存方向系数，CSS 里用 calc(var(--r) * 系数) 得到真实位移
        '--cx': cx.toFixed(3),
        '--cy': cy.toFixed(3),
        '--delay': `${(Math.random() * 2.4).toFixed(2)}s`,
        '--duration': `${(2.4 + Math.random() * 1.6).toFixed(2)}s`,
        // 光点要小而密才像火花
        '--size': `${(size.min + Math.random() * (size.max - size.min)).toFixed(1)}px`,
        '--peak': `${(0.78 + Math.random() * 0.22).toFixed(2)}`,
      },
    });
  }
  return list;
}

const particleList = buildParticleList();
/** 跟班粒子比王者少、小、范围窄，只是贴着涂鸦的一圈小火花 */
const followerParticleList = buildParticleList(22, { min: 2, max: 3.4 });

/** 乌云下的雨滴：位置 / 延迟 / 时长随机，避免整齐划一 */
function buildRainDrops(count = 9) {
  const drops: Array<{ id: number; style: Record<string, string> }> = [];
  for (let i = 0; i < count; i += 1) {
    drops.push({
      id: i,
      style: {
        left: `${(6 + Math.random() * 88).toFixed(1)}%`,
        '--delay': `${(Math.random() * 0.9).toFixed(2)}s`,
        '--duration': `${(0.6 + Math.random() * 0.5).toFixed(2)}s`,
        '--length': `${(9 + Math.random() * 7).toFixed(0)}px`,
      },
    });
  }
  return drops;
}

const rainDrops = buildRainDrops();

let rafId = 0;
let lastTime = 0;
let lastTimedCheck = 0;
let resizeObserver: ResizeObserver | null = null;

// ---------- 尺寸 ----------

function boardSize(): { w: number; h: number } {
  const el = boardEl.value;
  if (!el) return { w: 800, h: 300 };
  return { w: el.clientWidth, h: el.clientHeight };
}

/** 生物显示尺寸：最大边 170px，且不超过板高的 34% */
/**
 * 生物显示尺寸。
 * 手机端板子窄，生物要更小，否则挤在一起看不清。
 */
function targetSize(boardH: number): number {
  const isNarrow = window.innerWidth <= 760;
  if (isNarrow) {
    // 手机：最大 88px，且不超过板高的 26%
    return Math.max(48, Math.min(88, boardH * 0.26));
  }
  // 桌面：最大 170px，不超过板高的 34%
  return Math.max(80, Math.min(170, boardH * 0.34));
}

/**
 * 读图片里「不透明像素」的包围盒（归一化到 0~1）。
 * 涂鸦图的画布四周是透明的，王冠要贴着真正画出来的内容放，
 * 不能按图片外框算，否则会叠在涂鸦身上。
 */
interface ContentBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
  centerX: number;
  centerY: number;
}

function imageContentBounds(img: HTMLImageElement): ContentBounds | null {
  try {
    const sampleW = Math.min(128, img.naturalWidth);
    if (!sampleW) return null;
    const sampleH = Math.max(1, Math.round((img.naturalHeight / img.naturalWidth) * sampleW));
    const canvas = document.createElement('canvas');
    canvas.width = sampleW;
    canvas.height = sampleH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, sampleW, sampleH);
    const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
    let minX = sampleW;
    let minY = sampleH;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < sampleH; y += 1) {
      for (let x = 0; x < sampleW; x += 1) {
        if (data[(y * sampleW + x) * 4 + 3] > 24) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0 || maxY < 0) return null;
    return {
      left: minX / sampleW,
      right: (maxX + 1) / sampleW,
      top: minY / sampleH,
      bottom: (maxY + 1) / sampleH,
      centerX: (minX + maxX + 1) / 2 / sampleW,
      centerY: (minY + maxY + 1) / 2 / sampleH,
    };
  } catch {
    // 跨域图片会污染 canvas，拿不到像素就退回默认位置
    return null;
  }
}

/**
 * 圣盾：正圆，按涂鸦「实际内容」的包围盒来定直径，紧贴边缘（只留 6% 间隙）。
 * 不能按图片外框算 —— 涂鸦图四周有大量透明留白，那样罩子会大出一大圈。
 */
function applyShieldGeometry(
  shield: HTMLElement,
  img: HTMLImageElement | null,
  w: number,
  h: number,
): void {
  const bounds = img ? imageContentBounds(img) : null;
  let d = Math.max(w, h) * 1.06;
  let cx = w / 2;
  let cy = h / 2;
  if (bounds) {
    const contentW = (bounds.right - bounds.left) * w;
    const contentH = (bounds.bottom - bounds.top) * h;
    d = Math.max(contentW, contentH) * 1.06;
    cx = bounds.centerX * w;
    cy = bounds.centerY * h;
  }
  shield.style.width = `${d.toFixed(1)}px`;
  shield.style.height = `${d.toFixed(1)}px`;
  shield.style.left = `${cx.toFixed(1)}px`;
  shield.style.top = `${cy.toFixed(1)}px`;
}

// ---------- 构建 ----------

function pickRoles(list: ZooItem[]): {
  kingId: number | null;
  cursedId: number | null;
} {
  // 被踩最多的成为「乌云倒霉蛋」；至少要有一脚才生效。
  // 并列时取列表里靠前的那只（接口按 updated_at 倒序）。
  let cursed: ZooItem | null = null;
  for (const item of list) {
    const d = item.dislike_count ?? 0;
    if (d > 0 && (!cursed || d > (cursed.dislike_count ?? 0))) cursed = item;
  }

  // 王者：赞最多；王冠和乌云不共存，所以倒霉蛋不参与评选。
  let best: ZooItem | null = null;
  for (const item of list) {
    if (cursed && item.id === cursed.id) continue;
    if (!best || item.like_count > best.like_count) best = item;
  }

  return {
    kingId: best ? best.id : null,
    cursedId: cursed ? cursed.id : null,
  };
}

async function buildCreatures(): Promise<void> {
  // 等一帧，确保板子已经完成布局（否则 clientHeight 可能为 0）
  if (!boardEl.value || boardEl.value.clientHeight === 0) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }

  const { w: boardW, h: boardH } = boardSize();
  const edge = targetSize(boardH);
  const list: Creature[] = [];
  const count = items.value.length;

  // 王者不随机分布：放在板子左侧 1/4 处，方便看到它巡逻
  const kingIndex = items.value.findIndex((i) => i.id === kingId.value);

  for (let index = 0; index < count; index += 1) {
    const item = items.value[index];
    const isKing = item.id === kingId.value;
    const isCursed = item.id === cursedId.value;
    const blessedUntil =
      item.blessed_until && item.blessed_until > Date.now() ? item.blessed_until : 0;
    const followerUntil =
      item.follower_until && item.follower_until > Date.now() ? item.follower_until : 0;
    // 王本身不能当跟班；如果某只跟班后来变成了王，跟班效果先挂起
    const isFollower = followerUntil > 0 && !isKing;

    // 初始 x：均匀铺开，王者固定在左侧
    let x: number;
    if (isKing) {
      x = Math.max(10, boardW * 0.12);
    } else {
      const slotW = boardW / Math.max(1, count);
      const slotStart = index * slotW;
      const slotInner = Math.max(0, slotW - edge - 12);
      x = slotStart + 6 + Math.random() * slotInner;
    }
    x = Math.max(6, Math.min(boardW - edge - 6, x));

    // 初始 y：避开王者，其它生物分布在板子中下部
    const usableTop = 16;
    const usableBottom = boardH - edge - 16;
    // 纵向分布：所有生物集中在板子中下部一条带内，
    // 这样王者和其它生物在纵向有足够重叠，碰撞才可能发生。
    const bandTop = usableTop + (usableBottom - usableTop) * 0.45;
    const bandBottom = usableBottom;
    const bandHeight = Math.max(0, bandBottom - bandTop);
    const y =
      bandTop +
      Math.random() * bandHeight * (isKing ? 0.5 : 1) +
      (isKing ? bandHeight * 0.2 : 0);

    list.push({
      id: item.id,
      title: item.title,
      author: item.author,
      imageUrl: item.image_url,
      likeCount: item.like_count,
      isKing,
      isCursed,
      dislikeCount: item.dislike_count ?? 0,
      blessed: blessedUntil > 0,
      blessedUntil,
      isFollower,
      followerUntil,
      followerGlow: false,
      glowUntil: 0,
      cuddleCooldown: 0,
      followTargetId: null,
      w: edge,
      h: edge,
      x,
      y: Math.max(4, Math.min(boardH - edge - 4, y)),
      // 王者全场最慢；跟班比王者稍快；其它涂鸦维持原来的随机速度
      vx: isKing ? KING_SPEED : isFollower ? FOLLOWER_SPEED : 16 + Math.random() * 24,
      dir: Math.random() > 0.5 ? 1 : -1,
      phase: Math.random() * Math.PI * 2,
      bobPhase: Math.random() * 100,
      bobSpeed: 0.6 + Math.random() * 0.7,
      state: 'walk',
      flyFromX: x,
      flyFromY: y,
      flyToX: x,
      flyToY: y,
      flyDuration: 0.9,
      flyElapsed: 0,
      flyArc: 0,
      spin: 0,
      spinV: 0,
      stunLeft: 0,
      stunTotal: 0,
      landSquash: 0,
      kickCooldown: 0,
      targetId: null,
      kickAnimLeft: 0,
      kickAnimDir: 1,
    });
  }

  creatures.value = list;

  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

  // 图片加载完成后按真实比例调整尺寸（避免变形）
  for (const c of creatures.value) {
    const img = new Image();
    img.onload = () => {
      const ratio = img.naturalWidth / img.naturalHeight || 1;
      // 这里重新取板高，避免组件初始挂载时尺寸未就绪
      const currentBoardH = boardEl.value?.clientHeight ?? boardH;
      const edgeW = targetSize(currentBoardH);
      let nw: number;
      let nh: number;
      if (ratio >= 1) {
        nw = edgeW;
        nh = edgeW / ratio;
      } else {
        nh = edgeW;
        nw = edgeW * ratio;
      }
      c.w = nw;
      c.h = nh;
      const el = boardEl.value?.querySelector<HTMLElement>(`[data-zoo-id="${c.id}"]`);
      if (el) {
        el.style.width = `${nw}px`;
        el.style.height = `${nh}px`;
        // 给粒子层写入散射半径（取较长边；范围要够大，粒子才铺得开）
        const parts = el.querySelector<HTMLElement>('.king-particles');
        if (parts) {
          const basis = Math.max(nw, nh) * 1.8;
          parts.style.setProperty('--r', `${basis.toFixed(1)}px`);
        }
        // 王冠：按涂鸦实际内容的上沿摆放，悬在涂鸦上方而不是压在身上
        const crown = el.querySelector<HTMLElement>('.crown');
        if (crown) {
          const bounds = imageContentBounds(img);
          const crownH = nw * 0.42 * (32 / 48);
          const contentTop = (bounds?.top ?? 0) * nh;
          const gap = Math.max(2, nh * 0.03);
          crown.style.top = `${(contentTop - crownH - gap).toFixed(1)}px`;
          if (bounds) crown.style.left = `${(bounds.centerX * nw).toFixed(1)}px`;
        }
        // 乌云：同样按内容上沿摆放，悬在头顶
        const cloud = el.querySelector<HTMLElement>('.rain-cloud');
        if (cloud) {
          const bounds = imageContentBounds(img);
          const cloudH = nw * 0.54 * (36 / 64);
          const contentTop = (bounds?.top ?? 0) * nh;
          const gap = Math.max(2, nh * 0.02);
          cloud.style.top = `${(contentTop - cloudH - gap).toFixed(1)}px`;
          if (bounds) cloud.style.left = `${(bounds.centerX * nw).toFixed(1)}px`;
        }
        // 圣盾：按涂鸦实际内容收紧，紧贴边缘
        const shield = el.querySelector<HTMLElement>('.holy-shield');
        if (shield) applyShieldGeometry(shield, img, nw, nh);
        // 跟班铃铛：贴在头顶；如果同时有乌云，就叠在乌云上方
        positionFollowerBadge(c);
      }
    };
    img.src = c.imageUrl;
  }
}

/** 跟班铃铛按涂鸦内容上沿摆放；有乌云时再往上叠一层 */
function positionFollowerBadge(c: Creature): void {
  const el = boardEl.value?.querySelector<HTMLElement>(`[data-zoo-id="${c.id}"]`);
  const img = el?.querySelector<HTMLImageElement>('.creature-art');
  const badge = el?.querySelector<HTMLElement>('.follower-badge');
  if (!img || !badge) return;

  const bounds = imageContentBounds(img);
  const badgeH = c.w * 0.3 * (46 / 40);
  const contentTop = (bounds?.top ?? 0) * c.h;
  const gap = Math.max(2, c.h * 0.03);

  let top = contentTop - badgeH - gap;
  if (c.isCursed) {
    const cloudH = c.w * 0.54 * (36 / 64);
    top -= cloudH + gap;
  }

  badge.style.top = `${top.toFixed(1)}px`;
  if (bounds) badge.style.left = `${(bounds.centerX * c.w).toFixed(1)}px`;
}

/**
 * 跟班金光粒子：逐颗按「涂鸦真实内容」的边缘计算位移，
 * 只比最外缘多出 6~12px，而不是统一飞出一个大圆。
 */
function sizeFollowerParticles(c: Creature): void {
  const el = boardEl.value?.querySelector<HTMLElement>(`[data-zoo-id="${c.id}"]`);
  const parts = el?.querySelector<HTMLElement>('.follower-particles');
  if (!parts) return;

  const img = el?.querySelector<HTMLImageElement>('.creature-art') ?? null;
  const bounds = img ? imageContentBounds(img) : null;

  // 粒子从涂鸦真实内容的中心迸出
  const centerX = (bounds?.centerX ?? 0.5) * c.w;
  const centerY = (bounds?.centerY ?? 0.5) * c.h;
  parts.style.left = `${centerX.toFixed(1)}px`;
  parts.style.top = `${centerY.toFixed(1)}px`;

  const contentW = bounds ? (bounds.right - bounds.left) * c.w : c.w;
  const contentH = bounds ? (bounds.bottom - bounds.top) * c.h : c.h;
  const halfW = Math.max(1, contentW / 2);
  const halfH = Math.max(1, contentH / 2);
  // 只比涂鸦最外缘多出一点点（6~12px），并且取较近的一边，
  // 保证再小的涂鸦粒子也不会飞得太远。
  const margin = Math.max(6, Math.min(12, Math.max(contentW, contentH) * 0.06));
  const radius = Math.min(halfW, halfH) + margin;

  for (const node of parts.querySelectorAll<HTMLElement>('i')) {
    const cx = Number.parseFloat(node.style.getPropertyValue('--cx')) || 0;
    const cy = Number.parseFloat(node.style.getPropertyValue('--cy')) || 0;
    const len = Math.hypot(cx, cy) || 1;
    node.style.setProperty('--dx', `${((cx / len) * radius).toFixed(1)}px`);
    node.style.setProperty('--dy', `${((cy / len) * radius).toFixed(1)}px`);
  }
}

/** 祝福成功后（圣盾是 v-if 新插入的）重新量一次尺寸和位置 */
function sizeShield(c: Creature): void {
  const el = boardEl.value?.querySelector<HTMLElement>(`[data-zoo-id="${c.id}"]`);
  const shield = el?.querySelector<HTMLElement>('.holy-shield');
  if (!shield) return;
  const img = el?.querySelector<HTMLImageElement>('.creature-art') ?? null;
  applyShieldGeometry(shield, img, c.w, c.h);
}

/** 按索引在板子高度内分层，尽量均匀 */
// ---------- 碰撞与踢飞 ----------

/** 两矩形是否重叠（留一点宽容度） */
function overlap(a: Creature, b: Creature): boolean {
  const pad = 6;
  return (
    a.x < b.x + b.w - pad &&
    a.x + a.w > b.x + pad &&
    a.y < b.y + b.h - pad &&
    a.y + a.h > b.y + pad
  );
}

/**
 * 把 target 踢飞。
 *
 * 改动要点：
 *  - 不再用「初速度 + 重力」最后统一摔到地面，而是随机选一个落点，
 *    在固定时长内沿抛物线飞过去，落点可以在板子任意位置。
 *  - 同时触发踢击者自己的「踢击拉伸」动作（王者或撞到倒霉蛋的普通涂鸦）。
 */
function kick(target: Creature, kicker: Creature, boardW: number, boardH: number): void {
  const dx = target.x + target.w / 2 - (kicker.x + kicker.w / 2);
  const dirSign = dx >= 0 ? 1 : -1;

  // ---- 随机落点：优先落在王者的前方，但允许任意方向 ----
  const maxX = Math.max(0, boardW - target.w);
  const maxY = Math.max(0, boardH - target.h - 12);

  // 60% 概率顺着踢出的方向，40% 完全随机
  const forward = Math.random() < 0.6;
  let landX: number;
  if (forward) {
    // 沿踢出方向飞 30%~75% 板宽
    const travel = boardW * (0.3 + Math.random() * 0.45);
    landX = target.x + dirSign * travel;
  } else {
    landX = Math.random() * maxX;
  }
  landX = Math.max(2, Math.min(maxX, landX));

  // 落点高度：随机，但避免刚好压在王者身上
  let landY = 8 + Math.random() * (maxY - 8);
  if (Math.abs(landX - kicker.x) < kicker.w && Math.abs(landY - kicker.y) < kicker.h) {
    landY = Math.min(maxY, kicker.y + kicker.h + 30);
  }

  const distance = Math.hypot(landX - target.x, landY - target.y);

  target.flyFromX = target.x;
  target.flyFromY = target.y;
  target.flyToX = landX;
  target.flyToY = landY;
  // 飞行时长：距离越远飞得越久，0.65~1.35 秒
  target.flyDuration = Math.max(0.65, Math.min(1.35, 0.6 + distance / 1200));
  target.flyElapsed = 0;
  // 抛物线拱高：距离的 18%~35%
  target.flyArc = Math.max(40, distance * (0.18 + Math.random() * 0.17));
  target.spin = 0;
  // 旋转：至少转 1 圈，最多 3 圈，方向随机
  const turns = 1 + Math.random() * 2;
  target.spinV = (Math.random() > 0.5 ? 1 : -1) * turns * Math.PI * 2 / target.flyDuration;
  target.state = 'flying';
  target.kickCooldown = 3;

  // ---- 王者踢击动作：朝踢出方向拉伸 ----
  kicker.kickAnimLeft = 0.26;
  kicker.kickAnimDir = dirSign;
}

/** 朝目标移动（2D，用于追王 / 追踢目标） */
function moveToward(c: Creature, target: Creature, speed: number, dt: number): void {
  const targetX = target.x + target.w / 2 - c.w / 2;
  const targetY = target.y + target.h / 2 - c.h / 2;
  const dx = targetX - c.x;
  const dy = targetY - c.y;
  const dist = Math.hypot(dx, dy) || 1;
  c.dir = dx >= 0 ? 1 : -1;
  const step = Math.min(dist, speed * dt);
  c.x += (dx / dist) * step;
  c.y += (dy / dist) * step;
}

/** 远离目标移动（金光结束后先离开王，避免原地无缝续光） */
function moveAway(c: Creature, target: Creature, speed: number, dt: number): void {
  const dx = c.x + c.w / 2 - (target.x + target.w / 2);
  const dy = c.y + c.h / 2 - (target.y + target.h / 2);
  const dist = Math.hypot(dx, dy) || 1;
  c.dir = dx >= 0 ? 1 : -1;
  const step = speed * dt;
  c.x += (dx / dist) * step;
  c.y += (dy / dist) * step;
}

/**
 * 金光期间选一个可以踢的目标：
 * 不能是王，不能是带圣盾的，不能是正在被踢冷却中的；优先保持当前目标。
 */
function findFollowerKickTarget(
  c: Creature,
  king: Creature | undefined,
): Creature | null {
  if (c.followTargetId != null) {
    const current = creatures.value.find((o) => o.id === c.followTargetId);
    if (
      current &&
      current !== c &&
      current !== king &&
      current.state === 'walk' &&
      !current.blessed &&
      current.kickCooldown <= 0
    ) {
      return current;
    }
  }

  let best: Creature | null = null;
  let bestDist = Infinity;
  for (const other of creatures.value) {
    if (other === c || other === king) continue;
    if (other.state !== 'walk' || other.blessed || other.kickCooldown > 0) continue;
    const d = Math.hypot(other.x - c.x, other.y - c.y);
    if (d < bestDist) {
      bestDist = d;
      best = other;
    }
  }
  c.followTargetId = best ? best.id : null;
  return best;
}

// ---------- 主循环 ----------

function tick(time: number): void {
  rafId = requestAnimationFrame(tick);
  if (!lastTime) {
    lastTime = time;
    return;
  }
  const dt = Math.min(0.05, (time - lastTime) / 1000);
  lastTime = time;

  // ---- 圣盾 / 跟班 / 金光到期检查（每秒一次，按本机时间判断） ----
  if (time - lastTimedCheck > 1000) {
    lastTimedCheck = time;
    const ts = Date.now();
    let changed = false;
    for (const c of creatures.value) {
      // 圣盾到期
      if (c.blessed && c.blessedUntil <= ts) {
        c.blessed = false;
        c.blessedUntil = 0;
        changed = true;
      }
      if (c.isFollower) {
        if (c.followerUntil <= ts) {
          // 跟班 20 小时到期
          c.isFollower = false;
          c.followerUntil = 0;
          c.followerGlow = false;
          c.glowUntil = 0;
          c.cuddleCooldown = 0;
          c.followTargetId = null;
          changed = true;
        } else if (c.followerGlow && c.glowUntil <= ts) {
          // 40 秒金光结束：先离开王身边，再重新去贴
          c.followerGlow = false;
          c.glowUntil = 0;
          c.cuddleCooldown = 2;
          c.followTargetId = null;
          changed = true;
        }
      }
    }
    if (changed) triggerRef(creatures);
  }

  const board = boardEl.value;
  if (!board) return;
  const boardW = board.clientWidth;
  const boardH = board.clientHeight;
  const nowSec = time / 1000;

  /** 王者引用（赞最多） */
  const king = creatures.value.find((c) => c.isKing);
  /** 乌云倒霉蛋（踩最多）：被任何其它涂鸦撞到都会被踢飞 */
  const cursed = creatures.value.find((c) => c.isCursed);

  for (const c of creatures.value) {
    // 冷却递减
    if (c.kickCooldown > 0) c.kickCooldown = Math.max(0, c.kickCooldown - dt);
    if (c.kickAnimLeft > 0) c.kickAnimLeft = Math.max(0, c.kickAnimLeft - dt);
    if (c.cuddleCooldown > 0) c.cuddleCooldown = Math.max(0, c.cuddleCooldown - dt);

    if (c.state === 'walk') {
      if (c.isKing) {
        // ---- 王者追击：锁定一个目标持续追，追到或被踢飞后再换 ----
        // 有圣盾的目标踢不动、跟班是自己的小弟，都不作为追击目标，
        // 否则王者会一直贴着它们做无用功。
        let target =
          creatures.value.find(
            (o) =>
              o.id === c.targetId && o.state === 'walk' && !o.blessed && !o.isFollower,
          ) ?? null;

        // 目标失效（被踢飞/不存在/刚获得圣盾/刚成为跟班）时，重新选最近的
        if (!target) {
          let nearestDist = Infinity;
          for (const other of creatures.value) {
            if (other === c || other.state !== 'walk' || other.blessed || other.isFollower)
              continue;
            const d = Math.hypot(other.x - c.x, other.y - c.y);
            if (d < nearestDist) {
              nearestDist = d;
              target = other;
            }
          }
          c.targetId = target ? target.id : null;
        }

        if (target) {
          const targetX = target.x + target.w / 2 - c.w / 2;
          const targetY = target.y + target.h / 2 - c.h / 2;
          const dx = targetX - c.x;
          const dy = targetY - c.y;
          const dist = Math.hypot(dx, dy) || 1;

          c.dir = dx >= 0 ? 1 : -1;
          // 王者速度：全场最慢（普通涂鸦 16~40）。
          // 王者是持续追击，其它生物随机游走，慢慢走总能撞上。
          const step = Math.min(dist, KING_SPEED * dt);
          c.x += (dx / dist) * step;
          c.y += (dy / dist) * step;
        } else {
          c.x += c.vx * c.dir * dt;
        }
      } else if (c.isFollower) {
        // ---- 王的跟班：主动找王贴贴 → 40 秒金光期间追着踢人 → 冷却后重新去贴 ----
        if (c.cuddleCooldown > 0) {
          // 金光刚结束：先离开王一点，避免立刻原地续光
          if (king) moveAway(c, king, FOLLOWER_SPEED, dt);
          else c.x += c.vx * c.dir * dt;
        } else if (c.followerGlow) {
          // 金光期间：追最近的涂鸦踢一脚（不能踢王）
          const target = findFollowerKickTarget(c, king);
          if (target) {
            moveToward(c, target, FOLLOWER_SPEED, dt);
            if (c.kickCooldown <= 0 && overlap(c, target)) {
              kick(target, c, boardW, boardH);
              c.kickCooldown = 3;
              c.followTargetId = null;
            }
          } else if (king) {
            // 没有可踢目标时贴着王待命
            moveToward(c, king, FOLLOWER_SPEED, dt);
          } else {
            c.x += c.vx * c.dir * dt;
          }
        } else if (king) {
          // 没有金光：主动去找王贴贴
          moveToward(c, king, FOLLOWER_SPEED, dt);
          if (overlap(c, king)) {
            c.followerGlow = true;
            c.glowUntil = Date.now() + FOLLOWER_GLOW_MS;
            c.followTargetId = null;
            triggerRef(creatures);
            // 粒子层是 v-if 新插入的，等 DOM 更新后按涂鸦尺寸设置散射半径
            void nextTick(() => sizeFollowerParticles(c));
          }
        } else {
          c.x += c.vx * c.dir * dt;
        }
      } else {
        c.x += c.vx * c.dir * dt;
      }

      const maxX = Math.max(0, boardW - c.w);
      if (c.x <= 0) {
        c.x = 0;
        c.dir = 1;
      } else if (c.x >= maxX) {
        c.x = maxX;
        c.dir = -1;
      }
      // 纵向夹紧
      c.y = Math.max(4, Math.min(boardH - c.h - 8, c.y));
    } else if (c.state === 'flying') {
      // ---- 抛物线飞行到随机落点 ----
      c.flyElapsed += dt;
      const t = Math.min(1, c.flyElapsed / c.flyDuration);

      // 水平/竖直用缓动插值
      const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      c.x = c.flyFromX + (c.flyToX - c.flyFromX) * ease;
      let y = c.flyFromY + (c.flyToY - c.flyFromY) * ease;
      // 叠加抛物线拱起（t=0.5 时最高）
      y -= Math.sin(Math.PI * t) * c.flyArc;
      c.y = y;

      c.spin += c.spinV * dt;

      if (t >= 1) {
        // 抵达落点：进入眩晕
        c.x = c.flyToX;
        c.y = c.flyToY;
        c.spin = 0;
        c.spinV = 0;
        c.state = 'stunned';
        c.stunTotal = 3 + Math.random() * 1.5;
        c.stunLeft = c.stunTotal;
        c.landSquash = 0.3;
      }
    } else if (c.state === 'stunned') {
      // ---- 落地眩晕 ----
      c.stunLeft -= dt;
      c.landSquash *= 0.9; // 回弹恢复
      if (c.stunLeft <= 0) {
        c.state = 'walk';
        c.dir = c.x > boardW / 2 ? -1 : 1;
        c.landSquash = 0;
      }
    }

    // ---- 乌云倒霉蛋：任何其它涂鸦撞到它，都会踢它一脚 ----
    // 圣盾优先：祝福中的涂鸦不会被踢飞，但头顶的乌云和雨照常保留。
    if (
      cursed &&
      cursed !== c &&
      !cursed.blessed &&
      // 跟班是王的小弟：王撞到「跟班倒霉蛋」也不踢它
      !(cursed.isFollower && c.isKing) &&
      cursed.state === 'walk' &&
      c.state === 'walk' &&
      cursed.kickCooldown <= 0 &&
      overlap(c, cursed)
    ) {
      kick(cursed, c, boardW, boardH);
      cursed.kickCooldown = 3;
    }

    // ---- 碰撞：王者踢飞其它 ----
    // 有圣盾的目标免疫；跟班是王的自己人，不会被王踢。
    if (
      king &&
      king !== c &&
      !c.blessed &&
      !c.isFollower &&
      king.state === 'walk' &&
      c.state === 'walk' &&
      c.kickCooldown <= 0 &&
      overlap(king, c)
    ) {
      kick(c, king, boardW, boardH);
      c.kickCooldown = 3;
      // 踢飞后王者重新选目标
      king.targetId = null;
    }
  }

  // ---- 应用样式 ----
  const nodes = board.querySelectorAll<HTMLElement>('.creature');
  for (const el of nodes) {
    const id = Number(el.dataset.zooId);
    const c = creatures.value.find((item) => item.id === id);
    if (!c) continue;

    let transform: string;

    if (c.state === 'walk') {
      const wob = Math.sin(nowSec * (5 + c.bobSpeed) + c.phase);
      const stretch = 1 + wob * 0.07;
      const squash = 1 - wob * 0.07;
      const bobY = Math.sin(nowSec * c.bobSpeed + c.bobPhase) * 5;
      const flipX = c.dir === -1 ? -1 : 1;

      // 踢击动作：短暂向踢出方向拉伸（前伸）+ 压扁，形成「一脚踹出」的动势
      let kickScaleX = 1;
      let kickScaleY = 1;
      let kickShift = 0;
      if (c.kickAnimLeft > 0) {
        // 0.26s 内由强到弱
        const p = c.kickAnimLeft / 0.26; // 1 → 0
        // 前 40% 迅速拉伸，后 60% 回弹
        const bulge = p > 0.6 ? (1 - p) / 0.4 : p / 0.6;
        kickScaleX = 1 + bulge * 0.55;
        kickScaleY = 1 - bulge * 0.28;
        kickShift = c.kickAnimDir * bulge * 14;
      }

      transform =
        `translate3d(${(c.x + kickShift).toFixed(2)}px, ${(c.y + bobY).toFixed(2)}px, 0) ` +
        `scale(${flipX}, 1) ` +
        `scale(${(stretch * kickScaleX).toFixed(4)}, ${(squash * kickScaleY).toFixed(4)})`;
      el.style.opacity = '1';
    } else if (c.state === 'flying') {
      // 沿飞行方向倾斜，配合旋转更有「被踹飞」的感觉
      transform =
        `translate3d(${c.x.toFixed(2)}px, ${c.y.toFixed(2)}px, 0) ` +
        `rotate(${(c.spin * 180) / Math.PI}deg)`;
      el.style.opacity = '1';
    } else {
      // ---- 眩晕：明显左右摇晃 + 轻微旋转 + 压扁回弹 ----
      const t = c.stunTotal > 0 ? 1 - c.stunLeft / c.stunTotal : 1;
      // 晃动幅度随时间衰减
      const decay = Math.max(0.25, 1 - t);
      const shake = Math.sin(nowSec * 16) * 7 * decay;
      const tilt = Math.sin(nowSec * 9) * 6 * decay; // 左右倾斜角度
      const sq = 1 - c.landSquash;
      transform =
        `translate3d(${(c.x + shake).toFixed(2)}px, ${c.y.toFixed(2)}px, 0) ` +
        `rotate(${tilt.toFixed(2)}deg) ` +
        `scale(${(1 + c.landSquash * 0.9).toFixed(3)}, ${sq.toFixed(3)})`;
      el.style.opacity = '0.95';
    }

    el.style.transform = transform;

    // 状态类由这里直接维护（creatures 是 shallowRef，模板不会因内部字段变化而重渲染）
    el.classList.toggle('flying', c.state === 'flying');
    el.classList.toggle('stunned', c.state === 'stunned');
  }
}

// ---------- 数据加载 ----------

async function loadZoo(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const res = await api.zoo();
    const raw = res.items as unknown as ZooItem[];
    const picked = pickRoles(raw);
    kingId.value = picked.kingId;
    cursedId.value = picked.cursedId;
    items.value = raw;
    await buildCreatures();
  } catch (err) {
    error.value = '动物园暂时打不开';
    console.warn('动物园加载失败', err);
  } finally {
    loading.value = false;
  }
}

function openArtwork(id: number): void {
  void router.push(`/artwork/${id}`);
}

// ---------- 王的祝福 / 驱散：交互 ----------

/** 拉取今日剩余次数；失败就保留默认值，真正操作时服务端还会校验 */
async function loadQuota(): Promise<void> {
  if (!isActiveUser.value) return;
  try {
    const [bless, follow] = await Promise.all([api.blessingQuota(), api.followerQuota()]);
    blessRemaining.value = bless.bless_remaining;
    dispelRemaining.value = bless.dispel_remaining;
    followRemaining.value = follow.follow_remaining;
  } catch {
    // 静默失败，不打断动物园
  }
}

/** 未登录 / 未审核时弹登录或提示 */
function ensureActive(): boolean {
  if (!authState.user) {
    openAuth('login');
    toast('登录后才能使用互动栏');
    return false;
  }
  if (authState.user.status !== 'active') {
    toast(
      authState.user.status === 'pending'
        ? '账号审核通过后才能使用互动栏'
        : '当前账号暂时无法使用互动栏',
    );
    return false;
  }
  return true;
}

function cancelCast(): void {
  castMode.value = null;
  pointerInside.value = false;
}

function toggleCastMode(mode: CastMode): void {
  if (!ensureActive()) return;

  if (castMode.value === mode) {
    cancelCast();
    return;
  }
  if (mode === 'bless' && blessRemaining.value <= 0) {
    toast('今天的 3 次「王的祝福」已经用完，明天再来吧');
    return;
  }
  if (mode === 'dispel' && dispelRemaining.value <= 0) {
    toast('今天的 3 次「驱散」已经用完，明天再来吧');
    return;
  }
  if (mode === 'follow' && followRemaining.value <= 0) {
    toast('今天的 3 次「王的跟班」已经用完，明天再来吧');
    return;
  }

  castMode.value = mode;
  pointerInside.value = false;
  toast(
    mode === 'bless'
      ? '法杖已就绪：点击一只涂鸦施加王的祝福'
      : mode === 'follow'
        ? '跟班模式：点击一只涂鸦，让它去找王贴贴'
        : '驱散模式：点击带圣盾或侍从铃铛的涂鸦',
  );
}

/** 同步回 items，保证窗口 resize 重建生物时不丢祝福状态 */
function setItemBlessing(id: number, blessedUntil: number | null): void {
  const item = items.value.find((i) => i.id === id);
  if (item) item.blessed_until = blessedUntil;
}

/** 同步回 items，保证窗口 resize 重建生物时不丢跟班状态 */
function setItemFollower(id: number, followerUntil: number | null): void {
  const item = items.value.find((i) => i.id === id);
  if (item) item.follower_until = followerUntil;
}

async function applyCast(c: Creature): Promise<void> {
  const mode = castMode.value;
  if (!mode || castBusy.value) return;

  if (mode === 'dispel' && !c.blessed && !c.isFollower) {
    toast('这只涂鸦身上没有可驱散的效果');
    return;
  }
  if (mode === 'follow' && c.isKing) {
    toast('王不需要当跟班，换一只涂鸦吧');
    return;
  }

  castBusy.value = true;
  try {
    if (mode === 'follow') {
      const res = await api.follow(c.id);
      c.isFollower = true;
      c.followerUntil = res.follower_until;
      c.followerGlow = false;
      c.glowUntil = 0;
      c.cuddleCooldown = 0;
      c.followTargetId = null;
      // 跟班比王快一点，才能追上王贴贴
      c.vx = FOLLOWER_SPEED;
      followRemaining.value = res.follow_remaining;
      setItemFollower(c.id, res.follower_until);
      triggerRef(creatures);
      toast(`「${c.title}」成为王的跟班，会主动去找王贴贴`);
      await nextTick();
      positionFollowerBadge(c);
      cancelCast();
      return;
    }

    if (mode === 'bless') {
      const res = await api.bless(c.id);
      c.blessed = Boolean(res.blessed_until && res.blessed_until > Date.now());
      c.blessedUntil = res.blessed_until ?? 0;
      setItemBlessing(c.id, res.blessed_until);
      blessRemaining.value = res.bless_remaining;
      dispelRemaining.value = res.dispel_remaining;
      // creatures 是 shallowRef，内部字段变化要手动通知模板
      triggerRef(creatures);
      toast(`「${c.title}」获得王的祝福，20 小时内不会被踢飞`);
      await nextTick();
      sizeShield(c);
    } else {
      const res = await api.dispel(c.id);
      // 一次驱散同时清掉圣盾和跟班
      c.blessed = false;
      c.blessedUntil = 0;
      c.isFollower = false;
      c.followerUntil = 0;
      c.followerGlow = false;
      c.glowUntil = 0;
      c.cuddleCooldown = 0;
      c.followTargetId = null;
      if (res.cleared_follower) c.vx = 16 + Math.random() * 24;
      setItemBlessing(c.id, null);
      setItemFollower(c.id, null);
      blessRemaining.value = res.bless_remaining;
      dispelRemaining.value = res.dispel_remaining;
      triggerRef(creatures);

      const names: string[] = [];
      if (res.cleared_blessing) names.push('王的祝福');
      if (res.cleared_follower) names.push('跟班');
      toast(
        names.length
          ? `「${c.title}」的${names.join('和')}效果已被驱散`
          : `「${c.title}」身上没有可驱散的效果`,
      );
    }
    cancelCast();
  } catch (err) {
    if (err instanceof HttpError) {
      toast(err.message);
      if (err.status === 401) openAuth('login');
      if (err.status === 429) void loadQuota();
    } else {
      toast(
        mode === 'bless'
          ? '祝福失败，请稍后再试'
          : mode === 'follow'
            ? '设置跟班失败，请稍后再试'
            : '驱散失败，请稍后再试',
      );
    }
  } finally {
    castBusy.value = false;
  }
}

/** 施法模式下点生物 = 施法；普通模式 = 打开作品详情 */
function onCreatureClick(c: Creature): void {
  if (castMode.value) {
    void applyCast(c);
    return;
  }
  openArtwork(c.id);
}

/** 点板子空白处取消施法 */
function onBoardClick(): void {
  if (castMode.value) cancelCast();
}

function onBoardPointerMove(event: PointerEvent): void {
  if (!castMode.value) return;
  const rect = boardEl.value?.getBoundingClientRect();
  if (!rect) return;
  wandX.value = event.clientX - rect.left;
  wandY.value = event.clientY - rect.top;
  pointerInside.value = true;
}

function onBoardPointerLeave(): void {
  pointerInside.value = false;
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && castMode.value) cancelCast();
}

// 登录 / 退出后同步次数
watch(
  () => authState.user?.status ?? null,
  (status) => {
    if (status === 'active') {
      void loadQuota();
    } else {
      blessRemaining.value = 3;
      followRemaining.value = 3;
      dispelRemaining.value = 3;
      if (castMode.value) cancelCast();
    }
  },
);

onMounted(async () => {
  await loadZoo();
  if (isActiveUser.value) void loadQuota();
  rafId = requestAnimationFrame(tick);
  document.addEventListener('keydown', onKeydown);

  if (typeof ResizeObserver !== 'undefined' && boardEl.value) {
    let lastW = boardEl.value.clientWidth;
    resizeObserver = new ResizeObserver(() => {
      const w = boardEl.value?.clientWidth ?? 0;
      if (Math.abs(w - lastW) / Math.max(1, lastW) > 0.1) {
        lastW = w;
        void buildCreatures();
      }
    });
    resizeObserver.observe(boardEl.value);
  }
});

onBeforeUnmount(() => {
  cancelAnimationFrame(rafId);
  resizeObserver?.disconnect();
  document.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <section class="zoo">
    <div
      ref="boardEl"
      class="zoo-board"
      :class="{
        empty: !loading && creatures.length === 0,
        casting: castMode !== null,
        'cast-dispel': castMode === 'dispel',
        'cast-follow': castMode === 'follow',
      }"
      @pointermove="onBoardPointerMove"
      @pointerleave="onBoardPointerLeave"
      @click="onBoardClick"
    >
      <div v-if="loading" class="zoo-placeholder">动物园开馆中…</div>
      <div v-else-if="error" class="zoo-placeholder">{{ error }}</div>
      <div v-else-if="creatures.length === 0" class="zoo-placeholder">
        还没有小生物，去创作台画一只吧
      </div>

      <template v-else>
        <div
          v-for="c in creatures"
          :key="c.id"
          class="creature"
          :class="{
            king: c.isKing,
            cursed: c.isCursed,
            blessed: c.blessed,
            follower: c.isFollower,
            glowing: c.followerGlow,
          }"
          :data-zoo-id="c.id"
          :style="{ width: `${c.w}px`, height: `${c.h}px` }"
          :title="`${c.title} · @${c.author} · 赞 ${c.likeCount} · 踩 ${c.dislikeCount}${c.blessed ? ' · 圣盾保护中' : ''}${c.isFollower ? ' · 王的跟班' : ''}${c.followerGlow ? ' · 金光中' : ''}`"
        >
          <!-- 王者光环 -->
          <span v-if="c.isKing" class="king-glow" aria-hidden="true"></span>

          <!-- 王者粒子：向外飘散的金色光点 -->
          <span v-if="c.isKing" class="king-particles" aria-hidden="true">
            <i v-for="p in particleList" :key="p.id" :style="p.style"></i>
          </span>

          <img class="creature-art" :src="c.imageUrl" :alt="c.title" draggable="false" />

          <!-- 王的跟班：贴贴后的 40 秒，围绕涂鸦迸发的金色粒子 -->
          <span v-if="c.followerGlow" class="follower-particles" aria-hidden="true">
            <i v-for="p in followerParticleList" :key="p.id" :style="p.style"></i>
          </span>

          <!-- 王的祝福：金色球形圣盾 -->
          <span v-if="c.blessed" class="holy-shield" aria-hidden="true"></span>

          <!-- 王冠 -->
          <svg
            v-if="c.isKing"
            class="crown"
            viewBox="0 0 48 32"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="crownGold" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#ffe9a8" />
                <stop offset="45%" stop-color="#f0c14b" />
                <stop offset="100%" stop-color="#c9962a" />
              </linearGradient>
            </defs>
            <path
              d="M4 27 L6 9 L15 17 L24 4 L33 17 L42 9 L44 27 Z"
              fill="url(#crownGold)"
              stroke="#8a6516"
              stroke-width="1.4"
              stroke-linejoin="round"
            />
            <circle cx="24" cy="4" r="2.4" fill="#fff6d8" stroke="#8a6516" stroke-width="1" />
            <circle cx="6" cy="9" r="1.9" fill="#fff6d8" stroke="#8a6516" stroke-width="1" />
            <circle cx="42" cy="9" r="1.9" fill="#fff6d8" stroke="#8a6516" stroke-width="1" />
            <rect x="4" y="26" width="40" height="4.6" rx="1.4" fill="url(#crownGold)" stroke="#8a6516" stroke-width="1.2" />
          </svg>

          <!-- 乌云倒霉蛋：头顶乌云 + 下雨 -->
          <span v-if="c.isCursed" class="rain-cloud" aria-hidden="true">
            <svg viewBox="0 0 64 36">
              <defs>
                <linearGradient id="cloudGray" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#7a7788" />
                  <stop offset="100%" stop-color="#383643" />
                </linearGradient>
              </defs>
              <g fill="url(#cloudGray)">
                <ellipse cx="18" cy="24" rx="13" ry="9" />
                <ellipse cx="33" cy="17" rx="16" ry="11" />
                <ellipse cx="48" cy="24" rx="12" ry="8" />
                <rect x="6" y="24" width="52" height="9" rx="4.5" />
              </g>
              <ellipse cx="33" cy="11" rx="11" ry="5" fill="rgba(255,255,255,0.10)" />
            </svg>
            <span class="drops">
              <i v-for="d in rainDrops" :key="d.id" :style="d.style"></i>
            </span>
          </span>

          <!-- 王的跟班：头顶侍从铃铛 -->
          <span v-if="c.isFollower" class="follower-badge" aria-hidden="true">
            <svg viewBox="0 0 40 46">
              <defs>
                <linearGradient id="followerGold" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#fff2bd" />
                  <stop offset="45%" stop-color="#f5c94f" />
                  <stop offset="100%" stop-color="#c9962a" />
                </linearGradient>
              </defs>
              <!-- 提环 -->
              <circle cx="20" cy="6" r="3.6" fill="none" stroke="#f5c94f" stroke-width="2.4" />
              <!-- 侍从领结 -->
              <path d="M20 12.5 L11 8.5 L11 16.5 Z" fill="#ff9bb8" stroke="#b34d6e" stroke-width="0.9" stroke-linejoin="round" />
              <path d="M20 12.5 L29 8.5 L29 16.5 Z" fill="#ff9bb8" stroke="#b34d6e" stroke-width="0.9" stroke-linejoin="round" />
              <circle cx="20" cy="12.5" r="2.6" fill="#ffd0dd" stroke="#b34d6e" stroke-width="0.9" />
              <!-- 铃身 -->
              <path
                d="M9 34 C9 22 12 17 20 17 C28 17 31 22 31 34 Z"
                fill="url(#followerGold)"
                stroke="#8a6516"
                stroke-width="1.4"
                stroke-linejoin="round"
              />
              <!-- 铃口 -->
              <rect x="7.5" y="33.5" width="25" height="4.4" rx="2.2" fill="url(#followerGold)" stroke="#8a6516" stroke-width="1.2" />
              <!-- 铃舌 -->
              <circle cx="20" cy="41" r="3" fill="url(#followerGold)" stroke="#8a6516" stroke-width="1.2" />
              <!-- 高光 -->
              <ellipse cx="14" cy="24" rx="3.2" ry="5.2" fill="#fffdf0" opacity="0.55" transform="rotate(-16 14 24)" />
            </svg>
          </span>

          <!-- 眩晕星星：常驻 DOM，由 .stunned 类控制显隐 -->
          <span class="stun-stars" aria-hidden="true">
            <span>✦</span><span>✧</span><span>✦</span><span>✧</span>
          </span>

          <span class="creature-hit" @click.stop="onCreatureClick(c)"></span>
        </div>
      </template>

      <!-- 施法光标：跟着鼠标的法杖 / 驱散光点 -->
      <span
        v-if="castMode && pointerInside"
        class="wand-cursor"
        :class="castMode"
        :style="{ transform: `translate3d(${wandX}px, ${wandY}px, 0)` }"
        aria-hidden="true"
      >
        <span class="wand-glyph">
          <AppIcon
            :name="castMode === 'bless' ? 'wand' : castMode === 'follow' ? 'bell' : 'sparkle'"
            :size="40"
          />
        </span>
      </span>

      <div class="zoo-floor" aria-hidden="true"></div>
    </div>

    <!-- 动物园下方互动栏 -->
    <div class="zoo-toolbar">
      <div class="zoo-tools">
        <button
          class="zoo-tool bless"
          :class="{ active: castMode === 'bless' }"
          :disabled="castBusy"
          @click="toggleCastMode('bless')"
        >
          <AppIcon name="wand" :size="16" />
          <span class="tool-label">王的祝福</span>
          <span v-if="isActiveUser" class="tool-count">{{ blessRemaining }}</span>
        </button>
        <button
          class="zoo-tool follow"
          :class="{ active: castMode === 'follow' }"
          :disabled="castBusy"
          @click="toggleCastMode('follow')"
        >
          <AppIcon name="bell" :size="16" />
          <span class="tool-label">王的跟班</span>
          <span v-if="isActiveUser" class="tool-count">{{ followRemaining }}</span>
        </button>
        <button
          class="zoo-tool dispel"
          :class="{ active: castMode === 'dispel' }"
          :disabled="castBusy"
          @click="toggleCastMode('dispel')"
        >
          <AppIcon name="sparkle" :size="16" />
          <span class="tool-label">驱散</span>
          <span v-if="isActiveUser" class="tool-count">{{ dispelRemaining }}</span>
        </button>
      </div>
      <p class="zoo-tip">
        <template v-if="castMode === 'bless'">点击一只涂鸦施加 20 小时圣盾（Esc 取消）</template>
        <template v-else-if="castMode === 'follow'">点击一只涂鸦，让它去找王贴贴（Esc 取消）</template>
        <template v-else-if="castMode === 'dispel'">点击带圣盾或铃铛的涂鸦（Esc 取消）</template>
        <template v-else-if="!isActiveUser">登录后可互动</template>
        <template v-else>每日各 3 次</template>
      </p>
    </div>
  </section>
</template>

<style scoped>
.zoo {
  padding: 18px 0 8px;
}

.zoo-board {
  position: relative;
  height: clamp(460px, calc(100vh - 350px), 700px);
  border-radius: var(--radius-lg);
  overflow: hidden;
  border: 1px solid var(--line);
  background-color: #0e0c12;
  background-image:
    linear-gradient(180deg, rgba(11, 10, 15, 0.15), rgba(11, 10, 15, 0.45)),
    url('/zoo-bg.webp');
  background-size: 100% 100%, cover;
  background-position: center, center;
  background-repeat: no-repeat;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03);
  contain: layout paint;
}

.zoo-board.empty {
  display: flex;
  align-items: center;
  justify-content: center;
}

/* 亮色主题：动物园切换为白天场景 */
html[data-theme='light'] .zoo-board {
  background-color: #e9edf3;
  background-image:
    linear-gradient(
      180deg,
      rgba(176, 208, 236, 0.36) 0%,
      rgba(196, 220, 241, 0.14) 46%,
      rgba(255, 246, 226, 0.1) 62%,
      rgba(255, 238, 206, 0.2) 100%
    ),
    url('/zoo-bg-light.webp');
  border-color: rgba(36, 31, 25, 0.16);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.72);
}

html[data-theme='light'] .zoo-placeholder {
  background: rgba(255, 253, 248, 0.86);
  border-color: var(--line-strong);
}

html[data-theme='light'] .creature-art {
  filter:
    drop-shadow(0 0 1px rgba(36, 31, 25, 0.32))
    drop-shadow(0 6px 12px rgba(60, 45, 25, 0.18));
}

html[data-theme='light'] .zoo-floor {
  background: linear-gradient(180deg, transparent, rgba(120, 100, 60, 0.06));
  border-top-color: rgba(36, 31, 25, 0.1);
}

html[data-theme='light'] .wand-cursor { color: #8a6516; }
html[data-theme='light'] .wand-cursor.dispel { color: #2c628f; }
html[data-theme='light'] .wand-cursor.follow { color: #9a4a1c; }

/* 施法模式下隐藏系统鼠标，改用跟随的法杖 */
.zoo-board.casting,
.zoo-board.casting .creature-hit {
  cursor: none;
}

.wand-cursor {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 30;
  margin: -20px 0 0 -20px;
  color: #ffe8a8;
  line-height: 1;
  pointer-events: none;
  filter:
    drop-shadow(0 0 10px rgba(255, 230, 140, 0.9))
    drop-shadow(0 0 22px rgba(255, 190, 40, 0.45))
    drop-shadow(0 4px 8px rgba(0, 0, 0, 0.65));
  will-change: transform;
}

/* 法杖底下垫一层柔光，避免金色涂鸦上只看到一根细线 */
.wand-cursor::before {
  content: '';
  position: absolute;
  left: 4px;
  top: 4px;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: radial-gradient(
    circle,
    rgba(255, 240, 170, 0.42) 0%,
    rgba(255, 205, 70, 0.16) 45%,
    rgba(255, 190, 40, 0) 70%
  );
  filter: blur(1.5px);
  z-index: -1;
}

.wand-cursor .wand-glyph {
  display: block;
  transform: rotate(-28deg);
  animation: wand-pulse 1s ease-in-out infinite;
}

.wand-cursor.dispel {
  color: #cfe9ff;
  filter:
    drop-shadow(0 0 10px rgba(170, 225, 255, 0.9))
    drop-shadow(0 0 22px rgba(100, 175, 255, 0.5))
    drop-shadow(0 4px 8px rgba(0, 0, 0, 0.65));
}

.wand-cursor.dispel::before {
  background: radial-gradient(
    circle,
    rgba(200, 235, 255, 0.45) 0%,
    rgba(120, 190, 255, 0.18) 45%,
    rgba(100, 170, 255, 0) 70%
  );
}

.wand-cursor.dispel .wand-glyph {
  transform: rotate(0deg);
}

/* 跟班模式：暖金色铃铛 */
.wand-cursor.follow {
  color: #ffe0bd;
  filter:
    drop-shadow(0 0 10px rgba(255, 226, 140, 0.9))
    drop-shadow(0 0 22px rgba(255, 150, 110, 0.45))
    drop-shadow(0 4px 8px rgba(0, 0, 0, 0.65));
}

.wand-cursor.follow::before {
  background: radial-gradient(
    circle,
    rgba(255, 240, 190, 0.45) 0%,
    rgba(255, 180, 110, 0.18) 45%,
    rgba(255, 160, 80, 0) 70%
  );
}

.wand-cursor.follow .wand-glyph {
  transform: rotate(-8deg);
}

@keyframes wand-pulse {
  0%, 100% { scale: 1; }
  50% { scale: 1.12; }
}

.zoo-placeholder {
  color: var(--ink-2);
  font-size: 13px;
  padding: 10px 18px;
  border-radius: 999px;
  background: rgba(10, 9, 13, 0.72);
  backdrop-filter: blur(6px);
  border: 1px solid var(--line);
}

.creature {
  position: absolute;
  left: 0;
  top: 0;
  transform-origin: 50% 50%;
  will-change: transform, opacity;
  pointer-events: none;
}


.creature-art {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: contain;
  filter: drop-shadow(0 6px 14px rgba(0, 0, 0, 0.45));
  pointer-events: none;
  user-select: none;
  position: relative;
  z-index: 2;
}

/* ---------- 王的祝福：金色球形圣盾 ---------- */
.holy-shield {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 100%;
  height: 100%;
  transform: translate(-50%, -50%);
  /* 在涂鸦之上、王冠/乌云之下；不挡点击（点击层 z-index 更高） */
  z-index: 3;
  pointer-events: none;
  border-radius: 50%;
  background:
    radial-gradient(
      circle at 32% 26%,
      rgba(255, 255, 255, 0.55) 0%,
      rgba(255, 248, 205, 0.18) 16%,
      rgba(255, 235, 150, 0) 34%
    ),
    radial-gradient(
      circle at 50% 50%,
      rgba(255, 230, 130, 0.03) 0%,
      rgba(255, 215, 90, 0.07) 48%,
      rgba(255, 200, 60, 0.18) 72%,
      rgba(255, 180, 30, 0.45) 94%,
      rgba(255, 170, 20, 0.62) 100%
    );
  border: 2px solid rgba(255, 224, 130, 0.72);
  box-shadow:
    0 0 12px rgba(255, 220, 100, 0.55),
    0 0 28px rgba(255, 195, 55, 0.35),
    inset 0 0 20px rgba(255, 230, 150, 0.22),
    inset 0 0 5px rgba(255, 255, 235, 0.35);
  animation: shield-breathe 2.8s ease-in-out infinite;
  will-change: transform, opacity;
}

/* 左上角高光：让圆罩看起来有玻璃球体积感 */
.holy-shield::before {
  content: '';
  position: absolute;
  left: 15%;
  top: 9%;
  width: 44%;
  height: 24%;
  border-radius: 50%;
  background: radial-gradient(
    ellipse at center,
    rgba(255, 255, 255, 0.9) 0%,
    rgba(255, 255, 255, 0) 70%
  );
  transform: rotate(-26deg);
  opacity: 0.8;
  filter: blur(0.5px);
}

/* 沿球面缓慢转动的金色反光 */
.holy-shield::after {
  content: '';
  position: absolute;
  inset: -2%;
  border-radius: 50%;
  background: conic-gradient(
    from 0deg,
    rgba(255, 245, 180, 0) 0deg,
    rgba(255, 245, 180, 0.42) 34deg,
    rgba(255, 245, 180, 0) 86deg,
    rgba(255, 245, 180, 0) 210deg,
    rgba(255, 245, 180, 0.3) 268deg,
    rgba(255, 245, 180, 0) 330deg,
    rgba(255, 245, 180, 0) 360deg
  );
  -webkit-mask-image: radial-gradient(
    circle,
    transparent 59%,
    #000 68%,
    #000 88%,
    transparent 97%
  );
  mask-image: radial-gradient(
    circle,
    transparent 59%,
    #000 68%,
    #000 88%,
    transparent 97%
  );
  animation: shield-spin 7s linear infinite;
}

@keyframes shield-breathe {
  0%, 100% {
    transform: translate(-50%, -50%) scale(0.98);
    opacity: 0.88;
  }
  50% {
    transform: translate(-50%, -50%) scale(1.04);
    opacity: 1;
  }
}

@keyframes shield-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

/* 光环：散射状光线（不是模糊的一坨） */
.king-glow {
  position: absolute;
  left: 50%;
  top: 52%;
  width: 200%;
  height: 200%;
  transform: translate(-50%, -50%);
  pointer-events: none;
  z-index: 1;
  border-radius: 50%;

  /* 放射状光线：细密、半透明 */
  background: repeating-conic-gradient(
    from 0deg,
    rgba(255, 236, 170, 0.32) 0deg 1.6deg,
    rgba(255, 220, 120, 0) 1.6deg 14deg
  );

  /* 中心亮、边缘完全消失：光线只出现在生物周围一圈 */
  -webkit-mask-image: radial-gradient(
    circle,
    rgba(0, 0, 0, 0.95) 22%,
    rgba(0, 0, 0, 0.7) 34%,
    rgba(0, 0, 0, 0.28) 50%,
    rgba(0, 0, 0, 0.06) 64%,
    transparent 74%
  );
  mask-image: radial-gradient(
    circle,
    rgba(0, 0, 0, 0.95) 22%,
    rgba(0, 0, 0, 0.7) 34%,
    rgba(0, 0, 0, 0.28) 50%,
    rgba(0, 0, 0, 0.06) 64%,
    transparent 74%
  );

  animation: king-rays-spin 36s linear infinite;
  will-change: transform;
}

/* 内圈柔和光晕：给光线一个暖底，避免只有硬线条 */
.king-glow::after {
  content: '';
  position: absolute;
  left: 50%;
  top: 50%;
  width: 58%;
  height: 58%;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  background: radial-gradient(
    circle,
    rgba(255, 226, 150, 0.34) 0%,
    rgba(255, 205, 100, 0.18) 45%,
    rgba(255, 190, 70, 0) 72%
  );
  animation: king-pulse 3.2s ease-in-out infinite;
}

@keyframes king-pulse {
  0%, 100% { opacity: 0.75; transform: translate(-50%, -50%) scale(0.94); }
  50% { opacity: 1; transform: translate(-50%, -50%) scale(1.08); }
}

/* ---------- 王者粒子 / 跟班金光粒子 ---------- */
.king-particles,
.follower-particles {
  position: absolute;
  left: 50%;
  top: 52%;
  /* 容器要比生物大一圈，否则粒子飞出范围会被裁 */
  width: 240%;
  height: 240%;
  transform: translate(-50%, -50%);
  pointer-events: none;
  /* 粒子藏在涂鸦后面（涂鸦 z-index:2），从轮廓外缘飘出来 */
  z-index: 1;
  overflow: visible;
  /* --r 由脚本按生物实际尺寸写入（见 buildCreatures），这里给个兜底 */
  --r: 64px;
}

.king-particles i,
.follower-particles i {
  position: absolute;
  left: 50%;
  top: 50%;
  width: var(--size);
  height: var(--size);
  margin-left: calc(var(--size) / -2);
  margin-top: calc(var(--size) / -2);
  border-radius: 50%;
  /* 核心要偏饱和的橙金：王本体常常是亮白/浅色，纯白粒子会糊在上面看不见 */
  background: radial-gradient(
    circle,
    #fffdf2 0%,
    #ffe89a 28%,
    #ffc22e 58%,
    rgba(255, 150, 20, 0.45) 80%,
    rgba(255, 140, 0, 0) 100%
  );
  box-shadow:
    0 0 2px rgba(255, 250, 220, 1),
    0 0 6px rgba(255, 215, 110, 0.85),
    0 0 10px rgba(255, 170, 40, 0.35);
  opacity: 0;
  animation: particle-fly var(--duration) ease-out var(--delay) infinite;
  will-change: transform, opacity;
}

/* 跟班粒子偏香槟金，和王者的饱和橙金区分开 */
.follower-particles i {
  background: radial-gradient(
    circle,
    #fffdf8 0%,
    #ffedc2 30%,
    #ffcf72 60%,
    rgba(255, 168, 90, 0.45) 82%,
    rgba(255, 150, 70, 0) 100%
  );
  box-shadow:
    0 0 2px rgba(255, 252, 240, 1),
    0 0 6px rgba(255, 225, 150, 0.9),
    0 0 10px rgba(255, 180, 90, 0.38);
  /* 每颗粒子用自己的 --dx/--dy（按涂鸦真实内容边缘逐方向计算） */
  --dx: 40px;
  --dy: 0px;
  animation: follower-particle-fly var(--duration) ease-out var(--delay) infinite;
}

@keyframes follower-particle-fly {
  0% {
    transform: translate(0, 0) scale(0.3);
    opacity: 0;
  }
  8% {
    opacity: var(--peak);
    transform: translate(calc(var(--dx) * 0.12), calc(var(--dy) * 0.12)) scale(1.1);
  }
  45% {
    opacity: var(--peak);
  }
  82% {
    opacity: calc(var(--peak) * 0.55);
  }
  100% {
    transform: translate(var(--dx), var(--dy)) scale(0.85);
    opacity: 0;
  }
}

/*
 * 粒子在做完「迸出」那一下之后要保持尺寸（scale ≈ 1），
 * 只在最后才缩小淡出 —— 否则整段生命里只有一瞬是大颗的，
 * 看起来就像背景里的微弱尘埃。
 */
@keyframes particle-fly {
  0% {
    transform: translate(0, 0) scale(0.3);
    opacity: 0;
  }
  /* 从中心附近亮起，前半程被涂鸦挡住，飘出轮廓后才看得到 */
  8% {
    opacity: var(--peak);
    transform:
      translate(
        calc(var(--cx) * var(--r) * 0.12),
        calc(var(--cy) * var(--r) * 0.12)
      )
      scale(1.15);
  }
  45% {
    opacity: var(--peak);
  }
  82% {
    opacity: calc(var(--peak) * 0.55);
  }
  100% {
    transform:
      translate(
        calc(var(--cx) * var(--r)),
        calc(var(--cy) * var(--r))
      )
      scale(0.85);
    opacity: 0;
  }
}

/* 第二层：更短的亮光线，反向慢转，让光线有层次感 */
.king-glow::before {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background: repeating-conic-gradient(
    from 9deg,
    rgba(255, 246, 208, 0.26) 0deg 0.9deg,
    rgba(255, 235, 170, 0) 0.9deg 22deg
  );
  -webkit-mask-image: radial-gradient(
    circle,
    rgba(0, 0, 0, 1) 26%,
    rgba(0, 0, 0, 0.45) 42%,
    transparent 58%
  );
  mask-image: radial-gradient(
    circle,
    rgba(0, 0, 0, 1) 26%,
    rgba(0, 0, 0, 0.45) 42%,
    transparent 58%
  );
  animation: king-rays-spin-rev 26s linear infinite;
}

@keyframes king-rays-spin {
  from { transform: translate(-50%, -50%) rotate(0deg); }
  to { transform: translate(-50%, -50%) rotate(360deg); }
}

@keyframes king-rays-spin-rev {
  from { transform: rotate(360deg); }
  to { transform: rotate(0deg); }
}

/* 王者本体：清晰的金边 + 轻微外发光（不再糊成一团） */
.creature.king .creature-art {
  filter:
    drop-shadow(0 0 2px rgba(255, 240, 190, 0.95))
    drop-shadow(0 0 5px rgba(255, 214, 102, 0.75))
    drop-shadow(0 6px 12px rgba(0, 0, 0, 0.45));
}

/* 王冠 */
.crown {
  position: absolute;
  left: 50%;
  top: -6%;
  width: 42%;
  transform: translateX(-50%) rotate(-6deg);
  z-index: 3;
  pointer-events: none;
  filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.45));
  animation: crown-sway 3.4s ease-in-out infinite;
}

@keyframes crown-sway {
  0%, 100% { transform: translateX(-50%) rotate(-6deg); }
  50% { transform: translateX(-50%) rotate(6deg); }
}

/* ---------- 乌云倒霉蛋（被踩最多） ---------- */
.rain-cloud {
  position: absolute;
  left: 50%;
  top: -8%;
  width: 54%;
  transform: translateX(-50%);
  z-index: 3;
  pointer-events: none;
  animation: cloud-sway 4.2s ease-in-out infinite;
}

.rain-cloud svg {
  display: block;
  width: 100%;
  height: auto;
  filter: drop-shadow(0 5px 10px rgba(0, 0, 0, 0.55));
}

.rain-cloud .drops {
  position: absolute;
  left: 6%;
  right: 6%;
  top: 68%;
  height: 72px;
  pointer-events: none;
}

.rain-cloud .drops i {
  position: absolute;
  top: 0;
  width: 2px;
  height: var(--length, 10px);
  border-radius: 999px;
  background: linear-gradient(
    180deg,
    rgba(160, 190, 255, 0) 0%,
    rgba(178, 210, 255, 0.95) 45%,
    rgba(200, 225, 255, 0.55) 100%
  );
  opacity: 0;
  animation: rain-fall var(--duration, 0.8s) linear var(--delay, 0s) infinite;
  will-change: transform, opacity;
}

@keyframes cloud-sway {
  0%, 100% { transform: translateX(-50%) rotate(-1.6deg); }
  50% { transform: translateX(-50%) rotate(1.6deg); }
}

@keyframes rain-fall {
  0% {
    transform: translateY(-6px) scaleY(0.7);
    opacity: 0;
  }
  18% {
    opacity: 0.95;
  }
  80% {
    opacity: 0.85;
  }
  100% {
    transform: translateY(54px) scaleY(1.15);
    opacity: 0;
  }
}

/* ---------- 王的跟班 ---------- */

/* 头顶侍从铃铛：由 JS 按涂鸦内容上沿摆位置（有乌云时会再往上叠） */
.follower-badge {
  position: absolute;
  left: 50%;
  top: -8%;
  width: 30%;
  transform: translateX(-50%);
  z-index: 4;
  pointer-events: none;
  filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.45));
  animation: follower-badge-sway 2.8s ease-in-out infinite;
}

.follower-badge svg {
  display: block;
  width: 100%;
  height: auto;
  filter: drop-shadow(0 0 5px rgba(255, 220, 110, 0.55));
}

@keyframes follower-badge-sway {
  0%, 100% { transform: translateX(-50%) rotate(-7deg); }
  50% { transform: translateX(-50%) rotate(7deg); }
}

/* 金光期间本体也镀一层金色 */
.creature.glowing .creature-art {
  animation: follower-body-glow 1.2s ease-in-out infinite;
}

@keyframes follower-body-glow {
  0%, 100% {
    filter:
      drop-shadow(0 0 3px rgba(255, 240, 170, 0.95))
      drop-shadow(0 0 10px rgba(255, 208, 70, 0.8))
      drop-shadow(0 6px 14px rgba(0, 0, 0, 0.45));
  }
  50% {
    filter:
      drop-shadow(0 0 6px rgba(255, 250, 210, 1))
      drop-shadow(0 0 18px rgba(255, 210, 80, 0.95))
      drop-shadow(0 6px 14px rgba(0, 0, 0, 0.45));
  }
}

/* 跟班模式：金色目标环，王不参与（点王会被拒绝） */
.zoo-board.cast-follow .creature-hit:hover {
  box-shadow:
    0 0 0 2px rgba(255, 214, 120, 0.5),
    0 0 22px rgba(255, 170, 90, 0.38);
}

.zoo-board.cast-follow .creature.king .creature-hit:hover {
  background: none;
  box-shadow: none;
}

/* 眩晕星星 */
.stun-stars {
  position: absolute;
  left: 50%;
  top: -20%;
  transform: translateX(-50%);
  width: 62%;
  height: 30%;
  z-index: 3;
  pointer-events: none;
  color: #ffe08a;
  font-size: 13px;
  text-shadow:
    0 0 6px rgba(255, 210, 110, 0.95),
    0 0 14px rgba(255, 190, 60, 0.6);
  opacity: 0;
  visibility: hidden;
}

/* 眩晕时才显示并绕头旋转 */
.creature.stunned .stun-stars {
  opacity: 1;
  visibility: visible;
  animation: stun-orbit 2.4s linear infinite;
}

/* 四颗星分布在圆周上 */
.stun-stars span {
  position: absolute;
  left: 50%;
  top: 50%;
  margin: -8px 0 0 -8px;
  width: 16px;
  height: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  animation: stun-twinkle 0.9s ease-in-out infinite alternate;
}

.stun-stars span:nth-child(1) { transform: translate(0, -26px); }
.stun-stars span:nth-child(2) { transform: translate(26px, 0); animation-delay: 0.22s; }
.stun-stars span:nth-child(3) { transform: translate(0, 26px); animation-delay: 0.45s; }
.stun-stars span:nth-child(4) { transform: translate(-26px, 0); animation-delay: 0.68s; }

@keyframes stun-orbit {
  from { transform: translateX(-50%) rotate(0deg); }
  to { transform: translateX(-50%) rotate(360deg); }
}

@keyframes stun-twinkle {
  from { opacity: 0.45; scale: 0.75; }
  to { opacity: 1; scale: 1.15; }
}

/* 眩晕时本体加个半透明蓝灰滤镜，看起来「晕乎乎」 */
.creature.stunned .creature-art {
  filter:
    drop-shadow(0 6px 14px rgba(0, 0, 0, 0.45))
    grayscale(0.35)
    brightness(0.92);
}

.creature-hit {
  position: absolute;
  inset: 0;
  pointer-events: auto;
  cursor: pointer;
  z-index: 4;
}

/* 施法模式：悬停在目标上时给一圈光，提示「可以点这里」 */
.zoo-board.casting .creature-hit:hover {
  border-radius: 50%;
  background: radial-gradient(
    circle,
    rgba(255, 226, 140, 0.16) 0%,
    rgba(255, 210, 80, 0) 68%
  );
  box-shadow:
    0 0 0 2px rgba(255, 220, 110, 0.45),
    0 0 22px rgba(255, 195, 55, 0.35);
}

/* 驱散模式只高亮有圣盾或跟班效果的涂鸦 */
.zoo-board.cast-dispel .creature.blessed .creature-hit:hover,
.zoo-board.cast-dispel .creature.follower .creature-hit:hover {
  box-shadow:
    0 0 0 2px rgba(150, 205, 255, 0.55),
    0 0 22px rgba(110, 180, 255, 0.4);
}

.zoo-board.cast-dispel .creature:not(.blessed):not(.follower) .creature-hit:hover {
  background: none;
  box-shadow: none;
}

.zoo-floor {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 46px;
  background: linear-gradient(180deg, transparent, rgba(124, 92, 255, 0.06));
  border-top: 1px solid rgba(242, 239, 232, 0.05);
  pointer-events: none;
}

/* ---------- 动物园下方互动栏 ---------- */
.zoo-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 18px;
  margin-top: 12px;
  padding: 10px 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--panel);
  backdrop-filter: blur(8px);
}

.zoo-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.zoo-tool {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: var(--chip-bg);
  color: var(--ink-2);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: 0.18s;
}

.zoo-tool:hover {
  border-color: rgba(216, 176, 106, 0.45);
  background: rgba(216, 176, 106, 0.1);
  color: var(--ink);
}

.zoo-tool.active {
  border-color: rgba(255, 215, 110, 0.75);
  background: rgba(255, 205, 80, 0.14);
  color: var(--bless-fg);
  box-shadow:
    0 0 16px rgba(255, 190, 50, 0.25),
    inset 0 0 10px rgba(255, 220, 120, 0.08);
}

.zoo-tool.follow.active {
  border-color: rgba(255, 196, 130, 0.75);
  background: rgba(255, 170, 90, 0.14);
  color: var(--follow-fg);
  box-shadow:
    0 0 16px rgba(255, 160, 80, 0.25),
    inset 0 0 10px rgba(255, 200, 130, 0.08);
}

.zoo-tool.dispel.active {
  border-color: rgba(150, 205, 255, 0.7);
  background: rgba(120, 180, 255, 0.14);
  color: var(--dispel-fg);
  box-shadow:
    0 0 16px rgba(120, 180, 255, 0.25),
    inset 0 0 10px rgba(150, 205, 255, 0.08);
}

.zoo-tool:disabled {
  opacity: 0.5;
  cursor: default;
}

.tool-count {
  display: grid;
  place-items: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--chip-bg);
  color: var(--ink-2);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.zoo-tool.active .tool-count {
  background: rgba(255, 220, 120, 0.2);
  color: var(--bless-fg);
}

.zoo-tool.follow.active .tool-count {
  background: rgba(255, 190, 120, 0.2);
  color: var(--follow-fg);
}

.zoo-tool.dispel.active .tool-count {
  background: rgba(150, 205, 255, 0.2);
  color: var(--dispel-fg);
}

.zoo-tip {
  margin: 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.5;
}

@media (max-width: 760px) {
  .zoo { padding: 12px 0 4px; }
  /* 手机端板子略高一些，给缩小后的生物留出活动空间 */
  .zoo-board { height: clamp(320px, calc(100vh - 260px), 460px); }
  .zoo-toolbar { align-items: flex-start; padding: 10px 12px; }
  .zoo-tip { width: 100%; }
  .zoo-tool { padding: 7px 10px; font-size: 12.5px; }
}

@media (prefers-reduced-motion: reduce) {
  .king-glow,
  .creature.king .creature-art,
  .crown,
  .stun-stars span,
  .holy-shield,
  .holy-shield::after,
  .follower-badge,
  .follower-particles i,
  .creature.glowing .creature-art,
  .rain-cloud,
  .wand-cursor .wand-glyph {
    animation: none;
  }

  /* 关掉粒子后，用静态金边表示金光仍在生效 */
  .creature.glowing .creature-art {
    filter:
      drop-shadow(0 0 4px rgba(255, 240, 170, 0.95))
      drop-shadow(0 0 12px rgba(255, 208, 70, 0.85))
      drop-shadow(0 6px 14px rgba(0, 0, 0, 0.45));
  }
}
</style>
