// 2D 像素街区统一矢量图标表：全站线性 SVG 风格，currentColor 着色，同时支持 Vue DOM 与 Canvas 2D 渲染
export type TownIconShape =
  | { tag: 'path'; d: string; fill?: boolean }
  | { tag: 'circle'; cx: number; cy: number; r: number; fill?: boolean }
  | { tag: 'ellipse'; cx: number; cy: number; rx: number; ry: number; fill?: boolean }
  | { tag: 'rect'; x: number; y: number; width: number; height: number; rx?: number; fill?: boolean }
  | { tag: 'line'; x1: number; y1: number; x2: number; y2: number }
  | { tag: 'polyline'; points: string; fill?: boolean }
  | { tag: 'polygon'; points: string; fill?: boolean };

export type TownIconName =
  // 导航 / 通用 HUD
  | 'arrow-left'
  | 'arrow-right'
  | 'arrow-up-right'
  | 'chevron-up'
  | 'chevron-down'
  | 'rotate-cw'
  | 'check'
  | 'close'
  | 'chat'
  | 'send'
  | 'coin'
  | 'trophy'
  | 'backpack'
  | 'store'
  | 'fishing'
  | 'bicycle'
  | 'walk'
  | 'volume-on'
  | 'volume-off'
  | 'music-note'
  | 'zap'
  | 'flashlight'
  | 'sparkle'
  | 'thumbs-up'
  | 'ruler'
  | 'recycle'
  | 'user'
  | 'landmark'
  | 'help-circle'
  | 'crown'
  | 'medal'
  | 'award'
  | 'edit'
  | 'anchor'
  | 'layers'
  | 'shop-bag'
  // 时段
  | 'clock'
  | 'sunrise'
  | 'sun'
  | 'sunset'
  | 'moon'
  // 天气
  | 'weather-sunny'
  | 'weather-breezy'
  | 'weather-cloudy'
  | 'weather-rain'
  | 'weather-storm'
  | 'weather-fog'
  // 快捷表情（DOM 按钮与头顶漂浮共用）
  | 'emote-wave'
  | 'emote-heart'
  | 'emote-sparkle'
  | 'emote-music'
  | 'emote-coffee'
  | 'emote-star'
  | 'emote-fire'
  | 'emote-art'
  // 稀有度徽章
  | 'rarity-common'
  | 'rarity-uncommon'
  | 'rarity-rare'
  | 'rarity-epic'
  | 'rarity-legendary'
  // 钓鱼分类通用回落图标
  | 'cat-fish'
  | 'cat-apparel'
  | 'cat-antique'
  | 'cat-curio'
  // 28 种钓鱼物品专属图标（12 鱼类 + 6 服饰 + 6 古董 + 4 奇物）
  | 'fish_crucian'
  | 'fish_grass_carp'
  | 'fish_silver_bass'
  | 'fish_catfish'
  | 'fish_betta'
  | 'fish_lotus_koi'
  | 'fish_golden_carp'
  | 'fish_moon_jelly'
  | 'fish_storm_eel'
  | 'fish_sakura_fish'
  | 'fish_rainbow_trout'
  | 'fish_dragon_koi'
  | 'apparel_straw_sandals'
  | 'apparel_faded_boots'
  | 'apparel_pixel_sneakers'
  | 'apparel_striped_sweater'
  | 'apparel_denim_overalls'
  | 'apparel_silk_shawl'
  | 'antique_porcelain_shard'
  | 'antique_pocket_watch'
  | 'antique_tlr_camera'
  | 'antique_gilded_palette'
  | 'antique_studio_seal'
  | 'antique_jade_pendant'
  | 'curio_drift_bottle'
  | 'curio_glow_pebble'
  | 'curio_pixel_cartridge'
  | 'curio_treasure_map';

export const TOWN_ICONS: Record<TownIconName, readonly TownIconShape[]> = {
  // ==================== 导航与通用 HUD ====================
  'arrow-left': [
    { tag: 'path', d: 'M19 12H5' },
    { tag: 'path', d: 'm12 19-7-7 7-7' },
  ],
  'arrow-right': [
    { tag: 'path', d: 'M5 12h14' },
    { tag: 'path', d: 'm12 5 7 7-7 7' },
  ],
  'arrow-up-right': [
    { tag: 'path', d: 'M7 17 17 7' },
    { tag: 'path', d: 'M8 7h9v9' },
  ],
  'chevron-up': [{ tag: 'path', d: 'm18 15-6-6-6 6' }],
  'chevron-down': [{ tag: 'path', d: 'm6 9 6 6 6-6' }],
  'rotate-cw': [
    { tag: 'path', d: 'M21 12a9 9 0 1 1-2.64-6.36' },
    { tag: 'path', d: 'M21 3v6h-6' },
  ],
  check: [{ tag: 'path', d: 'm20 6-11 11-5-5' }],
  close: [{ tag: 'path', d: 'm6 6 12 12M18 6 6 18' }],
  chat: [
    { tag: 'path', d: 'M21 11.5a8.5 8.5 0 0 1-8.5 8.5 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7A8.4 8.4 0 0 1 4 11.5 8.5 8.5 0 1 1 21 11.5Z' },
    { tag: 'circle', cx: 9, cy: 11.5, r: 0.9, fill: true },
    { tag: 'circle', cx: 12.5, cy: 11.5, r: 0.9, fill: true },
    { tag: 'circle', cx: 16, cy: 11.5, r: 0.9, fill: true },
  ],
  send: [
    { tag: 'path', d: 'm22 2-7 20-4-9-9-4Z' },
    { tag: 'path', d: 'M22 2 11 13' },
  ],
  coin: [
    { tag: 'circle', cx: 12, cy: 12, r: 9 },
    { tag: 'path', d: 'M12 7.5 13.4 10.4 16.5 10.8 14.2 13 14.8 16.1 12 14.6 9.2 16.1 9.8 13 7.5 10.8 10.6 10.4Z' },
  ],
  trophy: [
    { tag: 'path', d: 'M6 9H4.5a2.5 2.5 0 0 1 0-5H6' },
    { tag: 'path', d: 'M18 9h1.5a2.5 2.5 0 0 0 0-5H18' },
    { tag: 'path', d: 'M6 4h12v5a6 6 0 0 1-12 0V4Z' },
    { tag: 'path', d: 'M12 15v5' },
    { tag: 'path', d: 'M8 20h8' },
  ],
  backpack: [
    { tag: 'path', d: 'M9 6V5a3 3 0 0 1 6 0v1' },
    { tag: 'rect', x: 5, y: 6, width: 14, height: 15, rx: 4 },
    { tag: 'path', d: 'M8 14h8v5H8Z' },
    { tag: 'path', d: 'M8 10h8' },
  ],
  store: [
    { tag: 'path', d: 'M3 9 4.8 4h14.4L21 9' },
    { tag: 'path', d: 'M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0' },
    { tag: 'path', d: 'M5 11v9h14v-9' },
    { tag: 'path', d: 'M10 20v-5h4v5' },
  ],
  fishing: [
    { tag: 'path', d: 'M4 20 14 4c3 0 5 2 5 5v6.5a2.5 2.5 0 0 1-5 0V14' },
    { tag: 'path', d: 'M14 14l-1.8 1.6' },
    { tag: 'circle', cx: 19, cy: 10, r: 1.2, fill: true },
  ],
  bicycle: [
    { tag: 'circle', cx: 6, cy: 17, r: 3.5 },
    { tag: 'circle', cx: 18, cy: 17, r: 3.5 },
    { tag: 'path', d: 'M6 17 10 10h5l3 7' },
    { tag: 'path', d: 'M10 10 12 17H6' },
    { tag: 'path', d: 'M15 7h3' },
    { tag: 'path', d: 'M8.5 7.5h3' },
  ],
  walk: [
    { tag: 'circle', cx: 13, cy: 4.5, r: 2 },
    { tag: 'path', d: 'M9 21l2.2-6.5L14 17v4' },
    { tag: 'path', d: 'M8 12.5 11 9.5l3 1.5 3-1.5' },
    { tag: 'path', d: 'M11.2 14.5 12 9.8' },
  ],
  'volume-on': [
    { tag: 'path', d: 'M11 5 6 9H3v6h3l5 4V5Z' },
    { tag: 'path', d: 'M15.5 8.5a5 5 0 0 1 0 7' },
    { tag: 'path', d: 'M18.5 5.5a9 9 0 0 1 0 13' },
  ],
  'volume-off': [
    { tag: 'path', d: 'M11 5 6 9H3v6h3l5 4V5Z' },
    { tag: 'path', d: 'm21 9-6 6M15 9l6 6' },
  ],
  'music-note': [
    { tag: 'path', d: 'M9 18V6l11-2v12' },
    { tag: 'circle', cx: 6.5, cy: 18, r: 2.5 },
    { tag: 'circle', cx: 17.5, cy: 16, r: 2.5 },
  ],
  zap: [{ tag: 'path', d: 'M13 2 4 14h7l-1 8 10-12h-7l0-8Z' }],
  flashlight: [
    { tag: 'path', d: 'M7 4h10v3l-2 3v10a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V10L7 7V4Z' },
    { tag: 'path', d: 'M7 7h10' },
    { tag: 'circle', cx: 12, cy: 13.5, r: 1, fill: true },
  ],
  sparkle: [
    { tag: 'path', d: 'M12 3l2.1 5.9L20 11l-5.9 2.1L12 19l-2.1-5.9L4 11l5.9-2.1L12 3Z' },
    { tag: 'path', d: 'M19 3v3M20.5 4.5h-3' },
  ],
  'thumbs-up': [
    { tag: 'path', d: 'M7 11v9H4a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3Z' },
    { tag: 'path', d: 'M7 11l3.6-6.7A1.8 1.8 0 0 1 14 5.2V9h4.6a2 2 0 0 1 1.96 2.4l-1.2 6A2 2 0 0 1 17.4 19H7' },
  ],
  ruler: [
    { tag: 'path', d: 'M21 7 7 21 3 17 17 3l4 4Z' },
    { tag: 'path', d: 'm14 6 2 2M11 9l2 2M8 12l2 2' },
  ],
  recycle: [
    { tag: 'path', d: 'M7 19H4.8a1.8 1.8 0 0 1-1.56-2.7L6.5 10.5' },
    { tag: 'path', d: 'M11 19h8.2a1.8 1.8 0 0 0 1.56-2.7L18 11.5' },
    { tag: 'path', d: 'M8.5 7 10.6 3.5a1.8 1.8 0 0 1 3.1 0L16 7.5' },
    { tag: 'path', d: 'm5 12 1.8-1.5.5 2.3' },
    { tag: 'path', d: 'm16.5 6 0 2.2-2.2-.3' },
    { tag: 'path', d: 'm12.5 17-1.6 2 1.6 2' },
  ],
  user: [
    { tag: 'circle', cx: 12, cy: 8, r: 4 },
    { tag: 'path', d: 'M4 21a8 8 0 0 1 16 0' },
  ],
  landmark: [
    { tag: 'path', d: 'M3 10h18L12 4 3 10Z' },
    { tag: 'path', d: 'M5 10v8M10 10v8M14 10v8M19 10v8' },
    { tag: 'path', d: 'M3 20h18' },
  ],
  'help-circle': [
    { tag: 'circle', cx: 12, cy: 12, r: 9 },
    { tag: 'path', d: 'M9.5 9.2a2.6 2.6 0 0 1 5 .9c0 1.7-2.5 2.1-2.5 3.6' },
    { tag: 'circle', cx: 12, cy: 17, r: 0.8, fill: true },
  ],
  crown: [
    { tag: 'path', d: 'M3 18h18l-1.5-10-4.5 4-3-6-3 6-4.5-4L3 18Z' },
    { tag: 'path', d: 'M4 20h16' },
  ],
  medal: [
    { tag: 'path', d: 'M8 3h8l-2.5 6h-3L8 3Z' },
    { tag: 'circle', cx: 12, cy: 15, r: 5 },
    { tag: 'path', d: 'M12 12.6v4.8' },
  ],
  award: [
    { tag: 'circle', cx: 12, cy: 9, r: 6 },
    { tag: 'path', d: 'M8.5 14 7 21l5-2.5L17 21l-1.5-7' },
    { tag: 'path', d: 'M12 6.5 12.9 8.4 15 8.7 13.5 10.1 13.9 12.2 12 11.2 10.1 12.2 10.5 10.1 9 8.7 11.1 8.4Z' },
  ],
  edit: [
    { tag: 'path', d: 'M12 20h9' },
    { tag: 'path', d: 'M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z' },
  ],
  anchor: [
    { tag: 'circle', cx: 12, cy: 5, r: 2 },
    { tag: 'path', d: 'M12 7v14' },
    { tag: 'path', d: 'M5 13a7 7 0 0 0 14 0' },
    { tag: 'path', d: 'M8 10h8' },
  ],
  layers: [
    { tag: 'path', d: 'm12 3 9 4.5-9 4.5-9-4.5Z' },
    { tag: 'path', d: 'm3 12 9 4.5 9-4.5' },
    { tag: 'path', d: 'm3 16.5 9 4.5 9-4.5' },
  ],
  'shop-bag': [
    { tag: 'path', d: 'M6 8h12l1 12H5L6 8Z' },
    { tag: 'path', d: 'M9 8V6a3 3 0 0 1 6 0v2' },
  ],

  // ==================== 时段图标 ====================
  clock: [
    { tag: 'circle', cx: 12, cy: 12, r: 9 },
    { tag: 'path', d: 'M12 7v5l3.2 2' },
  ],
  sunrise: [
    { tag: 'path', d: 'M12 4v3M5.6 8.6l1.8 1.8M18.4 8.6l-1.8 1.8' },
    { tag: 'path', d: 'M7 16a5 5 0 0 1 10 0' },
    { tag: 'path', d: 'M3 16h18M6 20h12' },
  ],
  sun: [
    { tag: 'circle', cx: 12, cy: 12, r: 4 },
    { tag: 'path', d: 'M12 2v2.5M12 19.5V22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M2 12h2.5M19.5 12H22M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8' },
  ],
  sunset: [
    { tag: 'path', d: 'M12 9V4M9.5 6.5 12 9l2.5-2.5' },
    { tag: 'path', d: 'M7 16a5 5 0 0 1 10 0' },
    { tag: 'path', d: 'M3 16h18M6 20h12' },
  ],
  moon: [{ tag: 'path', d: 'M20.5 13.2A8.5 8.5 0 1 1 10.8 3.5a6.8 6.8 0 0 0 9.7 9.7Z' }],

  // ==================== 天气图标 ====================
  'weather-sunny': [
    { tag: 'circle', cx: 12, cy: 12, r: 4 },
    { tag: 'path', d: 'M12 2v2.5M12 19.5V22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M2 12h2.5M19.5 12H22M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8' },
  ],
  'weather-breezy': [
    { tag: 'path', d: 'M3 9h11a2.5 2.5 0 1 0-2.5-2.5' },
    { tag: 'path', d: 'M3 14h14.5a2.5 2.5 0 1 1-2.5 2.5' },
    { tag: 'path', d: 'M18 5.5c1.5 0 2.5 1 2.5 2.5-1.5 0-2.5-1-2.5-2.5Z' },
    { tag: 'path', d: 'M6 18.5c1.6 0 2.6.8 2.6 2-1.6 0-2.6-.8-2.6-2Z' },
  ],
  'weather-cloudy': [
    { tag: 'path', d: 'M12 3v1.5M6.3 5.3l1.1 1.1M17.7 5.3l-1.1 1.1' },
    { tag: 'path', d: 'M8.5 10.5a3.5 3.5 0 0 1 6.4-1.8' },
    { tag: 'path', d: 'M7 19h10a3.5 3.5 0 0 0 .5-6.95A4.8 4.8 0 0 0 8.2 11a3.8 3.8 0 0 0-1.2 8Z' },
  ],
  'weather-rain': [
    { tag: 'path', d: 'M6.5 15h11a3.5 3.5 0 0 0 .4-6.98A5 5 0 0 0 8 7.5 3.8 3.8 0 0 0 6.5 15Z' },
    { tag: 'path', d: 'M8.5 18l-1 3M12.5 18l-1 3M16.5 18l-1 3' },
  ],
  'weather-storm': [
    { tag: 'path', d: 'M6.5 14.5h11a3.5 3.5 0 0 0 .4-6.98A5 5 0 0 0 8 7 3.8 3.8 0 0 0 6.5 14.5Z' },
    { tag: 'path', d: 'M13 14.5 10.5 18.5h3L11.5 22' },
  ],
  'weather-fog': [
    { tag: 'path', d: 'M6 12.5h12a3.2 3.2 0 0 0 .3-6.38A4.6 4.6 0 0 0 9.1 5.6 3.5 3.5 0 0 0 6 12.5Z' },
    { tag: 'path', d: 'M4 16h16M6 19.5h12' },
  ],

  // ==================== 快捷表情图标 ====================
  'emote-wave': [
    { tag: 'path', d: 'M7 12V6.5a1.2 1.2 0 0 1 2.4 0V11' },
    { tag: 'path', d: 'M9.4 10.5V4.8a1.2 1.2 0 0 1 2.4 0V10.5' },
    { tag: 'path', d: 'M11.8 10.5V5.5a1.2 1.2 0 0 1 2.4 0V11' },
    { tag: 'path', d: 'M14.2 11.2V7.8a1.2 1.2 0 0 1 2.4 0V14a6 6 0 0 1-6 6h-.8A5.8 5.8 0 0 1 4.2 14.5l-.4-2.8a1.3 1.3 0 0 1 2.5-.5L7 13' },
    { tag: 'path', d: 'M18.8 5.2c1.1 1 1.7 2.3 1.7 3.8' },
  ],
  'emote-heart': [
    { tag: 'path', d: 'M19.8 5.8a4.9 4.9 0 0 0-7 0L12 6.7l-.8-.9a4.9 4.9 0 0 0-7 7l.8.9L12 20.5l7-6.8.8-.9a4.9 4.9 0 0 0 0-7Z' },
  ],
  'emote-sparkle': [
    { tag: 'path', d: 'M12 3l2 5.8L20 11l-6 2.2L12 19l-2-5.8L4 11l6-2.2L12 3Z' },
    { tag: 'path', d: 'M19 4v3M20.5 5.5h-3M5 17v2.4M6.2 18.2H3.8' },
  ],
  'emote-music': [
    { tag: 'path', d: 'M9 18V6l10-2v12' },
    { tag: 'circle', cx: 6.5, cy: 18, r: 2.5 },
    { tag: 'circle', cx: 16.5, cy: 16, r: 2.5 },
  ],
  'emote-coffee': [
    { tag: 'path', d: 'M4 10h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5v-5Z' },
    { tag: 'path', d: 'M16 11h2a2.5 2.5 0 0 1 0 5h-2' },
    { tag: 'path', d: 'M7.5 6.5c0-1 .8-1.5.8-2.5M11.5 6.5c0-1 .8-1.5.8-2.5' },
  ],
  'emote-star': [
    { tag: 'path', d: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9L12 3Z' },
  ],
  'emote-fire': [
    { tag: 'path', d: 'M12 3c2.5 3.2 6 6.2 6 10.2a6 6 0 0 1-12 0c0-2.5 1.3-4.7 2.8-6.4.2 1.7 1.3 2.6 2.2 2.6-.3-2.5.4-4.7 1-6.4Z' },
  ],
  'emote-art': [
    { tag: 'path', d: 'M12 3a9 9 0 0 0 0 18h1.5a2 2 0 0 0 1.4-3.4 1.8 1.8 0 0 1 1.3-3.1H18a3 3 0 0 0 3-3A8.5 8.5 0 0 0 12 3Z' },
    { tag: 'circle', cx: 8, cy: 10, r: 1, fill: true },
    { tag: 'circle', cx: 11.5, cy: 7.5, r: 1, fill: true },
    { tag: 'circle', cx: 15.5, cy: 9.5, r: 1, fill: true },
  ],

  // ==================== 稀有度徽章图标 ====================
  'rarity-common': [{ tag: 'circle', cx: 12, cy: 12, r: 5.5 }],
  'rarity-uncommon': [{ tag: 'path', d: 'M12 4 19 12l-7 8-7-8 7-8Z' }],
  'rarity-rare': [
    { tag: 'path', d: 'M7 5h10l4 5-9 10L3 10l4-5Z' },
    { tag: 'path', d: 'M3 10h18' },
  ],
  'rarity-epic': [
    { tag: 'path', d: 'M12 3l2.3 6.2L20.5 11.5l-6.2 2.3L12 20l-2.3-6.2L3.5 11.5l6.2-2.3L12 3Z' },
  ],
  'rarity-legendary': [
    { tag: 'path', d: 'M3.5 17.5h17l-1.5-9-4 3.5-3-5.5-3 5.5-4-3.5-1.5 9Z' },
    { tag: 'path', d: 'M5 20.5h14' },
  ],

  // ==================== 钓鱼分类通用回落图标 ====================
  'cat-fish': [
    { tag: 'path', d: 'M19 12c-2.8-4-7.5-5.2-11.5-2.6L4 7v10l3.5-2.4C11.5 17.2 16.2 16 19 12Z' },
    { tag: 'circle', cx: 15.2, cy: 11.2, r: 0.9, fill: true },
  ],
  'cat-apparel': [
    { tag: 'path', d: 'M8 5 4 8l2 3 2-1v9h8v-9l2 1 2-3-4-3-2 2h-4L8 5Z' },
  ],
  'cat-antique': [
    { tag: 'path', d: 'M9 4h6M10 4v3l-3 4a5.5 5.5 0 0 0 2 8.5h6a5.5 5.5 0 0 0 2-8.5l-3-4V4' },
    { tag: 'path', d: 'M8.5 13h7' },
  ],
  'cat-curio': [
    { tag: 'circle', cx: 8.5, cy: 15.5, r: 4 },
    { tag: 'path', d: 'M11.5 12.5 20 4' },
    { tag: 'path', d: 'M17 7l2.5 2.5M14.5 9.5 16.5 11.5' },
  ],

  // ==================== 12 种鱼类专属图标 ====================
  fish_crucian: [
    // 溪流小鲫鱼：轻盈修长流线型
    { tag: 'path', d: 'M20 12c-2.6-3.4-6.8-4.5-11-2.4L5 7.5v9l4-2.1c4.2 2.1 8.4 1 11-2.4Z' },
    { tag: 'path', d: 'M13.5 9.5c-.8 1.5-.8 3.5 0 5' },
    { tag: 'circle', cx: 16.4, cy: 11.4, r: 0.9, fill: true },
  ],
  fish_grass_carp: [
    // 草塘青鱼：厚实饱满背鳍青鱼
    { tag: 'path', d: 'M20.5 12.5c-2.5-4.4-7.6-5.6-12.2-2.6L4 7.5v10l4.3-2.4c4.6 3 9.7 1.8 12.2-2.6Z' },
    { tag: 'path', d: 'M10.5 7.6 13.5 5l1.2 2.4' },
    { tag: 'path', d: 'M11.5 11.5c1 .8 2 .8 3 0' },
    { tag: 'circle', cx: 16.8, cy: 11.5, r: 1, fill: true },
  ],
  fish_silver_bass: [
    // 银背鲈鱼：锐利锯齿背鳍 + 侧线
    { tag: 'path', d: 'M20.5 12c-2.8-3.8-7.4-4.8-11.8-2.3L4.5 7v10l4.2-2.7c4.4 2.5 9 1.5 11.8-2.3Z' },
    { tag: 'path', d: 'M10 8.5 12 5.5l1.5 2.5 1.8-2 1 2.6' },
    { tag: 'path', d: 'M10 12h5.5' },
    { tag: 'circle', cx: 17.2, cy: 11.2, r: 0.9, fill: true },
  ],
  fish_catfish: [
    // 胖头鲶鱼：圆润头部 + 两撇长胡须
    { tag: 'path', d: 'M19.5 12c-1.8-3.8-6.4-5-10.8-2.6L4 8v8l4.7-1.4c4.4 2.4 9 1.2 10.8-2.6Z' },
    { tag: 'path', d: 'M19 13.5c1.5.5 2.2 1.4 2.5 2.5M18.5 10.2c1.4-.6 2.3-.7 3-.5' },
    { tag: 'circle', cx: 15.8, cy: 11, r: 1, fill: true },
  ],
  fish_betta: [
    // 彩尾斗鱼：舒展飘逸大扇尾与飘鳍
    { tag: 'path', d: 'M20 12c-2-2.8-5.2-3.6-8.4-1.8C8.4 7.5 5 6.8 3.5 8.5c1.4 1.6 1.4 5.4 0 7 1.5 1.7 4.9 1 8.1-1.7 3.2 1.8 6.4 1 8.4-1.8Z' },
    { tag: 'path', d: 'M7 10.2 10 11.5M7 13.8 10 12.5' },
    { tag: 'circle', cx: 16.5, cy: 11.4, r: 0.9, fill: true },
  ],
  fish_lotus_koi: [
    // 荷塘锦鲤：优美弧身 + 锦鲤斑点
    { tag: 'path', d: 'M19.5 8.5c-3.5-2.8-9-1.5-11.2 2.8L4 12.5l3 3.5 1.6-2c2.5 3 8 3 10.9-.5 1.2-1.4 1.2-3.6 0-5Z' },
    { tag: 'circle', cx: 12.5, cy: 10.5, r: 1.4 },
    { tag: 'circle', cx: 16.4, cy: 10.5, r: 0.9, fill: true },
  ],
  fish_golden_carp: [
    // 金鳞鲤：菱形鳞纹 + 华丽尾鳍
    { tag: 'path', d: 'M20 12c-2.6-4.2-7.5-5.2-11.8-2.4L4 7l1.8 5L4 17l4.2-2.6C12.5 17.2 17.4 16.2 20 12Z' },
    { tag: 'path', d: 'M12 10l1.5 2-1.5 2-1.5-2 1.5-2Z' },
    { tag: 'circle', cx: 16.5, cy: 11.2, r: 0.9, fill: true },
  ],
  fish_moon_jelly: [
    // 月光水母：半圆伞盖 + 漂浮触须
    { tag: 'path', d: 'M5 12a7 7 0 0 1 14 0H5Z' },
    { tag: 'path', d: 'M8 12v4c0 1.4 1 2 1 3.5M12 12v8M16 12v4c0 1.4-1 2-1 3.5' },
    { tag: 'path', d: 'M9 8.5a3 3 0 0 1 4.5-1' },
  ],
  fish_storm_eel: [
    // 雷雨电鳗：S 形电鳗 + 闪电火花
    { tag: 'path', d: 'M4 16c2-3.5 5-3.5 7 0s5 3.5 7 0c1-1.8 1.5-3.5 2-5' },
    { tag: 'path', d: 'M14.5 3.5 12 8h3l-2 4.5' },
    { tag: 'circle', cx: 18.8, cy: 12.5, r: 0.9, fill: true },
  ],
  fish_sakura_fish: [
    // 樱瓣花鱼：秀气花鱼 + 飘落樱瓣
    { tag: 'path', d: 'M18.5 13.5c-2.2-3.2-6-4-9.5-2L5.5 9.5v8l3.5-2c3.5 2 7.3 1.2 9.5-2Z' },
    { tag: 'path', d: 'M17 4.5c1.8 0 3 1.2 3 3-1.8 0-3-1.2-3-3Z' },
    { tag: 'circle', cx: 15.3, cy: 13, r: 0.85, fill: true },
  ],
  fish_rainbow_trout: [
    // 星露彩虹鳟：双彩虹弧纹 + 流线鱼身
    { tag: 'path', d: 'M20.5 13.5c-2.8-3.6-7.6-4.6-12-2.2L4.5 9v9l4-2.3c4.4 2.4 9.2 1.4 12-2.2Z' },
    { tag: 'path', d: 'M7 7.5a7.5 7.5 0 0 1 11 0' },
    { tag: 'path', d: 'M9.5 13.5h5' },
    { tag: 'circle', cx: 17, cy: 12.8, r: 0.9, fill: true },
  ],
  fish_dragon_koi: [
    // 深潭龙鲤：龙角 + 龙须 + 祥云锦鲤身
    { tag: 'path', d: 'M19.5 13c-2.4-4-7.2-5.2-11.5-2.6L4 8l1.6 5L4 18l4-2.4c4.3 2.6 9.1 1.4 11.5-2.6Z' },
    { tag: 'path', d: 'M15.5 8.5 17 5l2 1.5' },
    { tag: 'path', d: 'M19 14c1.2 1.2 2 1.2 2.5.4M12 10.5l1.5 2.5-1.5 2.5' },
    { tag: 'circle', cx: 16.4, cy: 12.2, r: 1, fill: true },
  ],

  // ==================== 6 种服饰鞋帽专属图标 ====================
  apparel_straw_sandals: [
    // 湿漉漉的草鞋：编织草鞋底与交叉草绳
    { tag: 'path', d: 'M5 16c0-2.2 2.4-4 7-4s7 1.8 7 4-2.4 3.5-7 3.5-7-1.3-7-3.5Z' },
    { tag: 'path', d: 'M8 13 12 7l4 6' },
    { tag: 'path', d: 'M9.5 16h5' },
  ],
  apparel_faded_boots: [
    // 褪色雨靴：经典高筒胶靴
    { tag: 'path', d: 'M8 4h6v10l4.5 1.8a2 2 0 0 1 1.2 1.8V19H7V4h1Z' },
    { tag: 'path', d: 'M8 8h6M7 19h12.7' },
  ],
  apparel_pixel_sneakers: [
    // 像素帆布鞋：低帮帆布鞋 + 鞋带 + 厚鞋底
    { tag: 'path', d: 'M4 15.5V9l4.5 2.5L11 9l4 4.5 3.8 1a2 2 0 0 1 1.2 1.8V18H4v-2.5Z' },
    { tag: 'path', d: 'M4 15.5h16M11 12.5l1.8-1.5M13.5 14l1.5-1.3' },
  ],
  apparel_striped_sweater: [
    // 复古条纹毛衣：圆领长袖 + 经典海魂横纹
    { tag: 'path', d: 'M8.5 4.5 4 8l2 3.5 2-1.2V19.5h8v-9.2l2 1.2L20 8l-4.5-3.5a3.5 3.5 0 0 1-7 0Z' },
    { tag: 'path', d: 'M8 11.5h8M8 15.5h8' },
  ],
  apparel_denim_overalls: [
    // 怀旧牛仔背带裤：双肩带 + 胸袋 + 裤腿
    { tag: 'path', d: 'M8 4v6M16 4v6' },
    { tag: 'path', d: 'M7 9h10l1 11h-4.2l-1.8-5.5L10.2 20H6l1-11Z' },
    { tag: 'rect', x: 10, y: 11, width: 4, height: 3, rx: 0.6 },
  ],
  apparel_silk_shawl: [
    // 绣花丝绸披肩：飘逸交叠围巾/披肩 + 流苏
    { tag: 'path', d: 'M6 7c0-1.6 2.7-3 6-3s6 1.4 6 3v3c0 1.6-2.7 3-6 3s-6-1.4-6-3V7Z' },
    { tag: 'path', d: 'M8 12v7l2.5-1.5L13 19v-6' },
    { tag: 'path', d: 'M15 12v5.5l2.5 1V11' },
  ],

  // ==================== 6 种古董专属图标 ====================
  antique_porcelain_shard: [
    // 青花瓷残片：古瓷瓶/瓷片 + 青花缠枝纹
    { tag: 'path', d: 'M9 4h6M10 4v3l-3.5 4.5a5.5 5.5 0 0 0 2 8.5h7a5.5 5.5 0 0 0 2-8.5L14 7V4' },
    { tag: 'path', d: 'M9.5 13c1.2-1.2 3.8-1.2 5 0M10 16.5c1.2.8 2.8.8 4 0' },
  ],
  antique_pocket_watch: [
    // 旧铜怀表：表冠吊环 + 罗马表盘指针
    { tag: 'circle', cx: 12, cy: 13.5, r: 7 },
    { tag: 'path', d: 'M12 6.5V4M10 4h4M12 10v3.8l2.6 1.6' },
  ],
  antique_tlr_camera: [
    // 老式双反相机：经典竖式双镜头反光相机
    { tag: 'rect', x: 6, y: 4, width: 12, height: 16, rx: 2 },
    { tag: 'circle', cx: 12, cy: 9.2, r: 2.3 },
    { tag: 'circle', cx: 12, cy: 15.2, r: 2.6 },
    { tag: 'path', d: 'M9 4V2.5h6V4' },
  ],
  antique_gilded_palette: [
    // 鎏金调色盘徽章：艺术调色盘 + 颜料点
    { tag: 'path', d: 'M12 3a9 9 0 0 0 0 18h1.5a2 2 0 0 0 1.4-3.4 1.8 1.8 0 0 1 1.3-3.1H18a3 3 0 0 0 3-3A8.5 8.5 0 0 0 12 3Z' },
    { tag: 'circle', cx: 8, cy: 10.5, r: 1.1, fill: true },
    { tag: 'circle', cx: 11.5, cy: 7.5, r: 1.1, fill: true },
    { tag: 'circle', cx: 15.5, cy: 9.5, r: 1.1, fill: true },
    { tag: 'circle', cx: 8.5, cy: 14.8, r: 1.1, fill: true },
  ],
  antique_studio_seal: [
    // 老画社铜印：印钮 + 方章底座
    { tag: 'path', d: 'M10 7a2 2 0 1 1 4 0c0 1.4-1 2.2-1 4h-2c0-1.8-1-2.6-1-4Z' },
    { tag: 'rect', x: 6, y: 11, width: 12, height: 5, rx: 1.2 },
    { tag: 'path', d: 'M5 19h14' },
  ],
  antique_jade_pendant: [
    // 传世星露翡翠玉佩：古玉璧圆环 + 吊绳流苏
    { tag: 'path', d: 'M12 3v3' },
    { tag: 'circle', cx: 12, cy: 11.5, r: 5.5 },
    { tag: 'circle', cx: 12, cy: 11.5, r: 2 },
    { tag: 'path', d: 'M12 17v4M10 19.5 12 17l2 2.5' },
  ],

  // ==================== 4 种奇物专属图标 ====================
  curio_drift_bottle: [
    // 海风漂流瓶：斜置软木塞玻璃瓶 + 卷纸
    { tag: 'path', d: 'M15.5 4.5 19.5 8.5' },
    { tag: 'path', d: 'M14.5 6.5 17.5 9.5 10.5 19a3 3 0 0 1-4.2 0l-1.3-1.3a3 3 0 0 1 0-4.2l9.5-7Z' },
    { tag: 'path', d: 'M9 14.5l3.5-3.5' },
  ],
  curio_glow_pebble: [
    // 荧光鹅卵石：圆润切面发光石 + 星辉芒线
    { tag: 'path', d: 'M7 14.5c0-3.8 2.8-6.5 6.2-6.5s5.8 2.5 5.8 5.8-2.6 5.7-6.2 5.7S7 17.8 7 14.5Z' },
    { tag: 'path', d: 'M11 12.2l2.5-1.2 1.8 1.8' },
    { tag: 'path', d: 'M5 6V4M6 5H4M19 4.5v2M20 5.5h-2' },
  ],
  curio_pixel_cartridge: [
    // 绝版像素游戏卡带：复古卡带壳 + 贴纸 + 金手指槽
    { tag: 'path', d: 'M5 4h11l3 3v13H5V4Z' },
    { tag: 'rect', x: 8, y: 7.5, width: 8, height: 6.5, rx: 0.8 },
    { tag: 'path', d: 'M8 17v3M12 17v3M16 17v3' },
  ],
  curio_treasure_map: [
    // 泛黄藏宝图残页：折页羊皮卷 + 虚线路径 + 宝藏 X
    { tag: 'path', d: 'M3 6 9 4l6 2 6-2v14l-6 2-6-2-6 2V6Z' },
    { tag: 'path', d: 'M9 4v14M15 6v14' },
    { tag: 'path', d: 'm11 10.5 2.4 2.4M13.4 10.5 11 12.9' },
  ],
};

function parsePoints(points: string): Array<[number, number]> {
  const nums = points
    .trim()
    .split(/[\s,]+/)
    .map(Number)
    .filter((n) => Number.isFinite(n));
  const out: Array<[number, number]> = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    out.push([nums[i], nums[i + 1]]);
  }
  return out;
}

const path2DCache = new Map<string, Path2D>();

function getPath2D(d: string): Path2D | null {
  if (typeof Path2D === 'undefined') return null;
  let cached = path2DCache.get(d);
  if (!cached) {
    cached = new Path2D(d);
    path2DCache.set(d, cached);
  }
  return cached;
}

/**
 * 将 townIcons 中的同款矢量图标直接绘制到 Canvas 2D 上（用于头顶表情气泡、互动标牌与音符粒子）
 */
export function drawTownIconOnCanvas(
  ctx: CanvasRenderingContext2D,
  name: TownIconName,
  cx: number,
  cy: number,
  size: number,
  color: string,
  options: { strokeWidth?: number; filled?: boolean } = {},
): void {
  const shapes = TOWN_ICONS[name];
  if (!shapes) return;
  const scale = size / 24;
  const strokeWidth = options.strokeWidth ?? 2;
  const fillAll = options.filled ?? false;

  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(scale, scale);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const s of shapes) {
    if (s.tag === 'path') {
      const p2d = getPath2D(s.d);
      if (!p2d) continue;
      if (fillAll || s.fill) ctx.fill(p2d);
      ctx.stroke(p2d);
    } else if (s.tag === 'circle') {
      ctx.beginPath();
      ctx.arc(s.cx, s.cy, s.r, 0, Math.PI * 2);
      if (fillAll || s.fill) ctx.fill();
      else ctx.stroke();
    } else if (s.tag === 'ellipse') {
      ctx.beginPath();
      ctx.ellipse(s.cx, s.cy, s.rx, s.ry, 0, 0, Math.PI * 2);
      if (fillAll || s.fill) ctx.fill();
      else ctx.stroke();
    } else if (s.tag === 'rect') {
      ctx.beginPath();
      if (s.rx && typeof ctx.roundRect === 'function') {
        ctx.roundRect(s.x, s.y, s.width, s.height, s.rx);
      } else {
        ctx.rect(s.x, s.y, s.width, s.height);
      }
      if (fillAll || s.fill) ctx.fill();
      ctx.stroke();
    } else if (s.tag === 'line') {
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
      ctx.stroke();
    } else if (s.tag === 'polyline' || s.tag === 'polygon') {
      const pts = parsePoints(s.points);
      if (pts.length === 0) continue;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i += 1) {
        ctx.lineTo(pts[i][0], pts[i][1]);
      }
      if (s.tag === 'polygon') ctx.closePath();
      if (fillAll || s.fill) ctx.fill();
      ctx.stroke();
    }
  }

  ctx.restore();
}
