/** The system switches (`engine/system_controls.rs`); `null` where this computer has none. */
export interface ControlState {
  volume: { level: number; muted: boolean } | null;
  wifi: boolean | null;
  awake: boolean | null;
  /** Whether screenshots can be taken. */
  screenshot: boolean;
}
