/** The popup of the `/` menu. The editor keeps the focus; rows never take it. */
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { ReactRenderer } from "@tiptap/react";
import type { SuggestionProps } from "@tiptap/suggestion";
import {
  CalendarDays, Heading1, Heading2, Heading3, Info, Link2, List, ListOrdered, Minus, Quote, Sigma, SquareCheckBig, SquareCode, Table2,
  type LucideIcon,
} from "lucide-react";
import type { BlockItem, BlockMenuOptions } from "../../lib/editor/blockMenu";
import { moveIndex } from "../../lib/editor/wikilinkSuggest";
import { ListRow } from "../../ui";

const ICONS: Record<string, LucideIcon> = {
  todo: SquareCheckBig,
  h1: Heading1,
  h2: Heading2,
  h3: Heading3,
  bullets: List,
  numbers: ListOrdered,
  code: SquareCode,
  formula: Sigma,
  table: Table2,
  quote: Quote,
  note: Info,
  link: Link2,
  divider: Minus,
  date: CalendarDays,
};

export interface BlockMenuProps {
  items: BlockItem[];
  command: (item: BlockItem) => void;
}

export interface BlockMenuHandle {
  onKeyDown: (event: KeyboardEvent) => boolean;
}

export const BlockMenu = forwardRef<BlockMenuHandle, BlockMenuProps>(function BlockMenu({ items, command }, ref) {
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => setActive(0), [items]);
  useEffect(() => {
    const row = list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    row?.scrollIntoView?.({ block: "nearest" });
  }, [active]);
  useImperativeHandle(
    ref,
    () => ({
      onKeyDown: ({ key }) => {
        if (items.length === 0) return false;
        if (key === "ArrowDown" || key === "ArrowUp") setActive((i) => moveIndex(i, key === "ArrowDown" ? 1 : -1, items.length));
        else if (key === "Enter" || key === "Tab") command(items[active] ?? items[0]);
        else return false;
        return true;
      },
    }),
    [items, active, command]
  );
  // Nothing fits: it was just a slash.
  if (items.length === 0) return null;
  return (
    <div className="wikilink-menu block-menu" role="listbox" aria-label="Insert" ref={list}>
      {items.map((item, i) => {
        const Icon = ICONS[item.id] ?? SquareCode;
        return (
          <ListRow
            key={item.id}
            role="option"
            aria-selected={i === active}
            data-index={i}
            selected={i === active}
            icon={<Icon size={16} />}
            title={item.label}
            meta={item.hint && <code>{item.hint}</code>}
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={(event) => {
              if ((event.movementX || event.movementY) && i !== active) setActive(i);
            }}
            onClick={() => command(item)}
          />
        );
      })}
    </div>
  );
});

const menuProps = (props: SuggestionProps<BlockItem, BlockItem>): BlockMenuProps => ({ items: props.items, command: (item) => props.command(item) });

/** Suggestion renderer that shows {@link BlockMenu} at the caret. */
export function createBlockMenuRenderer(): NonNullable<BlockMenuOptions["render"]> {
  return () => {
    let renderer: ReactRenderer<BlockMenuHandle, BlockMenuProps> | null = null;
    let unmount: (() => void) | null = null;
    return {
      onStart: (props) => {
        renderer = new ReactRenderer(BlockMenu, { props: menuProps(props), editor: props.editor, className: "wikilink-menu-layer" });
        unmount = props.mount(renderer.element as HTMLElement);
      },
      onUpdate: (props) => renderer?.updateProps(menuProps(props)),
      onKeyDown: ({ event }) => renderer?.ref?.onKeyDown(event) ?? false,
      onExit: () => {
        unmount?.();
        renderer?.destroy();
        unmount = null;
        renderer = null;
      },
    };
  };
}
