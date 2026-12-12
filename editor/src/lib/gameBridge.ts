import { useEffect, useState } from 'react';
import { api } from './tauri';

export interface GameDeckCard {
  index: number;
  entry: string;
  title: string;
  upgrades: number;
}

export interface GamePlayer {
  id: string;
  name: string;
  character: string;
  deck: GameDeckCard[];
  deck_revision: string;
}

export interface GameCommand {
  name: string;
  args: string;
  description: string;
  networked: boolean;
}

export interface GameCommandResult {
  id: string;
  status: string;
  message: string;
}

export interface GameBridgeState {
  format_version: number;
  session_id: string;
  updated_at_utc: string;
  in_run: boolean;
  in_combat: boolean;
  local_player_id: string | null;
  players: GamePlayer[];
  commands: GameCommand[];
  results: GameCommandResult[];
  multiplayer?: { is_multiplayer: boolean; role: string };
}

/** One request at a time. Closing the panel or changing the game directory invalidates late responses. */
export function useGameBridge() {
  const [state, setState] = useState<GameBridgeState | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      try {
        const next = await api.readGameBridge();
        if (closed) return;
        setState(next);
        setError('');
      } catch (cause) {
        if (closed) return;
        setState(null);
        setError(String(cause));
      }
      if (!closed) timer = setTimeout(() => void read(), 1000);
    };
    void read();
    return () => { closed = true; clearTimeout(timer); };
  }, [revision]);
  useEffect(() => {
    const reset = () => { setState(null); setRevision(value => value + 1); };
    window.addEventListener('spireforge:catalog-reset', reset);
    return () => window.removeEventListener('spireforge:catalog-reset', reset);
  }, []);
  return { state, error };
}
