import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMockState, setMockLatency } from "../mock/backend";
import { useToastStore } from "../../ui/Toast";
import { createTask, createTaskProject, listTasks } from "../ipc";
import { deleteBoardTaskWithUndo } from "./boardTasks";

beforeEach(() => {
  vi.stubEnv("VITE_AETHER_MOCK", "1");
  setMockLatency(0);
  resetMockState();
  useToastStore.getState().clear();
});
afterEach(() => vi.unstubAllEnvs());

describe("deleteBoardTaskWithUndo", () => {
  it("deletes a card and brings it back", async () => {
    const project = await createTaskProject({ name: "Group", description: "", color: "#3b82f6" });
    const task = await createTask({
      projectId: project.id, title: "Slides", description: "", status: "in_progress", priority: "high",
      dueDate: "2027-03-01", labels: ["uni"],
    });
    await deleteBoardTaskWithUndo(task);
    expect(await listTasks(project.id)).toHaveLength(0);
    useToastStore.getState().toasts.at(-1)!.action!.onClick();
    await new Promise((r) => setTimeout(r, 400));
    expect(await listTasks(project.id)).toMatchObject([{ title: "Slides", status: "in_progress", due_date: "2027-03-01" }]);
  });
});
