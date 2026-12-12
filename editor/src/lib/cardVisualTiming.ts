/** 卡面动效与闪光的「时间语言」。
 *
 *  编辑器预览（`theme.css`）与游戏内着色器（`runtime/src/Vfx/SfCardVisualShaders.cs`）
 *  读的是同一组数：这里导出着色器全部可调常量，并按同一批公式换算成 CSS 变量。
 *  `scripts/check-card-visual-motion.cjs` 逐项核对两端常量与公式，任何一侧改了另一侧没跟，
 *  `node tools/verify.mjs` 就会失败。
 *
 *  约定：
 *   · 着色器按 TIME（秒）推进，这里按同样的秒数换算成 animation-duration；
 *   · 所有「幅度」都是卡图窗口归一化尺寸的比例，CSS 里用同值的百分比表达；
 *   · 需要像素量的效果（边框光模糊半径）由调用方给出卡图窗口宽度，这里只做乘法；
 *   · 涟漪是逐像素扭曲，CSS 无法同构，预览只呈现同周期的近似手感（界面有说明）。
 */
import type { CardMotionDef, CardShineDef, CardShineKind } from './types';

/** 着色器可调常量：键名与 GLSL 里的 `const float SF_*` 一一对应，由检查脚本核对数值。 */
export const SHADER_TUNING = {
  SF_TAU: 6.2831853,
  // —— 卡图微动 ——
  /** 漂移：X 方向角频率系数（乘 speed 后为 rad/s） */
  SF_DRIFT_FX: 0.7,
  /** 漂移：Y 方向角频率系数（与 X 不成整数比，轨迹不重复） */
  SF_DRIFT_FY: 0.53,
  /** 涟漪：沿 uv.y 的空间频率 */
  SF_RIPPLE_FX: 6,
  /** 涟漪：沿 uv.x 的空间频率 */
  SF_RIPPLE_FY: 5,
  /** 涟漪：时间倍率 */
  SF_RIPPLE_T: 2,
  /** 涟漪：Y 方向相对 X 方向的时间比 */
  SF_RIPPLE_TY: 0.8,
  // —— 扫光 ——
  /** 扫光：一个完整周期（秒，speed = 1） */
  SF_SWEEP_CYCLE: 3.2,
  /** 扫光：首尾淡入淡出占周期的比例 */
  SF_SWEEP_EDGE: 0.18,
  // —— 边框光 ——
  /** 边框光：脉冲角速度（rad/s，speed = 1） */
  SF_BORDER_RATE: 1.8,
  /** 边框光：脉冲谷值（峰值恒为 1） */
  SF_BORDER_FLOOR: 0.55,
  // —— 全息 ——
  /** 全息：色相流动速度（色相周期/秒，speed = 1） */
  SF_HOLO_RATE: 0.09,
  /** 全息：流动方向的 X 分量 */
  SF_HOLO_DIR_X: 0.85,
  /** 全息：流动方向的 Y 分量 */
  SF_HOLO_DIR_Y: 0.55,
  /** 全息：色相密度系数 */
  SF_HOLO_FLOW: 0.55,
  /** 全息：向白色混合的比例（降饱和，釉面感而非霓虹感） */
  SF_HOLO_SOFT: 0.35,
  /** 全息：光泽带的空间频率（沿 uv.x + uv.y） */
  SF_HOLO_SHEEN_FREQ: 4,
  /** 全息：光泽带的角速度（rad/s，speed = 1） */
  SF_HOLO_SHEEN_RATE: 0.6,
  /** 全息：光泽带的峰值强度 */
  SF_HOLO_SHEEN_PEAK: 0.34,
  /** 全息：光泽带的谷值（相对峰值） */
  SF_HOLO_SHEEN_FLOOR: 0.55,
  // —— 星点 ——
  /** 星点：横向格子数 */
  SF_SPARKLE_GRID: 11,
  /** 星点：生命周期角速度（每秒多少个周期，speed = 1） */
  SF_SPARKLE_RATE: 0.55,
  /** 星点：点亮阈值（越大越稀疏） */
  SF_SPARKLE_AMOUNT: 0.88,
  /** 星点：淡入占比、淡出起点（占生命周期的比例） */
  SF_SPARKLE_FADE_IN: 0.3,
  SF_SPARKLE_FADE_OUT: 0.7,
  /** 星点：星芒半长与核心半宽（单位：格） */
  SF_SPARKLE_ARM: 0.26,
  SF_SPARKLE_CORE: 0.05,
} as const;

export type ShaderTuningKey = keyof typeof SHADER_TUNING;

/** 各类闪光的缺省色（与着色器 uniform 缺省值一致，由检查脚本核对）。 */
export const SHINE_DEFAULT_COLOR: Record<CardShineKind, string> = {
  sweep: '#fff2c7',
  border: '#ffcc73',
  holo: '#ffffff',
  sparkle: '#fff7db',
};

/** 预览星点上限：着色器按格子随机点亮（零成本），预览是 DOM 元素，需要预算。 */
export const SPARKLE_PREVIEW_STARS = 20;
/** 预览星点：每颗星每 3 个着色器周期亮一次（着色器每周期只点亮约 12% 的格子）。 */
export const SPARKLE_PREVIEW_CYCLES = 3;

const TAU = Math.PI * 2;

const num = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

const clamp = (value: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, value));

/** 着色器 hue_to_rgb 的同构实现（h 取 0–1）。 */
export function hueToRgb(h: number): [number, number, number] {
  const channel = (offset: number) =>
    clamp(Math.abs((((h * 6 + offset) % 6) + 6) % 6 - 3) - 1, 0, 1);
  return [channel(0), channel(4), channel(2)];
}

const to255 = (v: number): number => Math.round(v * 255);

const px = (value: number): string => `${value.toFixed(2)}px`;

/**
 * 把「UV 空间的线性相位」换算成像素空间的渐变几何。
 * 着色器按 UV 算相位，卡图窗口不是正方形，所以方向与周期都要按像素重算，预览才对得上。
 */
function phaseGeometry(
  dirX: number,
  dirY: number,
  artWidth: number,
  artHeight: number,
  cycles: number,
) {
  const dx = dirX / artWidth;
  const dy = dirY / artHeight;
  const length = Math.hypot(dx, dy);
  const ux = dx / length;
  const uy = dy / length;
  return {
    /** 沿该方向走多少像素相位正好满一个周期 */
    period: 1 / (cycles * length),
    ux,
    uy,
    /** CSS 渐变线方向为 (sin A, -cos A) */
    angleDeg: (Math.atan2(ux, -uy) * 180) / Math.PI,
  };
}

/**
 * 全息色带：色相环按周期重复、首尾同色。
 * 图案朝相位递减方向流动（着色器 flow = 空间项 + TIME·速度），所以背景图反向位移一个周期。
 * 背景图不重复、尺寸大于窗口，位移全程都盖满窗口，循环处没有接缝。
 */
export function holoGradient(artWidth: number, artHeight: number, scale: number) {
  const T = SHADER_TUNING;
  const g = phaseGeometry(T.SF_HOLO_DIR_X, T.SF_HOLO_DIR_Y, artWidth, artHeight, scale * T.SF_HOLO_FLOW);
  const stops = [0, 1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6, 1].map((h) => {
    const [r, green, b] = hueToRgb(h);
    const mix = (c: number) => to255(c + (1 - c) * T.SF_HOLO_SOFT);
    return `rgb(${mix(r)} ${mix(green)} ${mix(b)}) ${px(h * g.period)}`;
  });
  return {
    gradient: `repeating-linear-gradient(${g.angleDeg.toFixed(2)}deg, ${stops.join(', ')})`,
    period: px(g.period),
    from: `${px(-g.period * g.ux)} ${px(-g.period * g.uy)}`,
    to: '0px 0px',
  };
}

/**
 * 全息光泽带：谷值处压暗到 SF_HOLO_SHEEN_FLOOR、峰值处保持原亮（预览用正片叠底实现明暗起伏）。
 * 图案朝相位递增方向流动（着色器 sin(空间项 − TIME·速度)）。
 */
export function holoSheenBand(artWidth: number, artHeight: number) {
  const T = SHADER_TUNING;
  const g = phaseGeometry(1, 1, artWidth, artHeight, T.SF_HOLO_SHEEN_FREQ / TAU);
  const floor = Math.round(T.SF_HOLO_SHEEN_FLOOR * 255);
  const dark = `rgb(${floor} ${floor} ${floor})`;
  return {
    band: `repeating-linear-gradient(${g.angleDeg.toFixed(2)}deg, ${dark} 0px, #fff ${px(g.period / 2)}, ${dark} ${px(g.period)})`,
    period: px(g.period),
    from: '0px 0px',
    to: `${px(-g.period * g.ux)} ${px(-g.period * g.uy)}`,
  };
}

/** 卡图微动的 CSS 变量：与着色器公式逐项对应。 */
export function motionCssVars(motion: CardMotionDef | null | undefined): Record<string, string> {
  const speed = clamp(num(motion?.speed, 0.5), 0.05, 4);
  const amp = clamp(num(motion?.amplitude, 0.02), 0, 0.12);
  // 着色器把采样窗口收缩 (1 - 2·幅度) 换取位移空间；预览用同值的放大补偿。
  const cover = 1 - 2 * amp;
  const T = SHADER_TUNING;
  return {
    '--sf-motion-amp': String(amp),
    '--sf-motion-cover': String(1 / cover),
    '--sf-breathe-dur': `${TAU / speed}s`,
    '--sf-breathe-scale': String(1 + amp),
    '--sf-drift-x-dur': `${TAU / (T.SF_DRIFT_FX * speed)}s`,
    '--sf-drift-y-dur': `${TAU / (T.SF_DRIFT_FY * speed)}s`,
    // 内层位移落在已放大的坐标系里，乘回 cover 才是着色器的归一化幅度
    '--sf-drift-x-amp': String(amp * cover),
    '--sf-drift-y-amp': String(amp * cover),
    '--sf-ripple-dur': `${TAU / (T.SF_RIPPLE_T * speed)}s`,
  };
}

/** 单个闪光的 CSS 变量。`artWidth` / `artHeight` 为卡图窗口像素尺寸（几何量按它们换算）。 */
export function shineCssVars(
  shine: CardShineDef,
  artWidth: number,
  artHeight: number,
): Record<string, string> {
  const T = SHADER_TUNING;
  const speed = clamp(num(shine.speed, 1), 0.05, 4);
  const alpha = clamp(num(shine.intensity, 0), 0, 1);
  const width = clamp(num(shine.width, shine.kind === 'border' ? 0.1 : 0.3), 0.02, 1);
  const vars: Record<string, string> = {
    '--sf-glow': shine.color || SHINE_DEFAULT_COLOR[shine.kind],
    '--sf-shine-alpha': String(alpha),
    '--sf-shine-speed': String(speed),
  };
  switch (shine.kind) {
    case 'sweep': {
      const band = width * 200;
      vars['--sf-sweep-dur'] = `${T.SF_SWEEP_CYCLE / speed}s`;
      vars['--sf-sweep-width'] = String(width);
      vars['--sf-sweep-skew'] = `${-num(shine.angle, 25)}deg`;
      // 光带从完全在卡外左侧走到完全在卡外右侧：位移量按自身宽度（= 200%·width）换算
      vars['--sf-sweep-travel'] = `${((100 + band) / band) * 100}%`;
      break;
    }
    case 'border':
      vars['--sf-border-dur'] = `${TAU / (T.SF_BORDER_RATE * speed)}s`;
      vars['--sf-border-floor'] = String(T.SF_BORDER_FLOOR);
      vars['--sf-border-blur'] = `${(width * artWidth).toFixed(2)}px`;
      break;
    case 'holo': {
      const scale = clamp(num(shine.scale, 1), 0.1, 3);
      const gradient = holoGradient(artWidth, artHeight, scale);
      const sheen = holoSheenBand(artWidth, artHeight);
      vars['--sf-holo-gradient'] = gradient.gradient;
      vars['--sf-holo-period'] = gradient.period;
      vars['--sf-holo-from'] = gradient.from;
      vars['--sf-holo-to'] = gradient.to;
      vars['--sf-holo-dur'] = `${1 / (T.SF_HOLO_RATE * speed)}s`;
      vars['--sf-holo-sheen-band'] = sheen.band;
      vars['--sf-holo-sheen-period'] = sheen.period;
      vars['--sf-holo-sheen-from'] = sheen.from;
      vars['--sf-holo-sheen-to'] = sheen.to;
      vars['--sf-holo-sheen-dur'] = `${TAU / (T.SF_HOLO_SHEEN_RATE * speed)}s`;
      vars['--sf-holo-sheen-peak'] = String(T.SF_HOLO_SHEEN_PEAK);
      break;
    }
    case 'sparkle': {
      const cell = artWidth / T.SF_SPARKLE_GRID;
      vars['--sf-sparkle-dur'] = `${SPARKLE_PREVIEW_CYCLES / (T.SF_SPARKLE_RATE * speed)}s`;
      // 星芒尺寸与核心宽度按格子换算（着色器里是同一组格内比例）
      vars['--sf-sparkle-size'] = `${(cell * T.SF_SPARKLE_ARM * 2).toFixed(2)}px`;
      vars['--sf-sparkle-core'] = `${((T.SF_SPARKLE_CORE / T.SF_SPARKLE_ARM) * 100).toFixed(2)}%`;
      break;
    }
  }
  return vars;
}

export interface SparkleStar {
  /** 卡图窗口内的位置（百分比） */
  x: number;
  y: number;
  /** 生命周期相位（0–1），用于错开闪烁 */
  phase: number;
}

function hashString(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 预览星点：在抖动网格上取点，保证铺得开又不重叠成团。
 * 同一张卡（seed 相同）每次渲染位置一致，切换参数时不会乱跳。
 */
export function sparkleStars(seed: string, count = SPARKLE_PREVIEW_STARS): SparkleStar[] {
  const random = mulberry32(hashString(seed || 'sparkle'));
  const columns = Math.max(1, Math.ceil(Math.sqrt(count)));
  const rows = Math.max(1, Math.ceil(count / columns));
  const stars: SparkleStar[] = [];
  for (let i = 0; i < count; i += 1) {
    const column = i % columns;
    const row = Math.floor(i / columns);
    stars.push({
      x: ((column + 0.15 + random() * 0.7) / columns) * 100,
      y: ((row + 0.15 + random() * 0.7) / rows) * 100,
      phase: random(),
    });
  }
  return stars;
}
