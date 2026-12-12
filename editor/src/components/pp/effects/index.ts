/** 效果行编辑器的公开入口。
 *
 *  `EffectsTab` 负责行头（标签/排序/删除）并按 `kind` 分发到三个效果族；
 *  各族的实现分散在本目录，共享原语在 `shared.tsx`：
 *
 *  - `delayed.tsx`  延迟效果（含内嵌效果清单、图标上传、buff 文案生成）
 *  - `custom.tsx`   自定义效果（handler 目录 + params + 处理器示例）
 *  - `standard.tsx` 其余标准种类（数值/力量/生成/召唤/目标/升级增量）
 */
export { CustomEffectBody } from './custom';
export { DelayedEffectBody } from './delayed';
export { StandardEffectBody } from './standard';
export { effectMetaOf, type RowPatch } from './shared';
