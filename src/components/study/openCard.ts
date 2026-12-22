import type { StudyCard } from "../../types/study";
import { useAetherStore } from "../../lib/store";
import { useVaultTasksStore } from "../../lib/vaultTasksStore";

/** Open a card's note in the editor, scrolled to the card. */
export function openCardNote(card: StudyCard): void {
  useVaultTasksStore.setState({ pendingLine: { notePath: card.note_path, line: card.line } });
  const store = useAetherStore.getState();
  store.selectNote(card.note_path);
  store.setView("editor");
}
