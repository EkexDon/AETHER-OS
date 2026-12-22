/** Board tasks: deleting one can be taken back. */
import type { TaskItem } from "../../types";
import { toast } from "../../ui";
import { createTask, deleteTask } from "../ipc";
import { useAetherStore } from "../store";

export async function deleteBoardTaskWithUndo(task: TaskItem): Promise<void> {
  await deleteTask(task.id);
  useAetherStore.getState().removeTaskItem(task.id);
  toast.success("To-do deleted", {
    description: task.title,
    duration: 7000,
    action: {
      label: "Undo",
      onClick: () =>
        void createTask({
          projectId: task.project_id,
          title: task.title,
          description: task.description,
          status: task.status,
          priority: task.priority,
          dueDate: task.due_date,
          labels: task.labels,
        })
          .then((restored) => useAetherStore.getState().upsertTaskItem(restored))
          .catch((e: unknown) =>
            toast.error("Could not restore the to-do", { description: e instanceof Error ? e.message : String(e) })
          ),
    },
  });
}
