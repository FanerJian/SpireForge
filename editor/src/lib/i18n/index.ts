/** 界面语言：中/英切换与取词入口。
 *
 *  持久化在 localStorage，默认中文。三层职责分离：
 *  - types.ts  语言标识与双语文本类型
 *  - strings.ts 界面句式文案
 *  - labels.ts  枚举/卡池/钩子/效果的术语标签
 *
 *  调用方一律从本入口取词（`tr` 非组件环境、`useT` 组件内），语言切换时组件自动重渲染。
 */
import { useSyncExternalStore } from 'react';
import type { L, Lang } from './types';
import { STRINGS } from './strings';

export * from './types';
export * from './labels';

const LANG_KEY = 'spireforge.lang';

let lang: Lang = localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'zh';
const listeners = new Set<() => void>();

export function getLang(): Lang {
  return lang;
}

export function setLang(l: Lang): void {
  if (l === lang) return;
  lang = l;
  try {
    localStorage.setItem(LANG_KEY, l);
  } catch { /* 隐私模式等存不进去就算了，本次会话仍生效 */ }
  listeners.forEach((f) => f());
}

function subscribe(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** 当前语言下取双语对象的文本 */
export function pick(x: L, lg: Lang = lang): string {
  return x[lg] || x.zh;
}

function format(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text;
  let out = text;
  for (const [k, v] of Object.entries(vars)) {
    out = out.split(`{${k}}`).join(String(v));
  }
  return out;
}

/** 非 React 环境（store 等）取文案 */
export function tr(key: string, vars?: Record<string, string | number>): string {
  const s = STRINGS[key];
  return format(s ? (s[lang] ?? s.zh) : key, vars);
}

/** 组件内取文案：语言切换时触发重渲染 */
export function useLang(): Lang {
  return useSyncExternalStore(subscribe, getLang);
}

export function useT(): (key: string, vars?: Record<string, string | number>) => string {
  const lg = useLang();
  return (key, vars) => {
    const s = STRINGS[key];
    return format(s ? (s[lg] ?? s.zh) : key, vars);
  };
}
