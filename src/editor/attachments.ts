// Pictures, files and flowcharts in notes.
//
// Pasted or dropped files are copied into the garden's attachments/ folder
// and linked by a relative path, so the Markdown stays portable:
//
//   ![whiteboard](attachments/2026-12-17-whiteboard-3kq9zt.png)
//   [📎 budget.xlsx](attachments/2026-12-17-budget-7hy2ab.xlsx)
//
// ```mermaid code blocks show a live diagram under the code.

import { Extension } from "@tiptap/core";
import type { Editor } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import CodeBlock from "@tiptap/extension-code-block";
import { Plugin } from "@tiptap/pm/state";
import { convertFileSrc } from "@tauri-apps/api/core";
import { api } from "../lib/api";
import { renderChart } from "./charts";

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
      if (file.type.startsWith("image/")) {
        content.push({ type: "image", attrs: { src: path, alt: name.replace(/\.[^.]+$/, "") } });
      } else {
        content.push({ type: "text", text: `📎 ${name}`, marks: [{ type: "link", attrs: { href: path } }] }, { type: "text", text: " " });
      }
    } catch (e) {
      window.dispatchEvent(new CustomEvent("bloom:toast", { detail: String(e) }));
    }
  }
  if (!content.length) return;
  const chain = editor.chain().focus();
  (pos === undefined ? chain : chain.setTextSelection(pos)).insertContent(content).run();
}

/** Opens a file picker and attaches what you choose. */
export function pickFiles(editor: Editor) {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.onchange = () => attachFiles(editor, Array.from(input.files ?? []));
  input.click();
}

/** Images that load from the garden's attachments folder. */
export const AttachmentImage = Image.extend({
  addNodeView() {
    return ({ node }) => {
      const img = document.createElement("img");
      img.alt = node.attrs.alt ?? "";
      img.className = "note-image";
      img.title = "Double-click to open";
      const src = String(node.attrs.src ?? "");
      assetUrl(src).then((u) => (img.src = u));
      img.ondblclick = () => (src.startsWith("attachments/") ? api.openAttachment(src).catch(() => undefined) : window.open(src));
      return { dom: img };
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
function loadMermaid() {
  return (mermaidReady ??= import("mermaid").then((m) => {
    const dark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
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
      const draw = () => {
        const isChart = current.attrs.language === "chart";
        const isDiagram = current.attrs.language === "mermaid";
        dom.classList.toggle("is-diagram", isDiagram);
        dom.classList.toggle("is-chart", isChart);
        code.className = current.attrs.language ? `language-${current.attrs.language}` : "";
        if (isChart) {
          preview.classList.remove("diagram-error");
          preview.innerHTML = renderChart(current.textContent) + `<button type="button" class="chart-edit">${dom.classList.contains("editing") ? "Done" : "✎ Edit"}</button>`;
          return;
        }
        if (!isDiagram) {
          preview.innerHTML = "";
          return;
        }
        window.clearTimeout(timer);
        timer = window.setTimeout(async () => {
          const text = current.textContent.trim();
          if (!text) return;
          try {
            const mermaid = await loadMermaid();
            const { svg } = await mermaid.render(`bloom-diagram-${++diagramCount}`, repairFlowchart(text));
            preview.innerHTML = svg; // mermaid's strict mode sanitizes labels
            preview.classList.remove("diagram-error");
          } catch {
            preview.classList.add("diagram-error");
            preview.textContent = "The diagram has a mistake; fix the code above to see it.";
          }
        }, 350);
      };
      // A chart shows only its picture; ✎ Edit opens the text behind it.
      preview.addEventListener("mousedown", (e) => {
        if (!(e.target as HTMLElement).closest(".chart-edit")) return;
        e.preventDefault();
        dom.classList.toggle("editing");
        draw();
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
        ignoreMutation: (m) => preview.contains(m.target as Node),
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
