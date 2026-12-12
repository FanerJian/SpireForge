/** 游戏怪物目录（114 项）。
 *
 *  数据在 `src/data/monsters.json`，由 `tools/extract-monster-catalog.mjs` 生成，请勿手改 JSON 内的数值。
 *  本文件只负责类型声明与稳定导出名；召唤效果的 monster 参数即 `name` 字段（类名）。
 */
import { entries, zh } from '../data/monsters.json';

/** 单条怪物目录项。字段含义与 JSON 一一对应。 */
export interface MonsterEntry {
  /** 类名（如 DampCultist），召唤效果的 params.monster 值 */
  name: string;
  /** 官方英文名 */
  en: string;
  /** 官方中文名（如 潮湿邪教徒） */
  zh: string;
  /** 分类：Normal / Elite / Boss / …（可能为空） */
  type: string;
  /** 原生生命区间文本（如 "51-53"，可能为空） */
  hp: string;
}

/** 全部怪物，按官方中文名拼音排序。 */
export const MONSTERS: MonsterEntry[] = entries;

/** 类名 → 官方中文名 */
export const MONSTER_ZH: Record<string, string> = zh;
