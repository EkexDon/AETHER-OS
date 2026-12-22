/** State of the AI writing tools: the action menu and one result at a time. */
import { create } from "zustand";
import { intelComplete } from "../ipc";
import { useAetherStore } from "../store";
import { toast } from "../../ui/Toast";
import { cleanAnswer } from "./clean";
import { activeNoteEditor } from "./editorBridge";
import { captureTarget, type EditTarget } from "./editorOps";
import { buildPrompt, type WritingActionId } from "./prompts";

export interface WritingSession {
  id: number;
  action: WritingActionId;
  variant: string;
  target: EditTarget;
  notePath: string;
  status: "loading" | "done" | "error";
  result: string;
  error: string | null;
}

interface WritingState {
  menuOpen: boolean;
  session: WritingSession | null;
  openMenu: () => void;
  closeMenu: () => void;
  /** Run an action on the open note's selection (or the text before the caret). */
  start: (action: WritingActionId, variant?: string) => Promise<void>;
  retry: () => Promise<void>;
  /** Close the panel; an answer still on its way is ignored. */
  discard: () => void;
}

let sequence = 0;

export const useWritingStore = create<WritingState>((set, get) => {
  async function run(session: WritingSession): Promise<void> {
    set({ session, menuOpen: false });
    const { provider, modelByProvider } = useAetherStore.getState();
    const { system, user } = buildPrompt(session.action, session.target.markdown, session.variant);
    let done: Partial<WritingSession>;
    try {
      const raw = await intelComplete({ system, user, model: modelByProvider[provider], provider });
      const result = cleanAnswer(raw, session.target.markdown);
      done = result
        ? { status: "done", result }
        : { status: "error", error: "The model returned an empty answer. Try again or pick another model." };
    } catch (e) {
      done = { status: "error", error: e instanceof Error ? e.message : String(e) };
    }
    if (get().session?.id === session.id) set({ session: { ...session, ...done } });
  }

  return {
    menuOpen: false,
    session: null,
    openMenu: () => set({ menuOpen: true }),
    closeMenu: () => set({ menuOpen: false }),
    start: async (action, variant = "") => {
      const active = activeNoteEditor();
      if (!active) {
        toast.info("Open a note first");
        return;
      }
      const target = captureTarget(active.editor);
      const needsSelection = action !== "continue" && action !== "custom";
      if (needsSelection && target.kind === "caret") {
        toast.info("Select some text first");
        return;
      }
      if (!target.markdown.trim()) {
        toast.info("There is no text to work with yet");
        return;
      }
      await run({ id: ++sequence, action, variant, target, notePath: active.path, status: "loading", result: "", error: null });
    },
    retry: async () => {
      const session = get().session;
      if (session) await run({ ...session, id: ++sequence, status: "loading", result: "", error: null });
    },
    discard: () => set({ session: null }),
  };
});
