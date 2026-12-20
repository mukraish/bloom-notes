// The pop-up menu used by every trigger character: @people, #beds and
// /commands. TipTap's Suggestion plugin tells us when to show, update and hide
// it; this file renders the list next to the caret and handles the keyboard.

import { forwardRef, useEffect, useImperativeHandle, useState } from "react";
import { ReactRenderer } from "@tiptap/react";
import type { SuggestionKeyDownProps, SuggestionOptions, SuggestionProps } from "@tiptap/suggestion";

export interface MenuItem {
  /** Unique key and the value handed to the command. */
  id: string;
  label: string;
  hint?: string;
  icon?: string;
}

interface MenuProps {
  items: MenuItem[];
  command: (item: MenuItem) => void;
  empty: string;
  /** Show nothing, rather than `empty`, once what's typed matches nothing. */
  quiet?: boolean;
}

export interface MenuHandle {
  onKeyDown: (event: KeyboardEvent) => boolean;
}

export const SuggestionMenu = forwardRef<MenuHandle, MenuProps>(function SuggestionMenu(
  { items, command, empty, quiet },
  ref,
) {
  const [selected, setSelected] = useState(0);
  useEffect(() => setSelected(0), [items]);

  useImperativeHandle(ref, () => ({
    onKeyDown(event) {
      if (!items.length) return false;
      if (event.key === "ArrowDown") {
        setSelected((s) => (s + 1) % items.length);
        return true;
      }
      if (event.key === "ArrowUp") {
        setSelected((s) => (s + items.length - 1) % items.length);
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        command(items[selected]);
        return true;
      }
      return false;
    },
  }));

  if (!items.length && quiet) return null;
  return (
    <div className="suggest-menu" role="listbox">
      {items.length === 0 && <div className="suggest-empty">{empty}</div>}
      {items.map((item, i) => (
        <button
          key={item.id}
          role="option"
          aria-selected={i === selected}
          className={i === selected ? "suggest-item selected" : "suggest-item"}
          onMouseEnter={() => setSelected(i)}
          onMouseDown={(e) => {
            e.preventDefault();
            command(item);
          }}
        >
          {item.icon && <span className="suggest-icon">{item.icon}</span>}
          <span className="suggest-label">{item.label}</span>
          {item.hint && <span className="suggest-hint">{item.hint}</span>}
        </button>
      ))}
    </div>
  );
});

/** Builds the `render` option for a TipTap Suggestion. */
export function menuRenderer(empty: string, quietWhenTyping = false): SuggestionOptions<MenuItem>["render"] {
  return () => {
    let renderer: ReactRenderer<MenuHandle, MenuProps> | null = null;

    const place = (props: SuggestionProps<MenuItem>) => {
      const rect = props.clientRect?.();
      const el = renderer?.element as HTMLElement | undefined;
      if (!rect || !el) return;
      el.style.position = "fixed";
      el.style.zIndex = "50";
      el.style.left = `${Math.min(rect.left, window.innerWidth - 300)}px`;
      const below = rect.bottom + 6;
      const tooLow = below + 280 > window.innerHeight;
      el.style.top = tooLow ? "" : `${below}px`;
      el.style.bottom = tooLow ? `${window.innerHeight - rect.top + 6}px` : "";
    };

    const toMenuProps = (props: SuggestionProps<MenuItem>): MenuProps => ({
      items: props.items,
      command: (item) => props.command(item),
      empty,
      quiet: quietWhenTyping && props.query.trim().length > 0,
    });

    return {
      onStart(props) {
        renderer = new ReactRenderer(SuggestionMenu, { props: toMenuProps(props), editor: props.editor });
        document.body.appendChild(renderer.element);
        place(props);
      },
      onUpdate(props) {
        renderer?.updateProps(toMenuProps(props));
        place(props);
      },
      onKeyDown({ event }: SuggestionKeyDownProps) {
        if (event.key === "Escape") {
          renderer?.destroy();
          renderer?.element.remove();
          renderer = null;
          return true;
        }
        return renderer?.ref?.onKeyDown(event) ?? false;
      },
      onExit() {
        renderer?.destroy();
        renderer?.element.remove();
        renderer = null;
      },
    };
  };
}
