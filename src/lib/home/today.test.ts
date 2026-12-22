import { describe, expect, it } from "vitest";
import type { CalendarEvent, Conversation, Project, VaultNote } from "../../types";
import { agendaFor, eventOccursOn, eventTimeLabel, isEventNow, isEventPast } from "./agenda";
import { dueLabel } from "./dueTasks";
import { conversationTitle, gitStatusLabel, gitStatusTone, recentConversations, recentNotes, recentProjects } from "./recent";
import { toLocalRfc3339 } from "./format";
import { ARC_END, ARC_START, arcPath, arcPoint, daySummary, uncommittedProjects } from "./day";

const local = (y: number, m: number, d: number, h = 0, min = 0) => toLocalRfc3339(new Date(y, m - 1, d, h, min).getTime());

function event(partial: Partial<CalendarEvent>): CalendarEvent {
  return {
    id: partial.id ?? partial.title ?? "e",
    uid: "uid",
    title: "Event",
    description: "",
    all_day: false,
    start: local(2026, 9, 22, 9),
    end: local(2026, 9, 22, 10),
    due: null,
    color: "#3fb0a3",
    tags: [],
    attendees: [],
    location: null,
    source_note_path: null,
    created_at: "",
    updated_at: "",
    ...partial,
  };
}

describe("agenda", () => {
  it("matches all-day events with an exclusive end", () => {
    const single = event({ all_day: true, start: "2026-09-22", end: "2026-09-22" });
    const multi = event({ all_day: true, start: "2026-09-21", end: "2026-09-23" });
    expect(eventOccursOn(single, "2026-09-22")).toBe(true);
    expect(eventOccursOn(single, "2026-09-23")).toBe(false);
    expect(eventOccursOn(multi, "2026-09-22")).toBe(true);
    expect(eventOccursOn(multi, "2026-09-23")).toBe(false);
  });

  it("matches timed events on every local day they touch", () => {
    const overnight = event({ start: local(2026, 9, 21, 22), end: local(2026, 9, 22, 1) });
    expect(eventOccursOn(overnight, "2026-09-21")).toBe(true);
    expect(eventOccursOn(overnight, "2026-09-22")).toBe(true);
    expect(eventOccursOn(overnight, "2026-09-23")).toBe(false);
    expect(eventOccursOn(event({ start: "garbage", end: "garbage" }), "2026-09-22")).toBe(false);
    expect(eventTimeLabel(overnight, "2026-09-21")).toBe("from 22:00");
    expect(eventTimeLabel(overnight, "2026-09-22")).toBe("until 01:00");
  });

  it("sorts all-day first, then by start", () => {
    const list = agendaFor(
      [
        event({ id: "late", title: "Late", start: local(2026, 9, 22, 16), end: local(2026, 9, 22, 17) }),
        event({ id: "day", title: "Holiday", all_day: true, start: "2026-09-22", end: "2026-09-22" }),
        event({ id: "early", title: "Early", start: local(2026, 9, 22, 8, 30), end: local(2026, 9, 22, 9) }),
        event({ id: "other", title: "Tomorrow", start: local(2026, 9, 23, 8), end: local(2026, 9, 23, 9) }),
      ],
      "2026-09-22"
    );
    expect(list.map((e) => e.id)).toEqual(["day", "early", "late"]);
    expect(eventTimeLabel(list[0], "2026-09-22")).toBe("All day");
    expect(eventTimeLabel(list[1], "2026-09-22")).toBe("08:30 – 09:00");
  });

  it("knows ongoing and past events", () => {
    const e = event({});
    expect(isEventNow(e, new Date(2026, 8, 22, 9, 30))).toBe(true);
    expect(isEventNow(e, new Date(2026, 8, 22, 10, 0))).toBe(false);
    expect(isEventPast(e, new Date(2026, 8, 22, 10, 0))).toBe(true);
    expect(isEventPast(event({ all_day: true }), new Date(2030, 0, 1))).toBe(false);
  });
});

describe("due tasks", () => {
  it("labels due dates", () => {
    expect(dueLabel("2026-09-22", "2026-09-22")).toEqual({ label: "Today", tone: "warning" });
    expect(dueLabel("2026-09-21", "2026-09-22")).toEqual({ label: "Yesterday", tone: "danger" });
    expect(dueLabel("2026-09-12", "2026-09-22")).toEqual({ label: "10d overdue", tone: "danger" });
    expect(dueLabel("2026-09-23", "2026-09-22")).toEqual({ label: "Tomorrow", tone: "neutral" });
  });
});

describe("recent", () => {
  it("orders notes by mtime", () => {
    const notes: VaultNote[] = [
      { path: "/v/a.md", name: "a", mtime: 10 },
      { path: "/v/b.md", name: "b", mtime: 30 },
      { path: "/v/c.md", name: "c", mtime: 20 },
    ];
    expect(recentNotes(notes, 2).map((n) => n.name)).toEqual(["b", "c"]);
    expect(notes[0].name).toBe("a");
  });

  it("orders projects by last commit and describes git status", () => {
    const p = (name: string, date: number | null, status: string | null): Project => ({
      name,
      path: `/dev/${name}`,
      git_branch: "main",
      git_status: status,
      last_commit_msg: null,
      last_commit_date: date,
      language: "TypeScript",
    });
    expect(recentProjects([p("old", 1, "clean"), p("none", null, null), p("new", 9, "2 modified, 1 untracked")], 5).map((x) => x.name)).toEqual([
      "new",
      "old",
      "none",
    ]);
    expect(gitStatusLabel("2 modified, 1 untracked")).toBe("3 changed");
    expect(gitStatusLabel("clean")).toBe("clean");
    expect(gitStatusLabel(null)).toBe("no git");
    expect(gitStatusTone("clean")).toBe("success");
    expect(gitStatusTone("1 modified")).toBe("warning");
    expect(gitStatusTone(null)).toBe("neutral");
  });

  it("titles conversations", () => {
    const conv = (summary: string, content: string): Conversation => ({
      id: summary || content,
      timestamp: summary.length,
      messages: content ? [{ role: "user", content }] : [],
      context_notes: [],
      summary,
    });
    expect(conversationTitle(conv("Weekly plan", "hi"))).toBe("Weekly plan");
    expect(conversationTitle(conv("", "  What   is\nnew? "))).toBe("What is new?");
    expect(conversationTitle(conv("", ""))).toBe("Conversation");
    expect(conversationTitle(conv("x".repeat(100), ""), 10)).toBe("xxxxxxxxx…");
    expect(recentConversations([conv("a", ""), conv("bbb", "")], 1)[0].summary).toBe("bbb");
  });
});

describe("the day at a glance", () => {
  const now = new Date(2026, 8, 22, 10, 30);
  const event = (title: string, from: number, to: number): CalendarEvent =>
    ({ id: title, title, all_day: false, start: new Date(2026, 8, 22, from).toISOString(), end: new Date(2026, 8, 22, to).toISOString() }) as CalendarEvent;

  it("counts what is left and names what is next", () => {
    expect(daySummary([event("Standup", 9, 10), event("Review", 14, 15)], 3, now)).toBe("1 event and 3 tasks for today. Next: Review at 14:00.");
    expect(daySummary([event("Lecture", 10, 12)], 0, now)).toBe("1 event for today. Lecture is on until 12:00.");
    expect(daySummary([event("Standup", 9, 10)], 1, now)).toBe("1 task for today.");
    expect(daySummary([], 0, now)).toBe("Nothing left for today.");
  });

  it("draws the day as an arc from sunrise to sunset", () => {
    expect(arcPoint(ARC_START)).toEqual({ x: 5, y: 0 });
    expect(arcPoint((ARC_START + ARC_END) / 2).x).toBe(50);
    expect(arcPoint(14).y).toBeGreaterThan(arcPoint(8).y);
    expect(arcPoint(3)).toEqual(arcPoint(ARC_START));
    expect(arcPath(4).split("L")).toHaveLength(5);
  });

  it("finds projects with uncommitted work", () => {
    const project = (name: string, git_status: string | null, last_commit_date: number) => ({ name, git_status, last_commit_date }) as Project;
    const list = [project("a", "clean", 9), project("b", "1 modified", 1), project("c", null, 5), project("d", "2 untracked", 3)];
    expect(uncommittedProjects(list).map((p) => p.name)).toEqual(["d", "b"]);
  });
});
