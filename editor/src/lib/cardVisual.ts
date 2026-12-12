/** 卡面动效：数据缺省值、图集拆帧与预览辅助。
 *
 *  仅依赖浏览器能力，不碰磁盘：
 *   - `gifToSheet` 把动图（GIF / 动 WebP / APNG）拆成横向序列帧图集；
 *   - `normalizeMotion` / `normalizeShine` 把界面上可能缺字段的对象补齐，
 *     保证写盘 JSON 只有一处形态（Runtime 侧字段全部有缺省，双向兼容）。
 */
import type { CardMotionDef, CardMotionMode, CardShineDef, CardShineKind, CardVisualDef } from './types';
import { SHINE_DEFAULT_COLOR, SHINE_DEFAULT_COLOR2 } from './cardVisualTiming';

export interface SheetResult {
  png: Uint8Array<ArrayBuffer>;
  /** 首帧 PNG：没有静态立绘时直接拿它当卡图，游戏内静态场合也好看。 */
  firstPng: Uint8Array<ArrayBuffer>;
  frames: number;
  width: number;
  height: number;
}

/** Chromium 的 ImageDecoder（WebView2 / Electron 均提供）；缺失时前端退化为「只能传图集」。 */
export function canDecodeAnimation(): boolean {
  return typeof (globalThis as unknown as { ImageDecoder?: unknown }).ImageDecoder !== 'undefined';
}

/** 动图字节 → 横向序列帧图集 PNG。帧按原始顺序从左到右排列。 */
export async function gifToSheet(
  bytes: Uint8Array,
  opts: { maxFrames?: number; maxEdge?: number } = {},
): Promise<SheetResult> {
  const ctor = (globalThis as unknown as { ImageDecoder?: new (init: unknown) => any }).ImageDecoder;
  if (!ctor) throw new Error('animation-decoder-unavailable');
  const maxFrames = Math.max(1, Math.min(opts.maxFrames ?? 48, 96));
  const maxEdge = Math.max(64, opts.maxEdge ?? 512);

  const decoder = new ctor({ data: bytes, type: typeOf(bytes) });
  try {
    await decoder.tracks.ready;
    const total = Math.max(1, decoder.tracks.selectedTrack?.frameCount ?? 1);
    const count = Math.min(total, maxFrames);

    const head = await decoder.decode({ frameIndex: 0 });
    const rawW = head.image.displayWidth as number;
    const rawH = head.image.displayHeight as number;
    const scale = Math.min(1, maxEdge / Math.max(rawW, rawH));
    const fw = Math.max(1, Math.round(rawW * scale));
    const fh = Math.max(1, Math.round(rawH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = fw * count;
    canvas.height = fh;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas-unavailable');

    for (let i = 0; i < count; i += 1) {
      const frame = i === 0 ? head : await decoder.decode({ frameIndex: i });
      ctx.drawImage(frame.image, i * fw, 0, fw, fh);
      if (i > 0) frame.image.close?.();
    }
    head.image.close?.();

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('encode-failed');

    // 首帧单独导出：上传 GIF 时顺带补一张静态立绘，玩家在牌堆/图鉴里也能看清卡面
    const firstCanvas = document.createElement('canvas');
    firstCanvas.width = fw;
    firstCanvas.height = fh;
    const firstCtx = firstCanvas.getContext('2d');
    if (firstCtx) firstCtx.drawImage(canvas, 0, 0, fw, fh, 0, 0, fw, fh);
    const firstBlob = firstCtx
      ? await new Promise<Blob | null>((resolve) => firstCanvas.toBlob(resolve, 'image/png'))
      : null;

    return {
      png: new Uint8Array(await blob.arrayBuffer()),
      firstPng: firstBlob ? new Uint8Array(await firstBlob.arrayBuffer()) : new Uint8Array(0),
      frames: count,
      width: fw,
      height: fh,
    };
  } finally {
    decoder.close?.();
  }
}

/** 读图集尺寸（不上传、不写盘），用于校验行列与总帧数。 */
export function readImageSize(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error('image-load-failed'));
    img.src = url;
  });
}

function typeOf(bytes: Uint8Array): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0x52 && bytes[8] === 0x57 && bytes[11] === 0x50) return 'image/webp';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  return 'image/gif';
}

/** 动效模式的中性缺省值（切换模式时保留已填参数）。 */
export function normalizeMotion(mode: CardMotionMode, base?: CardMotionDef | null): CardMotionDef {
  const prev: Partial<CardMotionDef> = base ?? {};
  return {
    mode,
    sheet: prev.sheet ?? '',
    columns: prev.columns ?? 1,
    rows: prev.rows ?? 1,
    frames: prev.frames ?? 1,
    fps: prev.fps ?? 8,
    loop: prev.loop ?? true,
    speed: prev.speed ?? 0.5,
    amplitude: prev.amplitude ?? 0.02,
  };
}

/** 闪光效果的出厂参数（颜色与着色器缺省色同源，见 cardVisualTiming.ts）。 */
export function defaultShine(kind: CardShineKind): CardShineDef {
  const color = SHINE_DEFAULT_COLOR[kind];
  const color2 = SHINE_DEFAULT_COLOR2[kind];
  switch (kind) {
    case 'sweep':
      return { kind, color, intensity: 0.5, speed: 1, width: 0.3, angle: 25, count: 1, gap: 0 };
    case 'border':
      return { kind, color, intensity: 0.45, speed: 1, width: 0.1, style: 'glow' };
    case 'holo':
      return { kind, color: '', color2: '', intensity: 0.35, speed: 1, scale: 1, blend: 'screen' };
    case 'sparkle':
      return { kind, color, intensity: 0.5, speed: 1 };
    case 'aurora':
      return { kind, color, color2, intensity: 0.45, speed: 1, scale: 1 };
    case 'pulse_wave':
      return { kind, color, intensity: 0.5, speed: 1, width: 0.18 };
    case 'embers':
      return { kind, color, intensity: 0.55, speed: 1, scale: 1 };
    case 'prism':
      return { kind, color, color2, intensity: 0.4, speed: 1, width: 0.25, angle: 35, scale: 1 };
    case 'custom':
      return {
        kind,
        color,
        color2,
        intensity: 0.5,
        speed: 1,
        code: CUSTOM_SHADER_PRESETS[0].code,
      };
  }
}

export interface CustomShaderPreset {
  id: string;
  label: { zh: string; en: string };
  code: string;
}

/** 供快速试用的内置 Godot 着色器预设（可自由二次编辑）。 */
export const CUSTOM_SHADER_PRESETS: CustomShaderPreset[] = [
  {
    id: 'rune_ring',
    label: { zh: '星环流光', en: 'Rune Ring' },
    code: `shader_type canvas_item;
render_mode blend_add, unshaded;

uniform float intensity = 0.5;
uniform float speed = 1.0;
uniform float aspect = 1.6;
uniform float phase = 0.0;
uniform vec4 color : source_color = vec4(0.65, 0.55, 0.98, 1.0);
uniform vec4 color2 : source_color = vec4(0.22, 0.74, 0.97, 1.0);

void fragment() {
    vec2 p = UV - 0.5;
    p.x *= aspect;
    float r = length(p);
    float a = atan(p.y, p.x) + TIME * speed * 1.4 + phase * 6.28318;
    float ring = exp(-pow((r - 0.36) * 14.0, 2.0));
    float wave = 0.5 + 0.5 * sin(a * 6.0);
    vec3 c = mix(color.rgb, color2.rgb, wave);
    COLOR = vec4(c * ring * (0.55 + 0.45 * wave) * intensity, 1.0);
}`,
  },
  {
    id: 'energy_grid',
    label: { zh: '能量扫描纹', en: 'Energy Scan Grid' },
    code: `shader_type canvas_item;
render_mode blend_add, unshaded;

uniform float intensity = 0.5;
uniform float speed = 1.0;
uniform float aspect = 1.6;
uniform float phase = 0.0;
uniform vec4 color : source_color = vec4(0.25, 0.90, 0.75, 1.0);
uniform vec4 color2 : source_color = vec4(0.35, 0.55, 1.0, 1.0);

void fragment() {
    float scan = sin(UV.y * 90.0 - TIME * speed * 5.0) * 0.5 + 0.5;
    float bar = smoothstep(0.0, 0.15, abs(fract(UV.y - TIME * speed * 0.28 + phase) - 0.5));
    float glow = (1.0 - bar) * (0.4 + 0.6 * scan);
    vec3 c = mix(color.rgb, color2.rgb, UV.x);
    COLOR = vec4(c * glow * intensity, 1.0);
}`,
  },
  {
    id: 'chromatic_wave',
    label: { zh: '流体极彩', en: 'Chromatic Fluid' },
    code: `shader_type canvas_item;
render_mode blend_add, unshaded;

uniform float intensity = 0.5;
uniform float speed = 1.0;
uniform float aspect = 1.6;
uniform float phase = 0.0;
uniform vec4 color : source_color = vec4(1.0, 0.48, 0.72, 1.0);
uniform vec4 color2 : source_color = vec4(0.45, 0.85, 1.0, 1.0);

void fragment() {
    float t = TIME * speed * 0.9 + phase * 6.28318;
    float w1 = sin(UV.x * 5.0 + t + sin(UV.y * 4.0 - t));
    float w2 = cos(UV.y * 6.0 - t * 0.8);
    float m = 0.5 + 0.25 * (w1 + w2);
    vec3 c = mix(color.rgb, color2.rgb, clamp(m, 0.0, 1.0));
    COLOR = vec4(c * (0.4 + 0.6 * m) * intensity, 1.0);
}`,
  },
];

/** 保留编辑中设置的所有闪光条目（强度为 0 也保留，避免手滑误删）。 */
export function compactVisual(visual: CardVisualDef | null | undefined): CardVisualDef | null {
  if (!visual) return null;
  const shine = visual.shine ?? [];
  const motion = visual.motion && visual.motion.mode !== 'still' ? visual.motion : null;
  if (!motion && shine.length === 0) return null;
  return { ...(motion ? { motion } : {}), ...(shine.length ? { shine } : {}) };
}
