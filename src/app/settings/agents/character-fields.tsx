"use client";

import * as React from "react";

import { AgentAvatar, agentAvatarUrl } from "@/components/agent-avatar";
import { Button } from "@/components/ui/button";

import type { AgentPublic, LorebookPublic, McpServerPublic, ScenarioPublic } from "../_shared/types";

const TEXTAREA =
  "min-h-20 rounded-md border border-ink/10 bg-well px-3 py-2 text-sm outline-none focus:border-ink/30";

/** Portrait, scenario, tools, lorebooks, greetings and the other character settings of a saved agent. */
export function CharacterFields(props: {
  agent: AgentPublic;
  scenarios: ScenarioPublic[];
  lorebooks: LorebookPublic[];
  mcpServers: McpServerPublic[];
  onPatch: (patch: Record<string, unknown>) => void;
  onAvatarChanged: () => void;
}) {
  const a = props.agent;
  const [avatarError, setAvatarError] = React.useState<string | null>(null);

  async function changeAvatar(file: File | null) {
    setAvatarError(null);
    const res = await fetch(`/api/agents/${a.id}/avatar`, {
      method: file ? "PUT" : "DELETE",
      body: file,
    });
    if (res.ok) props.onAvatarChanged();
    else setAvatarError((await res.text()) || "Could not change the portrait.");
  }

  return (
    <div className="mt-4 grid gap-4 border-t border-ink/10 pt-4">
      <div className="flex items-center gap-4">
        <AgentAvatar
          name={a.name}
          src={agentAvatarUrl(a.id, a.avatarVersion)}
          className="h-20 w-20 rounded-lg text-xl"
        />
        <div className="grid gap-2 text-sm">
          <label className="grid gap-1">
            <span className="text-ink/80">Portrait</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
              className="text-xs"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void changeAvatar(file);
              }}
            />
          </label>
          {a.avatarVersion ? (
            <div>
              <Button type="button" variant="ghost" size="sm" onClick={() => void changeAvatar(null)}>
                Remove portrait
              </Button>
            </div>
          ) : null}
          {avatarError ? <p className="text-xs text-danger">{avatarError}</p> : null}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">
          <span className="text-ink/80">Nickname</span>
          <input
            className="h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30"
            defaultValue={a.nickname ?? ""}
            placeholder="Used for {{char}} instead of the name"
            onBlur={(e) => props.onPatch({ nickname: e.target.value })}
          />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="text-ink/80">Default scenario</span>
          <select
            className="h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30"
            value={a.defaultScenarioId ?? ""}
            onChange={(e) => props.onPatch({ defaultScenarioId: e.target.value || null })}
          >
            <option value="">(none)</option>
            {props.scenarios.map((s) => (
              <option key={s.id} value={s.id}>
                {s.scenarioName}
                {s.enabled ? "" : " (disabled)"}
              </option>
            ))}
          </select>
          <span className="text-xs text-ink-faint">Used when the chat has no scenario selected.</span>
        </label>
      </div>

      <fieldset className="grid gap-2 text-sm">
        <legend className="text-ink/80">Tools</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          <label className="flex items-center gap-2 text-ink/80">
            <input
              type="checkbox"
              className="h-4 w-4 accent-ink"
              checked={a.clock}
              onChange={(e) => props.onPatch({ clock: e.target.checked })}
            />
            Time and date
          </label>
          {props.mcpServers.map((s) => (
            <label key={s.id} className="flex items-center gap-2 text-ink/80">
              <input
                type="checkbox"
                className="h-4 w-4 accent-ink"
                checked={a.mcpServerIds.includes(s.id)}
                onChange={(e) =>
                  props.onPatch({
                    mcpServerIds: e.target.checked
                      ? [...a.mcpServerIds, s.id]
                      : a.mcpServerIds.filter((id) => id !== s.id),
                  })
                }
              />
              {s.name}
              {!s.enabled ? " (disabled)" : s.enabledTools.length ? "" : " (no tools switched on)"}
            </label>
          ))}
        </div>
        <p className="text-xs text-ink-faint">
          The model has to support tool use. Add more in Settings → Tools.
        </p>
      </fieldset>

      <fieldset className="grid gap-2 text-sm">
        <legend className="text-ink/80">Lorebooks</legend>
        {props.lorebooks.length === 0 ? (
          <p className="text-xs text-ink-faint">None yet. Add one in Settings → Lorebooks.</p>
        ) : (
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {props.lorebooks.map((b) => (
              <label key={b.id} className="flex items-center gap-2 text-ink/80">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-ink"
                  checked={b.isGlobal || a.lorebookIds.includes(b.id)}
                  disabled={b.isGlobal}
                  onChange={(e) =>
                    props.onPatch({
                      lorebookIds: e.target.checked
                        ? [...a.lorebookIds, b.id]
                        : a.lorebookIds.filter((id) => id !== b.id),
                    })
                  }
                />
                {b.name}
                {b.isGlobal ? " (all agents)" : b.enabled ? "" : " (disabled)"}
              </label>
            ))}
          </div>
        )}
      </fieldset>

      <TextList
        label="Greetings"
        hint="Offered as opening messages in a new chat."
        values={a.greetings}
        onChange={(greetings) => props.onPatch({ greetings })}
      />
      <TextList
        label="Group greetings"
        hint="Also offered when the chat has more than one agent."
        values={a.groupGreetings}
        onChange={(groupGreetings) => props.onPatch({ groupGreetings })}
      />

      <label className="grid gap-1 text-sm">
        <span className="text-ink/80">Example dialogue</span>
        <textarea
          className={TEXTAREA}
          defaultValue={a.exampleDialogue}
          placeholder={"<START>\n{{user}}: Hello\n{{char}}: …"}
          onBlur={(e) => props.onPatch({ exampleDialogue: e.target.value })}
        />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="text-ink/80">Post-history instructions</span>
        <textarea
          className={TEXTAREA}
          defaultValue={a.postHistoryInstructions}
          placeholder="Sent after the chat history, where models follow it most closely"
          onBlur={(e) => props.onPatch({ postHistoryInstructions: e.target.value })}
        />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="text-ink/80">Creator notes</span>
        <textarea
          className={TEXTAREA}
          defaultValue={a.creatorNotes}
          placeholder="For you only; never sent to the model"
          onBlur={(e) => props.onPatch({ creatorNotes: e.target.value })}
        />
      </label>
      <p className="text-xs text-ink-faint">
        Prompts, scenarios, greetings and lorebooks can use {"{{char}}"}, {"{{user}}"},{" "}
        {"{{group}}"}, {"{{random:a,b}}"}, {"{{pick:a,b}}"}, {"{{roll:d20}}"}, {"{{date}}"} and{" "}
        {"{{time}}"}.
      </p>
    </div>
  );
}

function TextList(props: {
  label: string;
  hint: string;
  values: string[];
  onChange: (values: string[]) => void;
}) {
  // Blank items are not saved, so a new one lives here until it has text.
  const [adding, setAdding] = React.useState(false);
  const items = adding ? [...props.values, ""] : props.values;

  return (
    <div className="grid gap-2 text-sm">
      <div className="flex items-center justify-between gap-3">
        <span className="text-ink/80">
          {props.label} <span className="text-xs text-ink-faint">{props.hint}</span>
        </span>
        <Button type="button" variant="ghost" size="sm" disabled={adding} onClick={() => setAdding(true)}>
          Add
        </Button>
      </div>
      {items.map((value, i) => (
        <div key={`${i}:${value}`} className="flex items-start gap-2">
          <textarea
            aria-label={`${props.label} ${i + 1}`}
            className={`${TEXTAREA} min-w-0 flex-1`}
            defaultValue={value}
            autoFocus={adding && i === props.values.length}
            onBlur={(e) => {
              const next = e.target.value.trim();
              if (i === props.values.length) setAdding(false);
              if (next === value.trim()) return;
              props.onChange(items.map((v, j) => (j === i ? next : v)).filter(Boolean));
            }}
          />
          {i < props.values.length ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Remove ${props.label} ${i + 1}`}
              onClick={() => props.onChange(props.values.filter((_, j) => j !== i))}
            >
              Remove
            </Button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
