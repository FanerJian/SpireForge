/** 目录数据写入器：把生成结果落成纯 JSON，使数据与 TypeScript 代码解耦。
 *
 *  约定：
 *  - 生成器只产出数据文件（editor/src/data/*.json），不写 TS 源码；
 *  - 编辑器侧的读取、类型声明与派生索引放在 src/lib/*.ts 的薄包装里；
 *  - JSON 顶层固定包含 schemaVersion / generator / source，便于外部工具识别来源。
 *
 *  这样同一份数据可被编辑器、CLI、将来的 Web 端或文档工具消费，而不绑定在 TS 语法上。
 *  文件不含生成时间，保证相同输入重跑不产生 diff。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** 目录数据文件的格式版本。字段结构变更时递增，读取侧据此判断兼容性。 */
export const CATALOG_SCHEMA_VERSION = 1;

/**
 * 写入一个目录数据文件。
 * @param {string} outPath 目标 .json 绝对路径
 * @param {{ generator: string, source: Record<string, string>, data: Record<string, unknown> }} spec
 *        generator 为生成器相对仓库的路径；source 描述数据来源与版本；data 为实际内容。
 * @returns {Record<string, unknown>} 实际写入的对象（含元信息）
 */
export function writeCatalogJson(outPath, { generator, source, data }) {
  const payload = { schemaVersion: CATALOG_SCHEMA_VERSION, generator, source, ...data };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`);
  return payload;
}
