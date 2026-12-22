/** Headings of the open note (click to jump) and its word count. */
import type { Editor } from "@tiptap/react";
import { ListTree } from "lucide-react";
import { Menu, Popover } from "../../ui";

function outline(editor: Editor) {
  const headings: { level: number; text: string; pos: number }[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "heading") headings.push({ level: node.attrs.level as number, text: node.textContent, pos });
    return !node.isTextblock;
  });
  const { doc } = editor.state;
  const words = doc.textBetween(0, doc.content.size, " ", " ").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return { headings, words };
}

export function OutlineButton({ editor }: { editor: Editor }) {
  const jump = (pos: number) => {
    editor.chain().setTextSelection(pos + 1).focus(undefined, { scrollIntoView: false }).run();
    const dom = editor.view.nodeDOM(pos);
    if (dom instanceof HTMLElement) dom.scrollIntoView?.({ block: "start" });
  };
  return (
    <Popover
      aria-label="Outline"
      placement="bottom-end"
      width={260}
      trigger={
        <button type="button" className="icon-btn sm" title="Outline and word count" aria-label="Outline and word count">
          <ListTree size={14} />
        </button>
      }
    >
      {(close) => {
        const { headings, words } = outline(editor);
        return (
          <>
            {headings.length === 0 ? (
              <p className="outline-empty">Headings you add show up here.</p>
            ) : (
              <Menu aria-label="Headings" className="outline-list">
                {headings.map((h) => (
                  <button
                    key={h.pos}
                    type="button"
                    role="menuitem"
                    className={`ui-menu-item outline-level-${h.level}`}
                    onClick={() => {
                      close();
                      jump(h.pos);
                    }}
                  >
                    <span className="ui-menu-text">
                      <span className="ui-menu-label">{h.text || "Empty heading"}</span>
                    </span>
                  </button>
                ))}
              </Menu>
            )}
            <p className="outline-words tabular">
              {words} word{words === 1 ? "" : "s"}
            </p>
          </>
        );
      }}
    </Popover>
  );
}
