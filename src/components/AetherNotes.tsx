import { useEffect, useMemo, useState } from "react";
import { FilePlus2, Trash2, Sparkles, MessageSquareQuote, MessageSquare } from "lucide-react";
import { useAetherStore } from "../lib/store";
import {
  createAetherNote,
  createNote,
  deleteAetherNote,
  getAetherNotes,
  getRecentConversations,
  getVaultNotes,
} from "../lib/ipc";
import { OPEN_CONVERSATION_LOOKUP, openConversation } from "../lib/agentChatBus";
import type { AetherNote, Conversation } from "../types";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { Badge, Button, EmptyState, IconButton, ListRow, SearchField, ViewHeader, toast } from "../ui";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const noteName = (path: string) => path.split("/").pop()?.replace(/\.md$/, "") ?? path;

/** A file name the notes folder accepts, taken from the answer's title. */
export function answerFileName(title: string): string {
  const clean = title.replace(/[\\/:*?"<>|#^[\]]+/g, " ").replace(/\s+/g, " ").trim();
  return clean.replace(/^\.+/, "").slice(0, 80).trim() || "Saved answer";
}

export function AetherNotes() {
  const { aetherNotes, setAetherNotes } = useAetherStore();
  const [picked, setPicked] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [chats, setChats] = useState<Conversation[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void getAetherNotes()
      .then(setAetherNotes)
      .catch((e) => toast.error("Could not load saved answers", { description: message(e) }));
    void getRecentConversations(OPEN_CONVERSATION_LOOKUP)
      .then(setChats)
      .catch(() => {});
  }, [setAetherNotes]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return aetherNotes;
    return aetherNotes.filter((n) => `${n.title}\n${n.source_query}\n${n.content}`.toLowerCase().includes(q));
  }, [aetherNotes, query]);

  // Something is always open: the picked answer, else the newest match.
  const note = shown.find((n) => n.id === picked) ?? shown[0];
  const chat = note?.source_query
    ? chats.find((c) => c.messages.some((m) => m.role === "user" && m.content === note.source_query))
    : undefined;

  const refresh = async () => setAetherNotes(await getAetherNotes());

  const remove = async (gone: AetherNote) => {
    try {
      await deleteAetherNote(gone.id);
      await refresh();
      toast.success("Answer deleted", {
        duration: 8000,
        action: {
          label: "Undo",
          onClick: () =>
            void createAetherNote(gone.title, gone.content, gone.source_query, gone.related_notes)
              .then((restored) => {
                setPicked(restored.id);
                return refresh();
              })
              .catch((e) => toast.error("Could not bring it back", { description: message(e) })),
        },
      });
    } catch (e) {
      toast.error("Could not delete the answer", { description: message(e) });
    }
  };

  const openNote = (path: string) => {
    const app = useAetherStore.getState();
    app.selectNote(path);
    app.setView("editor");
  };

  const makeNote = async (from: AetherNote) => {
    setSaving(true);
    try {
      const name = answerFileName(from.title);
      const body = `# ${from.title}\n\n${from.content}\n`;
      // The backend never overwrites, so a taken name gets a number.
      let path: string | null = null;
      for (let i = 1; path === null; i++) {
        try {
          path = await createNote(i === 1 ? `${name}.md` : `${name} ${i}.md`, body);
        } catch (e) {
          if (i >= 20 || !/exists/i.test(message(e))) throw e;
        }
      }
      useAetherStore.getState().setVaultNotes(await getVaultNotes());
      openNote(path);
    } catch (e) {
      toast.error("Could not create the note", { description: message(e) });
    } finally {
      setSaving(false);
    }
  };

  const openChat = (id: string) =>
    void openConversation(id).catch((e) => toast.error("Could not open the chat", { description: message(e) }));

  return (
    <div className="view aether-notes-view">
      <ViewHeader
        title="Saved answers"
        subtitle={`${aetherNotes.length} answer${aetherNotes.length === 1 ? "" : "s"} kept from the agent`}
      />
      <div className="view-body aether-notes">
        {aetherNotes.length === 0 ? (
          <EmptyState
            icon={Sparkles}
            title="Nothing saved yet"
            description="When the agent gives an answer worth keeping, press its save button. It stays here, ready to become a note."
            action={
              <Button variant="primary" onClick={() => useAetherStore.getState().setChatOpen(true)}>
                Ask the agent
              </Button>
            }
          />
        ) : (
          <>
            <div className="saved-side">
              <SearchField size="sm" value={query} onChange={setQuery} placeholder="Search answers" aria-label="Search answers" />
              <div className="notes-list" role="list" aria-label="Saved answers">
                {shown.length === 0 ? (
                  <p className="saved-none">No answer matches “{query.trim()}”.</p>
                ) : (
                  shown.map((n) => (
                    <ListRow
                      key={n.id}
                      role="listitem"
                      className="note-item"
                      title={n.title}
                      description={new Date(n.created_at).toLocaleDateString(undefined, {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                      selected={note?.id === n.id}
                      onClick={() => setPicked(n.id)}
                    />
                  ))
                )}
              </div>
            </div>

            {note && (
              <section className="note-detail" aria-label="Answer">
                <header className="note-detail-header">
                  <h2 className="note-detail-title">{note.title}</h2>
                  <IconButton label="Delete answer" variant="danger" icon={<Trash2 size={16} />} onClick={() => void remove(note)} />
                </header>
                {note.source_query && (
                  <div className="note-source">
                    <MessageSquareQuote size={14} />
                    <span>{note.source_query}</span>
                  </div>
                )}
                <div className="saved-actions">
                  <Button size="sm" iconLeft={<FilePlus2 size={14} />} loading={saving} onClick={() => void makeNote(note)}>
                    Make a note
                  </Button>
                  {chat && (
                    <Button size="sm" variant="ghost" iconLeft={<MessageSquare size={14} />} onClick={() => openChat(chat.id)}>
                      Open chat
                    </Button>
                  )}
                </div>
                {note.related_notes.length > 0 && (
                  <div className="note-related">
                    {note.related_notes.map((p) => (
                      <button key={p} type="button" className="saved-related" title={p} onClick={() => openNote(p)}>
                        <Badge className="related-chip">{noteName(p)}</Badge>
                      </button>
                    ))}
                  </div>
                )}
                <div className="note-content">
                  <MarkdownRenderer content={note.content} />
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
