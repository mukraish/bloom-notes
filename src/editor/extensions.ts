// Every TipTap extension that makes the Seedbed feel like Slack:
// formatting as you type, @people, #beds, Jira chips, date chips,
// :emoji: shortcodes and the / command menu.

import { Extension, InputRule, markInputRule, markPasteRule, Node, PasteRule, mergeAttributes, type Editor, type Range } from "@tiptap/core";
import { PluginKey, type EditorState } from "@tiptap/pm/state";
import type { Node as ProseMirrorNode, ResolvedPos } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import CodeBlock from "@tiptap/extension-code-block";
import { AttachmentImage, DiagramCodeBlock, FileDrop } from "./attachments";
import { Bold, starInputRegex as boldStarRegex } from "@tiptap/extension-bold";
import { Italic, underscoreInputRegex, underscorePasteRegex } from "@tiptap/extension-italic";
import { Strike } from "@tiptap/extension-strike";
import { Link } from "@tiptap/extension-link";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import Mention from "@tiptap/extension-mention";
import Suggestion from "@tiptap/suggestion";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { api } from "../lib/api";
import { menuRenderer, type MenuItem } from "./SuggestionMenu";
import { JiraChipView } from "./JiraChip";
import { EMOJI } from "./emoji";
import { DEADLINE, resolveDateWord, resolveDeadline, relativeDateLabel } from "./dates";
import { SLASH_COMMANDS } from "./slashCommands";
import { WikiLinks } from "./wikilinks";
import { AskMarksExtension } from "./askMarks";

export interface SeedbedOptions {
  /** Slack habit: `*text*` means bold (and `_text_` means italic). */
  slackStyleBold: boolean;
  placeholder?: string;
}

// ------------------------------------------------------------ marks

/** Single-asterisk bold, as in Slack. `**text**` keeps working too. */
const slackBoldRegex = /(?:^|\s)(\*(?!\s+\*)([^*]+)\*(?!\s+\*))$/;

function boldExtension(slack: boolean) {
  return Bold.extend({
    addInputRules() {
      const rules = [markInputRule({ find: boldStarRegex, type: this.type })];
      if (slack) rules.push(markInputRule({ find: slackBoldRegex, type: this.type }));
      return rules;
    },
  });
}

function italicExtension(slack: boolean) {
  if (!slack) return Italic;
  // With Slack-style bold, `*` belongs to bold, so italic only uses `_`.
  return Italic.extend({
    addInputRules() {
      return [markInputRule({ find: underscoreInputRegex, type: this.type })];
    },
    addPasteRules() {
      return [markPasteRule({ find: underscorePasteRegex, type: this.type })];
    },
  });
}

/** Slack uses `~text~` and ⌘⇧X for strikethrough. */
const StrikeExtension = Strike.extend({
  addInputRules() {
    return [
      markInputRule({ find: /(?:^|\s)(~~(?!\s+~~)([^~]+)~~(?!\s+~~))$/, type: this.type }),
      markInputRule({ find: /(?:^|\s)(~(?!\s+~)([^~]+)~(?!\s+~))$/, type: this.type }),
    ];
  },
  addKeyboardShortcuts() {
    return {
      "Mod-Shift-x": () => this.editor.commands.toggleStrike(),
      "Mod-Shift-s": () => this.editor.commands.toggleStrike(),
    };
  },
});

// ------------------------------------------------------------ chips

/** Replaces the word just typed (match[1]) with an inline node and a space. */
function chipInputRule(find: RegExp, create: (match: RegExpMatchArray) => ProseMirrorNode | null, when: (state: EditorState) => boolean = () => true) {
  return new InputRule({
    find,
    handler: ({ state, range, match }) => {
      const node = when(state) ? create(match) : null;
      if (!node) return null;
      const start = range.from + match[0].indexOf(match[1]);
      state.tr.replaceWith(start, range.to, [node, state.schema.text(" ")]);
    },
  });
}

/** Whether the caret is in a to-do. */
function inTask($pos: ResolvedPos): boolean {
  for (let d = $pos.depth; d > 0; d--) if ($pos.node(d).type.name === "taskItem") return true;
  return false;
}

export const JiraNode = Node.create<{ reactView: boolean }>({
  name: "jira",
  addOptions() {
    return { reactView: true };
  },
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { key: { default: "", parseHTML: (el) => el.getAttribute("data-key") } };
  },
  parseHTML() {
    return [{ tag: 'span[data-type="jira"]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-type": "jira", "data-key": node.attrs.key, class: "chip chip-jira" }), node.attrs.key];
  },
  renderText({ node }) {
    return node.attrs.key;
  },
  addNodeView() {
    // Tests run a headless editor, which has no React renderer.
    return this.options.reactView ? ReactNodeViewRenderer(JiraChipView, { as: "span" }) : null;
  },
  addInputRules() {
    const type = this.type;
    return [chipInputRule(/(?:^|\s)([A-Z][A-Z0-9]{1,9}-\d+)\s$/, (m) => type.create({ key: m[1] }))];
  },
  addPasteRules() {
    const type = this.type;
    return [
      // Jira "browse" links become chips.
      new PasteRule({
        find: /https?:\/\/[^\s]+\/browse\/([A-Z][A-Z0-9]{1,9}-\d+)[^\s]*/g,
        handler: ({ state, range, match }) => {
          state.tr.replaceWith(range.from, range.to, type.create({ key: match[1] }));
        },
      }),
    ];
  },
});

export const DateNode = Node.create({
  name: "date",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return { date: { default: "", parseHTML: (el) => el.getAttribute("data-date") } };
  },
  parseHTML() {
    return [{ tag: 'span[data-type="date"]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-type": "date",
        "data-date": node.attrs.date,
        class: "chip chip-date",
        title: node.attrs.date,
      }),
      `📅 ${relativeDateLabel(node.attrs.date)}`,
    ];
  },
  renderText({ node }) {
    return node.attrs.date;
  },
  addInputRules() {
    const type = this.type;
    return [
      chipInputRule(
        /(?:^|\s)(today|tomorrow|eod|next (?:mon|tue|wed|thu|fri|sat|sun)[a-z]*|next week)\s$/i,
        (m) => {
          const date = resolveDateWord(m[1], new Date());
          return date ? type.create({ date }) : null;
        },
      ),
      // A to-do's deadline in plain words: "by Wednesday", "due Dec 28".
      chipInputRule(
        DEADLINE,
        (m) => {
          const date = resolveDeadline(m[1], new Date());
          return date ? type.create({ date }) : null;
        },
        (state) => inTask(state.selection.$from),
      ),
    ];
  },
});

/** The name to offer adding for what's typed after "@": one word, or a first
 * and last name ("@Priya Nair"). Null for prose ("@Priya said that"). */
export function newPerson(typed: string, known: string[]): string | null {
  const words = typed.trim().split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 3 || typed.trim().length < 2) return null;
  if (!words.every((w) => /^\p{L}[\p{L}'’.-]*$/u.test(w))) return null;
  if (words.length > 1 && !words.every((w) => /^\p{Lu}/u.test(w))) return null;
  const name = words.map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
  return known.some((k) => k.toLowerCase() === name.toLowerCase()) ? null : name;
}

const PersonMention = Mention.extend({ name: "person" }).configure({
  HTMLAttributes: { class: "chip chip-person" },
  renderText: ({ node }) => `@${node.attrs.label ?? node.attrs.id}`,
  renderHTML: ({ options, node }) => [
    "span",
    mergeAttributes({ "data-type": "person" }, options.HTMLAttributes, {
      "data-id": node.attrs.id,
      "data-label": node.attrs.label,
    }),
    `@${node.attrs.label ?? node.attrs.id}`,
  ],
  suggestion: {
    char: "@",
    pluginKey: new PluginKey("person-suggest"),
    items: async ({ query }) => {
      const people = await api.people(query.trim()).catch(() => []);
      const items = people.slice(0, 7).map<MenuItem>((p) => ({
        id: p.email || p.name,
        label: p.name,
        hint: p.email ?? p.source ?? undefined,
        icon: "👤",
      }));
      const name = newPerson(query, people.map((p) => p.name));
      if (name) items.push({ id: name, label: name, hint: "Add this person", icon: "➕" });
      return items;
    },
    allowSpaces: true,
    command: ({ editor, range, props }) => insertChip(editor, range, "person", props as MenuItem),
    render: menuRenderer("Type a name to add someone", true),
  },
});

/** A #theme: a tag that cuts across beds ("hiring", "cost-savings"). */
export const ThemeNode = Node.create({
  name: "theme",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return {
      id: { default: "", parseHTML: (el) => el.getAttribute("data-id") },
      label: { default: "", parseHTML: (el) => el.getAttribute("data-label") },
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-type="theme"]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, { "data-type": "theme", "data-id": node.attrs.id, "data-label": node.attrs.label, class: "chip chip-theme" }),
      `#${node.attrs.label || node.attrs.id}`,
    ];
  },
  renderText({ node }) {
    return `#${node.attrs.label || node.attrs.id}`;
  },
});

// "#" offers themes first (tags across beds), then beds (where a note lives).
const BedMention = Mention.extend({ name: "bed" }).configure({
  HTMLAttributes: { class: "chip chip-bed" },
  renderText: ({ node }) => `#${node.attrs.label ?? node.attrs.id}`,
  renderHTML: ({ options, node }) => [
    "span",
    mergeAttributes({ "data-type": "bed" }, options.HTMLAttributes, {
      "data-id": node.attrs.id,
      "data-label": node.attrs.label,
    }),
    `#${node.attrs.label ?? node.attrs.id}`,
  ],
  suggestion: {
    char: "#",
    pluginKey: new PluginKey("bed-suggest"),
    // Only trigger at a word start, so "C#" or "issue#4" stay text.
    allowedPrefixes: [" ", "("],
    items: async ({ query }) => {
      const [themes, beds] = await Promise.all([api.themes().catch(() => []), api.beds().catch(() => [])]);
      const q = slugify(query);
      const items = themes
        .filter((t) => !q || t.slug.includes(q))
        .slice(0, 6)
        .map<MenuItem>((t) => ({ id: `theme:${t.slug}`, label: t.slug, hint: `theme · ${t.count} ${t.count === 1 ? "note" : "notes"}`, icon: "🏷️" }));
      if (q && !themes.some((t) => t.slug === q)) {
        items.push({ id: `theme:${q}`, label: q, hint: "New tag", icon: "➕" });
      }
      items.push(
        ...beds
          .filter((b) => q && (b.slug.includes(q) || b.title.toLowerCase().includes(query.toLowerCase())))
          .slice(0, 3)
          .map<MenuItem>((b) => ({ id: `bed:${b.slug}`, label: b.slug, hint: `bed · ${b.title}`, icon: "🌿" })),
      );
      return items;
    },
    command: ({ editor, range, props }) => {
      const item = props as MenuItem;
      const [kind, ...rest] = item.id.split(":");
      insertChip(editor, range, kind === "bed" ? "bed" : "theme", { ...item, id: rest.join(":") });
    },
    render: menuRenderer("Type a tag, like #hiring"),
  },
});

function insertChip(editor: Editor, range: Range, type: string, item: MenuItem) {
  editor
    .chain()
    .focus()
    .insertContentAt(range, [
      { type, attrs: { id: item.id, label: item.label } },
      { type: "text", text: " " },
    ])
    .run();
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

// ------------------------------------------------------------ emoji

const EmojiShortcodes = Extension.create({
  name: "emojiShortcodes",
  addInputRules() {
    return [
      new InputRule({
        find: /:([a-z0-9_+-]+):$/,
        handler: ({ state, range, match }) => {
          const emoji = EMOJI[match[1]];
          if (!emoji) return null;
          state.tr.insertText(emoji, range.from, range.to);
        },
      }),
    ];
  },
});

// ------------------------------------------------------------ / commands

export const SlashCommands = Extension.create({
  name: "slashCommands",
  addProseMirrorPlugins() {
    return [
      Suggestion<MenuItem>({
        editor: this.editor,
        char: "/",
        pluginKey: new PluginKey("slash-suggest"),
        startOfLine: false,
        allowedPrefixes: [" "],
        items: ({ query }) =>
          SLASH_COMMANDS.filter(
            (c) => c.id.startsWith(query.toLowerCase()) || c.label.toLowerCase().includes(query.toLowerCase()),
          ).map(({ id, label, hint, icon }) => ({ id, label, hint, icon })),
        command: ({ editor, range, props }) => {
          const cmd = SLASH_COMMANDS.find((c) => c.id === props.id);
          editor.chain().focus().deleteRange(range).run();
          cmd?.run(editor);
        },
        render: menuRenderer("No matching command"),
      }),
    ];
  },
});

// ------------------------------------------------------------ assembled

export function seedbedExtensions(opts: SeedbedOptions & { headless?: boolean }) {
  return [
    StarterKit.configure({
      bold: false,
      italic: false,
      strike: false,
      link: false,
      // Markdown has no underline; leaving it out keeps files lossless.
      underline: false,
      heading: { levels: [1, 2, 3] },
      codeBlock: false,
    }),
    ...(opts.headless ? [Image.configure({ inline: true }), CodeBlock] : [AttachmentImage, DiagramCodeBlock, FileDrop]),
    boldExtension(opts.slackStyleBold),
    italicExtension(opts.slackStyleBold),
    StrikeExtension,
    Link.configure({ openOnClick: false, autolink: true, linkOnPaste: true, defaultProtocol: "https" }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Placeholder.configure({
      placeholder:
        opts.placeholder ??
        "Just start typing…  @ for people, # for topics, [[ to link a note, / for commands, [] for a to-do",
    }),
    PersonMention,
    BedMention,
    ThemeNode,
    JiraNode.configure({ reactView: !opts.headless }),
    DateNode,
    EmojiShortcodes,
    SlashCommands,
    ...(opts.headless ? [] : [WikiLinks, AskMarksExtension]),
  ];
}
