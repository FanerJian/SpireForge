/** 游戏力量目录（265 项）。
 *
 *  数据在 `src/data/powers.json`，由 `tools/extract-power-catalog.mjs` 生成，请勿手改 JSON 内的数值。
 *  本文件只负责类型声明与稳定导出名：界面、规则解析和效果文本都从这里取，
 *  更换数据源（重跑生成器 / 接入新游戏版本）时无需改动任何调用方。
 */
import { debuffs, entries, zh } from '../data/powers.json';

/** 单条力量目录项。字段含义与 JSON 一一对应。 */
export interface PowerEntry {
  /** SfPowerResolver 解析名（如 Vulnerable） */
  name: string;
  /** 官方英文名 */
  en: string;
  /** 官方中文名（如 易伤） */
  zh: string;
  /** 官方中文描述 */
  desc: string;
  /** 官方英文描述 */
  desc_en: string;
  /** 是否减益（默认施加给敌人） */
  debuff: boolean;
  /** 图标文件名（/catalog/powers/<icon>；空 = 无图标） */
  icon: string;
}

/** 全部力量，按官方中文名拼音排序。 */
export const POWERS: PowerEntry[] = entries;

/** 解析名 → 官方中文名 */
export const POWER_ZH: Record<string, string> = zh;

/** 全部减益类力量（预填原版效果时默认施加给敌人） */
export const POWER_DEBUFFS: string[] = debuffs;
