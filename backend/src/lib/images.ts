// 图片解码统一防护：限制解码像素数，避免小体积、超高分辨率图片撑爆内存。
// 画布最大 4000×4000（1600 万像素），40MP 足够覆盖旋转/缩放后的用户素材。
export const MAX_INPUT_PIXELS = 40_000_000;

/** 传给 sharp 的输入选项；所有用户上传的图片都必须带上 */
export const SHARP_INPUT_OPTIONS = {
  limitInputPixels: MAX_INPUT_PIXELS,
  sequentialRead: true,
} as const;
