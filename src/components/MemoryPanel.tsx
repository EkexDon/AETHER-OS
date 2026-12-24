import { useEffect, useState } from "react";
import { Brain, Pencil, Plus, Trash2, Tag } from "lucide-react";
import { useAetherStore } from "../lib/store";
import { deleteMemoryFact, getMemoryFacts, saveMemoryFact, updateMemoryFact } from "../lib/ipc";
import { INSTRUCTION } from "../lib/intel/run/person";
import type { MemoryFact } from "../types";
import { Button, EmptyState, IconButton, Input, ListRow, SearchField, ViewHeader, toast } from "../ui";

const shortDay = (day: string | number) => new Date(day).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function MemoryPanel() {
  const { memoryFacts, setMemoryFacts } = useAetherStore();
  const [newFact, setNewFact] = useState("");
  const [newCategory, setNewCategory] = useState("");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<{ id: string; draft: string } | null>(null);

  useEffect(() => {
    void getMemoryFacts()
      .then(setMemoryFacts)
      .catch((e) => toast.error("Could not load memory", { description: message(e) }));
  }, [setMemoryFacts]);

  const known = (text: string) => memoryFacts.some((f) => f.fact === text);

  const handleAdd = async () => {
    const text = newFact.trim();
    if (!text) return;
    if (known(text)) {
      toast.info("Already remembered");
      return;
    }
    try {
      setMemoryFacts(await saveMemoryFact(text, newCategory.trim() || "general"));
      setNewFact("");
    } catch (e) {
      toast.error("Could not remember that", { description: message(e) });
    }
  };

  const handleDelete = async (gone: MemoryFact) => {
    try {
      await deleteMemoryFact(gone.id);
      setMemoryFacts(await getMemoryFacts());
      toast.success("Forgotten", {
        duration: 8000,
        action: {
          label: "Undo",
          onClick: () =>
            void saveMemoryFact(gone.fact, gone.category, gone.until ?? null)
              .then(setMemoryFacts)
              .catch((e) => toast.error("Could not bring it back", { description: message(e) })),
        },
      });
    } catch (e) {
      toast.error("Could not forget that", { description: message(e) });
    }
  };

  const commitEdit = async (old: MemoryFact) => {
    const next = editing?.draft.trim();
    setEditing(null);
    if (!next || next === old.fact) return;
    try {
      await updateMemoryFact(old.id, next);
      setMemoryFacts(await getMemoryFacts());
    } catch (e) {
      toast.error("Could not change that", { description: message(e) });
    }
  };

  const q = query.trim().toLowerCase();
  const shown = q ? memoryFacts.filter((f) => `${f.fact} ${f.category}`.toLowerCase().includes(q)) : memoryFacts;
  const byCategory = shown.reduce<Record<string, MemoryFact[]>>((acc, f) => {
    (acc[f.category] ??= []).push(f);
    return acc;
  }, {});
  const categories = [...new Set(memoryFacts.map((f) => f.category))];

  return (
    <div className="view is-column memory-panel">
      <ViewHeader title="Memory" subtitle="What the agent keeps in mind about you, in every chat" />
      <div className="view-body">
        <form
          className="memory-add"
          onSubmit={(e) => {
            e.preventDefault();
            void handleAdd();
          }}
        >
          <Input
            className="memory-input"
            placeholder="e.g. I write my thesis in German"
            value={newFact}
            onChange={(e) => setNewFact(e.target.value)}
            aria-label="New fact"
          />
          <Input
            className="memory-category-input"
            iconLeft={<Tag size={14} />}
            placeholder="general"
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value)}
            aria-label="Category (optional)"
            list="memory-categories"
          />
          <datalist id="memory-categories">
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <Button type="submit" variant="primary" iconLeft={<Plus size={14} />} disabled={!newFact.trim()}>
            Remember
          </Button>
        </form>

        {memoryFacts.length > 5 && (
          <SearchField size="sm" value={query} onChange={setQuery} placeholder="Search memory" aria-label="Search memory" />
        )}

        {memoryFacts.length === 0 ? (
          <EmptyState
            icon={Brain}
            title="Nothing remembered yet"
            description="Add things the agent should always know: your courses, your projects, how you like answers."
          />
        ) : shown.length === 0 ? (
          <p className="saved-none">Nothing matches “{query.trim()}”.</p>
        ) : (
          <div className="memory-list">
            {Object.entries(byCategory).sort(([a], [b]) => Number(b === INSTRUCTION) - Number(a === INSTRUCTION)).map(([category, facts]) => (
              <section key={category} className="memory-category">
                <h3 className="ui-section-label memory-category-header">
                  <Tag size={14} />
                  <span>{category === INSTRUCTION ? "Standing instructions" : category}</span>
                  <span className="memory-category-count">{facts.length}</span>
                </h3>
                <div className="memory-card">
                  {facts.map((f) =>
                    editing?.id === f.id ? (
                      <Input
                        key={f.id}
                        className="memory-edit"
                        aria-label="Edit fact"
                        autoFocus
                        value={editing.draft}
                        onChange={(e) => setEditing({ id: f.id, draft: e.target.value })}
                        onBlur={() => void commitEdit(f)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void commitEdit(f);
                          if (e.key === "Escape") setEditing(null);
                        }}
                      />
                    ) : (
                      <ListRow
                        key={f.id}
                        className="memory-fact"
                        title={<span className="memory-fact-text">{f.fact}</span>}
                        meta={f.until ? `until ${shortDay(f.until)}` : shortDay(f.created_at * 1000)}
                        onDoubleClick={() => setEditing({ id: f.id, draft: f.fact })}
                        actions={
                          <>
                            <IconButton
                              label="Edit"
                              size="sm"
                              icon={<Pencil size={14} />}
                              onClick={() => setEditing({ id: f.id, draft: f.fact })}
                            />
                            <IconButton
                              label="Forget this"
                              size="sm"
                              variant="danger"
                              icon={<Trash2 size={14} />}
                              onClick={() => void handleDelete(f)}
                            />
                          </>
                        }
                      />
                    )
                  )}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
