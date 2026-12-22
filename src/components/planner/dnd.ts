/** Dragging a planner task onto a time or a day. */
import type { DragEvent } from "react";

const TYPE = "application/x-aether-planner-task";

export function startTaskDrag(e: DragEvent, key: string, title: string): void {
  e.dataTransfer.setData(TYPE, key);
  // Dropped into a text field, the title is what makes sense.
  e.dataTransfer.setData("text/plain", title);
  e.dataTransfer.effectAllowed = "copyMove";
}

export const isTaskDrag = (e: DragEvent): boolean => Array.from(e.dataTransfer.types).includes(TYPE);

export const draggedTask = (e: DragEvent): string | null => e.dataTransfer.getData(TYPE) || null;
