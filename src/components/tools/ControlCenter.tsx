import { useEffect, useRef, useState } from "react";
import { Camera, Coffee, Columns2, Volume1, Volume2, VolumeX, Wifi, WifiOff } from "lucide-react";
import type { ControlState } from "../../types";
import { controlState, setAwake, setVolume, setWifi, takeScreenshot } from "../../lib/ipc";
import { useSplitStore } from "../../shell/split";
import { cx, toast } from "../../ui";

const report = (what: string) => (e: unknown) => toast.error(what, { description: e instanceof Error ? e.message : String(e) });

/** Until the system has answered, and where it has no answer. */
const NOTHING: ControlState = { volume: null, wifi: null, awake: null, screenshot: false };

/** Volume, Wi-Fi, staying awake and screenshots; only what this computer offers. */
export function ControlCenter({ open, onLeave }: { open: boolean; onLeave: () => void }) {
  const [state, setState] = useState<ControlState>(NOTHING);
  const split = useSplitStore((s) => s.beside !== null);
  const pending = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    void controlState()
      .then((s) => alive && setState(s))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [open]);

  const { volume, wifi, awake, screenshot } = state;
  /** Show the new state at once; ask the system again when it refused. */
  const change = (next: Partial<ControlState>, work: () => Promise<void>, what: string) => {
    setState({ ...state, ...next });
    work().catch((e) => {
      report(what)(e);
      void controlState().then(setState).catch(() => undefined);
    });
  };
  const slide = (level: number) => {
    setState({ ...state, volume: { level, muted: level === 0 } });
    // One call after the last step of a drag, not one per pixel.
    window.clearTimeout(pending.current);
    pending.current = window.setTimeout(() => void setVolume(level, level === 0).catch(report("The volume did not change")), 60);
  };
  const Speaker = !volume || volume.muted || volume.level === 0 ? VolumeX : volume.level < 50 ? Volume1 : Volume2;
  return (
    <div className="control-center">
      <div className="control-tiles">
        {wifi !== null && (
          <button type="button" className={cx("control-tile", wifi && "is-on")} aria-pressed={wifi} onClick={() => change({ wifi: !wifi }, () => setWifi(!wifi), "Wi-Fi did not change")}>
            {wifi ? <Wifi size={16} /> : <WifiOff size={16} />}
            <span>Wi-Fi</span>
          </button>
        )}
        {awake !== null && (
          <button
            type="button"
            className={cx("control-tile", awake && "is-on")}
            aria-pressed={awake}
            title="Keeps the computer from going to sleep, for long builds and downloads"
            onClick={() => change({ awake: !awake }, () => setAwake(!awake), "That did not work")}
          >
            <Coffee size={16} />
            <span>Stay awake</span>
          </button>
        )}
        <button
          type="button"
          className={cx("control-tile", split && "is-on")}
          aria-pressed={split}
          title="Two places next to each other"
          onClick={() => {
            onLeave();
            useSplitStore.getState().toggle();
          }}
        >
          <Columns2 size={16} />
          <span>Split view</span>
        </button>
        {screenshot && (
          <button
            type="button"
            className="control-tile"
            onClick={() => {
              onLeave();
              // After the panel is gone, so it is not in the picture.
              window.setTimeout(() => {
                takeScreenshot("select")
                  .then((path) => path && toast.success("Screenshot on your desktop", { description: path.split("/").pop() }))
                  .catch(report("No screenshot"));
              }, 250);
            }}
          >
            <Camera size={16} />
            <span>Screenshot</span>
          </button>
        )}
      </div>
      {volume && (
        <div className="control-volume">
          <button
            type="button"
            aria-label={volume.muted ? "Sound on" : "Mute"}
            onClick={() => change({ volume: { ...volume, muted: !volume.muted } }, () => setVolume(volume.level, !volume.muted), "The volume did not change")}
          >
            <Speaker size={16} />
          </button>
          <input
            type="range"
            className="ui-range"
            aria-label="Volume"
            min={0}
            max={100}
            value={volume.muted ? 0 : volume.level}
            style={{ "--done": `${volume.muted ? 0 : volume.level}%` } as React.CSSProperties}
            onChange={(e) => slide(Number(e.target.value))}
          />
        </div>
      )}
    </div>
  );
}
