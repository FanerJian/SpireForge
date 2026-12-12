// 卡面动效页：卡图动态（序列帧 / 程序化微动）与闪光效果（可叠加）。
// 素材只落 assets/cards/<id>_frame.png；卡牌 JSON 记录图集路径与播放参数。
import { useRef, useState } from 'react';
import { api } from '../../lib/tauri';
import { useStore } from '../../lib/store';
import { usePortrait } from '../../lib/usePortrait';
import { Disclosure, Field, NumInput } from '../ui';
import { useT } from '../../lib/i18n';
import { bytesToDataUrl } from '../../lib/img';
import {
  canDecodeAnimation, compactVisual, defaultShine, gifToSheet, readImageSize,
} from '../../lib/cardVisual';
import type { CardDef, CardMotionMode, CardShineDef, CardShineKind, CardVisualDef } from '../../lib/types';

const MODES: CardMotionMode[] = ['still', 'frames', 'breathe', 'drift', 'ripple'];
const SHINE_KINDS: CardShineKind[] = ['sweep', 'border', 'holo', 'sparkle'];

/** 动效配置的读写：所有改动都经 updateCard，空配置折叠为无 visual 字段。 */
export default function CardVisualSection({ card }: { card: CardDef }) {
  const { updateCard, showToast, projectRoot, portraitRevision } = useStore();
  const t = useT();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const visual = card.visual ?? {};
  const motion = visual.motion;
  const mode: CardMotionMode = motion?.mode ?? 'still';
  const shine = visual.shine ?? [];
  const sheetUrl = usePortrait(projectRoot, motion?.sheet, portraitRevision);

  const commit = (next: CardVisualDef) => {
    const motionNext = next.motion && next.motion.mode !== 'still' ? next.motion : undefined;
    const shineNext = (next.shine ?? []).filter((s) => s.intensity > 0);
    const compact: CardVisualDef | null = motionNext || shineNext.length
      ? { ...(motionNext ? { motion: motionNext } : {}), ...(shineNext.length ? { shine: shineNext } : {}) }
      : null;
    updateCard({ visual: compact });
  };

  const setMode = (next: CardMotionMode) => {
    commit({
      ...visual,
      motion: {
        sheet: motion?.sheet ?? '', columns: motion?.columns ?? 1, rows: motion?.rows ?? 1,
        frames: motion?.frames ?? 1, fps: motion?.fps ?? 8, loop: motion?.loop ?? true,
        speed: motion?.speed ?? 0.5, amplitude: motion?.amplitude ?? 0.02,
        mode: next,
      },
    });
  };

  const patchMotion = (patch: Partial<NonNullable<CardVisualDef['motion']>>) => {
    commit({ ...visual, motion: { mode, ...motion, ...patch } });
  };

  const patchShine = (kind: CardShineKind, patch: Partial<CardShineDef>) => {
    const exists = shine.some((s) => s.kind === kind);
    const next = exists
      ? shine.map((s) => (s.kind === kind ? { ...s, ...patch } : s))
      : [...shine, { ...defaultShine(kind), ...patch }];
    commit({ ...visual, shine: next });
  };

  const toggleShine = (kind: CardShineKind, on: boolean) => {
    if (on) {
      if (!shine.some((s) => s.kind === kind)) commit({ ...visual, shine: [...shine, defaultShine(kind)] });
      return;
    }
    commit({ ...visual, shine: shine.filter((s) => s.kind !== kind) });
  };

  const onFile = async (file: File) => {
    if (!projectRoot) return;
    setBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const animated = canDecodeAnimation();
      let png: Uint8Array<ArrayBuffer> = bytes;
      let firstPng: Uint8Array<ArrayBuffer> = new Uint8Array(0);
      let frames = 1;
      let width = 0;
      let height = 0;
      if (animated) {
        const sheet = await gifToSheet(bytes);
        png = sheet.png;
        firstPng = sheet.firstPng;
        frames = sheet.frames;
        width = sheet.width;
        height = sheet.height;
      } else if (file.type === 'image/gif') {
        showToast(t('pp.visual.decoderUnavailable'));
        return;
      }
      const rel = await api.savePortrait(`${card.id}_frame`, 'png', png);
      const size = width && height ? { width, height } : await readImageSize(bytesToDataUrl(png, 'png'));
      const columns = frames > 1 ? frames : Math.max(1, motion?.columns ?? 1);
      // 只上传了动图而没有静态立绘：用首帧补一张，静态场合（牌堆、图鉴）不至于空白
      let portrait = card.portrait;
      if (firstPng.length > 0 && !portrait) {
        portrait = await api.savePortrait(card.id, 'png', firstPng);
      }
      updateCard({
        ...(portrait !== card.portrait ? { portrait } : {}),
        visual: compactVisual({
          ...visual,
          motion: {
            mode: 'frames',
            sheet: rel,
            columns,
            rows: 1,
            frames: frames > 1 ? frames : columns * Math.max(1, motion?.rows ?? 1),
            fps: motion?.fps ?? 8,
            loop: motion?.loop ?? true,
            speed: motion?.speed ?? 0.5,
            amplitude: motion?.amplitude ?? 0.02,
          },
        }),
      });
      useStore.setState((current) => ({ portraitRevision: current.portraitRevision + 1 }));
      showToast(t('pp.visual.saved', { w: size.width, h: size.height }));
    } catch (e) {
      showToast(t('pp.visual.decodeFail', { e: String(e) }));
    } finally {
      setBusy(false);
    }
  };

  const clearAll = () => updateCard({ visual: null });

  return (
    <Disclosure title={t('pp.visual.label')} storageKey="look.visual" field="visual">
      <div className="space-y-3">
        <Field label={t('pp.visual.mode')}>
          <div className="flex flex-wrap gap-1">
            {MODES.map((m) => (
              <button
                key={m}
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
                className={`rounded-md border px-2.5 py-1 text-xs transition ${
                  mode === m
                    ? 'border-amber-400/60 bg-amber-400/10 text-amber-200'
                    : 'border-white/15 bg-white/[0.04] text-slate-300 hover:border-white/25'
                }`}
              >
                {t(`pp.visual.mode.${m}`)}
              </button>
            ))}
          </div>
        </Field>

        {mode === 'frames' && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                disabled={busy}
                onClick={() => fileRef.current?.click()}
                className="rounded-md border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs text-slate-300 transition hover:border-amber-400/50 hover:text-amber-300 disabled:opacity-50"
              >
                {motion?.sheet ? t('pp.visual.upload') : t('pp.visual.upload')}
              </button>
              {motion?.sheet && (
                <span className="font-mono text-[10px] text-slate-600">
                  {t('pp.visual.sheetInfo', {
                    n: motion.frames ?? motion.columns ?? 1,
                    w: motion.columns ?? 1,
                    h: motion.rows ?? 1,
                  })}
                </span>
              )}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/gif,image/webp,image/png,image/apng"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onFile(f);
                e.target.value = '';
              }}
            />
            {sheetUrl && (
              <div className="h-14 w-24 overflow-hidden rounded border border-white/10">
                <img src={sheetUrl} alt="" className="h-full max-w-none" draggable={false} />
              </div>
            )}
            <div className="flex flex-wrap items-end gap-3">
              <Field label={t('pp.visual.columns')}>
                <NumInput value={motion?.columns} width="w-16" onCommit={(v) => patchMotion({ columns: Math.max(1, v ?? 1) })} />
              </Field>
              <Field label={t('pp.visual.rows')}>
                <NumInput value={motion?.rows} width="w-16" onCommit={(v) => patchMotion({ rows: Math.max(1, v ?? 1) })} />
              </Field>
              <Field label={t('pp.visual.fps')}>
                <NumInput value={motion?.fps} width="w-16" onCommit={(v) => patchMotion({ fps: Math.min(60, Math.max(1, v ?? 8)) })} />
              </Field>
              <label className="flex items-center gap-1.5 pb-1.5 text-xs text-slate-400">
                <input
                  type="checkbox"
                  checked={motion?.loop ?? true}
                  onChange={(e) => patchMotion({ loop: e.target.checked })}
                />
                {t('pp.visual.loop')}
              </label>
            </div>
            <p className="text-[10px] leading-relaxed text-slate-600">{t('pp.visual.sheetHint')}</p>
          </div>
        )}

        {(mode === 'breathe' || mode === 'drift' || mode === 'ripple') && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-end gap-3">
              <Field label={t('pp.visual.speed')}>
                <NumInput value={motion?.speed} width="w-20" onCommit={(v) => patchMotion({ speed: Math.min(4, Math.max(0.05, v ?? 0.5)) })} />
              </Field>
              <Field label={t('pp.visual.amplitude')}>
                <NumInput value={motion?.amplitude} width="w-20" onCommit={(v) => patchMotion({ amplitude: Math.min(0.12, Math.max(0, v ?? 0.02)) })} />
              </Field>
            </div>
            {mode === 'ripple' && <p className="text-[10px] leading-relaxed text-slate-600">{t('pp.visual.rippleHint')}</p>}
          </div>
        )}

        <Field label={t('pp.visual.shine')}>
          <div className="flex flex-wrap gap-1">
            {SHINE_KINDS.map((kind) => {
              const on = shine.some((s) => s.kind === kind);
              return (
                <button
                  key={kind}
                  aria-pressed={on}
                  onClick={() => toggleShine(kind, !on)}
                  className={`rounded-md border px-2.5 py-1 text-xs transition ${
                    on
                      ? 'border-sky-400/60 bg-sky-400/10 text-sky-200'
                      : 'border-white/15 bg-white/[0.04] text-slate-300 hover:border-white/25'
                  }`}
                >
                  {t(`pp.visual.kind.${kind}`)}
                </button>
              );
            })}
          </div>
        </Field>

        {shine.map((s) => (
          <div key={s.kind} className="rounded-lg border border-white/10 bg-black/20 p-2.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-300">{t(`pp.visual.kind.${s.kind}`)}</span>
              {s.kind !== 'holo' && (
                <input
                  type="color"
                  value={s.color || '#ffffff'}
                  onChange={(e) => patchShine(s.kind, { color: e.target.value })}
                  className="h-6 w-8 cursor-pointer rounded border border-white/15 bg-transparent"
                />
              )}
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <Field label={t('pp.visual.intensity')}>
                <NumInput value={s.intensity} width="w-16" onCommit={(v) => patchShine(s.kind, { intensity: Math.min(1, Math.max(0, v ?? 0)) })} />
              </Field>
              <Field label={t('pp.visual.speed')}>
                <NumInput value={s.speed} width="w-16" onCommit={(v) => patchShine(s.kind, { speed: Math.min(4, Math.max(0.05, v ?? 1)) })} />
              </Field>
              {(s.kind === 'sweep' || s.kind === 'border') && (
                <Field label={t('pp.visual.width')}>
                  <NumInput value={s.width} width="w-16" onCommit={(v) => patchShine(s.kind, { width: Math.min(1, Math.max(0.02, v ?? 0.3)) })} />
                </Field>
              )}
              {s.kind === 'sweep' && (
                <Field label={t('pp.visual.angle')}>
                  <NumInput value={s.angle} width="w-16" onCommit={(v) => patchShine(s.kind, { angle: v ?? 25 })} />
                </Field>
              )}
              {s.kind === 'holo' && (
                <Field label={t('pp.visual.scale')}>
                  <NumInput value={s.scale} width="w-16" onCommit={(v) => patchShine(s.kind, { scale: Math.min(3, Math.max(0.1, v ?? 1)) })} />
                </Field>
              )}
            </div>
          </div>
        ))}

        <div className="flex items-center justify-between pt-1">
          {!card.portrait && <span className="text-[10px] text-slate-600">{t('pp.visual.needPortrait')}</span>}
          {(motion?.sheet || shine.length > 0) && (
            <button onClick={clearAll} className="text-xs text-rose-400/80 hover:text-rose-300">
              {t('pp.visual.clear')}
            </button>
          )}
        </div>
      </div>
    </Disclosure>
  );
}
