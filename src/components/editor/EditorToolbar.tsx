/**
 * The formatting toolbar of the note editor: the everyday actions in the bar,
 * the rest under "More formatting", and row/column actions while the caret is
 * in a table.
 */
import { useEffect, useReducer } from "react";
import type { Editor } from "@tiptap/react";
import {
  Bold, CheckSquare, Code, GraduationCap, Grid3x3, Heading1, Heading2, Heading3, Italic, Link as LinkIcon,
  List, ListOrdered, ListPlus, Minus, MoreHorizontal, Quote, Sparkles, SquareCode, Strikethrough,
  Underline as UnderlineIcon,
} from "lucide-react";
import { useStudyStore } from "../../lib/studyStore";
import { splitCardText } from "../../lib/study/format";
import { useWritingStore } from "../../lib/writing/store";
import { Menu, MenuAction, MenuSeparator, Popover, cx } from "../../ui";

// Ink colors are saved into the note, so they are concrete values (data
// colors): mid-tones that stay legible on the dark and the light canvas.
const COLORS = [
  { name: "Gray", value: "#8a8780" },
  { name: "Blue", value: "#5b8bc9" },
  { name: "Teal", value: "#3f9a86" },
  { name: "Green", value: "#6f9a45" },
  { name: "Ochre", value: "#b08a36" },
  { name: "Orange", value: "#c0714d" },
  { name: "Rose", value: "#bd6a86" },
  { name: "Violet", value: "#9477b3" },
];
const SIZES = ["12px", "14px", "18px", "20px", "24px", "28px", "32px"];

interface ToolProps {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}

function Tool({ label, active, onClick, children }: ToolProps) {
  return (
    <button
      type="button"
      className={cx("toolbar-btn", active && "is-active")}
      title={label}
      aria-label={label.replace(/ \(.*\)$/, "")}
      aria-pressed={active}
      // Keep the canvas selection.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export interface EditorToolbarProps {
  editor: Editor;
  notePath: string;
  onInsertLink: () => void;
  onAddProperty: () => void;
}

export function EditorToolbar({ editor, notePath, onInsertLink, onAddProperty }: EditorToolbarProps) {
  // Pressed states and the table actions follow the caret.
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    editor.on("transaction", rerender);
    return () => void editor.off("transaction", rerender);
  }, [editor]);

  const chain = () => editor.chain().focus();
  const is = (name: string, attrs?: Record<string, unknown>) => editor.isActive(name, attrs);

  const makeCard = () => {
    const { from, to } = editor.state.selection;
    const { front, back } = splitCardText(editor.state.doc.textBetween(from, to, "\n"));
    useStudyStore.getState().openAdd(notePath, front, back);
  };

  return (
    <div className="editor-toolbar" role="toolbar" aria-label="Formatting">
      <button
        type="button"
        className="toolbar-btn toolbar-btn-ai"
        title="AI writing tools"
        aria-label="AI writing tools"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => useWritingStore.getState().openMenu()}
      >
        <Sparkles size={14} />
        <span>AI</span>
      </button>
      <div className="toolbar-divider" />
      <Tool label="Heading 1" active={is("heading", { level: 1 })} onClick={() => chain().toggleHeading({ level: 1 }).run()}>
        <Heading1 size={14} />
      </Tool>
      <Tool label="Heading 2" active={is("heading", { level: 2 })} onClick={() => chain().toggleHeading({ level: 2 }).run()}>
        <Heading2 size={14} />
      </Tool>
      <Tool label="Bold (⌘B)" active={is("bold")} onClick={() => chain().toggleBold().run()}>
        <Bold size={14} />
      </Tool>
      <Tool label="Italic (⌘I)" active={is("italic")} onClick={() => chain().toggleItalic().run()}>
        <Italic size={14} />
      </Tool>
      <div className="toolbar-divider" />
      <Tool label="Bullet list" active={is("bulletList")} onClick={() => chain().toggleBulletList().run()}>
        <List size={14} />
      </Tool>
      <Tool label="Numbered list" active={is("orderedList")} onClick={() => chain().toggleOrderedList().run()}>
        <ListOrdered size={14} />
      </Tool>
      <Tool label="Checklist" active={is("taskList")} onClick={() => chain().toggleTaskList().run()}>
        <CheckSquare size={14} />
      </Tool>
      <div className="toolbar-divider" />
      <Tool label="Inline code" active={is("code")} onClick={() => chain().toggleCode().run()}>
        <Code size={14} />
      </Tool>
      <Tool label="Code block" active={is("codeBlock")} onClick={() => chain().toggleCodeBlock().run()}>
        <SquareCode size={14} />
      </Tool>
      <Tool label="Insert table" active={is("table")} onClick={() => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>
        <Grid3x3 size={14} />
      </Tool>
      <Tool label="Insert link" active={is("link")} onClick={onInsertLink}>
        <LinkIcon size={14} />
      </Tool>
      <div className="toolbar-divider" />
      <Tool label="Make a flashcard from the selection" onClick={makeCard}>
        <GraduationCap size={14} />
      </Tool>
      <Popover
        aria-label="More formatting"
        width={260}
        trigger={
          <button type="button" className="toolbar-btn" title="More formatting" aria-label="More formatting">
            <MoreHorizontal size={14} />
          </button>
        }
      >
        {(close) => {
          const pick = (run: () => void) => () => {
            close();
            run();
          };
          return (
            <>
              <Menu aria-label="More formatting">
                <MenuAction icon={Heading3} label="Heading 3" onSelect={pick(() => chain().toggleHeading({ level: 3 }).run())} />
                <MenuAction icon={UnderlineIcon} label="Underline" shortcut="mod+u" onSelect={pick(() => chain().toggleUnderline().run())} />
                <MenuAction icon={Strikethrough} label="Strikethrough" onSelect={pick(() => chain().toggleStrike().run())} />
                <MenuAction icon={Quote} label="Quote" onSelect={pick(() => chain().toggleBlockquote().run())} />
                <MenuAction icon={Minus} label="Divider line" onSelect={pick(() => chain().setHorizontalRule().run())} />
                <MenuSeparator />
                <MenuAction icon={ListPlus} label="Add property" onSelect={pick(onAddProperty)} />
                <MenuSeparator />
              </Menu>
              <label className="toolbar-more-row">
                <span>Text size</span>
                <select
                  className="toolbar-select"
                  value={editor.getAttributes("textStyle").fontSize || ""}
                  onChange={(e) => {
                    const size = e.target.value;
                    if (size) chain().setFontSize(size).run();
                    else chain().unsetFontSize().run();
                  }}
                >
                  <option value="">Default</option>
                  {SIZES.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </label>
              <div className="toolbar-colors" role="group" aria-label="Text color">
                {COLORS.map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    className="color-swatch"
                    style={{ background: c.value }}
                    title={c.name}
                    aria-label={`Text color: ${c.name}`}
                    onClick={pick(() => chain().setColor(c.value).run())}
                  />
                ))}
                <button
                  type="button"
                  className="color-swatch color-swatch-reset"
                  title="Default color"
                  aria-label="Default text color"
                  onClick={pick(() => chain().unsetColor().run())}
                >
                  ✕
                </button>
              </div>
            </>
          );
        }}
      </Popover>

      {is("table") && (
        <div className="toolbar-table" role="group" aria-label="Table">
          {(
            [
              ["Add row", () => chain().addRowAfter().run()],
              ["Add column", () => chain().addColumnAfter().run()],
              ["Delete row", () => chain().deleteRow().run()],
              ["Delete column", () => chain().deleteColumn().run()],
              ["Delete table", () => chain().deleteTable().run()],
            ] as const
          ).map(([label, run]) => (
            <button key={label} type="button" className="toolbar-btn toolbar-btn-text" onMouseDown={(e) => e.preventDefault()} onClick={run}>
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
