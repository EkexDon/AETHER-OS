import { useEffect, useRef, useState } from "react";
import { PencilLine } from "lucide-react";
import type { FileEntry } from "../../types";
import { mediaUrl, playableUrl, readTextFile, writeTextFile } from "../../lib/ipc";
import { Button, EmptyState, Spinner, toast } from "../../ui";
import { MarkdownRenderer } from "../MarkdownRenderer";
import { FileIcon } from "./FileIcon";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What a file looks like: a picture, a film, a page. Used large and beside the work. */
export function Preview({ entry }: { entry: FileEntry }) {
  const [content, setContent] = useState<{ url?: string; text?: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isText = entry.kind === "text";
  const plays = entry.kind === "video" || entry.kind === "audio";
  const media = plays || entry.kind === "image" || entry.kind === "pdf";
  useEffect(() => {
    if (!isText && !media) return;
    let alive = true;
    let release: (() => void) | undefined;
    const load = async () => {
      if (isText) return { text: await readTextFile(entry.path) };
      if (!plays) return { url: await mediaUrl(entry.path) };
      const ready = await playableUrl(entry.path, entry.size);
      if (!alive) ready.release();
      else release = ready.release;
      return { url: ready.url };
    };
    load()
      .then((c) => alive && setContent(c))
      .catch((e) => alive && setError(errorText(e)));
    return () => {
      alive = false;
      release?.();
    };
  }, [entry.path, entry.size, isText, media, plays]);

  if (error || (!isText && !media) || content?.text === null) {
    return (
      <div className="quick-look-body">
        <FileIcon kind={entry.kind} name={entry.name} size={96} />
        <EmptyState size="sm" title={error ?? "No preview for this kind of file"} />
      </div>
    );
  }
  if (!content) {
    return (
      <div className="quick-look-body">
        <Spinner size={24} label="Loading" />
      </div>
    );
  }
  if (typeof content.text === "string") {
    return <TextPage entry={entry} text={content.text} onSaved={(text) => setContent({ text })} />;
  }
  const failed = () => setError("This file cannot be shown here. Open it with its app.");
  return (
    <div className="quick-look-body">
      {entry.kind === "image" && <img src={content.url} alt={entry.name} onError={failed} />}
      {entry.kind === "video" && <video src={content.url} controls autoPlay onError={failed} />}
      {entry.kind === "audio" && (
        <div className="quick-look-audio">
          <FileIcon kind="audio" name={entry.name} size={128} />
          <audio src={content.url} controls autoPlay onError={failed} />
        </div>
      )}
      {entry.kind === "pdf" && <iframe src={content.url} title={entry.name} />}
    </div>
  );
}

/** A text to read, and to change after a click on Edit. An empty one starts open. */
function TextPage({ entry, text, onSaved }: { entry: FileEntry; text: string; onSaved: (text: string) => void }) {
  const [draft, setDraft] = useState<string | null>(text === "" ? "" : null);
  const [saving, setSaving] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const editing = draft !== null;
  useEffect(() => {
    if (editing) field.current?.focus();
  }, [editing]);

  const save = async () => {
    if (draft === null || saving) return;
    setSaving(true);
    try {
      if (draft !== text) await writeTextFile(entry.path, text, draft);
      onSaved(draft);
      setDraft(null);
    } catch (e) {
      toast.error(`Could not save “${entry.name}”`, { description: errorText(e) });
    } finally {
      setSaving(false);
    }
  };

  if (draft !== null) {
    return (
      <div className="quick-look-body">
        <textarea
          ref={field}
          className="quick-look-page quick-look-edit"
          aria-label={`Text of ${entry.name}`}
          value={draft}
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
              e.preventDefault();
              e.stopPropagation();
              void save();
            }
          }}
        />
        <div className="quick-look-actions">
          <Button size="sm" onClick={() => setDraft(null)}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" loading={saving} disabled={draft === text} onClick={() => void save()}>
            Save
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="quick-look-body">
      {/\.(md|markdown)$/i.test(entry.name) ? (
        <div className="quick-look-page" tabIndex={0}>
          <MarkdownRenderer content={text} allowMedia={false} />
        </div>
      ) : (
        <pre className="quick-look-page" tabIndex={0}>
          {text || "This file is empty."}
        </pre>
      )}
      <div className="quick-look-actions">
        <Button size="sm" iconLeft={<PencilLine size={14} />} onClick={() => setDraft(text)}>
          Edit
        </Button>
      </div>
    </div>
  );
}
