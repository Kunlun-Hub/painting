// 展厅小游戏战绩：参加次数、胜场、等级经验、排行榜
import { getDb } from '../db.js';
import { now } from './time.js';

export type HallGame = 'graffiti' | 'lts';

export const HALL_GAMES: readonly HallGame[] = ['graffiti', 'lts'];

/** 每级所需经验 */
const XP_PER_LEVEL = 100;

export interface HallGameStats {
  game: HallGame;
  plays: number;
  wins: number;
  /** 0~100 的整数 */
  win_rate: number;
  xp: number;
  level: number;
  /** 升过几次级（level - 1），前端直接展示 */
  level_ups: number;
  best_rank: number | null;
}

export interface LeaderboardEntry {
  rank: number;
  nickname: string;
  plays: number;
  wins: number;
  win_rate: number;
  level: number;
}

interface StatsRow {
  user_id: number;
  game: HallGame;
  plays: number;
  wins: number;
  xp: number;
  level: number;
  best_rank: number | null;
}

export function levelForXp(xp: number): number {
  return Math.max(1, 1 + Math.floor(Math.max(0, xp) / XP_PER_LEVEL));
}

export function winRate(wins: number, plays: number): number {
  if (plays <= 0) return 0;
  return Math.round((wins / plays) * 100);
}

function toStats(row: StatsRow): HallGameStats {
  return {
    game: row.game,
    plays: row.plays,
    wins: row.wins,
    win_rate: winRate(row.wins, row.plays),
    xp: row.xp,
    level: row.level,
    level_ups: Math.max(0, row.level - 1),
    best_rank: row.best_rank,
  };
}

/** 读取某用户两款游戏的战绩，没有记录时返回零值 */
export function readHallStats(userId: number): Record<HallGame, HallGameStats> {
  const rows = getDb()
    .prepare(
      `SELECT user_id, game, plays, wins, xp, level, best_rank
         FROM hall_game_stats
        WHERE user_id = ?`,
    )
    .all(userId) as StatsRow[];

  const byGame = new Map(rows.map((row) => [row.game, row]));
  const result = {} as Record<HallGame, HallGameStats>;
  for (const game of HALL_GAMES) {
    const row = byGame.get(game);
    result[game] = row
      ? toStats(row)
      : {
          game,
          plays: 0,
          wins: 0,
          win_rate: 0,
          xp: 0,
          level: 1,
          level_ups: 0,
          best_rank: null,
        };
  }
  return result;
}

/** 总榜：按胜场、胜率、参加次数排序 */
export function hallLeaderboard(game: HallGame, limit = 10): LeaderboardEntry[] {
  const rows = getDb()
    .prepare(
      `SELECT u.nickname, s.plays, s.wins, s.xp
         FROM hall_game_stats s
         JOIN users u ON u.id = s.user_id
        WHERE s.game = ?
          AND u.status = 'active'
        ORDER BY s.wins DESC,
                 CASE WHEN s.plays > 0 THEN CAST(s.wins AS REAL) / s.plays ELSE 0 END DESC,
                 s.plays DESC,
                 s.xp DESC
        LIMIT ?`,
    )
    .all(game, limit) as Array<{ nickname: string; plays: number; wins: number; xp: number }>;

  return rows.map((row, index) => ({
    rank: index + 1,
    nickname: row.nickname,
    plays: row.plays,
    wins: row.wins,
    win_rate: winRate(row.wins, row.plays),
    level: levelForXp(row.xp),
  }));
}

export interface GameResultInput {
  game: HallGame;
  /** 每局唯一，用于防止重复结算 */
  roomId: string;
  players: Array<{ userId: number; rank: number; score: number | null }>;
}

/**
 * 一局结束后写入结算：历史 + 每人战绩。
 * 以 (room_id, user_id) 唯一索引防重，重复调用不会重复加战绩。
 * 经验：基础 20，每赢过一名玩家 +5，第一名再 +40。
 */
export function recordGameResults(input: GameResultInput): void {
  const db = getDb();
  const ts = now();
  const total = input.players.length;

  const insertHistory = db.prepare(
    `INSERT OR IGNORE INTO hall_game_history
       (game, room_id, user_id, rank, score, players, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const selectStats = db.prepare(
    'SELECT plays, wins, xp, level, best_rank FROM hall_game_stats WHERE user_id = ? AND game = ?',
  );
  const upsertStats = db.prepare(
    `INSERT INTO hall_game_stats
       (user_id, game, plays, wins, xp, level, best_rank, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, game) DO UPDATE SET
       plays      = excluded.plays,
       wins       = excluded.wins,
       xp         = excluded.xp,
       level      = excluded.level,
       best_rank  = excluded.best_rank,
       updated_at = excluded.updated_at`,
  );

  const apply = db.transaction((results: GameResultInput['players']) => {
    for (const player of results) {
      const rank = Math.min(total, Math.max(1, Math.round(player.rank)));
      const inserted = insertHistory.run(
        input.game,
        input.roomId,
        player.userId,
        rank,
        player.score,
        total,
        ts,
      );
      if (inserted.changes === 0) continue;

      const row = selectStats.get(player.userId, input.game) as
        | { plays: number; wins: number; xp: number; level: number; best_rank: number | null }
        | undefined;
      const plays = (row?.plays ?? 0) + 1;
      const wins = (row?.wins ?? 0) + (rank === 1 ? 1 : 0);
      const xp = (row?.xp ?? 0) + 20 + (total - rank) * 5 + (rank === 1 ? 40 : 0);
      const bestRank = row?.best_rank == null ? rank : Math.min(row.best_rank, rank);

      upsertStats.run(
        player.userId,
        input.game,
        plays,
        wins,
        xp,
        levelForXp(xp),
        bestRank,
        ts,
      );
    }
  });

  apply(input.players);
}
