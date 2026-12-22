import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useFocusStore } from "../../lib/focusStore";
import { useAetherStore } from "../../lib/store";
import { FocusButton } from "./FocusButton";

describe("FocusButton", () => {
  it("starts the timer for the to-do, shows Focus, and stop forgets it", () => {
    render(<FocusButton title="Write chapter" />);
    fireEvent.click(screen.getByRole("button", { name: "Focus on Write chapter" }));
    expect(useFocusStore.getState().task).toBe("Write chapter");
    expect(useFocusStore.getState().timer.status).toBe("running");
    expect(useAetherStore.getState().view).toBe("focus");
    useFocusStore.getState().stop();
    expect(useFocusStore.getState().task).toBeNull();
  });
});
