// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { seedbedExtensions } from "./extensions";
import { docToMarkdown, markdownToHtml } from "./markdown";
import { addItem, addSummary } from "./meetingSection";
import type { ListenItem } from "../lib/types";

const item = (id: number, kind: ListenItem["kind"], text: string, who = "", due: string | null = null): ListenItem => ({ id, kind, text, who, due, state: "new" });
const made: Editor[] = [];
const note = (md: string) => {
  const e = new Editor({ extensions: seedbedExtensions({ slackStyleBold: true, headless: true }), content: markdownToHtml(md) });
  made.push(e);
  return e;
};
// Closed before the test's page goes, so none of their timers outlive it.
afterEach(() => made.splice(0).forEach((e) => e.destroy()));
const md = (e: Editor) => docToMarkdown(e.getJSON()).trim();

describe("adding what a meeting gave to the note", () => {
  it("puts each item in its group, as what it is", () => {
    const e = note("Agenda: the release");
    addItem(e, item(1, "point", "Retry logic is in review"));
    addItem(e, item(2, "todo", "Write the release notes", "me"));
    addItem(e, item(3, "decision", "Ship without the new dashboard"));
    addItem(e, item(4, "todo", "Update the runbook", "Karen"));
    addItem(e, item(5, "question", "Do we need legal sign-off"));
    addItem(e, item(6, "point", "Finance database access is still blocked"));
    addSummary(e, "Weekly team meeting about Thursday's release.");
    const out = md(e);
    expect(out).toBe(
      [
        "Agenda: the release",
        "",
        "## From the meeting",
        "",
        "Weekly team meeting about Thursday's release.",
        "",
        "### Key points",
        "",
        "- Retry logic is in review",
        "- Finance database access is still blocked",
        "",
        "### To-dos",
        "",
        "- [ ] Write the release notes",
        "- [ ] @Karen Update the runbook",
        "",
        "### Decisions",
        "",
        "- Ship without the new dashboard",
        "",
        "### Open questions",
        "",
        "- Do we need legal sign-off?",
      ].join("\n"),
    );
  });

  it("adds to a section that's already there, and the summary once", () => {
    const e = note("## From the meeting\n\n### To-dos\n\n- [ ] Book the room\n\n## Later\n\nMy own notes");
    addItem(e, item(1, "todo", "Send the deck"));
    addSummary(e, "Planning the offsite.");
    addSummary(e, "Planning the offsite.");
    const out = md(e);
    expect(out).toContain("## From the meeting\n\nPlanning the offsite.\n\n### To-dos\n\n- [ ] Book the room\n- [ ] Send the deck\n\n## Later");
    expect(out.match(/Planning the offsite/g)).toHaveLength(1);
  });
});
