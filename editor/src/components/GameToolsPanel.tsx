import { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { api } from '../lib/tauri';
import { grantEntry } from '../lib/entry';
import { useGameBridge } from '../lib/gameBridge';
import { buildCardGrant, gameToolFeedback } from '../lib/gameToolActions';
import { useLang, useT } from '../lib/i18n';
import { useRuntimeCatalogState } from '../lib/runtimeCatalog';
import { useStore } from '../lib/store';
import { Combobox, type ComboItem } from './Combobox';
import { KitButton } from './KitButton';
import { Field, inputCls, selectCls } from './ui';

export default function GameToolsPanel({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { state, error } = useGameBridge();
  const { catalog } = useRuntimeCatalogState();
  const { cards, meta, selectedId } = useStore(useShallow(store => ({
    cards: store.cards, meta: store.meta, selectedId: store.selectedId,
  })));
  const t = useT();
  const lang = useLang();
  const [playerId, setPlayerId] = useState('');
  const [entry, setEntry] = useState(() => {
    const card = cards.find(card => card.id === selectedId);
    return card && meta ? grantEntry(card, meta.pack_id) : '';
  });
  const [cardCount, setCardCount] = useState('1');
  const [deckQuery, setDeckQuery] = useState('');
  const [sending, setSending] = useState(false);
  const [actionError, setActionError] = useState('');
  const [submitted, setSubmitted] = useState<{ id: string; session: string; command: string; label: string }[]>([]);
  const player = state?.players.find(player => player.id === playerId)
    ?? state?.players.find(player => player.id === state.local_player_id)
    ?? state?.players[0];
  const commands = state?.commands.filter(command => command.networked) ?? [];
  const ready = !!state?.in_run && !!player && !sending;

  useEffect(() => { dialog.current?.showModal(); }, []);

  const cardItems = useMemo(() => {
    const items = new Map<string, ComboItem>();
    for (const card of catalog?.cards ?? [])
      items.set(card.entry, { value: card.entry, primary: card.title });
    if (meta) for (const card of cards) {
      const value = grantEntry(card, meta.pack_id);
      const title = lang === 'zh' ? card.name.zhs || card.name.eng : card.name.eng || card.name.zhs;
      items.set(value, { value, primary: title || t('gameTools.projectCard') });
    }
    return [...items.values()];
  }, [cards, meta, catalog, lang, t]);
  const allowedEntries = useMemo(() => new Set(cardItems.map(item => item.value)), [cardItems]);

  const run = async (text: string, label: string) => {
    if (!state || !player || sending) return;
    setSending(true);
    setActionError('');
    try {
      const result = await api.queueGameCommand(state.session_id, player.id, text);
      setSubmitted(previous => [...previous.slice(-15), {
        id: result.id, session: state.session_id, command: text, label,
      }]);
    } catch (cause) { setActionError(gameToolFeedback('failed', String(cause))); }
    finally { setSending(false); }
  };

  const addCards = () => {
    const result = buildCardGrant(entry, cardCount, allowedEntries);
    if (result.error) {
      setActionError('gameTools.validation.' + result.error);
      return;
    }
    const card = cardItems.find(item => item.value === entry);
    void run(result.command, t('gameTools.activity.add', {
      player: player?.name ?? '', card: card?.primary ?? '', count: Number(cardCount),
    }));
  };

  const results = submitted.filter(item => item.session === state?.session_id).map(item => ({
    ...item, result: state?.results.find(result => result.id === item.id),
  })).reverse();
  const visibleDeck = player?.deck.filter(card =>
    card.title.toLowerCase().includes(deckQuery.trim().toLowerCase())) ?? [];

  return <dialog ref={dialog} data-editor-modal className="sf-game-tools" aria-labelledby="game-tools-title"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="sf-game-tools-content">
      <header className="flex items-center justify-between gap-4">
        <h2 id="game-tools-title" className="text-lg font-semibold">{t('gameTools.title')}</h2>
        <button onClick={onClose} aria-label={t('gameTools.close')} className="rounded px-2 py-1 text-slate-400 hover:text-slate-200">✕</button>
      </header>
      <div className="my-5 flex flex-wrap items-end gap-4">
        <Field label={t('gameTools.player')}>
          <select className={selectCls + ' min-w-52'} value={player?.id ?? ''} disabled={!state?.in_run}
            onChange={event => setPlayerId(event.target.value)}>
            {!player && <option value="">{t('gameTools.waiting')}</option>}
            {state?.players.map(player => <option key={player.id} value={player.id}>{player.name}</option>)}
          </select>
        </Field>
        <span role="status" className="pb-2 text-xs text-slate-400">
          {state?.in_run ? t(state.in_combat ? 'gameTools.combat' : 'gameTools.connected') : t('gameTools.waiting')}
          {state?.multiplayer?.is_multiplayer && <span className="ml-3 text-emerald-300">{t('gameTools.multiplayer')}</span>}
        </span>
      </div>
      {error && <p role="status" className="mb-4 text-sm text-amber-200">{t('gameTools.connectHint')}</p>}
      <section className="mb-5 rounded-lg border border-white/10 p-4">
        <h3 className="mb-3 text-sm font-medium">{t('gameTools.add')}</h3>
        <div className="sf-game-add">
          <Field label={t('gameTools.card')}><Combobox value={entry} items={cardItems} onChange={setEntry}
            searchPlaceholder={t('gameTools.searchCard')} fallbackDisplay={t('gameTools.chooseCard')} widthClass="w-full" /></Field>
          <Field label={t('gameTools.count')}><input className={inputCls} type="number" min="1" step="1"
            value={cardCount} onChange={event => setCardCount(event.target.value)} /></Field>
          <KitButton disabled={!ready || !entry.trim() || !commands.some(command => command.name === 'sf_grant')}
            onClick={addCards} variant="primary">{t('gameTools.add')}</KitButton>
        </div>
      </section>
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-medium">{t('gameTools.deck', { count: player?.deck.length ?? 0 })}</h3>
          <input className={inputCls + ' w-52'} aria-label={t('gameTools.searchDeck')} placeholder={t('gameTools.searchDeck')}
            value={deckQuery} onChange={event => setDeckQuery(event.target.value)} />
        </div>
        <div className="sf-game-deck">
          {visibleDeck.map(card => {
            const text = `sf_remove ${card.index} ${card.entry} ${player!.deck_revision}`;
            const pending = results.some(item => item.command === text && (!item.result || ['queued', 'executing'].includes(item.result.status)));
            return <div key={card.index} className="sf-game-deck-row">
              <div className="min-w-0 truncate text-sm">{card.title}</div>
              <button className="shrink-0 rounded px-2 py-1 text-xs text-rose-300 hover:bg-white/5 disabled:opacity-30"
                disabled={!ready || pending || !commands.some(command => command.name === 'sf_remove')}
                title={t('gameTools.removeHint')} onClick={() => void run(text,
                  t('gameTools.activity.remove', { player: player!.name, card: card.title }))}>{t('gameTools.remove')}</button>
            </div>;
          })}
          {visibleDeck.length === 0 && <p className="p-5 text-center text-xs text-slate-500">{t('gameTools.emptyDeck')}</p>}
        </div>
      </section>
      {actionError && <p role="alert" className="mt-3 break-words text-xs text-rose-300">{t(actionError)}</p>}
      {results.length > 0 && <section className="mt-4" aria-label={t('gameTools.results')}>
        <h3 className="mb-2 text-xs font-medium text-slate-400">{t('gameTools.results')}</h3>
        <div className="max-h-40 space-y-2 overflow-auto" aria-live="polite">{results.map(item => <div key={item.id} className="text-xs">
          <span className="text-slate-300">{item.label}</span>
          <p className={'mt-1 ' + (item.result?.status === 'failed' ? 'text-rose-300' : 'text-slate-400')}>
            {t(gameToolFeedback(item.result?.status ?? 'queued', item.result?.message ?? ''))}
          </p>
        </div>)}</div>
      </section>}
    </div>
  </dialog>;
}
