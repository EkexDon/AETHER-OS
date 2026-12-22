import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { useEditor, EditorContent, type Editor } from "@tiptap/react";
import {
  Link as LinkIcon, FileText, X, Edit3, FilePlus, Link2,
} from "lucide-react";
import { relativeFolder, relativeTime } from "../lib/home/format";
import { recentNotes } from "../lib/home/recent";
import { useAetherStore } from "../lib/store";
import { useVaultTasksStore } from "../lib/vaultTasksStore";
import { Button, EmptyState, Input, Modal, toast } from "../ui";
import { writeNote, getBacklinks, getVaultNotes, getNoteContent } from "../lib/ipc";
import { createAutosaveScheduler } from "../lib/autosave";
import { subscribeNoteReload } from "../lib/noteEditorBus";
import { noteEditorExtensions } from "../lib/editor/extensions";
import { frontmatterLineCount, joinFrontmatter, splitFrontmatter } from "../lib/editor/frontmatter";
import { lineToBlock, locateBlock } from "../lib/editor/lineToBlock";
import { bodyToSave, EMPTY_BASE, loadBody } from "../lib/editor/noteBody";
import type { SourceBase } from "../lib/editor/sourceMerge";
import { createWikilinkMenuRenderer } from "./editor/WikilinkMenu";
import { createBlockMenuRenderer } from "./editor/BlockMenu";
import { attachable, insertFiles } from "../lib/editor/attachments";
import { EditorToolbar } from "./editor/EditorToolbar";
import { OutlineButton } from "./editor/OutlineButton";
import { BacklinksPanel } from "./BacklinksPanel";
import { NoteProperties } from "./NoteProperties";
import { findUnlinkedMentions, linkMentions } from "../lib/mentions";
import type { Backlink, VaultNote } from "../types";
import { useShellStore } from "../shell/shellStore";
import { setActiveNoteEditor, takePendingCursor } from "../lib/writing/editorBridge";
import { placeCaretInBody } from "../lib/writing/editorOps";
import { useWritingStore } from "../lib/writing/store";
import { WritingTools } from "./writing/WritingTools";

/**
 * Scroll the canvas to the block showing 0-based `line` of the note file and
 * flash it; lines inside the front matter scroll to the Properties panel.
 */
function revealLine(editor: Editor, frontmatter: string | null, body: string, line: number): void {
  const bodyLine = line - frontmatterLineCount(frontmatter);
  const reduced = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const behavior: ScrollBehavior = reduced ? "auto" : "smooth";
  if (bodyLine < 0) {
    editor.view.dom.closest(".editor-body")?.querySelector(".note-properties")?.scrollIntoView({ block: "center", behavior });
    return;
  }
  const target = lineToBlock(body, bodyLine);
  const located = target ? locateBlock(editor.state.doc, target) : null;
  if (!located) return;
  // Caret at the start of the block's first text.
  let textPos = located.pos + 1;
  if (!located.node.isTextblock) {
    located.node.descendants((child, offset) => {
      if (textPos !== located.pos + 1) return false;
      if (child.isTextblock) {
        textPos = located.pos + 1 + offset + 1;
        return false;
      }
      return true;
    });
  }
  editor.chain().setTextSelection(textPos).focus(undefined, { scrollIntoView: false }).flashBlock(located.pos).run();
  const dom = editor.view.nodeDOM(located.pos);
  if (dom instanceof HTMLElement) dom.scrollIntoView({ block: "center", behavior });
}

interface UnlinkedHit { note: VaultNote; count: number; snippet: string }

export function NoteEditor() {
  const {
    selectedNotePath,
    selectNote,
    closeNoteTab,
    openNoteTabs,
    setNoteContent,
    vaultNotes,
    setVaultNotes,
    noteDirty,
    setNoteDirty,
  } = useAetherStore();

  const [saving, setSaving] = useState(false);
  const [loadingContent, setLoadingContent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [backlinks, setBacklinks] = useState<Backlink[]>([]);
  // Backlinks and unlinked mentions, below the text.
  const [showLinks, setShowLinks] = useState(false);
  const [unlinkedMentions, setUnlinkedMentions] = useState<UnlinkedHit[]>([]);
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [linkUrl, setLinkUrl] = useState("https://");
  // Front matter lives outside the canvas: the raw block exactly as read,
  // re-attached in front of the body on every save.
  const [frontmatter, setFrontmatterState] = useState<string | null>(null);
  const frontmatterRef = useRef<string | null>(null);
  // The latest body Markdown (the file's own bytes until the canvas changes).
  const bodyRef = useRef("");
  // The body as read plus its serialization: saves keep the original bytes
  // of every region the user did not edit (lib/editor/sourceMerge.ts).
  const baseRef = useRef<SourceBase>(EMPTY_BASE);
  const [addPropertyRequest, setAddPropertyRequest] = useState(0);
  // The note whose content is in the canvas (drives the pending-line scroll).
  const [loadedPath, setLoadedPath] = useState<string | null>(null);
  const pendingLine = useVaultTasksStore((s) => s.pendingLine);

  const loadSeqRef = useRef(0);
  const currentTabRef = useRef<string | null>(selectedNotePath);
  currentTabRef.current = selectedNotePath;
  // The note whose text is in the canvas (and in frontmatterRef/bodyRef/baseRef).
  // It trails the selection until the new note has loaded, so keystrokes typed
  // in that window are saved into the note they were typed in, never into the
  // note being opened.
  const canvasPathRef = useRef<string | null>(null);
  // Bumped by requestNoteReload() when a feature (history restore, sync, an
  // agent action) rewrote the open note on disk and the canvas must re-read it.
  const [reloadToken, setReloadToken] = useState(0);

  const vaultPath = useAetherStore((state) => state.vaultPath);
  const noteFolder = selectedNotePath ? relativeFolder(selectedNotePath, vaultPath).replace(/\//g, " › ") : "";
  const activeNoteName = useMemo(() => {
    if (!selectedNotePath) return "";
    return selectedNotePath.split("/").pop()?.replace(/\.md$/i, "") ?? "";
  }, [selectedNotePath]);

  // Writes `contentToSave` to `targetPath`. The path is passed explicitly —
  // never read from the current selection — so a save scheduled for note A
  // can never land in note B after the user switched tabs.
  const saveCurrentNote = useCallback(async (contentToSave: string, targetPath: string) => {
    setSaving(true);
    setError(null);
    try {
      await writeNote(targetPath, contentToSave);
      if (currentTabRef.current === targetPath) setNoteDirty(false);
      const notes = await getVaultNotes();
      setVaultNotes(notes);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }, [setNoteDirty, setVaultNotes]);

  // One scheduler for the editor's lifetime; it binds path + content at
  // scheduling time and is flushed before the selection changes.
  const saveRef = useRef(saveCurrentNote);
  saveRef.current = saveCurrentNote;
  const autosave = useMemo(
    () => createAutosaveScheduler({ delayMs: 1200, save: (path, content) => saveRef.current(content, path) }),
    []
  );
  // The scheduler keeps one pending save: write one for another note first instead of dropping it.
  const scheduleSave = useCallback(
    (target: string, md: string) => {
      void autosave.flushIfNot(target);
      autosave.schedule(target, md);
    },
    [autosave]
  );
  const scheduleSaveRef = useRef(scheduleSave);
  scheduleSaveRef.current = scheduleSave;

  // Initialize TipTap WYSIWYG Editor (stable extension instances, so
  // re-renders never reconfigure it).
  const extensions = useMemo(() => noteEditorExtensions({ wikilinkMenu: createWikilinkMenuRenderer(), blockMenu: createBlockMenuRenderer() }), []);
  const editorRef = useRef<Editor | null>(null);
  /** Put files into the open note; `false` when there is nothing it can show. */
  const takeFiles = (files: FileList | null | undefined, pos?: number): boolean => {
    const usable = attachable(files);
    if (usable.length === 0 || !editorRef.current) return false;
    insertFiles(editorRef.current, usable, pos).catch((e: unknown) => {
      toast.error("Could not put the file into the note", { description: e instanceof Error ? e.message : String(e) });
    });
    return true;
  };
  const editor = useEditor({
    extensions,
    content: "",
    onUpdate: ({ editor: currentEditor }) => {
      // No note in the canvas (e.g. it was just cleared): nothing to save.
      const target = canvasPathRef.current;
      if (!target) return;
      // Only the edited lines change; everything else keeps the file's bytes.
      bodyRef.current = bodyToSave(currentEditor, baseRef.current);
      const md = joinFrontmatter(frontmatterRef.current, bodyRef.current);
      if (target === currentTabRef.current) {
        setNoteDirty(true);
        setNoteContent(md);
      }
      scheduleSaveRef.current(target, md);
    },
    editorProps: {
      attributes: {
        spellcheck: "false",
        class: "nopes-prosemirror-canvas",
      },
      // Screenshots and files go next to the notes and show up in place.
      // Text copied together with a picture (from a web page) wins.
      handlePaste: (_view, event) => {
        const data = event.clipboardData;
        if (!data || data.getData("text/html") || data.getData("text/plain")) return false;
        return takeFiles(data.files);
      },
      handleDrop: (view, event) => {
        const drop = event as DragEvent;
        return takeFiles(drop.dataTransfer?.files, view.posAtCoords({ left: drop.clientX, top: drop.clientY })?.pos);
      },
    },
  });

  editorRef.current = editor;

  // Re-read the open note when another feature changed it on disk.
  useEffect(
    () =>
      subscribeNoteReload((path) => {
        if (path === currentTabRef.current) setReloadToken((t) => t + 1);
      }),
    []
  );

  // Unmounting (view switch) must not lose the last keystrokes.
  useEffect(
    () => () => {
      void autosave.flush();
    },
    [autosave]
  );

  // Load note content when selectedNotePath changes (or a reload is requested)
  useEffect(() => {
    // Flush the previous note's pending autosave first so its last edits
    // land in the previous note, not in the one being opened.
    void autosave.flushIfNot(selectedNotePath);

    if (!selectedNotePath) {
      setNoteContent(null);
      setNoteDirty(false);
      setBacklinks([]);
      setUnlinkedMentions([]);
      frontmatterRef.current = null;
      bodyRef.current = "";
      baseRef.current = EMPTY_BASE;
      canvasPathRef.current = null;
      setFrontmatterState(null);
      setLoadedPath(null);
      if (editor && !editor.isDestroyed) {
        editor.commands.setContent("", { emitUpdate: false });
      }
      return;
    }

    const currentSeq = ++loadSeqRef.current;
    setLoadingContent(true);
    setError(null);
    setNoteDirty(false);
    setLoadedPath(null);

    void getNoteContent(selectedNotePath)
      .then((rawContent) => {
        if (loadSeqRef.current !== currentSeq) return;

        setNoteContent(rawContent);
        setLoadingContent(false);

        const { frontmatter: block, body } = splitFrontmatter(rawContent || "");
        frontmatterRef.current = block;
        bodyRef.current = body;
        setFrontmatterState(block);

        if (editor && !editor.isDestroyed) {
          // Nothing the canvas does while its content is replaced is an edit of either note.
          canvasPathRef.current = null;
          baseRef.current = loadBody(editor, body);
        } else {
          baseRef.current = { source: body, canonical: body };
        }
        canvasPathRef.current = selectedNotePath;
        setLoadedPath(selectedNotePath);

        // A note just created from a template asks for the caret at {{cursor}}.
        const cursor = takePendingCursor(selectedNotePath);
        if (cursor !== null && editor && !editor.isDestroyed) {
          const offset = cursor - ((rawContent || "").length - body.length);
          requestAnimationFrame(() => {
            if (!editor.isDestroyed && canvasPathRef.current === selectedNotePath) placeCaretInBody(editor, body, offset);
          });
        }

        const noteName = selectedNotePath.split("/").pop()?.replace(/\.md$/i, "") ?? "";
        void getBacklinks(noteName)
          .then((bls) => {
            if (loadSeqRef.current === currentSeq) setBacklinks(bls);
          })
          .catch(() => {
            if (loadSeqRef.current === currentSeq) setBacklinks([]);
          });
      })
      .catch((err) => {
        if (loadSeqRef.current !== currentSeq) return;
        setLoadingContent(false);
        setError(err instanceof Error ? err.message : String(err));
      });
  }, [selectedNotePath, reloadToken, editor, autosave, setNoteContent, setNoteDirty]);

  // A task opened from Note Tasks (or Home) asked for a line: once that note
  // is in the canvas, scroll to its block and flash it.
  useEffect(() => {
    if (!editor || editor.isDestroyed || !loadedPath || pendingLine?.notePath !== loadedPath) return;
    const line = useVaultTasksStore.getState().consumePendingLine(loadedPath);
    if (line === null) return;
    // Consuming re-renders this component, so the frame is not tied to the
    // effect's lifetime; it only checks that the note is still the open one.
    requestAnimationFrame(() => {
      if (!editor.isDestroyed && currentTabRef.current === loadedPath) {
        revealLine(editor, frontmatterRef.current, bodyRef.current, line);
      }
    });
  }, [editor, loadedPath, pendingLine]);

  // Properties panel edits: new front matter + the unchanged body bytes.
  const handleFrontmatterChange = useCallback(
    (next: string | null) => {
      const target = canvasPathRef.current;
      if (!target) return;
      frontmatterRef.current = next;
      setFrontmatterState(next);
      const md = joinFrontmatter(next, bodyRef.current);
      if (target === currentTabRef.current) {
        setNoteDirty(true);
        setNoteContent(md);
      }
      scheduleSave(target, md);
    },
    [scheduleSave, setNoteContent, setNoteDirty]
  );

  // Scan unlinked mentions
  useEffect(() => {
    if (!selectedNotePath || !activeNoteName) {
      setUnlinkedMentions([]);
      return;
    }
    let cancel = false;
    const compute = async () => {
      const hits: UnlinkedHit[] = [];
      for (const note of vaultNotes.slice(0, 500)) {
        if (cancel) return;
        if (note.path === selectedNotePath) continue;
        try {
          const text = await getNoteContent(note.path);
          const mentions = findUnlinkedMentions(text, activeNoteName);
          if (mentions.length > 0) {
            hits.push({ note, count: mentions.length, snippet: mentions[0].snippet });
          }
        } catch {
          // ignore unreadable
        }
      }
      if (!cancel) setUnlinkedMentions(hits);
    };
    const t = setTimeout(compute, 800);
    return () => { cancel = true; clearTimeout(t); };
  }, [selectedNotePath, activeNoteName, vaultNotes]);

  const handleLinkMention = useCallback(async (hit: UnlinkedHit) => {
    try {
      const text = await getNoteContent(hit.note.path);
      const { content: linkedContent, linked } = linkMentions(text, activeNoteName);
      if (linked === 0) return;
      await writeNote(hit.note.path, linkedContent);
      setUnlinkedMentions((prev) => prev.filter((h) => h.note.path !== hit.note.path));
      void getBacklinks(activeNoteName).then(setBacklinks).catch(() => {});
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [activeNoteName]);

  const handleManualSave = useCallback(() => {
    const target = canvasPathRef.current;
    if (!editor || !target) return;
    void autosave.flushIfNot(target);
    autosave.cancel();
    void saveCurrentNote(joinFrontmatter(frontmatterRef.current, bodyRef.current), target);
  }, [editor, autosave, saveCurrentNote]);

  const openNewNote = () => useShellStore.getState().setNewNoteOpen(true);

  // Commands, template dialogs and the AI tools act on the loaded note.
  useEffect(() => {
    if (!editor || !loadedPath) return;
    return setActiveNoteEditor({
      editor,
      path: loadedPath,
      markdown: () => joinFrontmatter(frontmatterRef.current, bodyRef.current),
      frontmatter: () => frontmatterRef.current,
      setFrontmatter: handleFrontmatterChange,
    });
  }, [editor, loadedPath, handleFrontmatterChange]);

  const first = editor?.state.doc.firstChild;
  const startsWithTitle =
    !!loadedPath && first?.type.name === "heading" && first.attrs.level === 1 && first.textContent.trim() === activeNoteName;

  if (!selectedNotePath) {
    const recent = recentNotes(vaultNotes, 6);
    return (
      <div className="editor-shell">
        <div className="note-editor-empty">
          <EmptyState
            icon={Edit3}
            title="Which note?"
            description={recent.length > 0 ? "These were changed last." : "Create your first one and start writing."}
            action={
              <Button variant="primary" iconLeft={<FilePlus size={14} />} onClick={openNewNote}>
                New note
              </Button>
            }
          />
          {recent.length > 0 && (
            <ul className="note-recent" aria-label="Recent notes">
              {recent.map((note) => (
                <li key={note.path}>
                  <button type="button" onClick={() => useAetherStore.getState().selectNote(note.path)}>
                    <FileText size={14} aria-hidden="true" />
                    <span>{note.name.replace(/\.md$/i, "")}</span>
                    <small>{relativeTime(note.mtime * 1000, Date.now())}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="editor-shell">
      {/* One open note needs no tabs. */}
      {openNoteTabs.length > 1 && (
      <div className="tab-bar">
        {openNoteTabs.map((tabPath) => {
          const tabName = tabPath.split("/").pop()?.replace(/\.md$/i, "") ?? tabPath;
          const isActive = selectedNotePath === tabPath;
          return (
            <div
              key={tabPath}
              className={`tab-item${isActive ? " is-active" : ""}`}
              onClick={() => selectNote(tabPath)}
            >
              <FileText size={14} />
              <span className="tab-title">{tabName}</span>
              <button
                className="tab-close"
                onClick={(e) => {
                  e.stopPropagation();
                  closeNoteTab(tabPath);
                }}
                title="Close tab"
              >
                <X size={14} />
              </button>
            </div>
          );
        })}
      </div>
      )}

      <div className="editor-topbar">
        <span className="editor-topbar-breadcrumb">{[noteFolder, activeNoteName].filter(Boolean).join(" › ")}</span>

        <div className="editor-topbar-right">
          <button
            type="button"
            className={`save-status ${saving || loadingContent ? "saving" : ""}`}
            onClick={handleManualSave}
            disabled={!noteDirty || saving}
            title="Notes save themselves; ⌘S saves right away"
          >
            {loadingContent ? "Loading…" : saving ? "Saving…" : noteDirty ? "Save" : "Saved"}
          </button>

          {editor && loadedPath && <OutlineButton editor={editor} />}

          <button
            type="button"
            className={`icon-btn sm ${showLinks ? "is-active" : ""}`}
            title="Links to this note"
            aria-label="Links to this note"
            aria-pressed={showLinks}
            onClick={() => setShowLinks((v) => !v)}
          >
            <Link2 size={14} />
            {backlinks.length > 0 && <span className="topbar-badge">{backlinks.length}</span>}
          </button>
        </div>
      </div>

      {editor && loadedPath && (
        <EditorToolbar
          editor={editor}
          notePath={loadedPath}
          onInsertLink={() => {
            setLinkUrl(editor.getAttributes("link").href || "https://");
            setShowLinkModal(true);
          }}
          onAddProperty={() => setAddPropertyRequest((n) => n + 1)}
        />
      )}

      {error && <div className="note-editor-error">{error}</div>}

      {/* ── Main Document Canvas (Unified Single Document View) ── */}
      <div
        className="editor-scroll"
        onClick={(e) => {
          if ((e.target as HTMLElement).classList.contains("editor-scroll") || (e.target as HTMLElement).classList.contains("editor-body")) {
            editor?.commands.focus("end");
          }
        }}
      >
        <div className="editor-body">
          {/* A note that opens with its own title does not get a second one. */}
          {!startsWithTitle && <div className="note-title">{activeNoteName}</div>}

          <NoteProperties frontmatter={frontmatter} onChange={handleFrontmatterChange} addRequest={addPropertyRequest} />

          <EditorContent editor={editor} />

          {/* Backlinks Panel (at bottom of document) */}
          {showLinks && (
            <div className="editor-bottom-panel">
              <BacklinksPanel
                backlinks={backlinks}
                noteName={activeNoteName}
                onSelect={(path: string) => selectNote(path)}
                onClose={() => setShowLinks(false)}
              />
            </div>
          )}

          {/* Unlinked Mentions Panel */}
          {showLinks && (
            <div className="editor-bottom-panel unlinked-panel">
              <div className="unlinked-header">
                <LinkIcon size={14} />
                <span className="unlinked-title">Unlinked mentions ({unlinkedMentions.length})</span>
              </div>
              {unlinkedMentions.length === 0 ? (
                <div className="unlinked-empty">
                  <p>No unlinked mentions found.</p>
                  <p className="unlinked-hint">Plain-text mentions of "{activeNoteName}" in other notes will appear here.</p>
                </div>
              ) : (
                <div className="unlinked-list">
                  {unlinkedMentions.map((hit, i) => (
                    <div key={`${hit.note.path}-${i}`} className="unlinked-item">
                      <div className="unlinked-item-header">
                        <FileText size={14} />
                        <span className="unlinked-item-name">{hit.note.name}</span>
                        <span className="unlinked-item-count">{hit.count} mention{hit.count > 1 ? "s" : ""}</span>
                      </div>
                      <div className="unlinked-item-snippet">{hit.snippet}</div>
                      <button
                        className="btn btn-primary btn-sm unlinked-link-btn"
                        onClick={() => void handleLinkMention(hit)}
                      >
                        Link to [[{activeNoteName}]]
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {editor && loadedPath && <WritingTools editor={editor} notePath={loadedPath} />}

      {/* ── Link Modal ─────────────────────────────────────────── */}
      <Modal
        open={showLinkModal}
        onClose={() => setShowLinkModal(false)}
        title="Insert link"
        icon={LinkIcon}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setShowLinkModal(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                if (editor) {
                  editor.chain().focus().setLink({ href: linkUrl }).run();
                }
                setShowLinkModal(false);
              }}
            >
              Insert
            </Button>
          </>
        }
      >
        <div className="ui-field">
          <label className="ui-field-label" htmlFor="note-link-url">URL</label>
          <Input
            id="note-link-url"
            autoFocus
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            placeholder="https://example.com"
            spellCheck={false}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                if (editor) {
                  editor.chain().focus().setLink({ href: linkUrl }).run();
                }
                setShowLinkModal(false);
              }
            }}
          />
        </div>
      </Modal>

    </div>
  );
}
