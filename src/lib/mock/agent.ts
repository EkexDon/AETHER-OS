/**
 * A fake model for the browser preview (`commands/agent_commands.rs`).
 *
 * It follows a few scripts, chosen by what the question asks for, and uses
 * the real tools of the interface on the sample data. As "Claude" it sends
 * real tool calls, otherwise it writes them into its text like small models.
 */
import type { AgentAction, StepReply, StepRequest, ToolResult, Transcript } from "../../types";
import { composeAnswer, contextFor, GERMAN_HINT, requireKey } from "./ai";
import { repoRoots } from "./git";
import { argOptString, argString, argStringArray, localDate, mockEvents, sleep, type MockHandlerMap } from "./runtime";
import { mockVault } from "./vaultStore";

/** Delay between streamed words. */
export const STREAM_CHUNK_MS = 22;

type Entry =
  | { kind: "user"; context: string; text: string }
  | { kind: "assistant"; text: string; calls: unknown[]; raw: string | null }
  | { kind: "results"; items: ToolResult[]; note: string | null };

interface Step {
  say: string;
  calls?: AgentAction[];
}

/** Everything a script can look at. */
interface Scene {
  prompt: string;
  /** What the question came with: time, screen, notes. */
  context: string;
  /** Results of all steps so far, newest last. */
  results: ToolResult[];
  step: number;
  model: string;
  notePaths: string[];
}

const day = (offset: number) => localDate(new Date(Date.now() + offset * 86_400_000));
const resultOf = (scene: Scene, name: string) => scene.results.filter((r) => r.name === name).pop()?.content ?? "";
const bullets = (text: string, max = 6) =>
  text
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .slice(0, max)
    .map((l) => l.replace(/^- (\[(board|note)\] )?((task_id|id)=\S+ )?/, "- "));

/** The note a question names, or the one on the screen. */
function meantNote({ prompt, context }: Scene): { path: string; name: string } | null {
  const words = prompt.toLowerCase();
  const named = mockVault
    .list()
    .filter((n) => words.includes(n.name.toLowerCase()))
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (named) return { path: named.path, name: named.name };
  const open = /Open note: (.+?\.md)/.exec(context)?.[1];
  const note = open && mockVault.list().find((n) => n.path === open);
  return note ? { path: note.path, name: note.name } : null;
}

const SCRIPTS: { when: RegExp; play: (scene: Scene) => Step | null }[] = [
  {
    when: /`[^`]+`|^(please\s+)?(run|execute|führe)\b/i,
    play: ({ prompt, step, results }) => {
      const command = /`([^`]+)`/.exec(prompt)?.[1] ?? prompt.replace(/^(please\s+)?(run|execute|führe)\s+(the\s+)?/i, "").replace(/[.?!]+$/, "");
      const cwd = /^(git|npm|pnpm|yarn|cargo)\b/.test(command) ? repoRoots()[0] : undefined;
      if (step === 0) return { say: "", calls: [{ action: "run_command", command, ...(cwd ? { cwd } : {}) }] };
      return { say: results[results.length - 1]?.is_error ? "All right, I leave it." : "That worked. Everything came back without an error." };
    },
  },
  {
    when: /\bcommit\b/i,
    play: ({ prompt, step }) => {
      const project = repoRoots()[0];
      if (!project) return null;
      const message = /["“]([^"”]+)["”]/.exec(prompt)?.[1] ?? "Update from AETHER";
      return step === 0 ? { say: "", calls: [{ action: "git_commit", project_path: project, message }] } : { say: "Done." };
    },
  },
  {
    when: /\b(overdue|überfällig\w*)\b/i,
    play: (scene) => {
      if (scene.step === 0) {
        return {
          say: "I look at what is late and where there is room.",
          calls: [{ action: "list_tasks", scope: "overdue" }, { action: "find_free_time", minutes: 60, from: day(1), to: day(6) }],
        };
      }
      if (scene.step === 1 && /\b(move|day|days|verschieb\w*)\b/i.test(scene.prompt)) {
        const ids = [...resultOf(scene, "list_tasks").matchAll(/task_id=(\S+)/g)].map((m) => m[1]).slice(0, 3);
        if (ids.length > 0) return { say: "", calls: ids.map((task_id, i) => ({ action: "update_task", task_id, due_date: day(i + 1) })) };
      }
      const moved = scene.results.filter((r) => r.name === "update_task" && !r.is_error).length;
      if (moved > 0) return { say: `I gave ${moved === 1 ? "one task" : `${moved} tasks`} a new day, one each, so no day gets too full.` };
      return { say: `This is late:\n\n${bullets(resultOf(scene, "list_tasks")).join("\n") || "Nothing, well done."}` };
    },
  },
  {
    when: /\b(flashcards?|karteikarten)\b/i,
    play: (scene) => {
      const note = meantNote(scene) ?? mockVault.search("lecture machine learning", 1)[0];
      const path = note && ("path" in note ? note.path : (note as { id: string }).id);
      if (!path) return null;
      if (scene.step === 0) return { say: "", calls: [{ action: "read_note", path }] };
      if (scene.step === 1) {
        const lines = resultOf(scene, "read_note")
          .split("\n")
          .map((l) => l.replace(/^\d+\| ?/, "").replace(/^[-*#>\d.\s[\]x]+/, "").trim())
          .filter((l) => l.length > 24);
        const cards = lines.slice(1, 5).map((l) => ({ front: `What about “${l.split(/\s+/).slice(0, 4).join(" ")}”?`, back: l.slice(0, 140) }));
        return { say: "", calls: [{ action: "make_flashcards", path, cards: cards.length ? cards : [{ front: "What is it about?", back: path }] }] };
      }
      return { say: "They are in the note and ready to study." };
    },
  },
  {
    when: /\b(every (morning|day|weekday|evening|monday|sunday)|jeden (morgen|tag|abend))\b/i,
    play: ({ prompt, step }) => {
      // A routine at work reads its own words.
      if (prompt.startsWith("This is one of your routines")) return null;
      const hour = /\b(\d{1,2})(?::(\d\d))?\b/.exec(prompt);
      const time = hour ? `${hour[1].padStart(2, "0")}:${hour[2] ?? "00"}` : /evening|abend/i.test(prompt) ? "18:00" : "08:00";
      if (step > 0) return { say: "You will find it on Today." };
      return { say: "", calls: [{ action: "set_routine", name: "Morning overview", ask: prompt, time, ...(/weekday/i.test(prompt) ? { days: [1, 2, 3, 4, 5] } : {}) }] };
    },
  },
  {
    when: /\b(from now on|always answer|ab jetzt|immer)\b/i,
    play: ({ prompt, step }) => (step === 0 ? { say: "", calls: [{ action: "add_instruction", text: prompt }] } : { say: "Understood." }),
  },
  {
    when: /\b(remember|merk\w*)\b/i,
    play: ({ prompt, step }) => {
      const fact = prompt.replace(/^(please\s+)?(remember|merk dir|merke dir|merke)( that| dass)?[,:]?\s*/i, "");
      return step === 0 ? { say: "", calls: [{ action: "add_memory_fact", fact: fact || prompt, category: "general" }] } : { say: "I will keep that in mind." };
    },
  },
  {
    when: /\b(delete|trash|lösche)\b.*\b(note|notiz)\b/i,
    play: (scene) => {
      const note = meantNote(scene) ?? mockVault.list().find((n) => n.name === "Quick Capture");
      if (!note) return null;
      return scene.step === 0 ? { say: "", calls: [{ action: "delete_note", path: note.path }] } : { say: "" };
    },
  },
  {
    when: /\b(move|archive|rename|verschiebe)\b/i,
    play: (scene) => {
      const note = meantNote(scene);
      if (!note) return null;
      return scene.step === 0 ? { say: "", calls: [{ action: "move_note", from: note.path, to: `04-Archive/${note.name}.md` }] } : { say: "" };
    },
  },
  {
    when: /\b(add|create|new|erstelle|neue)\b.*\b(task|aufgabe)\b/i,
    play: ({ prompt, step }) => {
      const title =
        /["“]([^"”]+)["”]/.exec(prompt)?.[1] ??
        prompt.replace(/^.*?\b(task|aufgabe)\b\s*(to|:|zum|für)?\s*/i, "").replace(/[.!?]+$/, "").trim().slice(0, 80);
      return step === 0 ? { say: "", calls: [{ action: "create_task", title: title || "Follow up", priority: "medium" }] } : { say: "" };
    },
  },
  {
    when: /\b(clearer|friendlier|shorter|rewrite)\b/i,
    play: (scene) => {
      const note = meantNote(scene);
      const selected = /Selected in the note[^\n]*\n"""\n([\s\S]*?)\n"""/.exec(scene.context)?.[1];
      if (!note || !selected) return null;
      if (scene.step > 0) return { say: "Shorter and in plain words now." };
      const plain = selected.split("\n")[0];
      return { say: "", calls: [{ action: "edit_note", path: note.path, find: plain, replace: `${plain.split(/[,;–—]/)[0].replace(/[.\s]+$/, "")}.` }] };
    },
  },
  {
    when: /\b(prepare|plan my day|what is on|on today|what should i do|bereite|heute an)\b/i,
    play: (scene) => {
      const topic = /[“"]([^”"]+)[”"]/.exec(scene.prompt)?.[1];
      if (scene.step === 0) {
        const calls: AgentAction[] = [{ action: "list_calendar_events", from: day(0), to: day(1) }, { action: "list_tasks", scope: "today" }];
        if (topic) calls.push({ action: "search_notes", query: topic });
        return { say: "", calls };
      }
      const events = bullets(resultOf(scene, "list_calendar_events"), 3);
      const tasks = bullets(resultOf(scene, "list_tasks"), 3);
      return {
        say: `${events.length ? `**In the calendar**\n${events.join("\n")}` : "The calendar is free."}\n\n${
          tasks.length ? `**First of all**\n${tasks.join("\n")}` : "Nothing is due."
        }\n\nI would start with the first task before the first appointment.`,
      };
    },
  },
  {
    when: /\b(due|tasks?|aufgaben?|fällig|calendar|events?|meetings?|termine?|kalender|week|woche)\b/i,
    play: (scene) => {
      const p = scene.prompt.toLowerCase();
      if (/\bwrite\b/.test(p)) {
        if (scene.step === 0) return { say: "", calls: [{ action: "search_notes", query: "", changed: "week" }] };
        const names = bullets(resultOf(scene, "search_notes"), 5).map((l) => l.replace(/^- (?:.*\/)?(.+?)\.md.*$/, "- [[$1]]"));
        return { say: `This week you worked on:\n\n${names.join("\n")}` };
      }
      if (scene.step === 0) {
        const calls: AgentAction[] = [];
        if (/\b(due|tasks?|aufgaben?|fällig)\b/.test(p)) calls.push({ action: "list_tasks", scope: "all" });
        if (/\b(calendar|events?|meetings?|termine?|kalender|week|woche)\b/.test(p)) calls.push({ action: "list_calendar_events", from: day(0), to: day(7) });
        return { say: "Let me look that up.", calls };
      }
      const rows = [...bullets(resultOf(scene, "list_tasks")), ...bullets(resultOf(scene, "list_calendar_events"))];
      const german = GERMAN_HINT.test(scene.prompt);
      return { say: rows.length ? `${german ? "Das habe ich gefunden:" : "Here is what I found:"}\n\n${rows.slice(0, 8).join("\n")}` : german ? "Dazu habe ich nichts gefunden." : "I found nothing about that." };
    },
  },
  {
    when: /\b(?:search|find|suche?|finde)\b/i,
    play: (scene) => {
      const query = scene.prompt.replace(/^.*?\b(?:search|find|suche?|finde)\b\s*(my notes\s*)?(for|about|nach|zu)?\s*/i, "").replace(/[.?!"]+/g, "").trim();
      if (scene.step === 0) return { say: "", calls: [{ action: "search_notes", query }] };
      const rows = bullets(resultOf(scene, "search_notes"));
      return { say: rows.length ? `Here is what I found:\n\n${rows.join("\n")}` : "I found nothing about that." };
    },
  },
];

function nextStep(scene: Scene): Step {
  // A model that was told no does not go on.
  if (scene.results.length > 0 && scene.results.every((r) => r.is_error)) return { say: "All right, I leave it as it is." };
  for (const { when, play } of SCRIPTS) {
    const step = when.test(scene.prompt) ? play(scene) : null;
    if (step) return step;
  }
  return { say: composeAnswer(scene.prompt, contextFor(scene.prompt, scene.notePaths.length ? scene.notePaths : null), scene.model) };
}

const stopped = new Set<string>();

async function stream(turn: string, text: string): Promise<string> {
  let sent = "";
  for (const chunk of text.match(/\s*\S+\s*/g) ?? []) {
    await sleep(STREAM_CHUNK_MS);
    if (stopped.has(turn)) break;
    sent += chunk;
    mockEvents.emit("agent-stream", { turn, text: chunk });
  }
  return sent;
}

let calls = 0;

export async function agentStep(request: StepRequest): Promise<StepReply> {
  requireKey(request.provider);
  const known = request.transcript;
  const entries: Entry[] = known ? [...(known.entries as Entry[])] : [];
  if (request.results.length > 0) entries.push({ kind: "results", items: request.results, note: request.note });
  const question = request.question;
  const context = question ? contextFor(question.text, question.note_paths.length ? question.note_paths : null) : [];
  if (question) entries.push({ kind: "user", context: question.screen ?? "", text: question.text });

  const from = entries.map((e) => e.kind).lastIndexOf("user");
  const asked = entries[from] as Extract<Entry, { kind: "user" }>;
  const since = entries.slice(from + 1);
  const step = nextStep({
    prompt: asked.text,
    context: asked.context,
    results: since.flatMap((e) => (e.kind === "results" ? e.items : [])),
    step: since.filter((e) => e.kind === "assistant").length,
    model: request.model,
    notePaths: question?.note_paths ?? [],
  });

  const native = request.provider === "claude";
  const wanted = step.calls ?? [];
  const blocks = native ? "" : wanted.map((call) => `\n\n\`\`\`action\n${JSON.stringify(call)}\n\`\`\``).join("");
  await sleep(250);
  const text = await stream(request.turn, `${step.say}${blocks}`.trim());
  const halted = stopped.delete(request.turn);
  const sent = native && !halted ? wanted.map(({ action, ...input }) => ({ id: `call-${++calls}`, name: action, input })) : [];
  entries.push({ kind: "assistant", text, calls: sent, raw: null });
  const transcript: Transcript = { system: known?.system ?? "You are AETHER.", entries };
  return { transcript, text, calls: sent, native, context_notes: context.map((c) => c.path), stopped: halted };
}

export const agentHandlers: MockHandlerMap = {
  cmd_agent_step: (args) => agentStep(args.request as StepRequest),
  cmd_agent_stop: (args) => void stopped.add(argString(args, "turn")),
  cmd_ai_answer: async (args) => {
    const prompt = argString(args, "prompt");
    requireKey(argOptString(args, "provider"));
    await sleep(300);
    return composeAnswer(prompt, contextFor(prompt, argStringArray(args, "notePaths")), argString(args, "model"));
  },
};
