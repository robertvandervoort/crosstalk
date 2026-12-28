"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";

import { api } from "../_shared/api";
import type { LorebookEntryPublic, LorebookPublic } from "../_shared/types";

const INPUT =
  "h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30";

type Patch = Record<string, unknown>;

export function LorebooksClient() {
  const [lorebooks, setLorebooks] = React.useState<LorebookPublic[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [expandedId, setExpandedId] = React.useState<string | null>(null);
  const [name, setName] = React.useState("");

  const refresh = React.useCallback(async () => {
    try {
      const data = await api<{ lorebooks: LorebookPublic[] }>("/api/lorebooks");
      setLorebooks(data.lorebooks);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load lorebooks");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  async function change(path: string, method: string, body?: Patch) {
    setError(null);
    try {
      const res = await fetch(`/api/lorebooks${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!res.ok) throw new Error((await res.text()) || `Request failed (${res.status})`);
      await refresh();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the change");
      return false;
    }
  }

  async function importFile(file: File) {
    let source: unknown;
    try {
      source = JSON.parse(await file.text());
    } catch {
      setError("This file is not valid JSON.");
      return;
    }
    await change("", "POST", { name: file.name.replace(/\.json$/i, ""), source });
  }

  return (
    <div className="space-y-6">
      {error ? (
        <div role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-danger">
          {error}
        </div>
      ) : null}

      <section className="rounded-xl border border-ink/10 bg-ink/5 p-5">
        <h2 className="text-base font-semibold">Lorebooks</h2>
        <p className="mt-1 text-sm text-ink/70">
          Background facts that are added to an agent’s prompt when their keywords come up in recent
          messages. Link lorebooks to agents in Settings → Agents, or apply one to all agents.
        </p>

        <form
          className="mt-4 flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await change("", "POST", { name })) setName("");
          }}
        >
          <label className="grid min-w-0 flex-1 gap-1 text-sm">
            <span className="text-ink/80">New lorebook</span>
            <input
              className={INPUT}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. The city of Arden"
              required
            />
          </label>
          <Button type="submit" className="addNewButton">
            Add lorebook
          </Button>
        </form>
        <label className="mt-3 grid gap-1 text-sm">
          <span className="text-ink/80">Or import a lorebook file (SillyTavern or V3 JSON)</span>
          <input
            type="file"
            accept=".json"
            className="text-xs"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void importFile(file);
            }}
          />
        </label>

        <div className="mt-6 grid gap-4">
          {loading ? (
            <div className="text-sm text-ink/60">Loading…</div>
          ) : lorebooks.length === 0 ? (
            <div className="text-sm text-ink/60">No lorebooks yet.</div>
          ) : (
            lorebooks.map((b) => (
              <LorebookCard
                key={b.id}
                book={b}
                expanded={expandedId === b.id}
                onToggle={() => setExpandedId((id) => (id === b.id ? null : b.id))}
                onChange={(path, method, body) => void change(`/${b.id}${path}`, method, body)}
              />
            ))
          )}
        </div>
      </section>
    </div>
  );
}

function LorebookCard(props: {
  book: LorebookPublic;
  expanded: boolean;
  onToggle: () => void;
  onChange: (path: string, method: string, body?: Patch) => void;
}) {
  const b = props.book;
  const patch = (body: Patch) => props.onChange("", "PATCH", body);
  const usedBy = b.isGlobal ? "All agents" : b.agents.map((a) => a.name).join(", ") || "No agents";

  return (
    <div className="rounded-xl border border-ink/10 bg-well">
      <div className="flex items-start justify-between gap-3 p-4">
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          aria-expanded={props.expanded}
          onClick={props.onToggle}
        >
          <div className="truncate text-sm font-semibold">
            {props.expanded ? "▾" : "▸"} {b.name}
            {b.enabled ? "" : " (disabled)"}
          </div>
          <div className="mt-0.5 truncate text-xs text-ink-faint">
            {b.entries.length} {b.entries.length === 1 ? "entry" : "entries"} · {usedBy}
          </div>
        </button>
        <Button
          type="button"
          variant="danger"
          size="sm"
          onClick={() => {
            if (confirm(`Delete “${b.name}” and all its entries?`)) props.onChange("", "DELETE");
          }}
        >
          Delete
        </Button>
      </div>

      {props.expanded ? (
        <div className="grid gap-4 border-t border-ink/10 p-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="grid gap-1 text-sm">
              <span className="text-ink/80">Name</span>
              <input
                className={INPUT}
                defaultValue={b.name}
                onBlur={(e) => patch({ name: e.target.value })}
              />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-ink/80">Messages to scan</span>
              <input
                className={INPUT}
                type="number"
                min={0}
                defaultValue={b.scanDepth ?? ""}
                placeholder="4"
                onBlur={(e) => patch({ scanDepth: e.target.value || null })}
              />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-ink/80">Token budget</span>
              <input
                className={INPUT}
                type="number"
                min={0}
                defaultValue={b.tokenBudget ?? ""}
                placeholder="1024"
                onBlur={(e) => patch({ tokenBudget: e.target.value || null })}
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-4">
            <Check label="Enabled" checked={b.enabled} onChange={(v) => patch({ enabled: v })} />
            <Check
              label="Apply to all agents"
              checked={b.isGlobal}
              onChange={(v) => patch({ isGlobal: v })}
            />
            <Check
              label="Entries can trigger other entries"
              checked={b.recursiveScanning}
              onChange={(v) => patch({ recursiveScanning: v })}
            />
          </div>

          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Entries</h3>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => props.onChange("/entries", "POST", { name: "New entry" })}
            >
              Add entry
            </Button>
          </div>
          {b.entries.map((entry) => (
            <EntryEditor
              key={entry.id}
              entry={entry}
              onPatch={(body) => props.onChange(`/entries/${entry.id}`, "PATCH", body)}
              onDelete={() => props.onChange(`/entries/${entry.id}`, "DELETE")}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function EntryEditor(props: {
  entry: LorebookEntryPublic;
  onPatch: (body: Patch) => void;
  onDelete: () => void;
}) {
  const e = props.entry;
  // A regex can contain commas, so regex keys are edited one per line.
  const separator = e.useRegex ? "\n" : ", ";
  const split = (text: string) => text.split(e.useRegex ? /\n/ : /[,\n]/);

  return (
    <details className="rounded-lg border border-ink/10 bg-well-soft p-3">
      <summary className="cursor-pointer text-sm">
        {e.name || e.keys[0] || "Untitled entry"}
        <span className="text-xs text-ink-faint">
          {" "}
          {e.enabled ? (e.constant ? "always on" : e.keys.join(", ")) : "disabled"}
        </span>
      </summary>
      <div className="mt-3 grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">
            <span className="text-ink/80">Entry name</span>
            <input
              className={INPUT}
              defaultValue={e.name}
              onBlur={(ev) => props.onPatch({ name: ev.target.value })}
            />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="text-ink/80">Position</span>
            <select
              className={INPUT}
              value={e.position}
              onChange={(ev) => props.onPatch({ position: ev.target.value })}
            >
              <option value="before_char">Before the system prompt</option>
              <option value="after_char">After the system prompt</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            <span className="text-ink/80">Keywords ({e.useRegex ? "one per line" : "comma separated"})</span>
            <textarea
              key={separator}
              className="min-h-16 rounded-md border border-ink/10 bg-well px-3 py-2 text-sm outline-none focus:border-ink/30"
              defaultValue={e.keys.join(separator)}
              onBlur={(ev) => props.onPatch({ keys: split(ev.target.value) })}
            />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="text-ink/80">Secondary keywords</span>
            <textarea
              key={separator}
              className="min-h-16 rounded-md border border-ink/10 bg-well px-3 py-2 text-sm outline-none focus:border-ink/30"
              defaultValue={e.secondaryKeys.join(separator)}
              onBlur={(ev) => props.onPatch({ secondaryKeys: split(ev.target.value) })}
            />
          </label>
        </div>
        <label className="grid gap-1 text-sm">
          <span className="text-ink/80">Content</span>
          <textarea
            className="min-h-28 rounded-md border border-ink/10 bg-well px-3 py-2 text-sm outline-none focus:border-ink/30"
            defaultValue={e.content}
            onBlur={(ev) => props.onPatch({ content: ev.target.value })}
          />
        </label>
        <div className="flex flex-wrap gap-4">
          <Check label="Enabled" checked={e.enabled} onChange={(v) => props.onPatch({ enabled: v })} />
          <Check label="Always on" checked={e.constant} onChange={(v) => props.onPatch({ constant: v })} />
          <Check
            label="Require a secondary keyword"
            checked={e.selective}
            onChange={(v) => props.onPatch({ selective: v })}
          />
          <Check label="Regex keywords" checked={e.useRegex} onChange={(v) => props.onPatch({ useRegex: v })} />
          <Check
            label="Case sensitive"
            checked={e.caseSensitive}
            onChange={(v) => props.onPatch({ caseSensitive: v })}
          />
        </div>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex gap-3">
            <label className="grid gap-1 text-sm">
              <span className="text-ink/80">Order</span>
              <input
                className={`${INPUT} w-28`}
                type="number"
                defaultValue={e.insertionOrder}
                onBlur={(ev) => props.onPatch({ insertionOrder: ev.target.value })}
              />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-ink/80">Priority</span>
              <input
                className={`${INPUT} w-28`}
                type="number"
                defaultValue={e.priority ?? ""}
                placeholder="(order)"
                onBlur={(ev) => props.onPatch({ priority: ev.target.value || null })}
              />
            </label>
          </div>
          <Button
            type="button"
            variant="danger"
            size="sm"
            onClick={() => {
              if (confirm("Delete this entry?")) props.onDelete();
            }}
          >
            Delete entry
          </Button>
        </div>
      </div>
    </details>
  );
}

function Check(props: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm text-ink/80">
      <input
        type="checkbox"
        className="h-4 w-4 accent-ink"
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      {props.label}
    </label>
  );
}
