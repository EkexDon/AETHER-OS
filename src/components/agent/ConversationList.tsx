import { useState } from "react";
import { X } from "lucide-react";
import { confirmAction, cx, toast } from "../../ui";
import { deleteConversation } from "../../lib/ipc";
import { conversationTitle } from "../../lib/intel/summary";
import { useIntelStore } from "../../lib/intelStore";
import { useAetherStore } from "../../lib/store";

/** Earlier conversations, to go on with or to delete. */
export function ConversationList({ onOpen }: { onOpen: () => void }) {
  const conversations = useAetherStore((s) => s.conversations);
  const setConversations = useAetherStore((s) => s.setConversations);
  const busy = useAetherStore((s) => s.busy);
  const current = useIntelStore((s) => s.session.conversationId);
  const [search, setSearch] = useState("");
  const wanted = search.trim().toLowerCase();
  const shown = conversations.filter((c) => conversationTitle(c.summary).toLowerCase().includes(wanted));

  const open = (id: string) => {
    const conversation = conversations.find((c) => c.id === id);
    if (!conversation || busy) return;
    useIntelStore.getState().loadConversation(conversation);
    onOpen();
  };
  const remove = async (id: string, title: string) => {
    if (!(await confirmAction({ title: `Delete “${title}”?`, description: "This conversation cannot be brought back.", action: "Delete", danger: true }))) return;
    try {
      await deleteConversation(id);
      setConversations(conversations.filter((c) => c.id !== id));
      if (current === id) useIntelStore.getState().setConversationId(null);
    } catch (e) {
      toast.error("Could not delete the conversation", { description: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div className="agent-history">
      {conversations.length > 6 && (
        <input
          type="text"
          className="settings-input agent-history-filter"
          placeholder="Find a conversation…"
          aria-label="Find a conversation"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          autoFocus
        />
      )}
      {shown.length === 0 && <div className="agent-history-empty">{conversations.length === 0 ? "No past conversations" : "No conversation matches"}</div>}
      {shown.map((c) => {
        const title = conversationTitle(c.summary);
        return (
          <div key={c.id} className={cx("agent-history-item", c.id === current && "is-active")}>
            <button type="button" className="agent-history-open" onClick={() => open(c.id)}>
              <span className="agent-history-summary">{title}</span>
              <span className="agent-history-time">{new Date(c.timestamp * 1000).toLocaleDateString()}</span>
            </button>
            <button type="button" className="agent-history-delete" aria-label="Delete conversation" onClick={() => void remove(c.id, title)}>
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
