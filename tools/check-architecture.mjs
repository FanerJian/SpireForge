#!/usr/bin/env node
/** 架构规则的静态检查（纯读取，不写文件、不构建）。
 *
 *  这些规则把 `docs/ARCHITECTURE-RULES.md` 的约定变成可执行项：
 *  违反时给出 `文件:行 规则ID 说明`，并由 `tools/verify.mjs` 在所有 scope 下执行。
 *
 *  新增规则只需在 RULES 里追加一项；每条规则自带 id / 说明 / 检查函数，
 *  检查函数返回 `[{ file, line?, message }]`，框架统一格式化与退出码。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const toPosix = (p) => p.split('\\').join('/');
const rel = (p) => toPosix(relative(root, p));

/** 递归列出目录下满足条件的文件（按扩展名）。 */
function walk(dir, extensions, out = []) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); }
  catch { return out; }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, extensions, out);
    else if (extensions.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

/** 读取文本文件并按行索引，便于定位行号。 */
function readLines(file) {
  return readFileSync(file, 'utf8').split(/\r?\n/);
}

/** 提取某行的 import/require 说明符（用于分层规则）。 */
const IMPORT_RE = /(?:from\s+|import\s+|require\()\s*'([^']+)'/;

/** 遍历目录下的文件，对每行命中的行收集违规。 */
function forEachLine(dir, extensions, visit) {
  const violations = [];
  for (const file of walk(dir, extensions)) {
    readLines(file).forEach((text, index) => {
      const message = visit(text, file);
      if (message) violations.push({ file: rel(file), line: index + 1, message });
    });
  }
  return violations;
}

const SRC = join(root, 'editor/src');
const TAURI_CORE = "@tauri-apps/api/core";

/** 前端：Tauri 命令只能经 lib/tauri.ts 调用。 */
const invokeIsCentralized = () => forEachLine(SRC, ['.ts', '.tsx'], (text, file) => {
  const path = rel(file);
  if (path === 'editor/src/lib/tauri.ts') return null;
  if (text.includes(TAURI_CORE)) return `仅 lib/tauri.ts 可直接引用 ${TAURI_CORE}`;
  if (/\binvoke\s*[<(]/.test(text)) return '仅 lib/tauri.ts 可直接调用 invoke()';
  return null;
});

/** 前端：lib 是下游依赖，不得反向依赖 components。 */
const libDoesNotImportComponents = () => forEachLine(join(SRC, 'lib'), ['.ts', '.tsx'], (text) => {
  const spec = text.match(IMPORT_RE)?.[1];
  if (!spec) return null;
  return /(^|\/)components\//.test(spec) ? `lib 不得依赖界面层：${spec}` : null;
});

/** 前端：目录数据只经 lib 顶层的类型化包装读取。 */
const dataOnlyViaWrappers = () => {
  const violations = [];
  for (const file of walk(SRC, ['.ts', '.tsx'])) {
    const path = rel(file);
    const allowed = /^editor\/src\/lib\/[^/]+\.ts$/.test(path);
    readLines(file).forEach((text, index) => {
      const spec = text.match(IMPORT_RE)?.[1];
      if (!spec || !/(^|\/)data\/[^/]+\.json$/.test(spec)) return;
      if (allowed) return;
      violations.push({ file: path, line: index + 1, message: `目录数据只能经 lib 顶层包装读取：${spec}` });
    });
  }
  return violations;
};

/** 前端：store slice 不得依赖组合根，且必须导出 create*Slice。 */
const slicesStayIndependent = () => {
  const violations = [];
  const dir = join(SRC, 'lib/store/slices');
  for (const file of walk(dir, ['.ts'])) {
    const path = rel(file);
    const lines = readLines(file);
    lines.forEach((text, index) => {
      const spec = text.match(IMPORT_RE)?.[1];
      if (spec && /(^|\/)store(\.ts)?$/.test(spec)) {
        violations.push({ file: path, line: index + 1, message: `slice 不得依赖组合根：${spec}` });
      }
    });
    const source = lines.join('\n');
    if (!/export const create\w+Slice/.test(source)) {
      violations.push({ file: path, message: 'slice 必须导出 create*Slice 工厂' });
    }
  }
  return violations;
};

/** 后端：lib.rs 只做组合，命令实现放在 commands/<领域>.rs。 */
const rustRootStaysCompositionOnly = () => forEachLine(
  join(root, 'editor/src-tauri/src'), ['.rs'], (text, file) => {
    if (rel(file) !== 'editor/src-tauri/src/lib.rs') return null;
    return text.includes('#[tauri::command]') ? '命令实现必须放在 commands/<领域>.rs' : null;
  },
);

/** Runtime：命名空间按目录固定（游戏按类型名反射解析，目录只是导航）。 */
const RUNTIME_NAMESPACE_BY_DIR = [
  [/^Api\//, 'SpireForge.Api'],
  [/^Loading\/EmitCardFactory\.cs$/, 'SpireForge.Runtime.Emit'],
];
const RUNTIME_NAMESPACE_DEFAULT = 'SpireForge.Runtime';
const runtimeNamespacesAreFixed = () => {
  const violations = [];
  const dir = join(root, 'runtime/src');
  for (const file of walk(dir, ['.cs'])) {
    const relSrc = toPosix(relative(dir, file));
    const expected = RUNTIME_NAMESPACE_BY_DIR.find(([pattern]) => pattern.test(relSrc))?.[1]
      ?? RUNTIME_NAMESPACE_DEFAULT;
    const declared = readLines(file).map((text) => text.match(/^namespace\s+([\w.]+)/)?.[1]).find(Boolean);
    if (!declared) {
      violations.push({ file: rel(file), message: `缺少命名空间声明（应为 ${expected}）` });
    } else if (declared !== expected) {
      violations.push({ file: rel(file), message: `命名空间应为 ${expected}，实际 ${declared}（反射按类型名解析，移动文件不改空间）` });
    }
  }
  return violations;
};

/** Runtime：测试工程显式列出的源文件必须存在（移动文件后须同步清单）。 */
const testProjectIncludesResolve = () => {
  const violations = [];
  for (const project of walk(join(root, 'runtime/tests'), ['.csproj'])) {
    const base = dirname(project);
    readLines(project).forEach((text, index) => {
      for (const match of text.matchAll(/<Compile\s+Include="([^"]+)"/g)) {
        const target = resolve(base, match[1]);
        try { statSync(target); }
        catch { violations.push({ file: rel(project), line: index + 1, message: `Compile Include 指向不存在的文件：${match[1]}` }); }
      }
    });
  }
  return violations;
};

/** Runtime：游戏命令（`*Cmd`）返回 Task 时必须 await。
 *
 *  2026-12-12 实测事故：把效果族从 switch 拆成独立方法时，`await OrbCmd.AddSlots(...)`
 *  漏掉了 await（方法改成非 async 后编译器也不报），变成发射式调用。
 *  同步命令（返回 void）在此登记，新增同类方法时补进白名单并注明理由。
 */
const SYNC_GAME_COMMANDS = new Set([
  'OrbCmd.RemoveSlots',
  'VfxCmd.PlayOnCreatureCenter',
  'VfxCmd.PlayOnSide',
  'VfxCmd.PlayFullScreenInCombat',
]);
const gameCommandsAreAwaited = () => forEachLine(join(root, 'runtime/src'), ['.cs'], (text, file) => {
  const match = text.match(/^\s*([A-Z]\w*Cmd)\.(\w+)\(/);
  if (!match) return null;
  if (SYNC_GAME_COMMANDS.has(`${match[1]}.${match[2]}`)) return null;
  return `游戏命令必须 await：${match[1]}.${match[2]}（同步方法请登记到 SYNC_GAME_COMMANDS）`;
});

/** Runtime：`SfEffectKind` 的每个枚举值都必须在 `RunOne` 有分派，否则新种类会静默失效。 */
const everyEffectKindIsDispatched = () => {
  const violations = [];
  const defFile = join(root, 'runtime/src/Core/SfCardDef.cs');
  const def = readFileSync(defFile, 'utf8');
  const body = def.slice(def.indexOf('enum SfEffectKind'), def.indexOf('}', def.indexOf('enum SfEffectKind')));
  const kinds = [...body.matchAll(/^\s{4}(\w+),/gm)].map((m) => m[1]);
  const engineFile = join(root, 'runtime/src/Effects/SfEffectEngine.cs');
  const engine = readFileSync(engineFile, 'utf8');
  const dispatched = new Set([...engine.matchAll(/SfEffectKind\.(\w+)\s*=>/g)].map((m) => m[1]));
  for (const kind of kinds) {
    if (!dispatched.has(kind)) {
      violations.push({ file: rel(engineFile), message: `SfEffectKind.${kind} 没有分派（新增种类请在效果族里加方法并挂到 RunOne）` });
    }
  }
  return violations;
};

/** 文档：`docs/ARCHITECTURE.md` 声明的命令数必须等于 `generate_handler` 的实际条目数。
 *
 *  2026-12-12 实测：删掉 `create_demo_project` 后代码是 44 个，文档仍写 45 个。
 *  `check-command-contract.cjs` 只核对代码三向一致，文档里的数字无人守。
 */
const documentedCommandCountMatches = () => {
  const lib = readFileSync(join(root, 'editor/src-tauri/src/lib.rs'), 'utf8');
  const declared = [...lib.matchAll(/^\s*commands::\w+::\w+,/gm)].length;
  const docFile = join(root, 'docs/ARCHITECTURE.md');
  const lines = readLines(docFile);
  const index = lines.findIndex((text) => text.includes('`commands/`'));
  if (index < 0) return [{ file: rel(docFile), message: '缺少 commands/ 模块说明行' }];
  const shown = Number(lines[index].match(/(\d+)\s*个\s*Tauri 命令/)?.[1] ?? NaN);
  if (!Number.isFinite(shown)) {
    return [{ file: rel(docFile), line: index + 1, message: 'commands/ 行缺少「N 个 Tauri 命令」' }];
  }
  if (shown === declared) return [];
  return [{
    file: rel(docFile),
    line: index + 1,
    message: `文档写 ${shown} 个命令，实际 generate_handler 有 ${declared} 个（增删命令请同步文档）`,
  }];
};

const RULES = [
  { id: 'FE-01', title: 'Tauri 命令收敛在 lib/tauri.ts', check: invokeIsCentralized },
  { id: 'FE-02', title: 'lib 不依赖 components', check: libDoesNotImportComponents },
  { id: 'FE-03', title: '目录数据只经 lib 包装读取', check: dataOnlyViaWrappers },
  { id: 'FE-04', title: 'store slice 不依赖组合根', check: slicesStayIndependent },
  { id: 'RS-01', title: 'lib.rs 只做组合', check: rustRootStaysCompositionOnly },
  { id: 'RT-01', title: 'Runtime 命名空间按目录固定', check: runtimeNamespacesAreFixed },
  { id: 'RT-02', title: '测试工程源文件清单有效', check: testProjectIncludesResolve },
  { id: 'RT-03', title: '游戏命令调用被 await', check: gameCommandsAreAwaited },
  { id: 'RT-04', title: '效果种类都有分派', check: everyEffectKindIsDispatched },
  { id: 'DOC-01', title: '命令数量与文档一致', check: documentedCommandCountMatches },
];

const failures = [];
for (const rule of RULES) {
  for (const violation of rule.check()) {
    failures.push({ rule, ...violation });
  }
}

if (failures.length === 0) {
  console.log(JSON.stringify({ passed: RULES.length, rules: RULES.map((r) => `${r.id} ${r.title}`) }, null, 2));
  process.exit(0);
}

for (const failure of failures) {
  const where = failure.line ? `${failure.file}:${failure.line}` : failure.file;
  console.error(`${where}  [${failure.rule.id}] ${failure.message}`);
}
console.error(`\n${failures.length} 处违反架构规则（${RULES.length} 条规则）。规则说明见 docs/ARCHITECTURE-RULES.md`);
process.exit(1);
