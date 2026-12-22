import { useSyncExternalStore } from 'react';
import type { GameSnapshot } from '../game/types';

/**
 * Tiny external store for the ~15 Hz engine snapshots so only the HUD / dev panel
 * re-render, never the whole App. A fresh box is created per update so React notices
 * changes even if the engine reuses (mutates) the same snapshot object.
 */
interface Box {
  snap: GameSnapshot | null;
}

let box: Box = { snap: null };
const listeners = new Set<() => void>();

export const snapshotStore = {
  set(snap: GameSnapshot | null): void {
    box = { snap };
    listeners.forEach((l) => l());
  },
  get(): GameSnapshot | null {
    return box.snap;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

const getBox = (): Box => box;

export function useSnapshot(): GameSnapshot | null {
  return useSyncExternalStore(snapshotStore.subscribe, getBox, getBox).snap;
}
