// The team meetings Bloom can write talking points for. Keep in step with
// src-tauri/src/agile.rs, which decides what goes in each.

export interface Ceremony {
  key: string;
  icon: string;
  name: string;
  blurb: string;
  /** How a note for this meeting is usually titled. */
  title: RegExp;
}

export const CEREMONIES: Ceremony[] = [
  { key: "standup", icon: "☕️", name: "Daily standup", blurb: "What you finished, what's today, what's in the way.", title: /stand-?\s?up|daily (sync|scrum)|\bscrum\b/i },
  { key: "planning", icon: "🗺️", name: "Sprint planning", blurb: "A goal to propose, what carries over, what could derail it.", title: /(sprint|iteration|pi) planning|planning (meeting|session)/i },
  { key: "review", icon: "🎬", name: "Sprint review", blurb: "What shipped, why it matters, what to ask for.", title: /sprint (review|demo)|\bdemo\b|showcase/i },
  { key: "retro", icon: "🪞", name: "Retrospective", blurb: "What went well, what didn't, something to try.", title: /\bretro(spective)?\b/i },
  { key: "refinement", icon: "🔬", name: "Refinement", blurb: "What needs detail, what's too big, what to ask.", title: /refinement|grooming|backlog/i },
];

/** The meeting a note looks like it's for, from its title. */
export const ceremonyFor = (title: string) => CEREMONIES.find((c) => c.title.test(title));
