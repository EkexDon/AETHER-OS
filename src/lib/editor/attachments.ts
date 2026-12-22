/** Pictures, recordings and PDFs that are pasted or dropped into a note. */
import type { Editor } from "@tiptap/core";
import { saveVaultAsset } from "../ipc";

const ENDINGS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
  "application/pdf": "pdf",
};
const TAKEN = /\.(png|jpe?g|gif|webp|svg|bmp|mp4|webm|mov|mp3|m4a|wav|pdf)$/i;

/** Files a note can show. */
export const attachable = (files: Iterable<File> | null | undefined): File[] =>
  [...(files ?? [])].filter((f) => TAKEN.test(f.name) || f.type in ENDINGS);

/** Screenshots all arrive as `image.png`; they get the time as their name. */
export function attachmentName(file: Pick<File, "name" | "type">, now: Date = new Date()): string {
  if (TAKEN.test(file.name) && !/^image\.\w+$/i.test(file.name)) return file.name;
  const two = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}`;
  return `Picture ${stamp}.${ENDINGS[file.type] ?? /\.(\w+)$/.exec(file.name)?.[1] ?? "png"}`;
}

const base64Of = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("The file could not be read."));
    // `data:image/png;base64,…`
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.readAsDataURL(file);
  });

/** Save the files next to the notes and show them at `pos` (default: the cursor). */
export async function insertFiles(editor: Editor, files: File[], pos?: number): Promise<void> {
  let at = pos ?? editor.state.selection.to;
  for (const file of files) {
    const name = await saveVaultAsset(attachmentName(file), await base64Of(file));
    if (editor.isDestroyed) return;
    at = Math.min(at, editor.state.doc.content.size);
    const before = editor.state.doc.content.size;
    editor.chain().insertContentAt(at, [{ type: "wikiEmbed", attrs: { raw: name } }]).run();
    at += editor.state.doc.content.size - before;
  }
  editor.commands.focus(Math.min(at, editor.state.doc.content.size));
}
