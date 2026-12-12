/** 检查脚本共用的受控模块加载器。
 *
 *  前端回归脚本需要在 Node 里直接运行 `src` 下的真实模块，但不经过 Vite。
 *  这里提供一个最小实现：用 TypeScript 转成 CommonJS 后在当前进程执行，
 *  依赖解析交给调用方控制，避免测试意外触达真实网络/磁盘或引入未预期的第三方包。
 *
 *  支持的文件类型：.ts / .tsx / 目录 index.ts / .json。
 *  JSON 按 Node 原生语义返回解析后的对象（可直接 `import { key } from './x.json'`）。
 *
 *  两种调用风格（与既有脚本保持兼容）：
 *  - 受控边界：传入 stubs，未在 stubs 中声明的依赖立即失败（多数回归脚本）；
 *  - 递归解析：不传 stubs 且 strictStubs=false，未命中的相对依赖按目录继续加载
 *    （如 description → types → i18n 这类纯逻辑链）。
 *
 *  `allowReal` 列出「允许按真实源码递归加载」的模块身份前缀（如 `['lib/store']`）：
 *  `strictStubs` 下用于放行某一领域内部的实现文件，脚本只需声明真正的边界替身，
 *  不必逐个列出该领域的每个内部模块。
 *
 *  **stub 键的两种写法**（推荐后者）：
 *  - import 字面量（`'./i18n'`）：旧写法，绑定某个文件里的 import 路径，
 *    源文件搬家或改相对深度后即失效；
 *  - 模块身份（`'lib/i18n'`）：相对 `root` 的路径，省略扩展名与结尾 `index`。
 *    同一模块无论被谁、以何种相对路径 import，都命中同一个替身。
 *
 *  裸模块名（`react` / `zustand`）不参与递归：未声明替身时按 Node 规则
 *  从 `scripts/` 侧解析真实包；`strictStubs` 模式下则直接失败。
 */
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

/** 相对模块的候选后缀，按 TypeScript/打包器的解析顺序排列。 */
const MODULE_SUFFIXES = ['.ts', '.tsx', '.json'];

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/** 把 `spec` 解析为磁盘上的具体文件；找不到返回 null。 */
function resolveFileOrNull(fromDir, spec) {
  const base = path.resolve(fromDir, spec);
  const candidates = [
    base,
    ...MODULE_SUFFIXES.map((suffix) => base + suffix),
    ...MODULE_SUFFIXES.map((suffix) => path.join(base, `index${suffix}`)),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** 把 `spec` 解析为磁盘上的具体文件；找不到即失败。 */
function resolveFile(fromDir, spec) {
  const file = resolveFileOrNull(fromDir, spec);
  if (!file) throw new Error(`Cannot resolve module '${spec}' from ${fromDir}`);
  return file;
}

/** 模块身份基准目录：向上找到最近的 `src`，找不到则回落到加载器 root。
 *
 *  这样替身键与「用哪个 root 建的加载器」无关：无论脚本以 `src` 还是 `src/lib`
 *  为基准，`lib/i18n` 都指向同一个模块。
 */
function identityRoot(file, fallback) {
  let dir = path.dirname(file);
  while (true) {
    if (path.basename(dir) === 'src') return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return fallback;
    dir = parent;
  }
}

/** 模块身份候选：`src` 相对路径，含扩展名、去扩展名、去结尾 `index`。 */
function moduleKeys(rootDir, file) {
  const relative = path.relative(identityRoot(file, rootDir), file).split(path.sep).join('/');
  const noExt = relative.replace(/\.(ts|tsx|json)$/, '');
  return [relative, noExt, noExt.replace(/\/index$/, '')];
}

/** 相对路径说明符（`./x`、`../x`、绝对路径）。 */
const isRelative = (spec) => spec.startsWith('.') || path.isAbsolute(spec);

/**
 * 创建一个加载器。
 * @param {object} options
 * @param {string} options.root 相对名（如 'lib/store.ts'）的解析基准目录
 * @param {boolean} [options.strictStubs=false] true 时未在 stubs 声明的依赖直接抛错
 * @param {string[]} [options.allowReal=[]] 允许递归加载的模块身份前缀（strictStubs 白名单）
 * @param {boolean} [options.cache=true] 是否缓存已加载模块（含模块级状态的模块需关闭）
 */
function createLoader({ root, strictStubs = false, allowReal = [], cache = true } = {}) {
  const rootDir = path.resolve(root);
  const moduleCache = new Map();

  /** 替身查找：先按 import 字面量（旧写法），再按模块身份（推荐写法）。 */
  function findStub(stubs, spec, fromDir) {
    if (!stubs) return undefined;
    if (has(stubs, spec)) return { hit: true, value: stubs[spec] };
    if (!isRelative(spec)) return undefined;
    const file = resolveFileOrNull(fromDir, spec);
    if (!file) return undefined;
    for (const key of moduleKeys(rootDir, file)) {
      if (has(stubs, key)) return { hit: true, value: stubs[key] };
    }
    return undefined;
  }

  /** 该文件是否属于 `allowReal` 白名单（按模块身份前缀匹配）。 */
  function isAllowedReal(file) {
    if (allowReal.length === 0) return false;
    return moduleKeys(rootDir, file).some((key) => allowReal.some(
      (prefix) => key === prefix || key.startsWith(`${prefix}/`),
    ));
  }

  /** 依赖解析：stubs 优先；strictStubs 下未命中即失败；否则按相对路径继续加载。 */
  function resolveDependency(fromDir, spec, { stubs, useCache }) {
    const stub = findStub(stubs, spec, fromDir);
    if (stub) return stub.value;
    if (!isRelative(spec)) {
      // 裸模块名不进入递归：声明替身才算受控，否则按 Node 规则取真实包。
      if (strictStubs) throw new Error(`Unexpected dependency '${spec}' (from ${fromDir})`);
      return require(spec);
    }
    const file = resolveFile(fromDir, spec);
    // 数据文件（.json）是静态内容，不触达行为边界；白名单内的领域实现按真实源码递归。
    if (strictStubs && !file.endsWith('.json') && !isAllowedReal(file)) {
      throw new Error(`Unexpected dependency '${spec}' (from ${fromDir})`);
    }
    return loadFile(file, stubs, useCache);
  }

  function loadFile(file, stubs, useCache) {
    if (useCache && moduleCache.has(file)) return moduleCache.get(file);
    if (file.endsWith('.json')) {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (useCache) moduleCache.set(file, data);
      return data;
    }
    const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const loaded = { exports: {} };
    // 不提前写入缓存：模块顶层可能存在副作用，保持与原脚本一致的执行时机。
    new Function('require', 'module', 'exports', compiled)(
      (spec) => resolveDependency(path.dirname(file), spec, { stubs, useCache }),
      loaded,
      loaded.exports,
    );
    if (useCache) moduleCache.set(file, loaded.exports);
    return loaded.exports;
  }

  /**
   * 加载一个模块。
   * @param {string} spec 相对 root 的模块名（可省略扩展名）
   * @param {Record<string, unknown>} [stubs] 依赖替身；键为 import 字面量或模块身份
   */
  return function load(spec, stubs) {
    // 带替身的加载不缓存：替身通常是每次用例新建的状态容器（React 替身等），
    // 复用上次的模块会把旧容器的闭包带进来。
    const useCache = cache && !(stubs && Object.keys(stubs).length > 0);
    return loadFile(resolveFile(rootDir, spec), stubs, useCache);
  };
}

module.exports = { createLoader };
