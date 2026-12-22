/** Music that keeps playing while you work: one queue for the whole app. */
import { create } from "zustand";
import type { FileEntry } from "../../types";

interface PlayerState {
  queue: FileEntry[];
  index: number;
  playing: boolean;
  /** Seconds. */
  time: number;
  duration: number;
  /** Bumped to jump; the audio element follows. */
  seek: { to: number; id: number } | null;
  play: (track: FileEntry, queue?: FileEntry[]) => void;
  toggle: () => void;
  setPlaying: (playing: boolean) => void;
  next: () => void;
  previous: () => void;
  seekTo: (to: number) => void;
  progress: (time: number, duration: number) => void;
  stop: () => void;
}

export const usePlayerStore = create<PlayerState>((set, get) => ({
  queue: [],
  index: -1,
  playing: false,
  time: 0,
  duration: 0,
  seek: null,
  play: (track, queue = [track]) => {
    const index = Math.max(0, queue.findIndex((t) => t.path === track.path));
    set({ queue, index, playing: true, time: 0, duration: 0 });
  },
  toggle: () => set((s) => (s.index < 0 ? s : { playing: !s.playing })),
  setPlaying: (playing) => set({ playing }),
  next: () => {
    const { index, queue } = get();
    if (index + 1 < queue.length) set({ index: index + 1, playing: true, time: 0, duration: 0 });
    else set({ playing: false, time: 0 });
  },
  previous: () => {
    const { index, time } = get();
    // Like everywhere: first back to the start, then to the one before.
    if (time > 3 || index <= 0) get().seekTo(0);
    else set({ index: index - 1, playing: true, time: 0, duration: 0 });
  },
  seekTo: (to) => set((s) => ({ time: to, seek: { to, id: (s.seek?.id ?? 0) + 1 } })),
  progress: (time, duration) => set({ time, duration }),
  stop: () => set({ queue: [], index: -1, playing: false, time: 0, duration: 0 }),
}));

/** The track that plays or waits. */
export const currentTrack = (s: PlayerState): FileEntry | null => s.queue[s.index] ?? null;
