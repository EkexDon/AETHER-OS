import { beforeEach, describe, expect, it, vi } from "vitest";
import { useToastStore } from "../ui/Toast";

const ipc = vi.hoisted(() => ({
  downloadUpdate: vi.fn<() => Promise<string>>(),
  installUpdate: vi.fn<(confirmed: boolean) => Promise<{ terminals: number; unsaved?: number } | null>>(),
  progress: null as null | ((p: { received: number; total: number }) => void),
  stopped: vi.fn(),
  confirm: vi.fn<(question: { title: string }) => Promise<boolean>>(),
}));
vi.mock("../ui/Confirm", () => ({ confirmAction: ipc.confirm }));
vi.mock("./ipc", () => ({
  downloadUpdate: ipc.downloadUpdate,
  installUpdate: ipc.installUpdate,
  isMockRuntime: () => false,
  onUpdateProgress: (handler: (p: { received: number; total: number }) => void) => {
    ipc.progress = handler;
    return Promise.resolve(ipc.stopped);
  },
}));

import { restartQuestion, useUpdateStore } from "./updateStore";

const store = () => useUpdateStore.getState();
const toasts = () => useToastStore.getState().toasts;

beforeEach(() => {
  vi.clearAllMocks();
  useToastStore.setState({ toasts: [] });
  useUpdateStore.setState({ phase: "idle", percent: null, version: null, error: null });
});

describe("update store", () => {
  it("downloads once, shows how far it is and offers the restart", async () => {
    let finish: (version: string) => void = () => undefined;
    ipc.downloadUpdate.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const running = store().download();
    await vi.waitFor(() => expect(ipc.downloadUpdate).toHaveBeenCalled());
    ipc.progress?.({ received: 0, total: 0 });
    expect(store().percent).toBeNull();
    ipc.progress?.({ received: 50, total: 200 });
    expect(store()).toMatchObject({ phase: "downloading", percent: 25 });
    await store().download(); // a second press changes nothing
    expect(ipc.downloadUpdate).toHaveBeenCalledTimes(1);

    finish("0.6.0");
    await running;
    expect(store()).toMatchObject({ phase: "ready", version: "0.6.0" });
    expect(ipc.stopped).toHaveBeenCalled();
    expect(toasts()[0].title).toBe("AETHER-OS 0.6.0 is ready");

    ipc.installUpdate.mockResolvedValue(null);
    toasts()[0].action?.onClick();
    await vi.waitFor(() => expect(ipc.installUpdate).toHaveBeenCalledWith(false));
    expect(store().phase).toBe("installing");
  });

  it("can try again after a failed download", async () => {
    ipc.downloadUpdate.mockRejectedValue(new Error("The download broke off."));
    await store().download();
    expect(store()).toMatchObject({ phase: "idle", error: "The download broke off." });
    expect(toasts()[0].description).toBe("The download broke off.");
  });

  it("asks before it ends unsaved work", async () => {
    useUpdateStore.setState({ phase: "ready", version: "0.6.0" });
    ipc.installUpdate.mockImplementation(async (confirmed) => (confirmed ? null : { terminals: 1, unsaved: 2 }));
    ipc.confirm.mockResolvedValueOnce(false);
    await store().install();
    expect(ipc.confirm.mock.calls[0][0].title).toBe("2 files are not saved — restart anyway?");
    expect(store().phase).toBe("ready");
    expect(ipc.installUpdate).toHaveBeenCalledTimes(1);
    ipc.confirm.mockResolvedValueOnce(true);
    await store().install();
    expect(ipc.installUpdate).toHaveBeenLastCalledWith(true);

    expect(restartQuestion({ terminals: 1 }).title).toBe("1 terminal session is running — restart anyway?");
  });

  it("starts over when the downloaded file is no longer good", async () => {
    useUpdateStore.setState({ phase: "ready", version: "0.6.0" });
    ipc.installUpdate.mockRejectedValue(new Error("The downloaded update has changed. Download it again."));
    await store().install();
    expect(store()).toMatchObject({ phase: "idle", version: null });
    expect(store().error).toContain("Download it again");
  });
});
