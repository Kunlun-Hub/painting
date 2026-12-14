/**
 * 3D 殿堂画展：共享类型定义。
 *
 * 这一层是纯数据，不依赖 PlayCanvas，运行时与资源导出脚本共用同一份定义。
 */

export type Vec3Tuple = [number, number, number];

export type ShapeKind = 'box' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'capsule';

/** 材质「角色」：积木只声明语义，主题决定具体用哪种材质 */
export type MaterialRole =
  | 'floor'
  | 'wall'
  | 'wainscot'
  | 'column'
  | 'trim'
  | 'ceiling'
  | 'carpet'
  | 'metal'
  | 'accent'
  | 'dark'
  | 'light'
  | 'sky'
  | 'plant';

/** 积木的一个几何部件 */
export interface BlockPart {
  shape: ShapeKind;
  /** box：[x, y, z] 尺寸；cylinder / cone / capsule：[直径, 高, 直径]；sphere：[直径, 直径, 直径]；torus：[环直径, 管直径, 环直径] */
  size: Vec3Tuple;
  /** 局部位置。积木原点统一在底面中心 */
  pos: Vec3Tuple;
  /** 局部欧拉角（度），XYZ 顺序 */
  rot?: Vec3Tuple;
  role: MaterialRole;
  /** 贴图平铺尺寸（米/一次重复），不填则用材质默认值 */
  tile?: number;
  /** 是否投射阴影，默认 true */
  castShadow?: boolean;
  /** 是否接收阴影，默认 true */
  receiveShadow?: boolean;
}

/** 物理碰撞体（静态） */
export interface ColliderDef {
  shape: 'box' | 'cylinder';
  /** box：[x, y, z] 尺寸；cylinder：[直径, 高, 直径] */
  size: Vec3Tuple;
  pos: Vec3Tuple;
  rot?: Vec3Tuple;
}

/** 一块积木：若干部件 + 可选碰撞体 */
export interface BlockDef {
  name: string;
  /** 中文名，用于样板间标注 */
  label: string;
  /** 包围尺寸，用于样板间摆放与导出 */
  size: Vec3Tuple;
  parts: BlockPart[];
  colliders?: ColliderDef[];
}

/** 材质定义（纯数据） */
export interface MaterialDef {
  key: string;
  label: string;
  /** 基础色，十六进制 #rrggbb */
  color: string;
  metalness: number;
  /** 光泽度 0–1（越大越亮） */
  gloss: number;
  /** 程序化贴图 key */
  texture?: string;
  /** 贴图一次重复对应的米数 */
  tile?: number;
  /** 法线贴图强度 */
  normalStrength?: number;
  emissive?: string;
  emissiveIntensity?: number;
  opacity?: number;
  /** 不受光照（纯自发光面板） */
  unlit?: boolean;
}

export type ThemeKey = 'grand' | 'studio' | 'workshop';

/** 主题：角色 → 材质 key */
export type Theme = Record<MaterialRole, string>;

/** 蓝图里的一次积木摆放 */
export interface BlockPlacement {
  block: BlockDef;
  pos: Vec3Tuple;
  /** 绕 Y 轴旋转（度） */
  rotY?: number;
}

/** 画位：画作中心点与朝向（朝向为画作正面法线方向） */
export interface ArtSlot {
  pos: Vec3Tuple;
  /** 绕 Y 轴旋转（度）；0 表示正面朝 +Z */
  rotY: number;
  /** 画作最大宽度（米） */
  maxWidth: number;
  /** 画作最大高度（米） */
  maxHeight: number;
}

export interface DoorDef {
  /** 门洞中心（地面） */
  pos: Vec3Tuple;
  /** 朝向（度）；0 表示门面朝 +Z */
  rotY: number;
  width: number;
  height: number;
  kind: 'prev' | 'next';
}

export interface LightDef {
  type: 'directional' | 'omni' | 'spot';
  pos: Vec3Tuple;
  /** 朝向（度，欧拉角） */
  rot?: Vec3Tuple;
  color: string;
  intensity: number;
  range?: number;
  innerCone?: number;
  outerCone?: number;
  castShadow?: boolean;
}

export interface HallBlueprint {
  key: string;
  title: string;
  subtitle: string;
  theme: ThemeKey;
  /** 室内净空尺寸 [宽, 高, 深] */
  size: Vec3Tuple;
  blocks: BlockPlacement[];
  slots: ArtSlot[];
  doors: DoorDef[];
  lights: LightDef[];
  ambient: string;
  ambientIntensity: number;
  fog?: { color: string; start: number; end: number };
  spawn: { pos: Vec3Tuple; yaw: number };
}

/** 展厅里展示的一件作品 */
export interface HallArtwork {
  id: number;
  title: string;
  author: string;
  /** 作者用户 ID（公共展厅用于跳转到其私人展厅） */
  authorId?: number;
  /** 作者的私人展厅是否公开 */
  hallPublic?: boolean;
  /** 作品状态（个人展厅会带草稿角标） */
  status?: 'draft' | 'published' | 'removed';
  likeCount?: number;
  /** 更新时间或版本号，用于画作贴图 LRU 缓存键失效 */
  updatedAt?: number | string;
  /** 可选自定义图片 URL */
  imageUrl?: string;
}
