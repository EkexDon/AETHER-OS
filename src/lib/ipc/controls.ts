/** Control center, app icons, ending processes (`commands/system_controls_commands.rs`). */
import type { ControlState } from "../../types";
import { call } from "./core";

export const controlState = () => call<ControlState>("cmd_controls_state");
export const setVolume = (level: number, muted: boolean) => call<void>("cmd_controls_set_volume", { level, muted });
export const setWifi = (on: boolean) => call<void>("cmd_controls_set_wifi", { on });
/** Keep the computer from going to sleep while AETHER runs. */
export const setAwake = (on: boolean) => call<void>("cmd_controls_set_awake", { on });
/** Take a screenshot to the desktop; `null` when cancelled. */
export const takeScreenshot = (shot: "select" | "screen") => call<string | null>("cmd_controls_screenshot", { shot });
/** Ask a process to end. */
export const quitProcess = (pid: number) => call<void>("cmd_quit_process", { pid });
/** An installed app's icon as a data URL. */
export const appIcon = (path: string) => call<string | null>("cmd_app_icon", { path });
