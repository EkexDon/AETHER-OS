import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMockState } from "../../lib/mock/backend";
import { useStudyStore } from "../../lib/studyStore";
import { Session } from "./Session";

const session = () => useStudyStore.getState().session!;

describe("study session", () => {
  beforeEach(async () => {
    vi.stubEnv("VITE_AETHER_MOCK", "1");
    resetMockState();
    await useStudyStore.getState().start(null);
  });
  afterEach(() => {
    cleanup();
    useStudyStore.getState().end();
    vi.unstubAllEnvs();
  });

  it("reveals with Space, rates with a number and undoes with U", async () => {
    render(<Session />);
    const first = session().cards![0].id;
    fireEvent.keyDown(window, { key: "3" });
    expect(session().reviewed).toBe(0);
    fireEvent.keyDown(window, { key: " " });
    expect(screen.getByRole("group", { name: "Rate your answer" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "4" });
    await waitFor(() => expect(session().reviewed).toBe(1));
    await waitFor(() => expect(session().busy).toBe(false));
    expect(session().cards![0].id).not.toBe(first);
    fireEvent.keyDown(window, { key: "u" });
    await waitFor(() => expect(session().cards![0].id).toBe(first));
    expect(session().reviewed).toBe(0);
  });

  it("ignores keys while typing or with a dialog open", () => {
    render(
      <>
        <input aria-label="field" />
        <Session />
      </>,
    );
    fireEvent.keyDown(screen.getByLabelText("field"), { key: " " });
    const dialog = document.body.appendChild(document.createElement("div"));
    dialog.setAttribute("aria-modal", "true");
    fireEvent.keyDown(window, { key: " " });
    expect(session().revealed).toBe(false);
    dialog.remove();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useStudyStore.getState().session).toBeNull();
  });
});
