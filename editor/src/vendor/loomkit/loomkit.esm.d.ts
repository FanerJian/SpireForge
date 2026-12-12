// Generated from src/contracts.js by scripts/build.mjs. Edit contracts and types/*.d.ts templates.
// Nested data used by built-in contracts. Kept separate from generated component maps.
export type KitOption = string | { value: string; label: string; disabled?: boolean };
export type ListItem = string | { value: string; label: string; disabled?: boolean; icon?: string; description?: string };
export type MenuItem = string | { value: string; label: string; disabled?: boolean; tone?: 'danger' };
export type SettingValue = string | boolean | number;
export type SettingValues = Record<string, SettingValue>;

export interface SettingFieldBase {
  key: string;
  label: string;
  placeholder?: string;
  description?: string;
  disabled?: boolean;
  required?: boolean;
  min?: number;
  max?: number;
  step?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  rows?: number;
  browseLabel?: string;
}

export type SettingField =
  | (SettingFieldBase & { type?: 'text' | 'number' | 'range' | 'textarea' | 'path' })
  | (SettingFieldBase & { type: 'switch' })
  | (SettingFieldBase & { type?: 'select'; options: KitOption[] })
  | (SettingFieldBase & { type: 'segmented'; options: KitOption[] });

export interface SettingGroup {
  id: string;
  title: string;
  badge?: string;
  fields: SettingField[];
}

export interface SettingAction {
  id: string;
  label: string;
  variant?: 'primary' | 'secondary' | 'quiet';
}

export interface KitDataMap {
  "button": { "label": string; "variant"?: "primary" | "secondary" | "quiet"; "size"?: "sm" | "md" | "lg"; "block"?: boolean; "disabled"?: boolean; "icon"?: string };
  "input": { "label"?: string; "value"?: string; "placeholder"?: string; "disabled"?: boolean; "type"?: "text" | "password" | "email" | "url" | "number"; "description"?: string; "error"?: string; "required"?: boolean; "min"?: number; "max"?: number; "step"?: number; "minLength"?: number; "maxLength"?: number; "pattern"?: string };
  "select": { "label"?: string; "value"?: string; "options": KitOption[]; "compact"?: boolean; "disabled"?: boolean };
  "switch": { "label"?: string; "checked"?: boolean; "disabled"?: boolean };
  "segmented": { "value"?: string; "options": KitOption[]; "label"?: string; "disabled"?: boolean };
  "card": { "title"?: string; "badge"?: string; "emphasis"?: boolean };
  "dialog": { "open"?: boolean; "title"?: string; "mode"?: "modal" | "sheet"; "closeLabel"?: string };
  "titlebar": { "title": string; "subtitle"?: string; "windowControls"?: boolean; "maximized"?: boolean };
  "settings-page": { "groups": SettingGroup[]; "values"?: SettingValues; "actions"?: SettingAction[]; "width"?: number; "columns"?: 1 | 2; "errors"?: Record<string, string> };
  "icon": { "name": string; "label"?: string };
  "textarea": { "label"?: string; "value"?: string; "placeholder"?: string; "disabled"?: boolean; "rows"?: number; "required"?: boolean; "minLength"?: number; "maxLength"?: number; "description"?: string; "error"?: string };
  "tabs": { "options": KitOption[]; "value"?: string; "label"?: string };
  "progress": { "label"?: string; "value"?: number; "max"?: number; "indeterminate"?: boolean };
  "list": { "items": ListItem[]; "value"?: string; "label"?: string };
  "menu": { "label"?: string; "items": MenuItem[] };
  "background": { "variant"?: "ambient" | "solid"; "grain"?: boolean };
  "empty-state": { "title": string; "description"?: string; "icon"?: string };
  "skeleton": { "rows"?: number; "label"?: string };
  "app-shell": { "title"?: string; "description"?: string };
}

export interface KitEventMap {
  "button": { "press": Record<string, never> };
  "input": { "change": { "value": string } };
  "select": { "change": { "value": string } };
  "switch": { "change": { "value": boolean } };
  "segmented": { "change": { "value": string } };
  "card": {};
  "dialog": { "close": Record<string, never> };
  "titlebar": { "window": { "action": "minimize" | "maximize" | "close" } };
  "settings-page": { "change": { "key": string; "value": SettingValue; "values": SettingValues }; "action": { "id": string; "values": SettingValues; "valid": boolean; "errors": Record<string, string> }; "validate": { "valid": boolean; "errors": Record<string, string>; "values": SettingValues }; "browse": { "key": string; "value": SettingValue } };
  "icon": {};
  "textarea": { "change": { "value": string } };
  "tabs": { "change": { "value": string } };
  "progress": {};
  "list": { "change": { "value": string } };
  "menu": { "select": { "value": string } };
  "background": {};
  "empty-state": {};
  "skeleton": {};
  "app-shell": {};
}

export interface KitSlotMap {
  "button": never;
  "input": never;
  "select": never;
  "switch": never;
  "segmented": never;
  "card": "default" | "header";
  "dialog": "default" | "header" | "actions";
  "titlebar": "actions";
  "settings-page": "footer";
  "icon": never;
  "textarea": never;
  "tabs": "default";
  "progress": never;
  "list": never;
  "menu": never;
  "background": "default";
  "empty-state": "actions";
  "skeleton": never;
  "app-shell": "default" | "header" | "sidebar" | "actions";
}

export interface KitValueMap {
  "button": undefined;
  "input": string;
  "select": string;
  "switch": boolean;
  "segmented": string;
  "card": undefined;
  "dialog": undefined;
  "titlebar": undefined;
  "settings-page": SettingValues;
  "icon": undefined;
  "textarea": string;
  "tabs": string;
  "progress": undefined;
  "list": string;
  "menu": undefined;
  "background": undefined;
  "empty-state": undefined;
  "skeleton": undefined;
  "app-shell": undefined;
}

export type KitName = keyof KitDataMap;
export type KitData<N extends KitName> = KitDataMap[N];
export type KitEvents<N extends KitName> = keyof KitEventMap[N] extends never ? Record<string, never> : {
  [E in keyof KitEventMap[N]]?: (detail: KitEventMap[N][E], event: CustomEvent<KitEventMap[N][E]>) => void;
};

export type KitElement<N extends KitName> = N extends 'settings-page' ? HTMLElement & {
  validate(): { valid: boolean; errors: Record<string, string>; values: SettingValues };
} : HTMLElement;

// The default type supports existing callers that store heterogeneous handles together.
export interface KitHandle<N extends KitName = KitName> {
  el: KitElement<N>;
  readonly value: KitValueMap[N];
  update(patch: Partial<KitDataMap[N]>): void;
  destroy(): void;
}

export type KitOptions<N extends KitName = KitName> = {
  theme?: string;
  style?: string;
  on?: KitEvents<N>;
  slots?: KitSlotMap[N] extends never ? Record<string, never> : Partial<Record<KitSlotMap[N], HTMLElement>>;
  slot?: string;
} & ({} extends KitDataMap[N] ? { data?: KitDataMap[N] } : { data: KitDataMap[N] });

export interface KitCatalog {
  version: string;
  contractVersion: number;
  themes: string[];
  styles: string[];
  densities: string[];
  components: { [N in KitName]: { tag: string; kind: string; summary: string; data: Record<keyof KitDataMap[N], unknown>; events: Record<keyof KitEventMap[N], unknown>; slots: Record<KitSlotMap[N], unknown> } };
}

export function create<N extends KitName>(name: N, ...args: {} extends KitDataMap[N] ? [options?: KitOptions<N>] : [options: KitOptions<N>]): KitHandle<N>;
export function mount<N extends KitName>(target: HTMLElement | string, name: N, ...args: {} extends KitDataMap[N] ? [options?: KitOptions<N>] : [options: KitOptions<N>]): KitHandle<N>;

// Maintained public APIs. scripts/lib/types.mjs includes this in the generated declaration.
export const VERSION: string;
export function applyTheme(element: HTMLElement, name: string, options?: { style?: string }): void;
export function applyStyle(element: HTMLElement, name: string): void;
export function registerTheme(name: string, tokens: Record<string, string>): void;
export interface OverlayOptions { target?: HTMLElement | string; theme?: string; style?: string; }
export function toast(message: string, options?: OverlayOptions & { tone?: 'neutral' | 'ok' | 'success' | 'warning' | 'error'; duration?: number }): { el: HTMLElement; dismiss(): void; destroy(): void };
export interface PromptOptions extends OverlayOptions { title?: string; confirmLabel?: string; cancelLabel?: string; }
export function confirm(message: string, options?: PromptOptions): Promise<boolean>;
export function prompt(message: string, options?: PromptOptions & { value?: string; placeholder?: string; label?: string }): Promise<string | null>;
export function generateTheme(accent: string, options?: { mode?: 'dark' | 'light' }): Record<string, string>;
export function followSystemTheme(element: HTMLElement, options?: { light?: string; dark?: string; style?: string }): () => void;
export function applyDensity(element: HTMLElement, name: 'compact' | 'comfortable' | 'spacious'): void;
export interface Customization { radius?: number; fontScale?: number; blur?: number; atmosphere?: number; }
export function customize(element: HTMLElement, values: Customization): void;
export function resetCustomization(element: HTMLElement): void;
export function exportCustomization(values: Customization): { version: 1; values: Customization; css: string };
export function useFont(baseUrl: string | URL): Promise<void>;
export function registerIcon(name: string, nodes: Array<[string, Record<string, string | number>]>): void;
export function catalog(): KitCatalog;
