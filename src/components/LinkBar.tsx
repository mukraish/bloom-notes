// ⌘K: add, edit or remove a link on the selected text.

import { useState } from "react";
import type { Editor } from "@tiptap/react";

export function LinkBar({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const [url, setUrl] = useState<string>(editor.getAttributes("link").href ?? "");

  const apply = () => {
    const href = url.trim();
    const chain = editor.chain().focus().extendMarkRange("link");
    if (!href) {
      chain.unsetLink().run();
    } else {
      const full = /^[a-z]+:/i.test(href) ? href : `https://${href}`;
      if (editor.state.selection.empty && !editor.isActive("link")) {
        editor.chain().focus().insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href: full } }] }).run();
      } else {
        chain.setLink({ href: full }).run();
      }
    }
    onClose();
  };

  return (
    <div className="link-bar">
      <span>🔗</span>
      <input
        autoFocus
        value={url}
        placeholder="Paste a link and press Enter (empty removes it)"
        onChange={(e) => setUrl(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") apply();
          if (e.key === "Escape") {
            onClose();
            editor.commands.focus();
          }
        }}
      />
    </div>
  );
}
