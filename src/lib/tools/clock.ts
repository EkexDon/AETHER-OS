/** Timer and stopwatch. Both live by wall-clock times, so they are right after sleep and reloads. */
import { create } from "zustand";

const KEY = "aether-clock";

interface ClockState {
  /** The timer's end (ms), or what is left while it is paused. */
  timer: { total: number; endsAt: number | null; left: number } | null;
  stopwatch: { startedAt: number | null; elapsed: number; laps: number[] };
  startTimer: (ms: number) => void;
  toggleTimer: () => void;
  clearTimer: () => void;
  toggleStopwatch: () => void;
  lap: () => void;
  resetStopwatch: () => void;
}

const IDLE = { startedAt: null, elapsed: 0, laps: [] };

function load(): Pick<ClockState, "timer" | "stopwatch"> {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as Pick<ClockState, "timer" | "stopwatch"> | null;
    if (raw && typeof raw === "object") {
      const timer = raw.timer && typeof raw.timer.total === "number" && typeof raw.timer.left === "number" ? raw.timer : null;
      const stopwatch = raw.stopwatch && typeof raw.stopwatch.elapsed === "number" && Array.isArray(raw.stopwatch.laps) ? raw.stopwatch : IDLE;
      return { timer, stopwatch };
    }
  } catch {
    // unreadable — start fresh
  }
  return { timer: null, stopwatch: IDLE };
}

/** Milliseconds left on the timer. */
export const timerLeft = (timer: NonNullable<ClockState["timer"]>, now: number): number =>
  timer.endsAt === null ? timer.left : Math.max(0, timer.endsAt - now);

/** Milliseconds on the stopwatch. */
export const stopwatchTime = (s: ClockState["stopwatch"], now: number): number => s.elapsed + (s.startedAt === null ? 0 : now - s.startedAt);

export const useClockStore = create<ClockState>((set, get) => {
  const save = (next: Partial<Pick<ClockState, "timer" | "stopwatch">>) => {
    set(next);
    const { timer, stopwatch } = get();
    try {
      window.localStorage.setItem(KEY, JSON.stringify({ timer, stopwatch }));
    } catch {
      // storage unavailable — runs for this session
    }
  };
  return {
    ...load(),
    startTimer: (total) => save({ timer: { total, endsAt: Date.now() + total, left: total } }),
    toggleTimer: () => {
      const { timer } = get();
      if (!timer) return;
      const left = timerLeft(timer, Date.now());
      save({ timer: timer.endsAt === null ? { ...timer, endsAt: Date.now() + left } : { ...timer, endsAt: null, left } });
    },
    clearTimer: () => save({ timer: null }),
    toggleStopwatch: () => {
      const { stopwatch } = get();
      const now = Date.now();
      save({
        stopwatch:
          stopwatch.startedAt === null ? { ...stopwatch, startedAt: now } : { ...stopwatch, startedAt: null, elapsed: stopwatchTime(stopwatch, now) },
      });
    },
    lap: () => {
      const { stopwatch } = get();
      if (stopwatch.startedAt !== null) save({ stopwatch: { ...stopwatch, laps: [stopwatchTime(stopwatch, Date.now()), ...stopwatch.laps] } });
    },
    resetStopwatch: () => save({ stopwatch: IDLE }),
  };
});

/** `1:05:09`, `4:07`; with tenths for the stopwatch. */
export function formatDuration(ms: number, tenths = false): string {
  const total = tenths ? Math.floor(ms / 100) / 10 : Math.ceil(ms / 1000);
  const whole = Math.floor(total);
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  const two = (n: number) => String(n).padStart(2, "0");
  return `${h > 0 ? `${h}:${two(m)}` : m}:${two(s)}${tenths ? `.${Math.floor((total * 10) % 10)}` : ""}`;
}

/** `10`, `1:30`, `1h 20m`, `45s` → milliseconds; a plain number means minutes. */
export function parseDuration(text: string): number | null {
  const t = text.trim().toLowerCase();
  if (/^\d+([.,]\d+)?$/.test(t)) return Math.round(Number(t.replace(",", ".")) * 60_000) || null;
  const clock = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(t);
  if (clock) return ((Number(clock[1] ?? 0) * 60 + Number(clock[2])) * 60 + Number(clock[3])) * 1000 || null;
  const parts = [...t.matchAll(/(\d+(?:[.,]\d+)?)\s*(h|m|s)[a-z]*/g)];
  if (parts.length === 0 || parts.map((p) => p[0]).join("").replace(/\s/g, "") !== t.replace(/\s/g, "")) return null;
  const unit = { h: 3_600_000, m: 60_000, s: 1000 };
  return Math.round(parts.reduce((sum, p) => sum + Number(p[1].replace(",", ".")) * unit[p[2] as "h" | "m" | "s"], 0)) || null;
}
