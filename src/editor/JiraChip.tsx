// A live Jira chip: shows the key immediately, then the ticket's status and
// title once the Roots connection answers. Results are cached per session.

import { useEffect, useState } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { api, openExternal } from "../lib/api";
import type { JiraIssue } from "../lib/types";

const cache = new Map<string, Promise<JiraIssue | null>>();

function fetchIssue(key: string) {
  if (!cache.has(key)) cache.set(key, api.jiraIssue(key).catch(() => null));
  return cache.get(key)!;
}

export function JiraChipView({ node, selected }: NodeViewProps) {
  const key: string = node.attrs.key;
  const [issue, setIssue] = useState<JiraIssue | null>(null);

  useEffect(() => {
    let live = true;
    fetchIssue(key).then((i) => live && setIssue(i));
    return () => {
      live = false;
    };
  }, [key]);

  const status = issue?.status_category ?? "unknown";
  return (
    <NodeViewWrapper
      as="span"
      className={`chip chip-jira status-${status}${selected ? " selected" : ""}`}
      data-type="jira"
      data-key={key}
      title={issue ? `${issue.summary}\n${issue.status}${issue.assignee ? ` · ${issue.assignee}` : ""}` : key}
      onClick={(e: React.MouseEvent) => {
        if ((e.metaKey || e.ctrlKey) && issue) openExternal(issue.url);
      }}
    >
      <span className="chip-jira-key">{key}</span>
      {issue && <span className="chip-jira-status">{issue.status}</span>}
    </NodeViewWrapper>
  );
}
