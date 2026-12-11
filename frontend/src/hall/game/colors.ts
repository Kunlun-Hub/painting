/** 小游戏配色：与服务端 hallGames.ts 的 PLAYER_COLORS 保持一致 */
export const PLAYER_COLORS = [
  '#ff5c8a',
  '#54d2ff',
  '#ffd24a',
  '#a77bff',
  '#5ee08a',
  '#ff8f4a',
  '#f2f2f2',
  '#ff4d4d',
] as const;

export type GameItem = 'blind' | 'freeze' | 'shield' | 'invis';

export const ITEM_NAMES: Record<GameItem, string> = {
  blind: '致盲',
  freeze: '冰冻',
  shield: '盾牌',
  invis: '隐身',
};

export const ITEM_HINTS: Record<GameItem, string> = {
  blind: '让最近的一名对手黑屏 3 秒',
  freeze: '把最近的一名对手定在原地 1.5 秒',
  shield: '挡下一次负面道具，10 秒内有效',
  invis: '隐身 5 秒，其他玩家看不到你',
};
