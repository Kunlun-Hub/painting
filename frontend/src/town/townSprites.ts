// 2D 像素艺术街区星露谷风精灵资源注册表与预加载器（WebP 精灵 + 夜景冷色缓存）

export const TOWN_SPRITE_URLS = {
  // 5 座主建筑
  buildingMuseum: '/town-sprites/building-museum.webp',
  buildingBoutique: '/town-sprites/building-boutique.webp',
  buildingStudio: '/town-sprites/building-studio.webp',
  buildingArcade: '/town-sprites/building-arcade.webp',
  buildingZooGate: '/town-sprites/building-zoo-gate.webp',

  // 8 座互动亭摊与打工点
  kioskCheckin: '/town-sprites/kiosk-checkin.webp',
  kioskJukebox: '/town-sprites/kiosk-jukebox.webp',
  kioskNotices: '/town-sprites/kiosk-notices.webp',
  kioskShopStand: '/town-sprites/kiosk-shop-stand.webp',
  kioskCoffee: '/town-sprites/kiosk-coffee.webp',
  kioskFlyer: '/town-sprites/kiosk-flyer.webp',
  kioskGuide: '/town-sprites/kiosk-guide.webp',
  kioskRepair: '/town-sprites/kiosk-repair.webp',

  // 地标与自然植被
  landmarkFountain: '/town-sprites/landmark-fountain.webp',
  treeOak: '/town-sprites/tree-oak.webp',
  treeMaple: '/town-sprites/tree-maple.webp',
  treeBlossom: '/town-sprites/tree-blossom.webp',
  treePine: '/town-sprites/tree-pine.webp',
  bushGreen: '/town-sprites/bush-green.webp',
  bushFlowers: '/town-sprites/bush-flowers.webp',
  flowerbed: '/town-sprites/flowerbed.webp',

  // 街道装饰小道具
  propLamp: '/town-sprites/prop-lamp.webp',
  propBench: '/town-sprites/prop-bench.webp',
  propPlanter: '/town-sprites/prop-planter.webp',
  propCafeTable: '/town-sprites/prop-cafe-table.webp',
  propSignpost: '/town-sprites/prop-signpost.webp',
  propCrates: '/town-sprites/prop-crates.webp',
  propArcadeCab: '/town-sprites/prop-arcade-cab.webp',

  // 4 张无缝地表像素平铺纹理
  tileGrass: '/town-sprites/tile-grass.webp',
  tilePlaza: '/town-sprites/tile-plaza.webp',
  tileSidewalk: '/town-sprites/tile-sidewalk.webp',
  tileRoad: '/town-sprites/tile-road.webp',
} as const;

export type TownSpriteKey = keyof typeof TOWN_SPRITE_URLS;

const TILE_KEYS: ReadonlySet<TownSpriteKey> = new Set([
  'tileGrass',
  'tilePlaza',
  'tileSidewalk',
  'tileRoad',
  'flowerbed',
]);

interface SpriteEntry {
  img: HTMLImageElement;
  loaded: boolean;
  failed: boolean;
  nightCanvas: HTMLCanvasElement | null;
}

/**
 * 统一预加载 32 张星露谷风像素精灵，并按需生成轻量夜景蓝调离屏副本，
 * 避免在 60fps 主循环里使用昂贵的 ctx.filter。
 */
export class TownSpriteBank {
  private readonly entries = new Map<TownSpriteKey, SpriteEntry>();
  private tileVersion = 0;

  constructor() {
    if (typeof Image === 'undefined') return;
    for (const key of Object.keys(TOWN_SPRITE_URLS) as TownSpriteKey[]) {
      const img = new Image();
      img.decoding = 'async';
      const entry: SpriteEntry = {
        img,
        loaded: false,
        failed: false,
        nightCanvas: null,
      };
      this.entries.set(key, entry);
      img.onload = () => {
        entry.loaded = true;
        if (TILE_KEYS.has(key)) {
          this.tileVersion += 1;
        }
      };
      img.onerror = () => {
        entry.failed = true;
      };
      img.src = TOWN_SPRITE_URLS[key];
    }
  }

  /** 地表平铺纹理加载版本号，变化时触发静态底图重绘 */
  getTileVersion(): number {
    return this.tileVersion;
  }

  /** 获取日景原始图片（未加载完成时返回 null，渲染器走安全降级） */
  getDay(key: TownSpriteKey): HTMLImageElement | null {
    const entry = this.entries.get(key);
    if (!entry || !entry.loaded || entry.failed || entry.img.naturalWidth <= 0) {
      return null;
    }
    return entry.img;
  }

  /**
   * 获取星露谷温馨夜景版精灵（柔蓝月色压暗，保留像素质感，不死黑），
   * 离屏生成一次后永久复用，零逐帧开销。
   */
  get(key: TownSpriteKey, isNight: boolean): HTMLImageElement | HTMLCanvasElement | null {
    const entry = this.entries.get(key);
    if (!entry || !entry.loaded || entry.failed || entry.img.naturalWidth <= 0) {
      return null;
    }
    if (!isNight) return entry.img;
    if (entry.nightCanvas) return entry.nightCanvas;

    const w = entry.img.naturalWidth;
    const h = entry.img.naturalHeight;
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d');
    if (!ctx) return entry.img;

    ctx.drawImage(entry.img, 0, 0);
    // 柔蓝月光乘法压暗 + 保留轮廓与色相层次（星露谷夜晚氛围）
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = 'rgba(18, 30, 68, 0.44)';
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';

    entry.nightCanvas = off;
    return off;
  }

  dispose(): void {
    this.entries.clear();
  }
}
