import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ConfirmHost, confirmAction } from "./Confirm";

const ask = (title: string) => {
  let answer: Promise<boolean> = Promise.resolve(false);
  act(() => {
    answer = confirmAction({ title, action: "Delete", danger: true });
  });
  return answer;
};

describe("confirmAction", () => {
  it("resolves with the answer and closes", async () => {
    render(<ConfirmHost />);
    const yes = ask("Delete it?");
    expect(screen.getByRole("dialog", { name: "Delete it?" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await expect(yes).resolves.toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();

    const no = ask("Again?");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await expect(no).resolves.toBe(false);
  });

  it("answers an open question with no when another one follows", async () => {
    render(<ConfirmHost />);
    const first = ask("First?");
    const second = ask("Second?");
    await expect(first).resolves.toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await expect(second).resolves.toBe(true);
  });
});
