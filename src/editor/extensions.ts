// Every TipTap extension that makes the Seedbed feel like Slack:
// formatting as you type, @people, #beds, Jira chips, date chips,
// :emoji: shortcodes and the / command menu.

import { Extension, InputRule, markInputRule, markPasteRule, Node, PasteRule, mergeAttributes, type Editor, type Range } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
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
import { resolveDateWord, relativeDateLabel } from "./dates";
import { SLASH_COMMANDS } from "./slashCommands";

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
function chipInputRule(find: RegExp, create: (match: RegExpMatchArray) => ProseMirrorNode | null) {
  return new InputRule({
    find,
    handler: ({ state, range, match }) => {
      const node = create(match);
      if (!node) return null;
      const start = range.from + match[0].indexOf(match[1]);
      state.tr.replaceWith(start, range.to, [node, state.schema.text(" ")]);
    },
  });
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
    ];
  },
});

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
      const people = await api.people(query).catch(() => []);
      return people.slice(0, 8).map<MenuItem>((p) => ({
        id: p.email || p.name,
        label: p.name,
        hint: p.email ?? p.source ?? undefined,
        icon: "👤",
      }));
    },
    command: ({ editor, range, props }) => insertChip(editor, range, "person", props as MenuItem),
    render: menuRenderer("No people found. Connect your calendar or Jira in the Almanac."),
  },
});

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
      const beds = await api.beds().catch(() => []);
      const q = query.toLowerCase();
      const items = beds
        .filter((b) => b.slug.includes(q) || b.title.toLowerCase().includes(q))
        .slice(0, 8)
        .map<MenuItem>((b) => ({ id: b.slug, label: b.slug, hint: b.title, icon: "🌿" }));
      const slug = slugify(query);
      if (slug && !beds.some((b) => b.slug === slug)) {
        items.push({ id: slug, label: slug, hint: "Plant a new bed", icon: "➕" });
      }
      return items;
    },
    command: ({ editor, range, props }) => insertChip(editor, range, "bed", props as MenuItem),
    render: menuRenderer("Type a name to plant a new bed"),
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
    }),
    boldExtension(opts.slackStyleBold),
    italicExtension(opts.slackStyleBold),
    StrikeExtension,
    Link.configure({ openOnClick: false, autolink: true, linkOnPaste: true, defaultProtocol: "https" }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Placeholder.configure({
      placeholder:
        opts.placeholder ??
        "Just start typing…  @ for people, # for beds, / for commands, [] for a sprout",
    }),
    PersonMention,
    BedMention,
    JiraNode.configure({ reactView: !opts.headless }),
    DateNode,
    EmojiShortcodes,
    SlashCommands,
  ];
}
