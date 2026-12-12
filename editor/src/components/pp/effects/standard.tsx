/** 标准效果编辑器（delayed / custom 以外的全部种类）。
 *
 *  一行为「数值 + 种类专属控件 + 不受 buff 开关」，外加按种类展开的若干
 *  Disclosure：vfx 的来源/音效、damage 的命中参数、升级增量。
 *  种类专属控件按 `kind` 内联分支——新增种类时在对应分支追加，无需注册表。
 */
import { Combobox } from '../../Combobox';
import { Disclosure, NumInput, selectCls } from '../../ui';
import { ORB_OPTIONS, pick, useLang, useT } from '../../../lib/i18n';
import { AMOUNT_KINDS, LEGACY_UPGRADE } from '../../../lib/effects';
import type { CardDef, EffectDef, UpgradeDef } from '../../../lib/types';
import type { ComboItem } from '../../Combobox';
import { HookTargetSelect, type RowPatch } from './shared';

export function StandardEffectBody({ e, patch, updateCard, isPlay, hookCtx, upgrades, powerCombo, vfxCombo, hitVfxCombo, sfxCombo, monsterCombo, spawnCombo, scope }: {
  e: EffectDef;
  patch: RowPatch;
  updateCard: (patch: Partial<CardDef>) => void;
  isPlay: boolean;
  hookCtx: boolean;
  upgrades: UpgradeDef;
  powerCombo: ComboItem[];
  vfxCombo: ComboItem[];
  hitVfxCombo: ComboItem[];
  sfxCombo: ComboItem[];
  monsterCombo: ComboItem[];
  spawnCombo: ComboItem[];
  scope?: string;
}) {
  const t = useT();
  const lang = useLang();
  const u = upgrades;

  return (
    <div className="mt-2 space-y-2">
      {e.kind !== 'vfx' && (
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.amount')}</span>
        <NumInput
          value={(e as { amount: number }).amount}
          onCommit={(n) => { if (n != null) patch({ amount: n } as Partial<EffectDef>); }}
        />
        {e.kind === 'power' && (
          <>
            <span className="whitespace-nowrap text-xs text-slate-400">{t('pp.powerLabel')}</span>
            <Combobox
              field="power"
              value={(e as { power: string }).power}
              items={powerCombo}
              onChange={(v) => patch({ power: v } as Partial<EffectDef>)}
              fallbackDisplay={(e as { power: string }).power}
              searchPlaceholder={t('pp.powerSearch')}
              allowRaw
              rawLabel={(raw) => t('pp.useRaw', { v: raw })}
            />
          </>
        )}
        {e.kind === 'spawn' && (
          <>
            <span className="whitespace-nowrap text-xs text-slate-400">{t('pp.spawnEntry')}</span>
            <Combobox
              field="card_entry"
              value={(e as { card_entry: string }).card_entry}
              items={spawnCombo}
              onChange={(v) => patch({ card_entry: v } as Partial<EffectDef>)}
              fallbackDisplay={(e as { card_entry: string }).card_entry}
              searchPlaceholder={t('pp.cardSearch')}
              allowRaw
              rawLabel={(raw) => t('pp.useRaw', { v: raw })}
            />
            <select
              className={selectCls + ' w-24'}
              value={(e as { pile?: string }).pile ?? 'draw'}
              onChange={(ev) => patch({ pile: ev.target.value } as Partial<EffectDef>)}
            >
              <option value="draw">{lang === 'en' ? 'Draw pile' : '抽牌堆'}</option>
              <option value="hand">{lang === 'en' ? 'Hand' : '手牌'}</option>
              <option value="discard">{lang === 'en' ? 'Discard pile' : '弃牌堆'}</option>
            </select>
          </>
        )}
        {e.kind === 'orb' && (
          <>
            <span className="whitespace-nowrap text-xs text-slate-400">{t('pp.orbType')}</span>
            <select
              className={selectCls + ' w-24'}
              value={(e as { orb?: string }).orb ?? 'random'}
              onChange={(ev) => patch({ orb: ev.target.value } as Partial<EffectDef>)}
            >
              {ORB_OPTIONS.map((o) => (
                <option key={o.v} value={o.v}>{pick(o.label, lang)}</option>
              ))}
            </select>
          </>
        )}
        {e.kind === 'summon' && (() => {
          const me = e as { monster: string; hp?: number };
          return (
            <>
              <span className="whitespace-nowrap text-xs text-slate-400">{t('pp.monster')}</span>
              <Combobox
                field="monster"
                value={me.monster}
                items={monsterCombo}
                onChange={(v) => patch({ monster: v } as Partial<EffectDef>)}
                fallbackDisplay={me.monster}
                searchPlaceholder={t('pp.monsterSearch')}
                allowRaw
                rawLabel={(raw) => t('pp.useRaw', { v: raw })}
              />
              <span className="whitespace-nowrap text-xs text-slate-400">{t('pp.summonHp')}</span>
              <NumInput
                width="w-20"
                allowEmpty
                value={me.hp}
                onCommit={(n) => patch({ hp: n } as Partial<EffectDef>)}
              />
            </>
          );
        })()}
        {('props' in e) && (
          <label className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-slate-400">
            <input
              type="checkbox"
              checked={(e as { props: string[] }).props.includes('Unpowered')}
              onChange={(ev) => {
                const props = (e as { props: string[] }).props.filter((p) => p !== 'Unpowered');
                if (ev.target.checked) props.push('Unpowered');
                patch({ props } as Partial<EffectDef>);
              }}
            />
            {t('pp.unpowered')}
          </label>
        )}
      </div>
      )}
      {e.kind === 'vfx' && (() => {
        const vf = e as { vfx: string; target?: string; sfx?: string; source?: string };
        const src = vf.source ?? '';
        const srcIsMonster = src !== '' && src !== 'self' && src !== 'target';
        // 标签与控件包成不可拆分的单元，flex-wrap 只在单元之间换行（标签不与控件分离）
        const unit = 'flex min-w-0 items-center gap-2';
        return (
          <div className="mt-2 space-y-2">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <label className={unit}>
                <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.vfxLabel')}</span>
                <Combobox
                  field="vfx"
                  value={vf.vfx}
                  items={vfxCombo}
                  onChange={(v) => patch({ vfx: v } as Partial<EffectDef>)}
                  fallbackDisplay={vf.vfx}
                  searchPlaceholder={t('pp.vfxSearch')}
                  allowRaw
                  rawLabel={(raw) => t('pp.useRaw', { v: raw })}
                />
              </label>
              <label className={unit}>
                <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.targetLabel')}</span>
                <select
                  className={selectCls + ' w-40'}
                  value={vf.target ?? 'random_enemy'}
                  onChange={(ev) => patch({ target: ev.target.value } as Partial<EffectDef>)}
                >
                  <option value="random_enemy">{t('pp.vfxTargetRandom')}</option>
                  <option value="all_enemies">{t('pp.vfxTargetAll')}</option>
                  <option value="self">{t('pp.targetSelf')}</option>
                  <option value="side_enemy">{t('pp.vfxTargetSideEnemy')}</option>
                  <option value="side_player">{t('pp.vfxTargetSidePlayer')}</option>
                  <option value="screen">{t('pp.vfxTargetScreen')}</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <label className={unit}>
                <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.vfxSource')}</span>
                <select
                  className={selectCls + ' w-40'}
                  value={srcIsMonster ? '__monster' : (src || 'target')}
                  onChange={(ev) => {
                    const v = ev.target.value;
                    if (v === '__monster') {
                      // 「指定怪物」只是 UI 态（source 需存怪物名）：首次选中落默认怪，
                      // 让怪物下拉出现；已在怪物态则不动，避免把已填的名字抹掉
                      if (!srcIsMonster) patch({ source: 'DampCultist' } as Partial<EffectDef>);
                      return;
                    }
                    patch({ source: v === 'target' ? undefined : v } as Partial<EffectDef>);
                  }}
                >
                  <option value="target">{t('pp.vfxSourceTarget')}</option>
                  <option value="self">{t('pp.vfxSourceSelf')}</option>
                  <option value="__monster">{t('pp.vfxSourceMonster')}</option>
                </select>
              </label>
              {srcIsMonster && (
                <label className={unit}>
                  <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.monster')}</span>
                  <Combobox
                    value={src}
                    items={monsterCombo}
                    onChange={(v) => patch({ source: v } as Partial<EffectDef>)}
                    fallbackDisplay={src}
                    searchPlaceholder={t('pp.monsterSearch')}
                    allowRaw
                    rawLabel={(raw) => t('pp.useRaw', { v: raw })}
                  />
                </label>
              )}
              <label className={unit}>
                <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.sfxLabel')}</span>
                <Combobox
                  value={vf.sfx ?? ''}
                  items={sfxCombo}
                  onChange={(v) => patch({ sfx: v || undefined } as Partial<EffectDef>)}
                  fallbackDisplay={vf.sfx ?? ''}
                  searchPlaceholder={t('pp.sfxSearch')}
                  allowRaw
                  rawLabel={(raw) => t('pp.useRaw', { v: raw })}
                />
              </label>
            </div>
          </div>
        );
      })()}
      {e.kind === 'damage' && (
        <Disclosure title={t('ui.attack')} storageKey={`standard.${scope}.attack`}>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            {isPlay && (
              <label className="flex items-center gap-2">
                <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.targetLabel')}</span>
                <select
                  className={selectCls + ' w-36'}
                  value={(e as { target?: string }).target ?? ''}
                  onChange={(ev) => patch({ target: ev.target.value || undefined } as Partial<EffectDef>)}
                >
                  <option value="">{t('pp.damageTargetDefault')}</option>
                  <option value="self">{t('pp.targetSelf')}</option>
                  <option value="random_enemy">{t('pp.vfxTargetRandom')}</option>
                  <option value="all_enemies">{t('pp.targetAllEnemies')}</option>
                </select>
              </label>
            )}
            <label className="flex min-w-0 items-center gap-2">
              <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.hitVfx')}</span>
              <Combobox
                value={(e as { vfx?: string }).vfx ?? ''}
                items={hitVfxCombo}
                onChange={(v) => patch({ vfx: v || undefined } as Partial<EffectDef>)}
                fallbackDisplay={(e as { vfx?: string }).vfx ?? ''}
                searchPlaceholder={t('pp.vfxSearch')}
                allowRaw
                rawLabel={(raw) => t('pp.useRaw', { v: raw })}
              />
            </label>
            <label className="flex items-center gap-2">
              <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.hitCount')}</span>
              <NumInput
                width="w-16"
                value={(e as { hit_count?: number }).hit_count ?? 1}
                onCommit={(n) => patch({ hit_count: (n ?? 1) > 1 ? Math.round(n!) : undefined } as Partial<EffectDef>)}
              />
            </label>
            <label className="flex min-w-0 items-center gap-2">
              <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.hitSfx')}</span>
              <Combobox
                value={(e as { sfx?: string }).sfx ?? ''}
                items={sfxCombo}
                onChange={(v) => patch({ sfx: v || undefined } as Partial<EffectDef>)}
                fallbackDisplay={(e as { sfx?: string }).sfx ?? ''}
                searchPlaceholder={t('pp.sfxSearch')}
                allowRaw
                rawLabel={(raw) => t('pp.useRaw', { v: raw })}
              />
            </label>
          </div>
        </Disclosure>
      )}
      {e.kind === 'power' && !hookCtx && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.targetLabel')}</span>
          <select
            className={selectCls + ' w-40'}
            value={(e as { target?: string }).target ?? ''}
            onChange={(ev) => patch({ target: ev.target.value || undefined } as Partial<EffectDef>)}
          >
            <option value="">{t('pp.playTargetDefault')}</option>
            <option value="self">{t('pp.targetSelf')}</option>
            <option value="random_enemy">{t('pp.vfxTargetRandom')}</option>
            <option value="all_enemies">{t('pp.targetAllEnemies')}</option>
          </select>
        </div>
      )}
      {hookCtx && (e.kind === 'damage' || e.kind === 'power') && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-400">{t('pp.targetLabel')}</span>
          <HookTargetSelect
            value={(e as { target?: string }).target ?? 'random_enemy'}
            onChange={(v) => patch({ target: v } as Partial<EffectDef>)}
          />
        </div>
      )}
      {isPlay && AMOUNT_KINDS.includes(e.kind) && (
        <Disclosure title={t('ui.upgrade')} storageKey={`standard.${scope}.upgrade`} effectField="upgrade_amount">
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-14 shrink-0 whitespace-nowrap text-xs text-slate-500">{t('pp.upgradeDelta')}</span>
          <NumInput
            value={(e as { upgrade_amount?: number }).upgrade_amount
              ?? (LEGACY_UPGRADE[e.kind] != null ? u?.[LEGACY_UPGRADE[e.kind]!] ?? 0 : 0)}
            onCommit={(n) => {
              // 增量写在本效果上（升级时对绑定变量 UpgradeValueBy）；
              // 旧五通道种类同时清零通道值，避免两处来源互相覆盖
              if (n == null) return;
              patch({ upgrade_amount: n } as Partial<EffectDef>);
              const lk = LEGACY_UPGRADE[e.kind];
              if (lk && (u?.[lk] ?? 0) !== 0) updateCard({ upgrades: { ...u, [lk]: 0 } });
            }}
          />
        </div>
        </Disclosure>
      )}
    </div>
  );
}
