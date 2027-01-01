"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";

import { api } from "../_shared/api";
import type { McpServerPublic } from "../_shared/types";

const INPUT =
  "h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30";

export function ToolsClient({ signInError }: { signInError: string | null }) {
  const [servers, setServers] = React.useState<McpServerPublic[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(signInError);
  const [connectingId, setConnectingId] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState({ name: "", url: "", key: "" });

  const refresh = React.useCallback(async () => {
    try {
      setServers((await api<{ servers: McpServerPublic[] }>("/api/mcp-servers")).servers);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load the tool servers");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  async function attempt(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    }
    await refresh();
  }

  async function connect(id: string) {
    setConnectingId(id);
    await attempt(async () => {
      const res = await api<{ authorizeUrl?: string }>(`/api/mcp-servers/${id}/connect`, {
        method: "POST",
        body: JSON.stringify({ origin: window.location.origin }),
      });
      if (res.authorizeUrl) window.location.assign(res.authorizeUrl);
    });
    setConnectingId(null);
  }

  const patch = (id: string, body: Record<string, unknown>) =>
    attempt(() => api(`/api/mcp-servers/${id}`, { method: "PATCH", body: JSON.stringify(body) }));

  return (
    <div className="space-y-6">
      {error ? (
        <div role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-danger">
          {error}
        </div>
      ) : null}

      <section className="rounded-xl border border-ink/10 bg-ink/5 p-5">
        <h2 className="text-base font-semibold">Tool servers (MCP)</h2>
        <p className="mt-1 text-sm text-ink/70">
          Servers whose tools agents can use while they write a reply. Choose which agents get them in
          Settings → Agents. The time and date tools are built in and need no server.
        </p>
        <p className="mt-2 text-sm text-ink/70">
          Crosstalk has no login. Anyone who can open it can use a connected server through the agents.
        </p>

        <form
          className="mt-4 grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            void attempt(async () => {
              const { server } = await api<{ server: McpServerPublic }>("/api/mcp-servers", {
                method: "POST",
                body: JSON.stringify(draft),
              });
              setDraft({ name: "", url: "", key: "" });
              await connect(server.id);
            });
          }}
        >
          <label className="grid gap-1 text-sm">
            <span className="text-ink/80">Name</span>
            <input
              className={INPUT}
              value={draft.name}
              onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
              placeholder="e.g. Memory"
              required
            />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="text-ink/80">Address</span>
            <input
              className={INPUT}
              value={draft.url}
              onChange={(e) => setDraft((d) => ({ ...d, url: e.target.value }))}
              placeholder="http://server:8420/mcp"
              required
            />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="text-ink/80">Access key</span>
            <input
              className={INPUT}
              type="password"
              autoComplete="off"
              value={draft.key}
              onChange={(e) => setDraft((d) => ({ ...d, key: e.target.value }))}
              placeholder="(optional)"
            />
            <span className="text-xs text-ink-faint">
              Leave empty if the server has its own sign-in page. It opens when you connect.
            </span>
          </label>
          <div className="self-center">
            <Button type="submit" className="addNewButton">
              Add and connect
            </Button>
          </div>
        </form>

        <div className="mt-6 grid gap-4">
          {loading ? (
            <div className="text-sm text-ink/60">Loading…</div>
          ) : servers.length === 0 ? (
            <div className="text-sm text-ink/60">No tool servers yet.</div>
          ) : (
            servers.map((s) => (
              <ServerCard
                key={s.id}
                server={s}
                connecting={connectingId === s.id}
                onConnect={() => void connect(s.id)}
                onPatch={(body) => void patch(s.id, body)}
                onDelete={() => {
                  if (window.confirm(`Remove ${s.name}? Agents lose its tools.`))
                    void attempt(async () => {
                      const res = await fetch(`/api/mcp-servers/${s.id}`, { method: "DELETE" });
                      if (!res.ok) throw new Error("Could not remove the server");
                    });
                }}
              />
            ))
          )}
        </div>
      </section>
    </div>
  );
}

function ServerCard(props: {
  server: McpServerPublic;
  connecting: boolean;
  onConnect: () => void;
  onPatch: (body: Record<string, unknown>) => void;
  onDelete: () => void;
}) {
  const s = props.server;
  return (
    <div className="rounded-lg border border-ink/10 bg-well p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium">{s.name}</div>
          <div className="truncate text-xs text-ink/60">
            {s.url} ·{" "}
            {s.connectedAt
              ? `${s.tools.length} tools, ${s.enabledTools.length} switched on`
              : "not connected yet"}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 text-sm text-ink/80">
            <input
              type="checkbox"
              className="h-4 w-4 accent-ink"
              checked={s.enabled}
              onChange={(e) => props.onPatch({ enabled: e.target.checked })}
            />
            Enabled
          </label>
          <Button type="button" variant="ghost" size="sm" disabled={props.connecting} onClick={props.onConnect}>
            {props.connecting ? "Connecting…" : s.connectedAt ? "Reconnect" : "Connect"}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={props.onDelete}>
            Remove
          </Button>
        </div>
      </div>

      {s.tools.length ? (
        <fieldset className="mt-3 grid gap-2 border-t border-ink/10 pt-3 text-sm">
          <legend className="sr-only">Tools of {s.name}</legend>
          <p className="text-xs text-ink-faint">
            Tools start switched off unless the server marks them as read-only. Be careful with tools
            that save or change things: an agent decides by itself when to use them.
          </p>
          {s.tools.map((t) => (
            <label key={t.name} className="flex items-start gap-2 text-ink/80">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-ink"
                checked={s.enabledTools.includes(t.name)}
                onChange={(e) =>
                  props.onPatch({
                    enabledTools: e.target.checked
                      ? [...s.enabledTools, t.name]
                      : s.enabledTools.filter((n) => n !== t.name),
                  })
                }
              />
              <span className="min-w-0">
                <span className="font-mono text-xs">{t.name}</span>
                <span className="block text-xs text-ink/60">{t.description}</span>
              </span>
            </label>
          ))}
        </fieldset>
      ) : null}
    </div>
  );
}
