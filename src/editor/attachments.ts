import { isDark } from "../lib/theme";
// Pictures, files and flowcharts in notes.
//
// Pasted or dropped files are copied into the garden's attachments/ folder
// and linked by a relative path, so the Markdown stays portable:
//
//   ![whiteboard](attachments/2026-12-17-whiteboard-3kq9zt.png)
//   [📎 budget.xlsx](attachments/2026-12-17-budget-7hy2ab.xlsx)
//
// ```mermaid code blocks show a live diagram; ✎ Edit opens its text.

import { Extension } from "@tiptap/core";
import type { Editor } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import CodeBlock from "@tiptap/extension-code-block";
import { Plugin } from "@tiptap/pm/state";
import { convertFileSrc } from "@tauri-apps/api/core";
import { api } from "../lib/api";
import { renderChart } from "./charts";
import { markdownToHtml } from "./markdown";
import type { ImageSeen } from "../lib/types";

let root: Promise<string> | null = null;
const gardenRoot = () => (root ??= api.gardenRoot().catch(() => ""));

/** A URL the window can show for an image's src (attachments come through the asset protocol). */
export async function assetUrl(src: string): Promise<string> {
  if (!src.startsWith("attachments/")) return src;
  const r = await gardenRoot();
  if (!r) return src;
  try {
    return convertFileSrc(`${r}/${src}`);
  } catch {
    return src; // the browser preview has no asset protocol
  }
}

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Copies files into the garden and inserts them at `pos` (or the cursor). */
export async function attachFiles(editor: Editor, files: File[], pos?: number) {
  const content: object[] = [];
  for (const file of files) {
    try {
      const name = file.name || (file.type.startsWith("image/") ? `pasted.${file.type.split("/")[1] || "png"}` : "file");
      const path = await api.saveAttachment(name, await toBase64(file));
      // A picture, and each of several files, gets its own line.
      const own = file.type.startsWith("image/") || files.length > 1;
      const item = file.type.startsWith("image/")
        ? [{ type: "image", attrs: { src: path, alt: name.replace(/\.[^.]+$/, "") } }]
        : [{ type: "text", text: `📎 ${name}`, marks: [{ type: "link", attrs: { href: path } }] }, { type: "text", text: " " }];
      if (own) content.push({ type: "paragraph", content: item });
      else content.push(...item);
    } catch (e) {
      window.dispatchEvent(new CustomEvent("bloom:toast", { detail: String(e) }));
    }
  }
  if (!content.length) return;
  const chain = editor.chain().focus();
  (pos === undefined ? chain : chain.setTextSelection(pos)).insertContent(content).run();
}

const TEXT_FILE = /\.(md|markdown|txt|text)$/i;

/** What was dropped on Bloom outside a note, for the new note it makes. */
export type Dropped = { files: File[]; text: string };
let dropped: Dropped | null = null;
export const holdDropped = (d: Dropped) => (dropped = d);
export const takeDropped = () => {
  const d = dropped;
  dropped = null;
  return d;
};

/** Fills a new note with what was dropped: text and text files as the note's
 *  words, pictures and other files attached. */
export async function addDropped(editor: Editor, d: Dropped) {
  const parts: string[] = [];
  if (d.text.trim()) parts.push(d.text.trim());
  const others: File[] = [];
  for (const f of d.files) {
    if (TEXT_FILE.test(f.name) || (f.type.startsWith("text/") && !f.type.includes("html"))) parts.push((await f.text()).trim());
    else others.push(f);
  }
  if (parts.length) editor.chain().focus().setContent(markdownToHtml(parts.filter(Boolean).join("\n\n")), { emitUpdate: true }).focus("end").run();
  if (others.length) await attachFiles(editor, others, parts.length ? editor.state.doc.content.size : undefined);
}

/** Opens a file picker and attaches what you choose. */
export function pickFiles(editor: Editor) {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.onchange = () => attachFiles(editor, Array.from(input.files ?? []));
  input.click();
}

/** The first sentence or line of what was read, cut at a word if it's long. */
export function glimpse(said: string): string {
  const first = said.trim().split("\n")[0];
  const sentence = /^(.+?[.!?])(\s|$)/.exec(first)?.[1] ?? first;
  if (sentence.length <= 90) return sentence;
  return sentence.slice(0, 90).replace(/\s+\S*$/, "") + "…";
}

const PICTURE = /\.(png|jpe?g|gif|webp|heic|heif|tiff?|bmp)$/i;

/** Images that load from the garden's attachments folder, each with what
 *  was read from it underneath ("📷 What's in it"): its words, and what it
 *  shows when the model can see pictures. Read once, kept beside the picture,
 *  found by search; never written into the note unless you choose. */
export const AttachmentImage = Image.extend({
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const img = document.createElement("img");
      img.alt = node.attrs.alt ?? "";
      img.className = "note-image";
      img.title = "Double-click to open";
      const src = String(node.attrs.src ?? "");
      assetUrl(src).then((u) => (img.src = u));
      img.ondblclick = () => (src.startsWith("attachments/") ? api.openAttachment(src).catch(() => undefined) : window.open(src));
      if (!src.startsWith("attachments/") || !PICTURE.test(src)) return { dom: img };

      const dom = document.createElement("span");
      dom.className = "note-pic";
      dom.contentEditable = "false";
      const seenBox = document.createElement("span");
      seenBox.className = "pic-seen";
      dom.append(img, seenBox);
      let seen: ImageSeen | null = null;
      let open = false;
      let editing = false;
      let reading = false;

      const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = "") => {
        const e = document.createElement(tag);
        e.className = cls;
        if (text) e.textContent = text;
        return e;
      };
      const button = (label: string, run: () => void, cls = "link-button small-text") => {
        const b = el("button", cls, label);
        b.type = "button";
        b.onclick = (e) => {
          e.preventDefault();
          run();
        };
        return b;
      };
      const read = (again: boolean) => {
        reading = true;
        draw();
        api
          .seeImage(src, again)
          .then((s) => (seen = s))
          .catch((e) => (seen = { text: "", description: "", why_not: String(e), model: "", read_at: "", edited: false }))
          .finally(() => {
            reading = false;
            draw();
          });
      };
      /** The words (and description) as bullets after the paragraph the picture is in. */
      const addToNote = () => {
        if (!seen || typeof getPos !== "function") return;
        const at = getPos();
        if (at === undefined) return;
        const $at = editor.state.doc.resolve(at);
        const after = $at.depth > 0 ? $at.after($at.depth) : at + 1;
        const lines = seen.text.split("\n").map((l) => l.replace(/^[•·\-*]\s*/, "").trim()).filter(Boolean);
        const md = [seen.description && `*${seen.description}*`, ...lines.map((l) => `- ${l}`)].filter(Boolean).join("\n");
        if (md) editor.chain().focus().insertContentAt(after, markdownToHtml(md)).run();
      };

      const draw = () => {
        seenBox.replaceChildren();
        const words = seen ? seen.text.trim() : "";
        const label = reading ? "📷 Reading the picture…" : !seen ? "📷 What's in it" : words || seen.description ? `📷 What's in it${open ? "" : ` · ${glimpse(seen.description || words)}`}` : "📷 No words found in it";
        const toggle = button(label, () => {
          open = !open;
          if (open && !seen && !reading) read(false);
          draw();
        }, "pic-toggle");
        toggle.setAttribute("aria-expanded", String(open));
        if (reading) toggle.disabled = true;
        seenBox.append(toggle);
        if (!open || !seen || reading) return;
        const panel = el("span", "pic-panel");
        if (editing) {
          const d = el("textarea", "pic-edit");
          d.value = seen.description;
          d.placeholder = "What the picture shows";
          d.rows = 2;
          const t = el("textarea", "pic-edit");
          t.value = seen.text;
          t.placeholder = "The words in it";
          t.rows = Math.min(10, Math.max(3, seen.text.split("\n").length));
          const actions = el("span", "pic-actions");
          actions.append(
            button("Save", () => {
              api.correctImage(src, t.value, d.value).then((s) => {
                seen = s;
                editing = false;
                draw();
              });
            }, "small"),
            button("Cancel", () => {
              editing = false;
              draw();
            }),
          );
          panel.append(el("span", "route-label", "What it shows"), d, el("span", "route-label", "The words in it"), t, actions);
        } else {
          if (seen.description) panel.append(el("span", "pic-desc", seen.description));
          if (words) panel.append(el("span", "pic-text", words));
          if (!words && !seen.description) panel.append(el("span", "pic-why muted", "No words were found in it."));
          if (seen.why_not) panel.append(el("span", "pic-why muted", seen.why_not));
          const actions = el("span", "pic-actions");
          if (words || seen.description) actions.append(button("➕ Add to note", addToNote, "small ghost"));
          actions.append(
            button("Edit", () => {
              editing = true;
              draw();
            }),
            button("Read again", () => {
              if (seen?.edited && !window.confirm("Read the picture again? Your changes to what it says will be replaced.")) return;
              read(true);
            }),
          );
          panel.append(actions, el("span", "pic-note muted", "Kept beside the picture and found by search. Not part of your note unless you add it."));
        }
        seenBox.append(panel);
      };

      draw();
      // What was read before; a picture not read yet is read now, in the background.
      api
        .imageSeen(src)
        .then((s) => {
          if (s) {
            seen = s;
            draw();
          } else {
            read(false);
          }
        })
        .catch(() => undefined);

      return {
        dom,
        // Typing and clicking in the panel are the panel's, not the note's.
        stopEvent: (e: Event) => seenBox.contains(e.target as Node),
        ignoreMutation: () => true,
      };
    };
  },
}).configure({ inline: true, allowBase64: false });

/** Paste or drop files into a note. */
export const FileDrop = Extension.create({
  name: "fileDrop",
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        props: {
          handlePaste(_view, event) {
            const files = Array.from(event.clipboardData?.files ?? []);
            if (!files.length) return false;
            event.preventDefault();
            attachFiles(editor, files);
            return true;
          },
          handleDrop(view, event) {
            const files = Array.from((event as DragEvent).dataTransfer?.files ?? []);
            if (!files.length) return false;
            event.preventDefault();
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
            attachFiles(editor, files, at?.pos);
            return true;
          },
        },
      }),
    ];
  },
});

let mermaidReady: Promise<typeof import("mermaid").default> | null = null;
let diagramCount = 0;

/** Draws every ```mermaid block inside `root` in place of its code. */
export async function drawDiagramsIn(root: HTMLElement) {
  const blocks = Array.from(root.querySelectorAll("pre > code.language-mermaid"));
  if (!blocks.length) return;
  const mermaid = await loadMermaid();
  for (const code of blocks) {
    const pre = code.parentElement!;
    try {
      const { svg } = await mermaid.render(`bloom-diagram-${++diagramCount}`, repairFlowchart(code.textContent ?? ""));
      const fig = document.createElement("div");
      fig.className = "diagram-preview";
      fig.innerHTML = svg; // mermaid's strict mode sanitizes labels
      pre.replaceWith(fig);
    } catch {
      /* leave the code showing */
    }
  }
}
export function loadMermaid() {
  return (mermaidReady ??= import("mermaid").then((m) => {
    const dark = isDark();
    m.default.initialize({ startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "neutral", fontFamily: "inherit" });
    return m.default;
  }));
}

/** Code blocks; ```mermaid ones also draw their diagram, ```chart ones their chart. */
export const DiagramCodeBlock = CodeBlock.extend({
  addNodeView() {
    return ({ node }) => {
      let current = node;
      const dom = document.createElement("div");
      dom.className = "code-block-wrap";
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      pre.appendChild(code);
      dom.appendChild(pre);
      const preview = document.createElement("div");
      preview.className = "diagram-preview";
      preview.contentEditable = "false";
      dom.appendChild(preview);
      let timer = 0;
      let drawn: string | null = null; // the text the picture shows
      const draw = () => {
        const isChart = current.attrs.language === "chart";
        const isDiagram = current.attrs.language === "mermaid";
        dom.classList.toggle("is-diagram", isDiagram);
        dom.classList.toggle("is-chart", isChart);
        const cls = current.attrs.language ? `language-${current.attrs.language}` : "";
        if (code.className !== cls) code.className = cls;
        if (isChart) {
          preview.classList.remove("diagram-error");
          drawn = null;
          preview.innerHTML = renderChart(current.textContent) + `<button type="button" class="chart-edit">${dom.classList.contains("editing") ? "Done" : "✎ Edit"}</button>`;
          return;
        }
        if (!isDiagram) {
          preview.innerHTML = "";
          drawn = null;
          return;
        }
        // A diagram shows only its picture; ✎ Edit opens the text behind it.
        if (!preview.querySelector(".diagram-picture")) {
          preview.innerHTML = `<div class="diagram-picture"></div><button type="button" class="chart-edit"></button>`;
        }
        const picture = preview.querySelector(".diagram-picture") as HTMLElement;
        (preview.querySelector(".chart-edit") as HTMLElement).textContent = dom.classList.contains("editing") ? "Done" : "✎ Edit";
        window.clearTimeout(timer);
        timer = window.setTimeout(async () => {
          const text = current.textContent.trim();
          if (text === drawn) return;
          drawn = text;
          if (!text) {
            picture.textContent = "An empty diagram: press ✎ Edit to write one.";
            preview.classList.add("diagram-error");
            return;
          }
          try {
            const mermaid = await loadMermaid();
            const { svg } = await mermaid.render(`bloom-diagram-${++diagramCount}`, repairFlowchart(text));
            picture.innerHTML = svg; // mermaid's strict mode sanitizes labels
            preview.classList.remove("diagram-error");
            dom.classList.remove("broken");
          } catch {
            preview.classList.add("diagram-error");
            dom.classList.add("broken"); // keep the text in view so it can be fixed
            picture.textContent = "The diagram has a mistake; fix the text above to see it.";
          }
        }, 350);
      };
      const toggle = () => {
        dom.classList.toggle("editing");
        draw();
      };
      preview.addEventListener("mousedown", (e) => {
        if (!(e.target as HTMLElement).closest(".chart-edit")) return;
        e.preventDefault();
        toggle();
      });
      // Double-clicking the picture also opens its text.
      preview.addEventListener("dblclick", (e) => {
        if (current.attrs.language !== "mermaid" || dom.classList.contains("editing")) return;
        e.preventDefault();
        toggle();
      });
      draw();
      return {
        dom,
        contentDOM: code,
        update(updated) {
          if (updated.type !== current.type) return false;
          current = updated;
          draw();
          return true;
        },
        // Our own picture and the classes we set aren't edits to the note.
        ignoreMutation: (m) => preview.contains(m.target as Node) || (m.type === "attributes" && (m.target === dom || m.target === code)),
        destroy: () => window.clearTimeout(timer),
      };
    };
  },
});

/** A flowchart that's only a list of steps (no arrows) is drawn as a chain. */
export function repairFlowchart(text: string): string {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const head = /^(flowchart|graph)\b/i.exec(lines[0] ?? "");
  if (!head || /--|==|-\.|\bclass\b|\[|\(|\{/.test(lines.slice(1).join("\n")) || lines.length < 3) return text;
  const clean = (s: string) => s.replace(/["`]/g, "'");
  const nodes = lines.slice(1).map((l, i) => `  n${i}["${clean(l)}"]`);
  const arrows = lines.slice(2).map((_, i) => `  n${i} --> n${i + 1}`);
  return [/^(flowchart|graph)\s+(TD|TB|LR|RL|BT)/i.test(lines[0]) ? lines[0] : "flowchart TD", ...nodes, ...arrows].join("\n");
}

export const FLOWCHART_TEMPLATE = `flowchart TD
  A[Idea] --> B{Worth it?}
  B -- yes --> C[Ship it]
  B -- no --> D[Park it]`;
