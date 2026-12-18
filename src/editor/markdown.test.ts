import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { seedbedExtensions } from "./extensions";
import { docToMarkdown, markdownToHtml } from "./markdown";
import { relativeDateLabel, resolveDateWord } from "./dates";

function roundTrip(md: string): string {
  const editor = new Editor({
    extensions: seedbedExtensions({ slackStyleBold: true, headless: true }),
    content: markdownToHtml(md),
  });
  const out = docToMarkdown(editor.getJSON());
  editor.destroy();
  return out;
}

const cases: Record<string, string> = {
  paragraphs: "Hello world\n\nSecond paragraph\n",
  marks: "Some **bold**, _italic_, ~~gone~~ and `code` text\n",
  nestedMarks: "**bold and _both_ here**\n",
  link: "See [the docs](https://example.com/docs) now\n",
  headings: "# One\n\n## Two\n\n### Three\n",
  bullets: "- one\n- two\n  - nested\n  - nested two\n- three\n",
  ordered: "1. first\n2. second\n3. third\n",
  tasks: "- [ ] send the doc\n- [x] book the room\n",
  nestedTasks: "- [ ] parent\n  - [ ] child\n",
  quote: "> a wise quote\n>\n> second paragraph\n",
  nestedQuoteList: "> - one\n> - two\n",
  code: "```ts\nconst x = 1;\n```\n",
  rule: "above\n\n---\n\nbelow\n",
  person: "Ask [@Sarah Chen](person:sarah@example.com) about it\n",
  bed: "Belongs in [#q1-planning](bed:q1-planning)\n",
  jira: "Blocked by [PLAT-1234](jira:PLAT-1234) still\n",
  date: "Due [Dec 19, 2026](date:2026-12-19)\n",
  chipsInTasks: "- [ ] ping [@Diego](person:diego@example.com) on [OPS-7](jira:OPS-7)\n",
  escapes: "2 \\* 3 is not \\`code\\` and snake_case stays\n",
  emoji: "Ship it 🚀\n",
  image: "Whiteboard ![whiteboard](attachments/2026-12-17-whiteboard-3kq9zt.png) from today\n",
  file: "Budget: [📎 budget.xlsx](attachments/2026-12-17-budget-7hy2ab.xlsx)\n",
  diagram: "```mermaid\nflowchart TD\n  A --> B\n```\n",
  chart: "```chart\nbars Where the work went\nShipping: 6\n```\n",
  theme: "About [#hiring](theme:hiring) again\n",
};

describe("markdown round trip", () => {
  for (const [name, md] of Object.entries(cases)) {
    it(name, () => expect(roundTrip(md)).toBe(md));
  }

  it("keeps checkboxes when a task list follows a bullet list", () => {
    const md = "- blocked on auth\n\n- [ ] send the doc\n- [x] book the offsite\n";
    expect(roundTrip(md)).toBe(md);
    expect(roundTrip(roundTrip(md))).toBe(md);
  });

  it("leaves an empty doc empty", () => expect(roundTrip("")).toBe(""));

  it("turns Slack-only checkbox shorthand into GFM", () => {
    const editor = new Editor({
      extensions: seedbedExtensions({ slackStyleBold: true, headless: true }),
      content: '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>done</p></li></ul>',
    });
    expect(docToMarkdown(editor.getJSON())).toBe("- [x] done\n");
  });
});

describe("dates", () => {
  const wed = new Date(2026, 11, 16); // Wednesday, Dec 16 2026
  it("resolves words", () => {
    expect(resolveDateWord("today", wed)).toBe("2026-12-16");
    expect(resolveDateWord("tomorrow", wed)).toBe("2026-12-17");
    expect(resolveDateWord("next fri", wed)).toBe("2026-12-18");
    expect(resolveDateWord("next wednesday", wed)).toBe("2026-12-23");
    expect(resolveDateWord("next week", wed)).toBe("2026-12-21");
    expect(resolveDateWord("someday", wed)).toBeNull();
  });
  it("labels relative to now", () => {
    expect(relativeDateLabel("2026-12-16", wed)).toBe("Today");
    expect(relativeDateLabel("2026-12-17", wed)).toBe("Tomorrow");
    expect(relativeDateLabel("2026-12-18", wed)).toBe("Fri");
    expect(relativeDateLabel("2027-01-30", wed)).toBe("Jan 30, 2027");
  });
});

describe("wikilinks", () => {
  it("keep [[links]] as plain text, unescaped", () => {
    const md = "See [[Q1 Priorities]] and [[Hiring#Loop|the loop]].\n";
    expect(roundTrip(md)).toBe(md);
  });
});
