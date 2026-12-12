// 卡面动效/闪光的三处实现必须读同一组数：
//   1. editor/src/lib/cardVisualTiming.ts   —— 常量与公式（唯一来源）
//   2. runtime/src/Vfx/SfCardVisualShaders.cs —— 游戏内着色器
//   3. editor/src/theme.css                  —— 编辑器预览的关键帧
// 本脚本逐项核对，任何一侧改了另一侧没跟都会让验证失败。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const timingPath = path.resolve(__dirname, '../src/lib/cardVisualTiming.ts');
const shaderPath = path.resolve(__dirname, '../../runtime/src/Vfx/SfCardVisualShaders.cs');
const themePath = path.resolve(__dirname, '../src/theme.css');

const compiled = ts.transpileModule(fs.readFileSync(timingPath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const timingModule = { exports: {} };
new Function('require', 'module', 'exports', compiled)(
  () => { throw new Error('cardVisualTiming 不应依赖其它模块'); },
  timingModule,
  timingModule.exports,
);
const timing = timingModule.exports;

const shaderSource = fs.readFileSync(shaderPath, 'utf8');
const themeSource = fs.readFileSync(themePath, 'utf8');

const checks = [];
function check(name, test) {
  test();
  checks.push(name);
}

const round = (value, digits = 4) => Number(value.toFixed(digits));

/** 取出某个 @keyframes 块。 */
function keyframes(name) {
  const start = themeSource.indexOf(`@keyframes ${name} {`);
  assert.ok(start >= 0, `theme.css 缺少 @keyframes ${name}`);
  let depth = 0;
  for (let i = themeSource.indexOf('{', start); i < themeSource.length; i += 1) {
    if (themeSource[i] === '{') depth += 1;
    else if (themeSource[i] === '}') {
      depth -= 1;
      if (depth === 0) return themeSource.slice(start, i + 1);
    }
  }
  throw new Error(`@keyframes ${name} 没有闭合`);
}

/** 取出关键帧里出现过的全部选择器百分比。 */
function keyframeStops(name) {
  const block = keyframes(name);
  return [...block.matchAll(/([\d.]+)%\s*\{/g)].map((match) => Number(match[1]));
}

check('着色器常量与 SHADER_TUNING 键名一一对应', () => {
  const shaderConstants = new Map(
    [...shaderSource.matchAll(/const\s+float\s+(SF_[A-Z0-9_]+)\s*=\s*(-?[\d.]+)\s*;/g)]
      .map((match) => [match[1], Number(match[2])]),
  );
  const tuningKeys = Object.keys(timing.SHADER_TUNING);
  assert.ok(shaderConstants.size > 0, '着色器里没有找到 SF_* 常量');
  for (const key of tuningKeys) {
    assert.ok(shaderConstants.has(key), `着色器缺少常量 ${key}`);
  }
  for (const key of shaderConstants.keys()) {
    assert.ok(tuningKeys.includes(key), `SHADER_TUNING 缺少常量 ${key}`);
  }
});

check('着色器常量与 SHADER_TUNING 数值一致', () => {
  const shaderConstants = new Map(
    [...shaderSource.matchAll(/const\s+float\s+(SF_[A-Z0-9_]+)\s*=\s*(-?[\d.]+)\s*;/g)]
      .map((match) => [match[1], Number(match[2])]),
  );
  for (const [key, value] of Object.entries(timing.SHADER_TUNING)) {
    assert.ok(
      Math.abs(shaderConstants.get(key) - value) < 1e-6,
      `${key} 不一致：着色器 ${shaderConstants.get(key)}，SHADER_TUNING ${value}`,
    );
  }
});

check('闪光缺省色与着色器 uniform 缺省值一致', () => {
  const toHex = (r, g, b) =>
    '#' + [r, g, b].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
  for (const kind of ['sweep', 'border', 'sparkle', 'aurora', 'pulse_wave', 'embers', 'prism']) {
    const match = shaderSource.match(
      new RegExp(`uniform vec4 ${kind}_color\\s*:\\s*source_color\\s*=\\s*vec4\\(([\\d.]+),\\s*([\\d.]+),\\s*([\\d.]+),\\s*1\\.0\\)`),
    );
    assert.ok(match, `着色器缺少 ${kind}_color 的缺省值`);
    assert.equal(
      timing.SHINE_DEFAULT_COLOR[kind].toLowerCase(),
      toHex(Number(match[1]), Number(match[2]), Number(match[3])),
      `${kind} 缺省色不一致`,
    );
  }
});

check('扫光关键帧的淡入淡出比例来自 SF_SWEEP_EDGE', () => {
  const edge = round(timing.SHADER_TUNING.SF_SWEEP_EDGE * 100, 2);
  const stops = keyframeStops('sf-sweep-run');
  assert.ok(stops.includes(edge), `sf-sweep-run 缺少 ${edge}% 关键帧（实际：${stops.join(' / ')}）`);
  assert.ok(stops.includes(round(100 - edge, 2)), `sf-sweep-run 缺少 ${round(100 - edge, 2)}% 关键帧`);
});

check('星点关键帧的包络来自淡入/淡出占比与预览周期数', () => {
  const cycles = timing.SPARKLE_PREVIEW_CYCLES;
  const T = timing.SHADER_TUNING;
  const stops = keyframeStops('sf-sparkle-twinkle');
  const expected = [
    round((T.SF_SPARKLE_FADE_IN / cycles) * 100, 2),
    round((T.SF_SPARKLE_FADE_OUT / cycles) * 100, 2),
    round((1 / cycles) * 100, 2),
  ];
  for (const stop of expected) {
    assert.ok(stops.includes(stop), `sf-sparkle-twinkle 缺少 ${stop}% 关键帧（实际：${stops.join(' / ')}）`);
  }
});

check('微动周期与着色器角速度同构', () => {
  const TAU = Math.PI * 2;
  const T = timing.SHADER_TUNING;
  const vars = timing.motionCssVars({ mode: 'breathe', speed: 0.5, amplitude: 0.02 });
  assert.equal(vars['--sf-breathe-dur'], `${TAU / 0.5}s`);
  assert.equal(vars['--sf-breathe-scale'], '1.02');
  // 留边补偿：着色器收缩 (1 - 2·幅度)，预览放大它的倒数
  assert.equal(vars['--sf-motion-cover'], String(1 / (1 - 2 * 0.02)));
  const drift = timing.motionCssVars({ mode: 'drift', speed: 1, amplitude: 0.05 });
  assert.equal(drift['--sf-drift-x-dur'], `${TAU / T.SF_DRIFT_FX}s`);
  assert.equal(drift['--sf-drift-y-dur'], `${TAU / T.SF_DRIFT_FY}s`);
  // 位移落在已放大的坐标系里，乘回 cover 才是着色器的归一化幅度
  assert.equal(drift['--sf-drift-x-amp'], String(0.05 * (1 - 2 * 0.05)));
  const ripple = timing.motionCssVars({ mode: 'ripple', speed: 1, amplitude: 0.02 });
  assert.equal(ripple['--sf-ripple-dur'], `${TAU / T.SF_RIPPLE_T}s`);
  const sway = timing.motionCssVars({ mode: 'sway', speed: 1, amplitude: 0.02 });
  assert.equal(sway['--sf-sway-dur'], `${TAU / T.SF_SWAY_FREQ}s`);
  const pulse = timing.motionCssVars({ mode: 'pulse', speed: 1, amplitude: 0.02 });
  assert.equal(pulse['--sf-pulse-dur'], `${TAU / T.SF_PULSE_RATE}s`);
  const floatM = timing.motionCssVars({ mode: 'float', speed: 1, amplitude: 0.02 });
  assert.equal(floatM['--sf-float-dur'], `${TAU / T.SF_FLOAT_FY}s`);
});

check('参数越界时回落到安全区间', () => {
  const vars = timing.motionCssVars({ mode: 'breathe', speed: 99, amplitude: 99 });
  assert.equal(vars['--sf-breathe-scale'], String(1 + 0.12));
  assert.equal(vars['--sf-motion-cover'], String(1 / (1 - 2 * 0.12)));
  const slow = timing.motionCssVars({ mode: 'breathe', speed: 0, amplitude: -1 });
  assert.equal(slow['--sf-breathe-scale'], '1');
  assert.equal(slow['--sf-breathe-dur'], `${Math.PI * 2 / 0.05}s`);
});

check('四种闪光各自给出预览需要的全部变量', () => {
  const artWidth = 518;
  const artHeight = 242;
  const sweep = timing.shineCssVars({ kind: 'sweep', intensity: 0.5, speed: 1, width: 0.3, angle: 25 }, artWidth, artHeight);
  assert.equal(sweep['--sf-sweep-dur'], `${timing.SHADER_TUNING.SF_SWEEP_CYCLE}s`);
  assert.equal(sweep['--sf-sweep-skew'], '-25deg');
  assert.equal(sweep['--sf-sweep-travel'], `${((100 + 60) / 60) * 100}%`);
  const border = timing.shineCssVars({ kind: 'border', intensity: 0.45, speed: 1, width: 0.1 }, artWidth, artHeight);
  assert.equal(border['--sf-border-blur'], '51.80px');
  const holo = timing.shineCssVars({ kind: 'holo', intensity: 0.35, speed: 1, scale: 1 }, artWidth, artHeight);
  assert.ok(holo['--sf-holo-gradient'].startsWith('repeating-linear-gradient('));
  assert.ok(holo['--sf-holo-sheen-band'].startsWith('repeating-linear-gradient('));
  assert.equal(holo['--sf-holo-dur'], `${1 / timing.SHADER_TUNING.SF_HOLO_RATE}s`);
  const sparkle = timing.shineCssVars({ kind: 'sparkle', intensity: 0.5, speed: 1 }, artWidth, artHeight);
  assert.equal(sparkle['--sf-sparkle-dur'], `${timing.SPARKLE_PREVIEW_CYCLES / timing.SHADER_TUNING.SF_SPARKLE_RATE}s`);
  assert.equal(sparkle['--sf-sparkle-size'], `${((artWidth / timing.SHADER_TUNING.SF_SPARKLE_GRID) * timing.SHADER_TUNING.SF_SPARKLE_ARM * 2).toFixed(2)}px`);
  const aurora = timing.shineCssVars({ kind: 'aurora', intensity: 0.45, speed: 1, scale: 1 }, artWidth, artHeight);
  assert.ok(aurora['--sf-aurora-gradient'].startsWith('repeating-linear-gradient('));
  assert.equal(aurora['--sf-aurora-dur'], `${1 / timing.SHADER_TUNING.SF_AURORA_RATE}s`);
  const pw = timing.shineCssVars({ kind: 'pulse_wave', intensity: 0.5, speed: 1, width: 0.18 }, artWidth, artHeight);
  assert.equal(pw['--sf-pulse-wave-dur'], `${1 / timing.SHADER_TUNING.SF_PULSE_WAVE_RATE}s`);
  const embers = timing.shineCssVars({ kind: 'embers', intensity: 0.55, speed: 1, scale: 1 }, artWidth, artHeight);
  assert.equal(embers['--sf-embers-dur'], `${2.2 / timing.SHADER_TUNING.SF_EMBERS_RATE}s`);
  const prism = timing.shineCssVars({ kind: 'prism', intensity: 0.4, speed: 1, width: 0.25, angle: 35, scale: 1 }, artWidth, artHeight);
  assert.ok(prism['--sf-prism-gradient'].startsWith('repeating-linear-gradient('));
  assert.equal(prism['--sf-prism-dur'], `${1 / timing.SHADER_TUNING.SF_PRISM_RATE}s`);
});

check('预览星点确定且铺得开', () => {
  const first = timing.sparkleStars('pack:CardA');
  const second = timing.sparkleStars('pack:CardA');
  assert.deepEqual(first, second);
  assert.equal(first.length, timing.SPARKLE_PREVIEW_STARS);
  const other = timing.sparkleStars('pack:CardB');
  assert.notDeepEqual(first, other);
  for (const star of first) {
    assert.ok(star.x >= 0 && star.x <= 100 && star.y >= 0 && star.y <= 100, '星点越界');
    assert.ok(star.phase >= 0 && star.phase <= 1, '相位越界');
  }
});

check('全息渐变由色相环与降饱和常量推出，且按周期无缝', () => {
  const [r, g, b] = timing.hueToRgb(0);
  assert.deepEqual([round(r), round(g), round(b)], [1, 0, 0]);
  const artWidth = 518;
  const artHeight = 242;
  const holo = timing.holoGradient(artWidth, artHeight, 1);
  assert.ok(holo.gradient.startsWith('repeating-linear-gradient('));
  // 首尾同色、同位置差一个周期：位移一个周期后画面完全重合
  const stops = holo.gradient.match(/rgb\([^)]+\)\s+[\d.]+px/g) ?? [];
  assert.equal(stops.length, 7);
  assert.equal(stops[0].replace(/\s+[\d.]+px$/, ''), stops[stops.length - 1].replace(/\s+[\d.]+px$/, ''));
  const period = Number(stops[stops.length - 1].match(/([\d.]+)px$/)[1]);
  const parsePair = (pair) => pair.split(' ').map((value) => Number(value.replace('px', '')));
  const [fromX, fromY] = parsePair(holo.from);
  const [toX, toY] = parsePair(holo.to);
  const shift = Math.hypot(toX - fromX, toY - fromY);
  assert.ok(Math.abs(shift - period) < 0.05, `位移 ${shift}px 应等于一个周期 ${period}px`);
  // 密度参数越大周期越短
  const dense = timing.holoGradient(artWidth, artHeight, 2);
  assert.ok(dense.gradient.length > 0);
  const denseStops = dense.gradient.match(/rgb\([^)]+\)\s+[\d.]+px/g) ?? [];
  assert.ok(Number(denseStops[denseStops.length - 1].match(/([\d.]+)px$/)[1]) < period);
});

const { createLoader } = require('./lib/ts-loader.cjs');
const loadCardVisual = createLoader({ root: path.join(__dirname, '../src/lib'), strictStubs: true });
const { compactVisual, defaultShine } = loadCardVisual('cardVisual.ts', {
  'lib/cardVisualTiming': timing,
});

check('强度调为 0 时仍保留闪光条目不误删', () => {
  const zeroSweep = { ...defaultShine('sweep'), intensity: 0 };
  const compacted = compactVisual({ shine: [zeroSweep] });
  assert.ok(compacted && compacted.shine?.length === 1, '强度为 0 的闪光条目应当在编辑态保留');
  assert.equal(compacted.shine[0].intensity, 0);
});

console.log(JSON.stringify({ passed: checks.length, checks }, null, 2));
