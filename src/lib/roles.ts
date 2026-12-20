// What you do shapes what Bloom offers first: the templates on a new note and
// the meetings on Talking points. Everything else is still there, further down.

import type { StrategyGuide } from "./types";

type Template = StrategyGuide["templates"][number];

export interface Role {
  key: string;
  icon: string;
  name: string;
  what: string;
  /** Talking points that come first (see agile.ts). */
  meetings: string[];
  templates: Template[];
}

const DESIGN: Template = {
  name: "Design proposal",
  icon: "📐",
  body: "**Problem:** \n**Who it's for:** \n\n**Constraints**\n- \n\n**Options considered**\n- \n\n**Recommendation:** \n\n**Risks and unknowns**\n- \n\n**Who needs to agree**\n- ",
};
const STANDUP: Template = { name: "Standup", icon: "☕️", body: "**Yesterday**\n- \n\n**Today**\n- [ ] \n\n**In the way**\n- " };

export const ROLES: Role[] = [
  {
    key: "engineer",
    icon: "🛠️",
    name: "Individual contributor",
    what: "Standups, tickets, design notes, 1:1s with your manager.",
    meetings: ["standup", "refinement", "planning", "retro"],
    templates: [STANDUP, { name: "Debugging log", icon: "🐞", body: "**Symptom:** \n**Seen in:** \n\n**What I've ruled out**\n- \n\n**Cause:** \n\n**Fix**\n- [ ] " }],
  },
  {
    key: "principal",
    icon: "🧭",
    name: "Staff or principal",
    what: "Design reviews, cross-team decisions, technical direction.",
    meetings: ["design", "crossteam", "leadership", "refinement"],
    templates: [DESIGN, { name: "Incident review", icon: "🚨", body: "**What happened:** \n**Impact:** \n\n**Timeline**\n- \n\n**Why it happened**\n- \n\n**What we'll change**\n- [ ] " }],
  },
  {
    key: "manager",
    icon: "🧑‍🌾",
    name: "Manager or director",
    what: "1:1s with your team, planning, hiring, budgets.",
    meetings: ["leadership", "planning", "crossteam", "retro"],
    templates: [{ name: "Cost analysis", icon: "💰", body: "**Question:** \n\n**What it costs today**\n- \n\n**Options**\n- \n\n**What we'd save:** \n\n**Assumptions**\n- \n\n**Decision needed by:** " }],
  },
  {
    key: "program",
    icon: "🗺️",
    name: "Program or product manager",
    what: "Milestones, dependencies, risks, stakeholder updates.",
    meetings: ["crossteam", "leadership", "planning", "review"],
    templates: [
      { name: "Program check-in", icon: "🗺️", body: "**Milestone:** \n**Target date:** \n\n**Since last time**\n- \n\n**Waiting on others**\n- \n\n**Risks**\n- \n\n**Next**\n- [ ] " },
      { name: "Risk", icon: "🧱", body: "**Risk:** \n**Likelihood:** \n**If it happens:** \n**Owner:** \n\n**What we'll do about it**\n- [ ] " },
    ],
  },
  {
    key: "people",
    icon: "🤝",
    name: "HR or recruiting",
    what: "Interviews, hiring plans, policies, sensitive conversations.",
    meetings: ["crossteam", "leadership", "planning"],
    templates: [
      { name: "Hiring intake", icon: "🧲", body: "**Role:** \n**Hiring manager:** \n**Start by:** \n\n**Must have**\n- \n\n**Nice to have**\n- \n\n**Interview plan**\n- \n\n**Next**\n- [ ] " },
      { name: "Interview debrief", icon: "🎤", body: "**Candidate:** \n**Role:** \n\n**Evidence for**\n- \n\n**Evidence against**\n- \n\n**Recommendation:** \n\n**Next**\n- [ ] " },
      { name: "Sensitive conversation", icon: "🔒", body: "**Who:** \n**Date:** \n\n**What was said**\n- \n\n**What we agreed**\n- \n\n**Follow-up**\n- [ ] " },
    ],
  },
];

/** Templates whose notes start out private. */
export const PRIVATE_TEMPLATES = new Set(["Sensitive conversation", "Interview debrief"]);

/** Templates whose notes keep their dated name ("Standup · Dec 19") when the Gardener tends them. */
export const DATED_TEMPLATES = new Set(["Standup", "1:1", "Meeting", "Program check-in"]);

export const roleFor = (key?: string | null) => ROLES.find((r) => r.key === key);

/** Items that suit the role first (in its order), then the rest as they were. */
export function firstFor<T>(all: T[], key: (x: T) => string, order: string[] = []): [T[], T[]] {
  const first = order.map((k) => all.find((x) => key(x) === k)).filter((x): x is T => x !== undefined);
  return [first, all.filter((x) => !first.includes(x))];
}
