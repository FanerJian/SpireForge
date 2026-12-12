/** 双语文本与语言标识。被文案表、标签表和 API 共用，不含运行时状态。 */
export type Lang = 'zh' | 'en';

/** 双语文本：zh 必有，en 缺失时由取词函数回退中文。 */
export interface L {
  zh: string;
  en: string;
}
