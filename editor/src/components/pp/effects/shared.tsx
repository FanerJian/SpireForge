/** 效果行编辑器的共享原语。
 *
 *  - `RowPatch`：EffectsTab 里 `patch(i, p)` 柯里化后的形态，所有效果族组件共用；
 *  - `effectMetaOf`：未知 kind 的兜底元数据（手改 JSON / 新版本数据不兜底会整树崩溃黑屏）；
 *  - `HookTargetSelect`：钩子/延迟语境下不带玩家选择的目标下拉；
 *  - `ParamsEditor`：自定义效果的参数 JSON 编辑器（合法即提交，非法标红挂起）。
 */
import { useEffect, useState } from 'react';
import { EFFECT_META, HOOK_TARGET_OPTIONS, pick, useLang } from '../../../lib/i18n';
import { inputCls, selectCls } from '../../ui';
import type { EffectDef } from '../../../lib/types';

/** 已绑定行号的补丁函数（EffectsTab 里 patch(i, p) 柯里化后的形态） */
export type RowPatch = (p: Partial<EffectDef>) => void;

/** 未知 kind 兜底元数据（手改 JSON / 新版本数据：不兜底会整树崩溃黑屏） */
export function effectMetaOf(kind: string) {
  return EFFECT_META[kind]
    ?? { label: { zh: kind, en: kind }, varName: '', desc: { zh: '未知效果种类（可能来自更新版本的数据）', en: 'Unknown effect kind (data from a newer version?)' } };
}

/** 钩子/延迟里不带玩家选择的目标下拉（随机敌人默认） */
export function HookTargetSelect({ value, onChange, width = 'w-36' }: {
  value: string; onChange: (v: string) => void; width?: string;
}) {
  const lang = useLang();
  return (
    <select
      className={selectCls + ' ' + width}
      value={value}
      onChange={(ev) => onChange(ev.target.value)}
    >
      {HOOK_TARGET_OPTIONS.map((o) => (
        <option key={o.v} value={o.v}>{pick(o.label, lang)}</option>
      ))}
    </select>
  );
}

/** 参数 JSON 编辑器：合法时提交，非法时标红挂起 */
export function ParamsEditor({ value, onChange }: {
  value?: Record<string, unknown>;
  onChange: (v: Record<string, unknown> | undefined) => void;
}) {
  const serialized = JSON.stringify(value ?? {});
  const [text, setText] = useState(serialized === '{}' ? '{\n  \n}' : JSON.stringify(value ?? {}, null, 2));
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setText(serialized === '{}' ? '{\n  \n}' : JSON.stringify(value ?? {}, null, 2));
    setBad(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serialized]);
  return (
    <textarea
      spellCheck={false}
      className={inputCls + ' h-20 resize-none font-mono text-xs' + (bad ? ' border-rose-500/70' : '')}
      value={text}
      onChange={(ev) => {
        const v = ev.target.value;
        setText(v);
        try {
          const parsed = v.trim() === '' ? {} : JSON.parse(v);
          if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
          setBad(false);
          onChange(Object.keys(parsed).length ? (parsed as Record<string, unknown>) : undefined);
        } catch {
          setBad(true);
        }
      }}
    />
  );
}
