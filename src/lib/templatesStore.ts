/** Which template dialog was asked for by a command. */
import { create } from "zustand";

interface TemplatesState {
  /** The "New note" dialog should open with a template preselected. */
  fromTemplate: boolean;
  dialog: "insert" | "saveAs" | null;
  setFromTemplate: (value: boolean) => void;
  setDialog: (dialog: TemplatesState["dialog"]) => void;
}

export const useTemplatesStore = create<TemplatesState>((set) => ({
  fromTemplate: false,
  dialog: null,
  setFromTemplate: (fromTemplate) => set({ fromTemplate }),
  setDialog: (dialog) => set({ dialog }),
}));
