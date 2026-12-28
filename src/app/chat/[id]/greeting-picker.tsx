"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";

type AgentGreetings = { agentId: string; agentName: string; greetings: string[] };

/** Offers the active agents' greetings as the first message of an empty chat. */
export function GreetingPicker(props: {
  conversationId: string;
  /** Reloads the list when the participants or the scenario change. */
  reloadKey: string;
  disabled: boolean;
  onAdded: () => void;
}) {
  const { conversationId, reloadKey } = props;
  const [agents, setAgents] = React.useState<AgentGreetings[]>([]);
  const [agentId, setAgentId] = React.useState<string | null>(null);
  const [index, setIndex] = React.useState(0);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const ac = new AbortController();
    void fetch(`/api/conversations/${conversationId}/greetings`, { signal: ac.signal })
      .then((res) => (res.ok ? res.json() : { agents: [] }))
      .then((data: { agents?: AgentGreetings[] }) => setAgents(data.agents ?? []))
      .catch(() => {
        // Greetings are optional; the chat works without them.
      });
    return () => ac.abort();
  }, [conversationId, reloadKey]);

  const agent = agents.find((a) => a.agentId === agentId) ?? agents[0];
  if (!agent) return null;
  const position = Math.min(index, agent.greetings.length - 1);
  const content = agent.greetings[position]!;

  async function add() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/conversations/${conversationId}/greetings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentId: agent!.agentId, content }),
      });
      if (!res.ok) throw new Error((await res.text()) || "Could not add the greeting");
      props.onAdded();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add the greeting");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      aria-label="Opening greeting"
      className="mt-4 grid gap-3 rounded-xl border border-ink/10 bg-well-soft p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <label className="flex items-center gap-2">
          <span className="text-ink/70">Open with a greeting from</span>
          <select
            className="h-9 rounded-md border border-ink/10 bg-well px-2 text-sm outline-none focus:border-ink/30"
            value={agent.agentId}
            onChange={(e) => {
              setAgentId(e.target.value);
              setIndex(0);
            }}
          >
            {agents.map((a) => (
              <option key={a.agentId} value={a.agentId}>
                {a.agentName}
              </option>
            ))}
          </select>
        </label>
        {agent.greetings.length > 1 ? (
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              aria-label="Previous greeting"
              disabled={position === 0}
              onClick={() => setIndex(position - 1)}
            >
              ‹
            </Button>
            <span className="text-xs tabular-nums text-ink/60">
              {position + 1} of {agent.greetings.length}
            </span>
            <Button
              variant="ghost"
              size="sm"
              aria-label="Next greeting"
              disabled={position === agent.greetings.length - 1}
              onClick={() => setIndex(position + 1)}
            >
              ›
            </Button>
          </div>
        ) : null}
      </div>
      <p className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-6 text-ink/80">
        {content}
      </p>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
      <div>
        <Button variant="secondary" size="sm" disabled={saving || props.disabled} onClick={() => void add()}>
          Use this greeting
        </Button>
      </div>
    </section>
  );
}
