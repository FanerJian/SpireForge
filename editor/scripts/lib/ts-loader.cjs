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
 */
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

/** 相对模块的候选后缀，按 TypeScript/打包器的解析顺序排列。 */
const MODULE_SUFFIXES = ['.ts', '.tsx', '.json'];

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

/**
 * 创建一个加载器。
 * @param {object} options
 * @param {string} options.root 相对名（如 'lib/store.ts'）的解析基准目录
 * @param {boolean} [options.strictStubs=false] true 时未在 stubs 声明的依赖直接抛错
 * @param {boolean} [options.cache=true] 是否缓存已加载模块（含模块级状态的模块需关闭）
 */
function createLoader({ root, strictStubs = false, cache = true } = {}) {
  const rootDir = path.resolve(root);
  const moduleCache = new Map();

  /** 依赖解析：stubs 优先；strictStubs 下未命中即失败；否则按相对路径继续加载。 */
  function resolveDependency(fromDir, spec, { stubs, useCache }) {
    if (stubs && Object.prototype.hasOwnProperty.call(stubs, spec)) return stubs[spec];
    const file = resolveFileOrNull(fromDir, spec);
    // 数据文件（.json）是静态内容，不触达行为边界，严格模式下也允许直接读取。
    if (strictStubs && !(file && file.endsWith('.json'))) {
      throw new Error(`Unexpected dependency '${spec}' (from ${fromDir})`);
    }
    return loadFile(file ?? resolveFile(fromDir, spec), stubs, useCache);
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
   * @param {Record<string, unknown>} [stubs] 依赖替身；键为源码中的 import 字面量
   */
  return function load(spec, stubs) {
    // 带替身的加载不缓存：替身通常是每次用例新建的状态容器（React 替身等），
    // 复用上次的模块会把旧容器的闭包带进来。
    const useCache = cache && !(stubs && Object.keys(stubs).length > 0);
    return loadFile(resolveFile(rootDir, spec), stubs, useCache);
  };
}

module.exports = { createLoader };
