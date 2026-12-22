/** AI writing tools of the note editor: the action menu and the result panel. */
import { useEffect, useReducer, useState } from "react";
import type { Editor } from "@tiptap/core";
import { Copy, Sparkles, WandSparkles, X } from "lucide-react";
import { Button, IconButton, Input, Modal, Spinner, useToast } from "../../ui";
import { useOnboardingStore } from "../../lib/onboardingStore";
import { useAetherStore } from "../../lib/store";
import { insertBelow, replaceTarget, targetMatches } from "../../lib/writing/editorOps";
import { WRITING_ACTIONS, writingAction } from "../../lib/writing/prompts";
import { useWritingStore } from "../../lib/writing/store";

export function WritingTools({ editor, notePath }: { editor: Editor; notePath: string }) {
  const toast = useToast();
  const { menuOpen, session, closeMenu, start, retry, discard } = useWritingStore();
  const provider = useAetherStore((s) => s.provider);
  const openOllamaGuide = useOnboardingStore((s) => s.openOllamaGuide);
  const [instruction, setInstruction] = useState("");
  const [applyError, setApplyError] = useState<string | null>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  // Edits decide whether "Replace" is still safe.
  useEffect(() => {
    editor.on("update", rerender);
    return () => void editor.off("update", rerender);
  }, [editor]);
  useEffect(() => setApplyError(null), [session?.id]);
  useEffect(() => {
    if (menuOpen) setInstruction("");
  }, [menuOpen]);

  const empty = editor.state.selection.empty;
  const action = session ? writingAction(session.action) : null;
  const sameNote = session?.notePath === notePath;
  const matches = !!session && sameNote && targetMatches(editor, session.target);
  const atCaret = session?.target.kind === "caret";

  const apply = (change: () => void) => {
    try {
      change();
      discard();
      editor.commands.focus();
    } catch (e) {
      setApplyError(e instanceof Error ? e.message : String(e));
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(session!.result);
      toast.success("Copied");
    } catch (e) {
      setApplyError(`Copying failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const submitInstruction = () => {
    if (instruction.trim()) void start("custom", instruction.trim());
  };

  return (
    <>
      <Modal open={menuOpen} onClose={closeMenu} title="AI writing tools" icon={WandSparkles} size="md" position="top"
        description={empty ? "No selection: continue writing, or give an instruction about the text before the caret." : "Works on the selected text. You review the result before anything changes."}>
        <div className="writing-menu">
          <form
            className="writing-custom"
            onSubmit={(e) => {
              e.preventDefault();
              submitInstruction();
            }}
          >
            <Input value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="Tell the AI what to do…" aria-label="Custom instruction" />
            <Button type="submit" variant="primary" disabled={!instruction.trim()}>Run</Button>
          </form>
          {WRITING_ACTIONS.filter((a) => a.id !== "custom").map((a) =>
            a.variants ? (
              <div key={a.id} className="writing-variants" role="group" aria-label={a.label}>
                <span className="writing-variants-label">{a.label}</span>
                {a.variants.map((v) => (
                  <Button key={v} size="sm" disabled={empty} onClick={() => void start(a.id, v)}>{v}</Button>
                ))}
              </div>
            ) : (
              <Button key={a.id} variant="ghost" fullWidth className="writing-action" iconLeft={<Sparkles size={14} />}
                disabled={empty && a.id !== "continue"} onClick={() => void start(a.id)}>
                {a.label}
              </Button>
            )
          )}
        </div>
      </Modal>

      {session && action && (
        <section className="writing-panel" aria-label="AI result" aria-live="polite">
          <header className="writing-panel-header">
            <Sparkles size={14} />
            <strong>{action.label}{session.variant && session.action !== "custom" ? ` · ${session.variant}` : ""}</strong>
            <IconButton size="sm" label={session.status === "loading" ? "Cancel" : "Discard"} icon={<X size={14} />} onClick={discard} />
          </header>

          {session.status === "loading" && (
            <div className="writing-panel-status">
              <Spinner size={16} label="Writing" />
              <span>Writing…</span>
              <Button size="sm" variant="ghost" onClick={discard}>Cancel</Button>
            </div>
          )}

          {session.status === "error" && (
            <>
              <p className="writing-panel-error" role="alert">
                {session.error}
                {provider === "ollama" && " — Is Ollama running? Start it with `ollama serve`, or choose another provider in Settings."}
              </p>
              <div className="writing-panel-actions">
                <Button size="sm" variant="primary" onClick={() => void retry()}>Try again</Button>
                {provider === "ollama" && <Button size="sm" onClick={openOllamaGuide}>Ollama help</Button>}
                <Button size="sm" variant="ghost" onClick={discard}>Discard</Button>
              </div>
            </>
          )}

          {session.status === "done" && (
            <>
              <pre className="writing-result">{session.result}</pre>
              {!matches && (
                <p className="writing-panel-note">
                  {sameNote ? "The note changed since this was requested, so the original text cannot be replaced." : "This result belongs to another note. Open it again to replace the text."}
                </p>
              )}
              {applyError && <p className="writing-panel-error" role="alert">{applyError}</p>}
              <div className="writing-panel-actions">
                {matches && (atCaret || action.mode === "replace") && (
                  <Button size="sm" variant="primary" onClick={() => apply(() => replaceTarget(editor, session.target, session.result))}>
                    {atCaret ? "Insert" : "Replace"}
                  </Button>
                )}
                {sameNote && !atCaret && (
                  <Button size="sm" variant={action.mode === "insert" || !matches ? "primary" : "secondary"}
                    onClick={() => apply(() => insertBelow(editor, session.result, matches ? session.target.to : undefined))}>
                    Insert below
                  </Button>
                )}
                <Button size="sm" iconLeft={<Copy size={14} />} onClick={() => void copy()}>Copy</Button>
                <Button size="sm" onClick={() => void retry()}>Try again</Button>
                <Button size="sm" variant="ghost" onClick={discard}>Discard</Button>
              </div>
            </>
          )}
        </section>
      )}
    </>
  );
}
