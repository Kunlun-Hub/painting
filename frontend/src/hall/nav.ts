/**
 * 展厅相关页面的历史栈判断。
 *
 * vue-router 会把上一条历史记录的路径写在 history.state.back 里，
 * 展厅、游戏房间之间的来回跳转都靠它决定该后退还是直接回首页。
 */

/** 上一条历史记录的路径；没有上一条（或不是本应用写入的）时返回 null */
export function previousPath(): string | null {
  const back: unknown = window.history.state?.back;
  return typeof back === 'string' && back.length > 0 ? back : null;
}

/** 路径是否属于 3D 展厅：公共展厅、个人展厅、受邀参观、游戏房间 */
export function isHallPath(path: string): boolean {
  return path === '/hall' || path.startsWith('/hall/');
}

/** 路径是否是某个游戏房间 */
export function isGamePath(path: string): boolean {
  return path.startsWith('/hall/game/');
}
