import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, FileText, Pause, Play, SearchX } from "lucide-react";
import { browseStudyCards, suspendStudyCard } from "../../lib/ipc";
import { useAetherStore } from "../../lib/store";
import { plainLine } from "../../lib/study/format";
import { useStudyStore } from "../../lib/studyStore";
import type { StudyCard } from "../../types/study";
import { Badge, Button, EmptyState, IconButton, ListRow, SearchField, Spinner, ViewHeader, useToast } from "../../ui";
import { openCardNote } from "./openCard";

/** Searchable list of the cards of one deck (or all of them). */
export function Browse() {
  const deck = useStudyStore((s) => s.browseDeck);
  const vaultPath = useAetherStore((s) => s.vaultPath);
  const [cards, setCards] = useState<StudyCard[] | null>(null);
  const [query, setQuery] = useState("");
  const toast = useToast();

  const load = useCallback(() => {
    browseStudyCards(deck).then(setCards, (e: unknown) => {
      setCards([]);
      toast.error("Could not load cards", { description: e instanceof Error ? e.message : String(e) });
    });
  }, [deck, toast]);
  useEffect(load, [load, vaultPath]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (cards ?? []).filter((c) => !needle || `${c.front} ${c.back} ${c.note_name}`.toLowerCase().includes(needle));
  }, [cards, query]);

  const toggle = async (card: StudyCard) => {
    try {
      await suspendStudyCard(card.id, !card.suspended);
      load();
    } catch (e) {
      toast.error("Could not change the card", { description: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div className="view is-column study-view">
      <ViewHeader
        title={deck ?? "All cards"}
        subtitle={cards ? `${shown.length} of ${cards.length} cards` : "Loading"}
        actions={
          <>
            <SearchField value={query} onChange={setQuery} placeholder="Search cards" aria-label="Search cards" />
            <Button iconLeft={<ArrowLeft size={14} />} onClick={useStudyStore.getState().showOverview}>
              Overview
            </Button>
          </>
        }
      />
      <div className="view-body">
        {cards === null ? (
          <Spinner label="Loading cards" />
        ) : shown.length === 0 ? (
          <EmptyState icon={SearchX} title="No cards found" description={query ? "Try another search." : "This deck is empty."} />
        ) : (
          <div className="view-body-inner">
            {shown.map((card) => (
              <ListRow
                key={card.id}
                title={plainLine(card.front)}
                description={`${plainLine(card.back)} — ${card.note_name}`}
                meta={
                  card.suspended ? (
                    <Badge variant="warning">suspended</Badge>
                  ) : (
                    <Badge>{card.phase === "review" && card.due_day ? `due ${card.due_day}` : card.phase}</Badge>
                  )
                }
                actions={
                  <>
                    <IconButton
                      size="sm"
                      label={card.suspended ? "Unsuspend card" : "Suspend card"}
                      icon={card.suspended ? <Play size={14} /> : <Pause size={14} />}
                      onClick={() => void toggle(card)}
                    />
                    <IconButton size="sm" label="Open note" icon={<FileText size={14} />} onClick={() => openCardNote(card)} />
                  </>
                }
                onClick={() => openCardNote(card)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
