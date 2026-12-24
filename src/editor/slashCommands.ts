// The "/" menu. Editing commands act on the editor directly; app-level ones
// ("link the current meeting", "harvest") are announced as a DOM event that
// the Seedbed component listens for.

import type { Editor } from "@tiptap/core";
import { toIsoDate } from "./dates";
import { FLOWCHART_TEMPLATE, pickFiles } from "./attachments";

export type AppAction = "link-meeting" | "harvest" | "tend" | "compost";

export function emitAppAction(action: AppAction) {
  window.dispatchEvent(new CustomEvent("bloom:slash", { detail: action }));
}

export interface SlashCommand {
  id: string;
  label: string;
  hint: string;
  icon: string;
  run: (editor: Editor) => void;
}

const template = (editor: Editor, html: string) => editor.chain().focus().insertContent(html).run();

export const SLASH_COMMANDS: SlashCommand[] = [
  {
    id: "1on1",
    label: "1:1 notes",
    hint: "Updates, discussion, to-dos",
    icon: "🤝",
    run: (e) => {
      template(
        e,
        "<h2>Their updates</h2><ul><li><p></p></li></ul><h2>Discussion</h2><ul><li><p></p></li></ul>" +
          '<h2>To-dos</h2><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p></p></li></ul>',
      );
      emitAppAction("link-meeting");
    },
  },
  {
    id: "meeting",
    label: "Meeting notes",
    hint: "Agenda, notes, decisions, to-dos",
    icon: "🗓️",
    run: (e) => {
      template(
        e,
        "<h2>Agenda</h2><ul><li><p></p></li></ul><h2>Notes</h2><ul><li><p></p></li></ul>" +
          "<h2>Decisions</h2><ul><li><p></p></li></ul>" +
          '<h2>To-dos</h2><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p></p></li></ul>',
      );
      emitAppAction("link-meeting");
    },
  },
  {
    id: "tidy",
    label: "Tidy",
    hint: "Organize it, pull out to-dos, fix spelling; you check it first",
    icon: "✨",
    run: () => window.dispatchEvent(new Event("bloom:tidy")),
  },
  { id: "sprout", label: "To-do", hint: "[] also works", icon: "🌱", run: (e) => e.chain().focus().toggleTaskList().run() },
  { id: "h1", label: "Heading 1", hint: "# ", icon: "H1", run: (e) => e.chain().focus().toggleHeading({ level: 1 }).run() },
  { id: "h2", label: "Heading 2", hint: "## ", icon: "H2", run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run() },
  { id: "h3", label: "Heading 3", hint: "### ", icon: "H3", run: (e) => e.chain().focus().toggleHeading({ level: 3 }).run() },
  { id: "bullet", label: "Bullet list", hint: "- ", icon: "•", run: (e) => e.chain().focus().toggleBulletList().run() },
  { id: "numbered", label: "Numbered list", hint: "1. ", icon: "1.", run: (e) => e.chain().focus().toggleOrderedList().run() },
  { id: "quote", label: "Quote", hint: "> ", icon: "❝", run: (e) => e.chain().focus().toggleBlockquote().run() },
  { id: "code", label: "Code block", hint: "```", icon: "</>", run: (e) => e.chain().focus().toggleCodeBlock().run() },
  { id: "divider", label: "Divider", hint: "---", icon: "—", run: (e) => e.chain().focus().setHorizontalRule().run() },
  {
    id: "today",
    label: "Today's date",
    hint: "or type today / tomorrow",
    icon: "📅",
    run: (e) =>
      e.chain().focus().insertContent([{ type: "date", attrs: { date: toIsoDate(new Date()) } }, { type: "text", text: " " }]).run(),
  },
  {
    id: "flowchart",
    label: "Flowchart",
    hint: "A diagram from simple text (Mermaid)",
    icon: "🔀",
    run: (e) => e.chain().focus().insertContent({ type: "codeBlock", attrs: { language: "mermaid" }, content: [{ type: "text", text: FLOWCHART_TEMPLATE }] }).run(),
  },
  {
    id: "chart",
    label: "Chart",
    hint: "Bars from simple text: label: number",
    icon: "📊",
    run: (e) =>
      e.chain().focus().insertContent({ type: "codeBlock", attrs: { language: "chart" }, content: [{ type: "text", text: "bars My chart\nFirst: 3\nSecond: 5\nThird: 2" }] }).run(),
  },
  { id: "attach", label: "Attach a file or picture", hint: "Or paste / drop it into the note", icon: "📎", run: (e) => pickFiles(e) },
  {
    id: "thorn",
    label: "Friction",
    hint: "Mark friction: scope creep, a blocker, toil",
    icon: "🌵",
    run: (e) => e.chain().focus().insertContent("🌵 ").run(),
  },
  { id: "link-meeting", label: "Link current meeting", hint: "File this note with that meeting", icon: "🔗", run: () => emitAppAction("link-meeting") },
  { id: "tend", label: "Tidy this note", hint: "Ask the Gardener to organize it now", icon: "🪴", run: () => emitAppAction("tend") },
  { id: "harvest", label: "Report", hint: "Summarize the last 7 days", icon: "🧺", run: () => emitAppAction("harvest") },
  { id: "compost", label: "Archive this note", hint: "Put it away; you can bring it back", icon: "🍂", run: () => emitAppAction("compost") },
];
