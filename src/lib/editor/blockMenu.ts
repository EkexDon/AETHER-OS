/**
 * The `/` menu of the note editor: type `/` at the start of a line or after
 * a space to insert something. Filtering is pure; the popup comes from
 * `components/editor/BlockMenu.tsx`.
 */
import { Extension, type Editor, type Range } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion, { type SuggestionOptions } from "@tiptap/suggestion";
import { scoreFields } from "../commands/fuzzy";

/** Something the menu can insert. */
export interface BlockItem {
  id: string;
  label: string;
  /** Other words that find it, German ones included. */
  words: string[];
  /** Markdown one could type instead. */
  hint?: string;
  /** Only shown once it is typed for. */
  quiet?: boolean;
  run: (editor: Editor) => void;
}

const CODE: [string, string][] = [
  ["python", "Python"],
  ["java", "Java"],
  ["javascript", "JavaScript"],
  ["typescript", "TypeScript"],
  ["c", "C"],
  ["cpp", "C++"],
  ["rust", "Rust"],
  ["go", "Go"],
  ["bash", "Shell"],
  ["sql", "SQL"],
  ["xml", "HTML"],
  ["css", "CSS"],
  ["json", "JSON"],
];

const heading = (level: 1 | 2 | 3, label: string): BlockItem => ({
  id: `h${level}`,
  label,
  words: ["heading", "title", "überschrift", `h${level}`],
  hint: "#".repeat(level),
  run: (e) => void e.chain().focus().setHeading({ level }).run(),
});

/** Everything the menu knows, in the order it is shown. */
export const BLOCK_ITEMS: BlockItem[] = [
  { id: "todo", label: "To-do", words: ["task", "check", "aufgabe", "liste"], hint: "- [ ]", run: (e) => void e.chain().focus().toggleTaskList().run() },
  heading(1, "Heading"),
  heading(2, "Smaller heading"),
  heading(3, "Smallest heading"),
  { id: "bullets", label: "List", words: ["bullet", "points", "liste", "punkte"], hint: "-", run: (e) => void e.chain().focus().toggleBulletList().run() },
  { id: "numbers", label: "Numbered list", words: ["ordered", "nummeriert", "liste"], hint: "1.", run: (e) => void e.chain().focus().toggleOrderedList().run() },
  { id: "code", label: "Code", words: ["block", "programm", "snippet"], hint: "```", run: (e) => void e.chain().focus().setCodeBlock().run() },
  {
    id: "formula",
    label: "Formula",
    words: ["math", "latex", "tex", "equation", "formel", "mathe"],
    hint: "$$",
    run: (e) => void e.chain().focus().insertContent({ type: "rawBlock", attrs: { kind: "math", raw: "$$\n\n$$" } }).run(),
  },
  { id: "table", label: "Table", words: ["grid", "tabelle"], run: (e) => void e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { id: "quote", label: "Quote", words: ["zitat", "block"], hint: ">", run: (e) => void e.chain().focus().toggleBlockquote().run() },
  {
    id: "note",
    label: "Note box",
    words: ["callout", "info", "hint", "hinweis", "kasten", "merke"],
    hint: "> [!note]",
    run: (e) =>
      void e
        .chain()
        .focus()
        .insertContent({ type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: "[!note] " }] }] })
        .run(),
  },
  { id: "link", label: "Link to a note", words: ["wikilink", "verknüpfung"], hint: "[[", run: (e) => void e.chain().focus().insertContent("[[").run() },
  { id: "divider", label: "Line", words: ["divider", "rule", "trennlinie"], hint: "---", run: (e) => void e.chain().focus().setHorizontalRule().run() },
  {
    id: "date",
    label: "Today's date",
    words: ["datum", "heute", "day"],
    run: (e) => void e.chain().focus().insertContent(new Date().toLocaleDateString("en-CA")).run(),
  },
  ...CODE.map(
    ([language, name]): BlockItem => ({
      id: `code-${language}`,
      label: `Code in ${name}`,
      words: [language, name],
      hint: `\`\`\`${language}`,
      quiet: true,
      run: (e) => void e.chain().focus().setCodeBlock({ language }).run(),
    })
  ),
];

/** The rows for what was typed after `/`. */
export function blockItems(query: string): BlockItem[] {
  const wanted = query.trim();
  if (!wanted) return BLOCK_ITEMS.filter((item) => !item.quiet);
  return BLOCK_ITEMS.map((item) => ({ item, score: scoreFields(wanted, item.label, item.words) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);
}

/** Options of {@link BlockMenuSuggestion}. */
export interface BlockMenuOptions {
  render?: SuggestionOptions<BlockItem, BlockItem>["render"];
}

export const blockMenuKey = new PluginKey("blockMenu");

/** Remove the typed `/query`, then insert. */
export function insertBlock(editor: Editor, range: Range, item: BlockItem): void {
  editor.chain().focus().deleteRange(range).run();
  item.run(editor);
}

/** The `/` menu extension. */
export const BlockMenuSuggestion = Extension.create<BlockMenuOptions>({
  name: "blockMenu",
  addOptions() {
    return { render: undefined };
  },
  addProseMirrorPlugins() {
    return [
      Suggestion<BlockItem, BlockItem>({
        editor: this.editor,
        pluginKey: blockMenuKey,
        char: "/",
        allowedPrefixes: [" "],
        allow: ({ state, range }) => !state.doc.resolve(range.from).parent.type.spec.code,
        items: ({ query }) => blockItems(query),
        command: ({ editor, range, props }) => insertBlock(editor, range, props),
        render: this.options.render,
      }),
    ];
  },
});
