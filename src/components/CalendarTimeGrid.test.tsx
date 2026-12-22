import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CalendarEvent } from "../types";
import { CalendarTimeGrid } from "./CalendarTimeGrid";

const event = {
  id: "a",
  title: "Exam prep",
  all_day: false,
  start: new Date("2027-03-01T10:00:00").toISOString(),
  end: new Date("2027-03-01T11:00:00").toISOString(),
  color: "#3b82f6",
} as CalendarEvent;

describe("CalendarTimeGrid", () => {
  it("opens, moves, resizes, deletes and creates", () => {
    const props = { onEditEvent: vi.fn(), onCreateAt: vi.fn(), onRetime: vi.fn(), onDeleteEvent: vi.fn() };
    const { container } = render(
      <CalendarTimeGrid days={[new Date("2027-03-01T00:00:00")]} events={[event]} focusKey="d" {...props} />
    );
    const block = screen.getByRole("button", { name: /Exam prep/ });
    fireEvent.click(block);
    expect(props.onEditEvent).toHaveBeenCalled();
    fireEvent.keyDown(block, { key: "ArrowDown", altKey: true });
    expect(props.onRetime.mock.calls[0][1].start).toBe(new Date("2027-03-01T10:15:00").toISOString());
    fireEvent.keyDown(block, { key: "ArrowDown", altKey: true, shiftKey: true });
    expect(props.onRetime.mock.calls[1][1].end).toBe(new Date("2027-03-01T11:15:00").toISOString());
    fireEvent.keyDown(block, { key: "Delete" });
    expect(props.onDeleteEvent).toHaveBeenCalledWith(event);
    fireEvent.doubleClick(container.querySelectorAll(".calendar-week-cell")[14]);
    expect(props.onCreateAt.mock.calls[0][0].getHours()).toBe(14);
  });
});
