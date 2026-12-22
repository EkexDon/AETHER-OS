import { useEffect, useMemo, useRef, useState } from "react";
import { Braces, Calculator, Copy, Flag, Pause, Play, RotateCcw, Ruler, Timer, X } from "lucide-react";
import { create } from "zustand";
import { calculate, formatNumber } from "../../lib/tools/calc";
import { formatDuration, parseDuration, stopwatchTime, timerLeft, useClockStore } from "../../lib/tools/clock";
import { DEV_TOOLS } from "../../lib/tools/dev";
import { UNITS, convert } from "../../lib/tools/units";
import { playChime, sendDesktopNotification } from "../../lib/home/notify";
import { useAetherStore } from "../../lib/store";
import { Button, IconButton, Input, Kbd, SegmentedControl, Select, Textarea, Tooltip, ViewHeader, cx, toast } from "../../ui";
import { useNow } from "../home/hooks";

type ToolId = "calculator" | "clock" | "convert" | "developer";
const TOOLS = [
  { value: "calculator", label: "Calculator", icon: <Calculator size={14} /> },
  { value: "clock", label: "Timer", icon: <Timer size={14} /> },
  { value: "convert", label: "Convert", icon: <Ruler size={14} /> },
  { value: "developer", label: "Developer", icon: <Braces size={14} /> },
] as const;

/** Which tool is open; survives leaving the view. */
export const useToolStore = create<{ tool: ToolId }>(() => ({ tool: "calculator" }));

const copy = (text: string) =>
  void navigator.clipboard.writeText(text).then(
    () => toast.success("Copied"),
    () => toast.error("Could not copy")
  );

/** Tools — the small things one otherwise looks up a website for. */
export function ToolsView() {
  const tool = useToolStore((s) => s.tool);
  return (
    <div className="view is-column tools">
      <ViewHeader
        title={TOOLS.find((t) => t.value === tool)?.label}
        actions={<SegmentedControl<ToolId> aria-label="Tool" value={tool} onChange={(next) => useToolStore.setState({ tool: next })} options={[...TOOLS]} />}
      />
      <div className="view-body">
        {tool === "calculator" && <CalculatorTool />}
        {tool === "clock" && <ClockTool />}
        {tool === "convert" && <ConvertTool />}
        {tool === "developer" && <DeveloperTool />}
      </div>
    </div>
  );
}

const KEYS = ["C", "(", ")", "÷", "7", "8", "9", "×", "4", "5", "6", "−", "1", "2", "3", "+", "0", ".", "%", "="];
const useTape = create<{ text: string; tape: { sum: string; result: string }[] }>(() => ({ text: "", tape: [] }));

function CalculatorTool() {
  const { text, tape } = useTape();
  const field = useRef<HTMLInputElement>(null);
  const value = useMemo(() => calculate(text), [text]);
  const set = (next: string) => useTape.setState({ text: next });
  useEffect(() => field.current?.focus(), []);

  const enter = () => {
    if (value === null) return;
    const result = formatNumber(value);
    const plain = String(Number(value.toPrecision(12)));
    useTape.setState({ text: plain, tape: [{ sum: text, result }, ...tape.filter((t) => t.sum !== text)].slice(0, 20) });
  };
  const press = (key: string) => {
    if (key === "C") set("");
    else if (key === "=") enter();
    else set(text + key);
    field.current?.focus();
  };
  return (
    <div className="calculator">
      <div>
        <form
          className="calculator-screen"
          onSubmit={(e) => {
            e.preventDefault();
            enter();
          }}
        >
          <input ref={field} aria-label="Calculation" value={text} placeholder="0" spellCheck={false} autoComplete="off" onChange={(e) => set(e.target.value)} />
          <output aria-label="Result">{text && value !== null ? formatNumber(value) : "\u00a0"}</output>
        </form>
        <div className="calculator-keys">
          {KEYS.map((key) => (
            <button key={key} type="button" className={cx(/[÷×−+=]/.test(key) && "is-op", /[C()%]/.test(key) && "is-mod")} aria-label={key === "C" ? "Clear" : key} onClick={() => press(key)}>
              {key}
            </button>
          ))}
        </div>
      </div>
      <aside aria-label="Earlier results">
        {tape.length === 0 ? (
          <p>
            Write it like on paper: <code>200 + 19%</code>, <code>sqrt(2)</code>, <code>2pi</code>, <code>0xff * 2</code>. It works in search (<Kbd shortcut="mod+k" />) as well.
          </p>
        ) : (
          <ul>
            {tape.map((t) => (
              <li key={t.sum}>
                <button type="button" onClick={() => set(t.sum)}>
                  <span>{t.sum}</span>
                  <strong>{t.result}</strong>
                </button>
                <IconButton size="sm" label={`Copy ${t.result}`} icon={<Copy size={14} />} onClick={() => copy(t.result.replace(/\u202f/g, "").replace("−", "-"))} />
              </li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  );
}

const PRESETS = [1, 5, 10, 15, 25, 45];

function ClockTool() {
  const { timer, stopwatch } = useClockStore();
  const { startTimer, toggleTimer, clearTimer, toggleStopwatch, lap, resetStopwatch } = useClockStore.getState();
  const running = timer?.endsAt != null || stopwatch.startedAt !== null;
  const now = useNow(stopwatch.startedAt !== null ? 100 : 500, running);
  const [text, setText] = useState("");
  const wanted = parseDuration(text);
  const left = timer ? timerLeft(timer, now) : 0;
  const watch = stopwatchTime(stopwatch, now);
  return (
    <div className="clock-tools">
      <section aria-label="Timer">
        <h2>Timer</h2>
        {timer ? (
          <>
            <p className="clock-face" role="timer">
              {formatDuration(left)}
            </p>
            <div className="clock-bar" aria-hidden="true">
              <i style={{ transform: `scaleX(${timer.total > 0 ? left / timer.total : 0})` }} />
            </div>
            <div className="clock-actions">
              <Button onClick={clearTimer}>Cancel</Button>
              <Button variant="primary" iconLeft={timer.endsAt === null ? <Play size={14} /> : <Pause size={14} />} onClick={toggleTimer}>
                {timer.endsAt === null ? "Go on" : "Pause"}
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="clock-presets">
              {PRESETS.map((m) => (
                <button key={m} type="button" onClick={() => startTimer(m * 60_000)}>
                  <strong>{m}</strong> min
                </button>
              ))}
            </div>
            <form
              className="clock-own"
              onSubmit={(e) => {
                e.preventDefault();
                if (!wanted) return;
                startTimer(wanted);
                setText("");
              }}
            >
              <Input aria-label="Own time" value={text} placeholder="1h 20m, 1:30 or 45s" onChange={(e) => setText(e.target.value)} />
              <Button type="submit" variant="primary" disabled={!wanted}>
                {wanted ? `Start ${formatDuration(wanted)}` : "Start"}
              </Button>
            </form>
          </>
        )}
      </section>
      <section aria-label="Stopwatch">
        <h2>Stopwatch</h2>
        <p className="clock-face">{formatDuration(watch, true)}</p>
        <div className="clock-actions">
          {stopwatch.startedAt !== null ? (
            <Button iconLeft={<Flag size={14} />} onClick={lap}>
              Lap
            </Button>
          ) : (
            <Button iconLeft={<RotateCcw size={14} />} disabled={watch === 0} onClick={resetStopwatch}>
              Reset
            </Button>
          )}
          <Button variant="primary" iconLeft={stopwatch.startedAt !== null ? <Pause size={14} /> : <Play size={14} />} onClick={toggleStopwatch}>
            {stopwatch.startedAt !== null ? "Stop" : "Start"}
          </Button>
        </div>
        <ol className="clock-laps">
          {stopwatch.laps.map((at, i) => (
            <li key={at}>
              <span>Lap {stopwatch.laps.length - i}</span>
              <span>{formatDuration(at - (stopwatch.laps[i + 1] ?? 0), true)}</span>
              <span>{formatDuration(at, true)}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

function ConvertTool() {
  const [group, setGroup] = useState("Length");
  const units = UNITS[group];
  const names = Object.keys(units);
  const [from, setFrom] = useState(names[2]);
  const [text, setText] = useState("1");
  const base = names.includes(from) ? from : names[0];
  const value = calculate(text);
  return (
    <div className="converter">
      <div className="converter-groups" role="radiogroup" aria-label="What to convert">
        {Object.keys(UNITS).map((g) => (
          <button key={g} type="button" role="radio" aria-checked={g === group} className={cx(g === group && "is-active")} onClick={() => setGroup(g)}>
            {g}
          </button>
        ))}
      </div>
      <div className="converter-input">
        <Input aria-label="Amount" value={text} onChange={(e) => setText(e.target.value)} />
        <Select aria-label="Unit" value={base} onChange={(e) => setFrom(e.target.value)} options={names.map((n) => ({ value: n, label: units[n].name }))} />
      </div>
      <dl>
        {names
          .filter((n) => n !== base)
          .map((n) => (
            <div key={n}>
              <dt>{units[n].name}</dt>
              <dd>{value === null ? "–" : `${formatNumber(Number(convert(group, value, base, n).toPrecision(8)))} ${group === "Temperature" && n !== "K" ? "°" : ""}${n}`}</dd>
            </div>
          ))}
      </dl>
    </div>
  );
}

function DeveloperTool() {
  const [id, setId] = useState(DEV_TOOLS[0].id);
  const [input, setInput] = useState("");
  const [output, setOutput] = useState<{ text: string; error: boolean }>({ text: "", error: false });
  const [round, setRound] = useState(0);
  const tool = DEV_TOOLS.find((t) => t.id === id) ?? DEV_TOOLS[0];
  useEffect(() => {
    let alive = true;
    const show = (text: string, error: boolean) => alive && setOutput({ text, error });
    void Promise.resolve()
      .then(() => tool.run(input))
      .then((text) => show(text, false))
      .catch((e) => show(e instanceof Error ? e.message : String(e), true));
    return () => {
      alive = false;
    };
  }, [tool, input, round]);
  return (
    <div className="dev-tools">
      <nav aria-label="Developer tools">
        {DEV_TOOLS.map((t) => (
          <button key={t.id} type="button" className={cx(t.id === id && "is-active")} aria-current={t.id === id ? "true" : undefined} onClick={() => setId(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>
      <div>
        <Textarea aria-label="Input" rows={7} value={input} placeholder={tool.placeholder} spellCheck={false} className="mono" onChange={(e) => setInput(e.target.value)} />
        <div className="dev-output">
          <header>
            <span>{tool.label}</span>
            {id === "uuid" && <IconButton size="sm" label="New ones" icon={<RotateCcw size={14} />} onClick={() => setRound(round + 1)} />}
            <IconButton size="sm" label="Copy the result" icon={<Copy size={14} />} disabled={!output.text || output.error} onClick={() => copy(output.text)} />
          </header>
          <pre className={cx(output.error && "is-error")} role={output.error ? "alert" : undefined} aria-label="Result" tabIndex={0}>
            {output.text}
          </pre>
        </div>
      </div>
    </div>
  );
}

/** Rings when the timer is over, wherever you are in the app. */
export function TimerHost() {
  const timer = useClockStore((s) => s.timer);
  useEffect(() => {
    if (!timer || timer.endsAt === null) return;
    const ring = () => {
      if (useClockStore.getState().timer !== timer) return;
      const late = Date.now() - (timer.endsAt ?? 0);
      useClockStore.getState().clearTimer();
      toast.info("Time is up", { description: `${formatDuration(timer.total)} are over.`, duration: 20_000 });
      // Long past, after a restart, a note in the app is enough.
      if (late < 60_000) {
        playChime();
        void sendDesktopNotification("Time is up", `${formatDuration(timer.total)} are over.`);
      }
    };
    // A sleeping computer stops timeouts, so the clock is looked at again.
    const check = window.setInterval(() => {
      if (Date.now() >= (timer.endsAt ?? 0)) ring();
    }, 500);
    return () => window.clearInterval(check);
  }, [timer]);
  return null;
}

/** The running timer in the toolbar. */
export function TimerChip() {
  const timer = useClockStore((s) => s.timer);
  const now = useNow(500, timer?.endsAt != null);
  if (!timer) return null;
  const { toggleTimer, clearTimer } = useClockStore.getState();
  return (
    <span className="player-chip" data-focus-keep="">
      <button type="button" aria-label={timer.endsAt === null ? "Go on with the timer" : "Pause the timer"} onClick={toggleTimer}>
        {timer.endsAt === null ? <Play size={13} /> : <Timer size={13} />}
      </button>
      <Tooltip content="Open the timer" placement="bottom">
        <button
          type="button"
          className="player-chip-title tabular"
          onClick={() => {
            useToolStore.setState({ tool: "clock" });
            useAetherStore.getState().setView("tools");
          }}
        >
          {formatDuration(timerLeft(timer, now))}
        </button>
      </Tooltip>
      {timer.endsAt === null && (
        <button type="button" aria-label="Cancel the timer" onClick={clearTimer}>
          <X size={13} />
        </button>
      )}
    </span>
  );
}
