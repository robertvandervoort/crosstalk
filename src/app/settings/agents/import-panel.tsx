"use client";

import * as React from "react";

import { AgentAvatar } from "@/components/agent-avatar";
import { Button } from "@/components/ui/button";

import { providerLabel } from "../_shared/format";
import type { EndpointPublic, ModelInfo } from "../_shared/types";

const FIELD =
  "rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30";

const FORMAT_LABELS: Record<string, string> = {
  chara_card_v1: "Character Card V1",
  chara_card_v2: "Character Card V2",
  chara_card_v3: "Character Card V3",
  backyard: "Backyard AI",
  lobehub: "LobeHub",
  open_webui: "Open WebUI",
};

type Preview = {
  index: number;
  format: string;
  name: string;
  systemPrompt: string;
  scenario: string;
  greetings: string[];
  groupGreetings: string[];
  creatorNotes: string;
  tags: string[];
  avatarUrl: string | null;
  lorebook: { name: string; entryCount: number } | null;
  warnings: string[];
};

type Draft = Preview & {
  selected: boolean;
  includeScenario: boolean;
  includeLorebook: boolean;
  includeAvatar: boolean;
};

/** A chosen file or a pasted link, under the form field name the server expects. */
type Source = { field: "file"; value: File } | { field: "url"; value: string };

async function send<T>(form: FormData): Promise<T> {
  const res = await fetch("/api/agents/import", { method: "POST", body: form });
  if (!res.ok) throw new Error((await res.text()) || `Import failed (${res.status})`);
  return (await res.json()) as T;
}

export function ImportPanel(props: {
  endpoints: EndpointPublic[];
  modelsByEndpointId: Record<string, ModelInfo[] | undefined>;
  onLoadModels: (endpointId: string) => void;
  onImported: () => void;
  onCancel: () => void;
}) {
  const [source, setSource] = React.useState<Source | null>(null);
  const [url, setUrl] = React.useState("");
  const [drafts, setDrafts] = React.useState<Draft[]>([]);
  const [endpointId, setEndpointId] = React.useState(
    props.endpoints.length === 1 ? props.endpoints[0]!.id : "",
  );
  const [model, setModel] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const models = props.modelsByEndpointId[endpointId];
  const selected = drafts.filter((d) => d.selected);

  function patch(index: number, change: Partial<Draft>) {
    setDrafts((all) => all.map((d) => (d.index === index ? { ...d, ...change } : d)));
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed");
    } finally {
      setBusy(false);
    }
  }

  async function preview(next: Source) {
    setSource(next);
    setDrafts([]);
    await run(async () => {
      const form = new FormData();
      form.set(next.field, next.value);
      const { characters } = await send<{ characters: Preview[] }>(form);
      setDrafts(
        characters.map((c) => ({
          ...c,
          selected: true,
          includeScenario: true,
          includeLorebook: true,
          includeAvatar: true,
        })),
      );
    });
  }

  async function save() {
    if (!source) return;
    await run(async () => {
      const form = new FormData();
      form.set(source.field, source.value);
      form.set(
        "choices",
        JSON.stringify(
          selected.map((d) => ({
            index: d.index,
            endpointId,
            selectedModel: model || null,
            name: d.name,
            systemPrompt: d.systemPrompt,
            includeScenario: d.includeScenario,
            includeLorebook: d.includeLorebook,
            includeAvatar: d.includeAvatar,
          })),
        ),
      );
      await send(form);
      props.onImported();
    });
  }

  return (
    <div className="mt-4 grid gap-4 rounded-xl border border-ink/10 bg-ink/5 p-4">
      <label className="grid gap-1 text-sm">
        <span className="text-ink/80">Character file</span>
        <input
          type="file"
          accept=".png,.json,.charx,.byaf"
          disabled={busy}
          className="text-sm file:mr-3 file:rounded-md file:border file:border-ink/10 file:bg-well file:px-3 file:py-2 file:text-sm file:text-ink"
          onChange={(e) => {
            const next = e.target.files?.[0];
            if (next) void preview({ field: "file", value: next });
          }}
        />
        <span className="text-xs text-ink-faint">
          PNG or JSON character cards (Chub, RisuRealm, SillyTavern and others), CHARX, Backyard AI
          .byaf, LobeHub agents, and Open WebUI models.
        </span>
      </label>

      <form
        className="grid gap-1 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void preview({ field: "url", value: url.trim() });
        }}
      >
        <label htmlFor="import-link" className="text-ink/80">
          Or paste a link
        </label>
        <div className="flex gap-2">
          <input
            id="import-link"
            className={`h-10 min-w-0 flex-1 ${FIELD}`}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://"
            inputMode="url"
            autoComplete="off"
          />
          <Button type="submit" variant="secondary" disabled={busy || !url.trim()}>
            {busy && source?.field === "url" ? "Working…" : "Get character"}
          </Button>
        </div>
        <span className="text-xs text-ink-faint">
          A character page on RisuRealm, AICharacterCards, Pygmalion or LobeHub, or a direct link to
          a card file.
        </span>
      </form>

      {error ? (
        <div role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-danger">
          {error}
        </div>
      ) : null}

      {drafts.map((d) => (
        <div key={d.index} className="grid gap-3 rounded-lg border border-ink/10 bg-well-soft p-4">
          <div className="flex items-center gap-3">
            {drafts.length > 1 ? (
              <input
                type="checkbox"
                className="h-4 w-4 accent-ink"
                aria-label={`Import ${d.name}`}
                checked={d.selected}
                onChange={(e) => patch(d.index, { selected: e.target.checked })}
              />
            ) : null}
            <AgentAvatar
              name={d.name}
              src={d.includeAvatar ? d.avatarUrl : null}
              className="h-16 w-16 rounded-lg"
            />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">{d.name}</div>
              <div className="text-xs text-ink/60">
                {FORMAT_LABELS[d.format] ?? d.format}
                {d.tags.length ? ` · ${d.tags.slice(0, 8).join(", ")}` : ""}
              </div>
            </div>
          </div>

          {d.selected ? (
            <>
              <label className="grid gap-1 text-sm">
                <span className="text-ink/80">Agent name</span>
                <input
                  className={`h-10 ${FIELD}`}
                  value={d.name}
                  onChange={(e) => patch(d.index, { name: e.target.value })}
                />
              </label>
              <label className="grid gap-1 text-sm">
                <span className="text-ink/80">System prompt</span>
                <textarea
                  className={`min-h-40 py-2 ${FIELD}`}
                  value={d.systemPrompt}
                  onChange={(e) => patch(d.index, { systemPrompt: e.target.value })}
                />
              </label>

              <div className="flex flex-wrap gap-4 text-sm text-ink/80">
                {d.avatarUrl ? (
                  <Toggle
                    label="Portrait"
                    checked={d.includeAvatar}
                    onChange={(v) => patch(d.index, { includeAvatar: v })}
                  />
                ) : null}
                {d.scenario ? (
                  <Toggle
                    label="Scenario"
                    checked={d.includeScenario}
                    onChange={(v) => patch(d.index, { includeScenario: v })}
                  />
                ) : null}
                {d.lorebook ? (
                  <Toggle
                    label={`Lorebook (${d.lorebook.entryCount} entries)`}
                    checked={d.includeLorebook}
                    onChange={(v) => patch(d.index, { includeLorebook: v })}
                  />
                ) : null}
                {d.greetings.length + d.groupGreetings.length ? (
                  <span className="text-ink/60">
                    Greetings: {d.greetings.length + d.groupGreetings.length}
                  </span>
                ) : null}
              </div>

              {d.creatorNotes ? (
                <details className="text-sm">
                  <summary className="cursor-pointer text-ink/70">Creator notes</summary>
                  <p className="mt-2 whitespace-pre-wrap break-words text-ink/70">{d.creatorNotes}</p>
                </details>
              ) : null}
              {d.warnings.map((w) => (
                <p key={w} className="text-xs text-warning">
                  {w}
                </p>
              ))}
            </>
          ) : null}
        </div>
      ))}

      {drafts.length ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">
            <span className="text-ink/80">Endpoint</span>
            <select
              className={`h-10 ${FIELD}`}
              value={endpointId}
              onChange={(e) => {
                setEndpointId(e.target.value);
                setModel("");
              }}
            >
              <option value="" disabled>
                Select endpoint…
              </option>
              {props.endpoints.map((ep) => (
                <option key={ep.id} value={ep.id}>
                  {ep.name} ({providerLabel(ep.providerType)})
                </option>
              ))}
            </select>
          </label>
          <div className="grid gap-1 text-sm">
            <span className="text-ink/80">Model</span>
            {models ? (
              <select
                aria-label="Model"
                className={`h-10 ${FIELD}`}
                value={model}
                onChange={(e) => setModel(e.target.value)}
              >
                <option value="">(none)</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label ? `${m.label} (${m.id})` : m.id}
                  </option>
                ))}
              </select>
            ) : (
              <Button
                type="button"
                variant="secondary"
                disabled={!endpointId}
                onClick={() => props.onLoadModels(endpointId)}
              >
                Load models
              </Button>
            )}
          </div>
        </div>
      ) : null}

      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="ghost" onClick={props.onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="default"
          className="addNewButton"
          disabled={busy || !selected.length || !endpointId}
          onClick={() => void save()}
        >
          {busy ? "Working…" : selected.length > 1 ? `Import ${selected.length} agents` : "Import agent"}
        </Button>
      </div>
    </div>
  );
}

function Toggle(props: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2">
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
