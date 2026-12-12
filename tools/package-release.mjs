#!/usr/bin/env node
/**
 * 发布包组装器：从构建产物按白名单重建 `release/SpireForge-<版本>-win64/`。
 *
 * 为什么要有它：手工发布要记四步（复制 exe、同步 Runtime、改说明里的版本、重算校验和），
 * 任何一步漏掉都会让发布包自相矛盾——2026-12-12 就漏过说明文件与 CHEKSUMS。
 *
 * 职责边界（只做组装，不构建、不联网、不发布）：
 *   1. 预检    版本号四处一致、CHANGELOG 有对应条目、exe 不旧于前端产物
 *   2. 组装    按 `tools/release/manifest.json` 的白名单逐项复制到临时目录
 *   3. 渲染    模板占位符（版本 / 日期 / 标题 / 游戏版本）
 *   4. 落位    清空目标目录再搬入；被占用的文件改名为 `*.locked` 保留并提示
 *   5. 清单    生成 CHECKSUMS.sha256（排序、两空格、CRLF）
 *
 * 用法：
 *   node tools/package-release.mjs [--build] [--dry-run] [--allow-stale] [--game-version x.y.z]
 *
 *   --build          先重建前端并重新编译内嵌资源的 exe，再组装（推荐；耗时长但保证一致）
 *   --dry-run        只预检并打印计划，不写任何文件
 *   --allow-stale    允许 editor.exe 比 dist 旧（默认报错；只跑过 verify 的时间戳假警报可用它跳过）
 *   --game-version   覆盖 manifest 里的游戏适配版本
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync,
  rmSync, statSync, writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = join(root, 'tools/release/manifest.json');
const releaseDir = join(root, 'release');

/** 逐行输出的运行日志，同时写进 work/verification/release-<时间>/。 */
const logLines = [];
function log(line = '') {
  logLines.push(line);
  console.log(line);
}
const fail = (message) => {
  log(`错误：${message}`);
  flushLog();
  process.exit(1);
};

function flushLog() {
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dir = join(root, 'work/verification', `release-${stamp}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'release.log'), logLines.join('\n') + '\n');
  } catch {
    // 日志写入失败不影响发布结果
  }
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const toPosix = (p) => p.split('\\').join('/');

/** 从文本里抓第一个匹配组的辅助：抓不到返回 null。 */
function grab(text, re) {
  return text.match(re)?.[1] ?? null;
}

/** 版本单一真源：编辑器三处（package.json / tauri.conf.json / Cargo.toml）必须一致。 */
function readVersions(manifest) {
  const packageJson = readJson(join(root, 'editor/package.json'));
  const tauriConf = readJson(join(root, 'editor/src-tauri/tauri.conf.json'));
  const cargoToml = readFileSync(join(root, 'editor/src-tauri/Cargo.toml'), 'utf8');
  const runtimeJson = readJson(join(root, 'runtime/dist/SpireForgeRuntime.json'));
  return {
    editor: packageJson.version,
    tauri: tauriConf.version,
    cargo: grab(cargoToml, /^version\s*=\s*"([^"]+)"/m),
    runtime: runtimeJson.version,
    game: manifest.gameVersion,
  };
}

/** CHANGELOG 里该版本的标题与日期，作为发布说明的单一真源。 */
function readChangelogEntry(version) {
  const text = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = text.match(new RegExp(`^##\\s*${escaped}\\s*[（(]([^，,）)]+)[，,]\\s*([^）)]+)[）)]`, 'm'));
  if (!match) return null;
  const [, date, title] = match;
  return { date: date.trim(), title: title.trim() };
}

/** 递归取目录里最新的修改时间，用于判断前端产物是否比 exe 新。 */
function newestMtime(dir) {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) newest = Math.max(newest, newestMtime(full));
    else newest = Math.max(newest, statSync(full).mtimeMs);
  }
  return newest;
}

/** 清单里的相对路径一律禁止跳出仓库，避免配置写错时复制到意外位置。 */
function resolveInside(relPath, label) {
  const full = resolve(root, relPath);
  if (!full.startsWith(root)) fail(`${label} 指向仓库之外：${relPath}`);
  return full;
}

function assertPreconditions({ versions, changelog, allowStale }) {
  const mismatch = [
    ['editor/package.json', versions.editor],
    ['editor/src-tauri/tauri.conf.json', versions.tauri],
    ['editor/src-tauri/Cargo.toml', versions.cargo],
  ].filter(([, value]) => value !== versions.editor);
  if (mismatch.length) {
    fail(`版本号不一致：期望 ${versions.editor}，${mismatch.map(([file, v]) => `${file}=${v ?? '缺失'}`).join('，')}`);
  }
  if (!versions.runtime) fail('runtime/dist/SpireForgeRuntime.json 缺少 version');
  if (!changelog) {
    fail(`CHANGELOG.md 缺少当前版本条目，请先写「## ${versions.editor}（YYYY-MM-DD，标题）」`);
  }

  const exe = join(root, 'editor/src-tauri/target/release/editor.exe');
  if (!existsSync(exe)) fail('缺少打包产物 editor/src-tauri/target/release/editor.exe，请加 --build 或先运行 pnpm tauri build --no-bundle');
  const dist = join(root, 'editor/dist');
  if (!existsSync(dist)) fail('缺少前端产物 editor/dist，请加 --build 或先运行 pnpm build');

  const exeTime = statSync(exe).mtimeMs;
  const distTime = newestMtime(dist);
  const stale = distTime > exeTime;
  if (stale && !allowStale) {
    fail([
      '前端产物比 editor.exe 新，exe 里可能没有最新前端。',
      '推荐：node tools/package-release.mjs --build（重新构建 + 组装）。',
      '若只是刚跑过 node tools/verify.mjs（它会重建 dist 但源码没变）造成的时间戳假警报，可加 --allow-stale。',
    ].join('\n'));
  }
  return { exe, stale };
}

/** 构建：先 vite build，再以 Tauri 的 custom-protocol 特性编译内嵌资源的 exe（见 docs/BUILD.md）。 */
function buildArtifacts() {
  const cleanEnv = { ...process.env };
  for (const key of ['NODE_OPTIONS', 'PYTHONPATH', 'CODEBUDDY_SAFE_DELETE_ENABLED']) delete cleanEnv[key];
  const steps = [
    ['前端构建', process.execPath, [join(root, 'editor/node_modules/vite/bin/vite.js'), 'build'], join(root, 'editor')],
    ['编辑器编译', 'cargo', ['build', '--release', '--locked', '--features', 'tauri/custom-protocol',
      '--manifest-path', join(root, 'editor/src-tauri/Cargo.toml')], root],
  ];
  for (const [label, command, args, cwd] of steps) {
    log(`\n-- ${label} --`);
    const run = spawnSync(command, args, { cwd, env: cleanEnv, stdio: 'inherit' });
    if (run.error) fail(`${label} 无法执行：${run.error.message}`);
    if (run.status !== 0) fail(`${label} 失败（退出码 ${run.status}）`);
  }
}

/** 模板占位符：只认 manifest 与脚本提供的键，未知占位符直接报错，避免默默留下 {{...}}。 */
function renderTemplate(text, values, file) {
  return text.replace(/\{\{([A-Z_]+)\}\}/g, (whole, key) => {
    if (!(key in values)) fail(`${file} 使用了未知占位符 ${whole}`);
    return values[key];
  });
}

function toCrlf(text) {
  return text.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
}

function hashCode(text) {
  return createHash('sha256').update(text).digest('hex');
}

/** 把目录恢复成空目录；删不掉的文件（通常是正在运行的 exe）改名保留并汇报。
 *
 *  改名后缀固定为 `.locked`：若本身已是 `.locked`（上一轮遗留、且仍被占用）就不再叠加后缀，
 *  否则每次组装都会变成 `.locked.locked`。
 */
function emptyTarget(dir) {
  const locked = [];
  if (!existsSync(dir)) return locked;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    try {
      rmSync(full, { recursive: true, force: true });
    } catch {
      if (name.endsWith('.locked')) {
        locked.push(toPosix(relative(dir, full)));
        continue;
      }
      const alt = join(dir, `${name}.locked`);
      try {
        renameSync(full, alt);
        locked.push(toPosix(relative(dir, alt)));
      } catch {
        locked.push(toPosix(relative(dir, name)));
      }
    }
  }
  return locked;
}

/** 校验清单：排除自身与命中的排除模式，按 UTF-8 码点排序，两空格分隔，CRLF。 */
function buildChecksums(dir, excludePatterns) {
  const isExcluded = (relPath) => excludePatterns.some((pattern) => {
    const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
    return re.test(relPath);
  });
  const files = [];
  const walk = (base) => {
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      const full = join(base, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.push(toPosix(relative(dir, full)));
    }
  };
  walk(dir);
  return files
    .filter((relPath) => !isExcluded(relPath))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((relPath) => `${hashCode(readFileSync(join(dir, relPath)))}  ${relPath}`)
    .join('\r\n') + '\r\n';
}

function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const allowStale = argv.includes('--allow-stale');
  const gameOverride = argv.includes('--game-version') ? argv[argv.indexOf('--game-version') + 1] : null;
  const unknown = argv.filter((arg, i) => arg.startsWith('--')
    && !['--build', '--dry-run', '--allow-stale', '--game-version'].includes(arg)
    && argv[i - 1] !== '--game-version');
  if (unknown.length) fail(`未知参数：${unknown.join(' ')}`);

  const manifest = readJson(manifestPath);
  if (gameOverride) manifest.gameVersion = gameOverride;
  const build = argv.includes('--build');

  log('== 发布包组装 ==');
  log(`仓库：${root}${dryRun ? '（预演，不写文件）' : ''}`);

  const versions = readVersions(manifest);
  log(`版本：Editor ${versions.editor} / Runtime ${versions.runtime} / 游戏 ${versions.game}`);
  const changelog = readChangelogEntry(versions.editor);
  if (!changelog) {
    fail(`CHANGELOG.md 缺少当前版本条目，请先写「## ${versions.editor}（YYYY-MM-DD，标题）」`);
  }
  if (build && !dryRun) buildArtifacts();
  const { stale } = assertPreconditions({ versions, changelog, allowStale });
  if (stale) log('  警告：editor.exe 比前端产物旧（已按 --allow-stale 继续）');

  const packageName = `${manifest.packagePrefix}-${versions.editor}-${manifest.packageSuffix}`;
  const staging = join(releaseDir, `.staging-${packageName}`);
  const target = join(releaseDir, packageName);
  const placeholderValues = {
    EDITOR_VERSION: versions.editor,
    RUNTIME_VERSION: versions.runtime,
    GAME_VERSION: versions.game,
    DATE: changelog.date,
    RELEASE_TITLE: changelog.title,
  };

  const plan = [];
  for (const item of manifest.assemble) {
    const from = resolveInside(item.from, 'assemble');
    const to = item.to ?? item.from.split('/').pop();
    if (!existsSync(from)) fail(`缺少素材：${item.from}`);
    plan.push({ kind: 'copy', from, to });
  }
  for (const item of manifest.templates) {
    const from = resolveInside(item.from, 'templates');
    const to = item.to ?? item.from.split('/').pop();
    if (!existsSync(from)) fail(`缺少模板：${item.from}`);
    plan.push({ kind: 'template', from, to, crlf: Boolean(item.crlf) });
  }

  log(`\n计划（${plan.length} 项）→ release/${packageName}/`);
  for (const entry of plan) log(`  ${entry.kind === 'copy' ? '复制' : '渲染'}  ${entry.to}`);

  if (dryRun) {
    log('\n预演完成：未写入任何文件。');
    flushLog();
    return;
  }

  // ---- 组装到临时目录：中途失败不会破坏上一个可用发布包 ----
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  for (const entry of plan) {
    const out = join(staging, entry.to);
    mkdirSync(dirname(out), { recursive: true });
    if (entry.kind === 'copy') {
      copyFileSync(entry.from, out);
      continue;
    }
    const rendered = renderTemplate(readFileSync(entry.from, 'utf8').replace(/\r\n/g, '\n'), placeholderValues, entry.from);
    writeFileSync(out, entry.crlf ? toCrlf(rendered) : rendered, 'utf8');
  }

  // ---- 落位：清空目标后搬入；被占用的文件改名 .locked 保留 ----
  const locked = emptyTarget(target);
  mkdirSync(target, { recursive: true });
  for (const entry of readdirSync(staging)) {
    renameSync(join(staging, entry), join(target, entry));
  }
  rmSync(staging, { recursive: true, force: true });

  // ---- 校验清单 ----
  const exclude = [manifest.checksumsFile, ...(manifest.excludeFromChecksums ?? [])];
  const checksumFile = join(target, manifest.checksumsFile);
  writeFileSync(join(target, manifest.checksumsFile), buildChecksums(target, exclude), 'utf8');

  if (locked.length) {
    log('\n注意：以下文件正在被占用，已改名保留（关闭编辑器后删除即可，下次组装也会自动清理）：');
    for (const name of locked) log(`  release/${packageName}/${name}`);
  }
  const count = readFileSync(checksumFile, 'utf8').trim().split('\r\n').length;
  log(`\n完成：release/${packageName}/（${count} 个文件已登记校验和）`);
  log(`说明：${changelog.title}，${changelog.date}`);
  flushLog();
}

main();
