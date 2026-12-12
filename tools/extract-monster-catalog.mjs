#!/usr/bin/env node
/** 从反编译源码 + spire-codex zhs/eng 数据生成编辑器的怪物目录（召唤敌人效果用）。
 *  用法：node tools/extract-monster-catalog.mjs
 *  输入：tools/sts2-decompiled/MegaCrit.Sts2.Core.Models.Monsters/*.cs（全部具体 MonsterModel 子类）
 *        tools/spire-codex/data/zhs/monsters.json + data/eng/monsters.json（官方名/HP/分类）
 *  输出：editor/src/data/monsters.json（entries / zh，拼音排序）
 *        读取侧见 editor/src/lib/monsters.ts（薄包装，勿改 JSON 内的数据）
 *  注：怪物立绘 45MB 不打包进编辑器，下拉用类型徽章（Normal/Elite/Boss）代替图标。 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeCatalogJson } from './lib/catalog-json.mjs';

/** 反编译源码对应的游戏版本；游戏升级后重跑生成器时同步更新。 */
const DECOMPILED_VERSION = 'v0.111.0';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const monstersDir = join(root, 'tools', 'sts2-decompiled', 'MegaCrit.Sts2.Core.Models.Monsters');
const zhsPath = join(root, 'tools', 'spire-codex', 'data', 'zhs', 'monsters.json');
const engPath = join(root, 'tools', 'spire-codex', 'data', 'eng', 'monsters.json');
const outPath = join(root, 'editor', 'src', 'data', 'monsters.json');

// 1) 具体怪物类（跳过 abstract；收集文件内全部 class 声明）
const classNames = new Set();
for (const f of readdirSync(monstersDir)) {
  if (!f.endsWith('.cs')) continue;
  const src = readFileSync(join(monstersDir, f), 'utf8');
  if (/abstract class/.test(src)) continue;
  for (const m of src.matchAll(/class\s+(\w+)/g)) {
    classNames.add(m[1]);
  }
}

/** UPPER_SNAKE → PascalCase（zhs 图鉴 id → 类名） */
function toPascal(snake) {
  return snake.toLowerCase().split('_').map((s) => s.charAt(0).toUpperCase() + s.slice(1)).join('');
}

// 2) 以 zhs 官方图鉴为准（真实怪物；反编译目录里的测试 Dummy 等不进目录），eng 提供英文名
const zhs = JSON.parse(readFileSync(zhsPath, 'utf8'));
const eng = JSON.parse(readFileSync(engPath, 'utf8'));
const engById = new Map(eng.map((p) => [p.id, p]));

const entries = [];
const missed = [];
for (const p of zhs) {
  const cls = toPascal(p.id);
  if (!classNames.has(cls)) {
    missed.push(`${p.id} -> ${cls}`);
    continue;
  }
  entries.push({
    name: cls,
    en: engById.get(p.id)?.name || cls,
    zh: p.name || cls,
    type: p.type || '',
    hp: [p.min_hp, p.max_hp].every((n) => typeof n === 'number')
      ? String(p.min_hp === p.max_hp ? p.min_hp : `${p.min_hp}-${p.max_hp}`)
      : '',
  });
}

// 4) 拼音排序
const coll = new Intl.Collator('zh-Hans-CN');
entries.sort((a, b) => coll.compare(a.zh, b.zh) || a.name.localeCompare(b.name));

const monsterZh = Object.fromEntries(entries.map((e) => [e.name, e.zh]));

writeCatalogJson(outPath, {
  generator: 'tools/extract-monster-catalog.mjs',
  source: { decompiled: DECOMPILED_VERSION, codex: 'spire-codex' },
  data: { entries, zh: monsterZh },
});
console.log(`monsters: ${entries.length} entries -> ${outPath}`);
if (missed.length) {
  console.log(`zhs ids with no matching class (${missed.length}):`);
  for (const m of missed) console.log('  ' + m);
}
