/** Mock handlers for `commands/system_controls_commands.rs`. */
import type { ControlState } from "../../types";
import { argBool, argNumber, registerReset, type MockHandlerMap } from "./runtime";

const START: ControlState = { volume: { level: 44, muted: false }, wifi: true, awake: false, screenshot: true };
let state: ControlState = { ...START };
/** Processes ended in this session; the monitor leaves them out. */
export const endedProcesses = new Set<number>();
registerReset(() => {
  state = { ...START };
  endedProcesses.clear();
});

export const controlsHandlers: MockHandlerMap = {
  cmd_controls_state: () => state,
  cmd_controls_set_volume: (args) => void (state = { ...state, volume: { level: argNumber(args, "level"), muted: argBool(args, "muted") } }),
  cmd_controls_set_wifi: (args) => void (state = { ...state, wifi: argBool(args, "on") }),
  cmd_controls_set_awake: (args) => void (state = { ...state, awake: argBool(args, "on") }),
  cmd_controls_screenshot: () => "/Users/demo/Desktop/Screenshot.png",
  cmd_quit_process: (args) => {
    const pid = argNumber(args, "pid");
    if (pid <= 1) throw new Error("This process has to keep running.");
    endedProcesses.add(pid);
  },
  // The demo has no app bundles; the view draws a letter instead.
  cmd_app_icon: () => null,
};
