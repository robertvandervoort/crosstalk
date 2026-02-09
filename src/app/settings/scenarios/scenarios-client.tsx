"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";

import { api } from "../_shared/api";
import { compareByFirstWord } from "../_shared/format";
import type { ScenarioPublic } from "../_shared/types";

export function ScenariosClient() {
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [scenarios, setScenarios] = React.useState<ScenarioPublic[]>([]);
  const [expandedScenariosById, setExpandedScenariosById] = React.useState<Record<string, boolean>>(
    {},
  );

  const [showCreateScenario, setShowCreateScenario] = React.useState(false);
  const [scenarioDraft, setScenarioDraft] = React.useState<{
    scenarioName: string;
    scenarioText: string;
    enabled: boolean;
  }>({
    scenarioName: "",
    scenarioText: "",
    enabled: true,
  });

  const resetScenarioDraft = React.useCallback(() => {
    setScenarioDraft({ scenarioName: "", scenarioText: "", enabled: true });
  }, []);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const scs = await api<{ scenarios: ScenarioPublic[] }>("/api/scenarios");
      setScenarios(scs.scenarios);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load scenarios");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const toggleScenarioExpanded = React.useCallback((scenarioId: string) => {
    setExpandedScenariosById((prev) => ({
      ...prev,
      [scenarioId]: !prev[scenarioId],
    }));
  }, []);

  async function patchScenario(id: string, patch: Record<string, unknown>) {
    await api<{ scenario: ScenarioPublic }>(`/api/scenarios/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    await refresh();
  }

  async function deleteScenario(id: string) {
    if (!confirm("Delete this scenario?")) return;
    setError(null);
    await fetch(`/api/scenarios/${id}`, { method: "DELETE" });
    await refresh();
  }

  const scenariosSorted = React.useMemo(() => {
    return scenarios
      .slice()
      .sort(
        (a, b) =>
          compareByFirstWord(a.scenarioName, b.scenarioName) || a.id.localeCompare(b.id),
      );
  }, [scenarios]);

  return (
    <div className="space-y-6">
      {error ? (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">
          {error}
        </div>
      ) : null}

      <section className="rounded-xl border border-white/10 bg-white/5 p-5">
        <h2 className="text-base font-semibold">Scenarios</h2>
        <p className="mt-1 text-sm text-white/70">
          Scenarios define the shared context for a chat. In chat, the selected scenario is
          prepended to each agent’s system prompt.
        </p>

        <div className="mt-4 flex items-center justify-end gap-2">
          <Button
            variant="secondary"
            size="sm"
            type="button"
            className={showCreateScenario ? undefined : "addNewButton"}
            onClick={() => {
              if (showCreateScenario) resetScenarioDraft();
              setShowCreateScenario((v) => !v);
            }}
          >
            {showCreateScenario ? "Cancel" : "Add new scenario"}
          </Button>
        </div>

        {showCreateScenario ? (
          <form
            className="mt-4 grid gap-4"
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              try {
                await api<{ scenario: ScenarioPublic }>("/api/scenarios", {
                  method: "POST",
                  body: JSON.stringify({
                    scenarioName: scenarioDraft.scenarioName,
                    scenarioText: scenarioDraft.scenarioText,
                    enabled: scenarioDraft.enabled,
                    sortOrder: scenarios.length,
                  }),
                });
                resetScenarioDraft();
                setShowCreateScenario(false);
                await refresh();
              } catch (e) {
                setError(e instanceof Error ? e.message : "Failed to create scenario");
              }
            }}
          >
            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Name</span>
              <input
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                value={scenarioDraft.scenarioName}
                onChange={(e) => setScenarioDraft((d) => ({ ...d, scenarioName: e.target.value }))}
                placeholder="e.g. Planning a home lab network"
                required
              />
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Scenario</span>
              <textarea
                className="min-h-28 rounded-md border border-white/10 bg-black/20 px-3 py-2 text-sm outline-none focus:border-white/30"
                value={scenarioDraft.scenarioText}
                onChange={(e) => setScenarioDraft((d) => ({ ...d, scenarioText: e.target.value }))}
                placeholder="Describe the context, goals, constraints, and any important background..."
              />
            </label>

            <label className="flex items-center gap-2 text-sm text-white/80">
              <input
                type="checkbox"
                className="h-4 w-4 accent-white"
                checked={scenarioDraft.enabled}
                onChange={(e) => setScenarioDraft((d) => ({ ...d, enabled: e.target.checked }))}
              />
              Enabled
            </label>

            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  resetScenarioDraft();
                  setShowCreateScenario(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="default" className="addNewButton">
                Save scenario
              </Button>
            </div>
          </form>
        ) : null}

        <div className="mt-6 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold">Configured scenarios</h3>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void refresh()}
              disabled={loading}
            >
              Refresh
            </Button>
          </div>

          {loading ? (
            <div className="text-sm text-white/60">Loading…</div>
          ) : scenarios.length === 0 ? (
            <div className="text-sm text-white/60">No scenarios yet.</div>
          ) : (
            <div className="grid gap-4">
              {scenariosSorted.map((s) => (
                <ScenarioCard
                  key={s.id}
                  scenario={s}
                  expanded={Boolean(expandedScenariosById[s.id])}
                  onToggleExpanded={() => toggleScenarioExpanded(s.id)}
                  onPatch={(patch) => void patchScenario(s.id, patch)}
                  onDelete={() => void deleteScenario(s.id)}
                />
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function ScenarioCard(props: {
  scenario: ScenarioPublic;
  expanded: boolean;
  onToggleExpanded: () => void;
  onPatch: (patch: Record<string, unknown>) => void;
  onDelete: () => void;
}) {
  const s = props.scenario;
  const title = String(s.scenarioName || "").trim() || "Scenario";

  return (
    <div className="rounded-xl border border-white/10 bg-black/20">
      <div className="flex items-start justify-between gap-3 p-4">
        <button type="button" className="min-w-0 text-left" onClick={props.onToggleExpanded}>
          <div className="truncate text-sm font-semibold">{title}</div>
          <div className="mt-0.5 text-xs text-white/50">
            {props.expanded ? "Click to collapse" : "Click to expand"}
          </div>
        </button>

        <div className="flex items-center gap-2">
          <Button variant="danger" size="sm" type="button" onClick={props.onDelete}>
            Delete
          </Button>
        </div>
      </div>

      {props.expanded ? (
        <div className="grid gap-4 border-t border-white/10 p-4">
          <label className="grid gap-1 text-sm">
            <span className="text-white/80">Name</span>
            <input
              className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
              defaultValue={s.scenarioName}
              onBlur={(e) => props.onPatch({ scenarioName: e.target.value })}
            />
          </label>

          <label className="grid gap-1 text-sm">
            <span className="text-white/80">Scenario</span>
            <textarea
              className="min-h-28 rounded-md border border-white/10 bg-black/20 px-3 py-2 text-sm outline-none focus:border-white/30"
              defaultValue={s.scenarioText}
              onBlur={(e) => props.onPatch({ scenarioText: e.target.value })}
              placeholder="Describe the context..."
            />
          </label>

          <label className="grid gap-1 text-sm">
            <span className="text-white/80">Enabled</span>
            <select
              className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
              defaultValue={s.enabled ? "true" : "false"}
              onChange={(e) => props.onPatch({ enabled: e.target.value === "true" })}
            >
              <option value="true">Enabled</option>
              <option value="false">Disabled</option>
            </select>
          </label>

          <p className="text-xs text-white/50">
            ID: <span className="font-mono">{s.id}</span>
          </p>
        </div>
      ) : null}
    </div>
  );
}

