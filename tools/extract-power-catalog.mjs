#!/usr/bin/env node
/** 从反编译源码 + spire-codex zhs/eng 数据生成编辑器的完整力量目录。
 *  用法：node tools/extract-power-catalog.mjs
 *  输入：tools/sts2-decompiled/MegaCrit.Sts2.Core.Models.Powers/*.cs（全部具体 PowerModel 子类）
 *        tools/spire-codex/data/zhs/powers.json + data/eng/powers.json（官方名/描述/分类）
 *        tools/spire-codex/backend/static/images/powers/*.png（图标 → 复制到 editor/public/catalog/powers/）
 *  输出：editor/src/data/powers.json（entries / zh / debuffs，拼音排序）
 *        读取侧见 editor/src/lib/powers.ts（薄包装，勿改 JSON 内的数据） */
import { readFileSync, readdirSync, mkdirSync, copyFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeCatalogJson } from './lib/catalog-json.mjs';

/** 反编译源码对应的游戏版本；游戏升级后重跑生成器时同步更新。 */
const DECOMPILED_VERSION = 'v0.111.0';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const powersDir = join(root, 'tools', 'sts2-decompiled', 'MegaCrit.Sts2.Core.Models.Powers');
const zhsPath = join(root, 'tools', 'spire-codex', 'data', 'zhs', 'powers.json');
const engPath = join(root, 'tools', 'spire-codex', 'data', 'eng', 'powers.json');
const iconDir = join(root, 'tools', 'spire-codex', 'backend', 'static', 'images', 'powers');
const outPublic = join(root, 'editor', 'public', 'catalog', 'powers');
const outPath = join(root, 'editor', 'src', 'data', 'powers.json');

// 1) 具体力量类（跳过 abstract）
const classes = [];
for (const f of readdirSync(powersDir)) {
  if (!f.endsWith('.cs') || f === 'PowerModel.cs') continue;
  const src = readFileSync(join(powersDir, f), 'utf8');
  const m = src.match(/class\s+(\w+)/);
  if (!m) continue;
  const [, cls] = m;
  if (/abstract\s+class/.test(src.slice(Math.max(0, src.indexOf(`class ${cls}`) - 200)), src.indexOf(`class ${cls}`) + 40)) continue;
  if (/abstract class/.test(src)) continue;
  classes.push(cls);
}

/** PascalCase → UPPER_SNAKE（与游戏 PowerId 惯例一致） */
function toSnake(pascal) {
  return pascal
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toUpperCase();
}

// 2) zhs/eng 官方译名
const zhs = JSON.parse(readFileSync(zhsPath, 'utf8'));
const eng = JSON.parse(readFileSync(engPath, 'utf8'));
const zhsById = new Map(zhs.map((p) => [p.id, p]));
const engById = new Map(eng.map((p) => [p.id, p]));

// 图标目录清单（vulnerable_power.png）
mkdirSync(outPublic, { recursive: true });
const iconFiles = new Set(readdirSync(iconDir).filter((f) => f.endsWith('.png')));

// 3) 合并：解析名 = 类名去掉 Power 后缀（SfPowerResolver 两种形式都认，用短名）
const entries = [];
const missed = [];
let iconsCopied = 0;
for (const cls of [...new Set(classes)].sort()) {
  const short = cls.endsWith('Power') ? cls.slice(0, -5) : cls;
  const snake = toSnake(short).toLowerCase();
  const zhHit = zhsById.get(toSnake(short));
  const enHit = engById.get(toSnake(short));
  const icon = iconFiles.has(`${snake}_power.png`) ? `${snake}_power.png` : '';
  if (icon) {
    copyFileSync(join(iconDir, icon), join(outPublic, icon));
    iconsCopied++;
  }
  if (zhHit || enHit) {
    entries.push({
      name: short,
      en: enHit?.name || short,
      zh: zhHit?.name || short,
      desc: zhHit?.description || '',
      desc_en: enHit?.description || '',
      debuff: (zhHit ?? enHit)?.type === 'Debuff',
      icon,
    });
  } else {
    missed.push(`${cls} (${toSnake(short)})`);
    entries.push({ name: short, en: short, zh: short, desc: '', desc_en: '', debuff: false, icon });
  }
}

// 4) 拼音排序（zh-Hans-CN collation；Node 全量 ICU 下按拼音）
const coll = new Intl.Collator('zh-Hans-CN');
entries.sort((a, b) => coll.compare(a.zh, b.zh) || a.name.localeCompare(b.name));

const powerZh = Object.fromEntries(entries.map((e) => [e.name, e.zh]));
const debuffs = entries.filter((e) => e.debuff).map((e) => e.name);

writeCatalogJson(outPath, {
  generator: 'tools/extract-power-catalog.mjs',
  source: { decompiled: DECOMPILED_VERSION, codex: 'spire-codex' },
  data: { entries, zh: powerZh, debuffs },
});
console.log(`powers: ${entries.length} entries (${debuffs.length} debuffs, ${iconsCopied} icons) -> ${outPath}`);
if (missed.length) {
  console.log(`no zhs match (${missed.length}):`);
  for (const m of missed) console.log('  ' + m);
}
