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
import {
  FOLLOWER_GLOW_MS,
  FOLLOWER_SPEED,
  KING_SPEED,
  applyShieldGeometry,
  buildParticleList,
  buildRainDrops,
  imageContentBounds,
  kick,
  moveAway,
  moveToward,
  overlap,
  pickRoles,
  targetSize,
  type Creature,
  type ZooItem,
} from '@/components/zoo/zooModel';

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

const particleList = buildParticleList();
/** 跟班粒子比王者少、小、范围窄，只是贴着涂鸦的一圈小火花 */
const followerParticleList = buildParticleList(22, { min: 2, max: 3.4 });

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

// ---------- 构建 ----------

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

// ---------- 碰撞与踢飞 ----------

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

<style scoped src="./AbstractZoo.css"></style>
