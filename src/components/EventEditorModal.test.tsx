import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CalendarEvent } from "../types";

const series: CalendarEvent = {
  id: "s",
  uid: "s@x",
  title: "Gym",
  description: "",
  all_day: true,
  start: "2026-01-05",
  end: "2026-01-05",
  due: null,
  color: "#0f9d8a",
  tags: [],
  attendees: [],
  location: null,
  source_note_path: null,
  created_at: "",
  updated_at: "",
  recurrence: { freq: "weekly", interval: 1, by_weekday: [], until: null, count: null },
  exceptions: [],
};

vi.mock("../lib/ipc", () => ({
  createCalendarEvent: vi.fn(),
  updateCalendarEvent: vi.fn(),
  deleteCalendarEvent: vi.fn(),
  getCalendarEvent: vi.fn(),
  listCalendarEvents: vi.fn(),
}));

import { createCalendarEvent, getCalendarEvent, listCalendarEvents, updateCalendarEvent } from "../lib/ipc";
import { EventEditorModal } from "./EventEditorModal";

describe("EventEditorModal with a series", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getCalendarEvent).mockResolvedValue(series);
    vi.mocked(listCalendarEvents).mockResolvedValue([series]);
  });

  const occurrence = {
    ...series,
    id: "s@2026-01-19",
    series_id: "s",
    occurrence_date: "2026-01-19",
    start: "2026-01-19",
    end: "2026-01-19",
  };

  it("shows the occurrence's date and asks which events an edit means", async () => {
    const onClose = vi.fn();
    render(<EventEditorModal event={occurrence} prefilledDate={null} onClose={onClose} />);
    expect(screen.getByDisplayValue("Weekly")).toBeInTheDocument();
    expect(screen.getAllByDisplayValue("2026-01-19")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(screen.getByRole("button", { name: "This event" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(createCalendarEvent).toHaveBeenCalledWith(
      expect.objectContaining({ start: "2026-01-19", recurrence: null, recurring_event_id: "s" })
    );
    expect(updateCalendarEvent).toHaveBeenCalledWith("s", { exceptions: ["2026-01-19"] });
  });

  it("does not offer a single event once the rule changed", () => {
    render(<EventEditorModal event={occurrence} prefilledDate={null} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Repeats"), { target: { value: "daily" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.queryByRole("button", { name: "This event" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "All events" })).toBeInTheDocument();
  });

  it("treats a plain series event as the clicked occurrence", async () => {
    render(<EventEditorModal event={series} prefilledDate="2026-01-12" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));
    fireEvent.click(screen.getByRole("button", { name: "This event" }));
    await waitFor(() => expect(updateCalendarEvent).toHaveBeenCalledWith("s", { exceptions: ["2026-01-12"] }));
  });
});
