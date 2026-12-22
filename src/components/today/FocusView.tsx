import { useEffect } from "react";
import { Flame, Maximize2, Minimize2, Pause, Play, Settings2, SkipForward, Square, X } from "lucide-react";
import { HOME_SETTINGS_ID } from "../../lib/home/commands";
import { dateKey, formatMinutes } from "../../lib/home/focusStats";
import { formatClock, phaseLabel, phaseProgress, remainingMs } from "../../lib/home/pomodoro";
import { useFocusStore } from "../../lib/focusStore";
import { useHomeStore } from "../../lib/homeStore";
import { useShellStore } from "../../shell/shellStore";
import { Button, IconButton, cx, toast } from "../../ui";
import { FocusChart } from "../home/FocusChart";
import { useNow } from "../home/hooks";

const RADIUS = 46;
const LENGTH = 2 * Math.PI * RADIUS;

/** Focus — one big timer, and what came of it this week. */
export function FocusView() {
  const { timer, settings, focusMode, statsVersion, task } = useFocusStore();
  const { toggle, skip, stop, toggleFocusMode, setTask } = useFocusStore.getState();
  const stats = useHomeStore((s) => s.focusStats);
  const error = useHomeStore((s) => s.errors.focus);
  const now = useNow(1000, timer.status === "running");

  useEffect(() => {
    void useHomeStore.getState().refreshFocus();
  }, [statsVersion]);

  const idle = timer.phase === "idle";
  const left = idle ? settings.workMinutes * 60_000 : remainingMs(timer, now);
  const progress = idle ? 0 : phaseProgress(timer, now);
  const cycles = settings.cyclesBeforeLongBreak;
  const filled = timer.phase === "longBreak" ? cycles : timer.completedInCycle;
  const running = timer.status === "running";
  const action = idle ? "Start focus" : running ? "Pause" : timer.status === "paused" ? "Resume" : `Start ${phaseLabel(timer.phase).toLowerCase()}`;

  return (
    <div className="view focus-view">
      <div className="view-body focus-body">
        <div className={cx("focus-dial", `is-${timer.phase}`, running && "is-running")}>
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle className="focus-track" cx="50" cy="50" r={RADIUS} />
            <circle className="focus-ring" cx="50" cy="50" r={RADIUS} strokeDasharray={LENGTH} strokeDashoffset={LENGTH * (1 - progress)} />
          </svg>
          <div
            className="focus-readout"
            role="progressbar"
            aria-label="Phase progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
          >
            <span className="focus-phase">
              {idle ? "Ready when you are" : phaseLabel(timer.phase)}
              {timer.status === "paused" && " · paused"}
            </span>
            <span className="focus-clock">{formatClock(left)}</span>
            <span className="focus-cycles" role="img" aria-label={`${filled} of ${cycles} sessions before the long break`}>
              {Array.from({ length: cycles }, (_, i) => (
                <i key={i} className={cx(i < filled && "is-done")} />
              ))}
            </span>
          </div>
        </div>

        {task && (
          <p className="focus-task">
            <span title={task}>{task}</span>
            <IconButton size="sm" label="Stop working on this to-do" icon={<X size={14} />} onClick={() => setTask(null)} />
          </p>
        )}

        <div className="focus-controls">
          {!idle && <IconButton label="Stop" icon={<Square size={16} />} onClick={stop} />}
          <Button variant="primary" iconLeft={running ? <Pause size={16} /> : <Play size={16} />} onClick={toggle}>
            {action}
          </Button>
          {!idle && !(timer.phase === "work" && timer.status === "ready") && (
            <IconButton
              label={timer.phase === "work" ? "Finish focus and start the break" : "Skip the break"}
              icon={<SkipForward size={16} />}
              onClick={skip}
            />
          )}
        </div>
        <div className="focus-extras">
          <Button
            size="sm"
            variant="ghost"
            iconLeft={focusMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            aria-pressed={focusMode}
            onClick={() => {
              toggleFocusMode();
              if (useFocusStore.getState().focusMode) toast.info("Focus mode on", { description: "Press Esc twice to exit." });
            }}
          >
            {focusMode ? "Bring everything back" : "Hide everything else"}
          </Button>
          <Button size="sm" variant="ghost" iconLeft={<Settings2 size={14} />} onClick={() => useShellStore.getState().openSettings(HOME_SETTINGS_ID)}>
            Lengths and sounds
          </Button>
        </div>

        {error ? (
          <p className="ui-notice ui-notice-danger" role="alert">
            {error}
          </p>
        ) : (
          stats && (
            <section className="focus-week" aria-label="This week">
              <dl>
                <div>
                  <dt>Today</dt>
                  <dd>{formatMinutes(stats.today_minutes)}</dd>
                </div>
                <div>
                  <dt>Sessions</dt>
                  <dd>{stats.today_sessions}</dd>
                </div>
                <div>
                  <dt>Streak</dt>
                  <dd className={cx(stats.streak_days > 0 && "is-burning")}>
                    <Flame size={16} aria-hidden="true" /> {stats.streak_days} {stats.streak_days === 1 ? "day" : "days"}
                  </dd>
                </div>
              </dl>
              <FocusChart days={stats.by_day} today={dateKey(new Date(now))} />
            </section>
          )
        )}
      </div>
    </div>
  );
}
