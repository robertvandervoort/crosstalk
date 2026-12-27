"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type PatchResponse = {
  conversation: {
    id: string;
    title: string | null;
  };
};

function normalizeTitle(title: string | null | undefined): { raw: string; isDefault: boolean } {
  const raw = String(title ?? "").trim();
  const isDefault = !raw || raw.toLowerCase() === "untitled";
  return { raw, isDefault };
}

export function ConversationTitleEditor(props: {
  conversationId: string;
  title: string | null;
  onTitleChange: (next: string | null) => void;
  disabled?: boolean;
  placeholder?: string;
  displayAs?: "div" | "span" | "h1" | "h2";
  displayMode?: "truncate" | "wrap";
  displayClassName?: string;
  className?: string;
  stopPropagation?: boolean;
}) {
  const placeholder = props.placeholder ?? "Untitled";
  const Display = props.displayAs ?? "div";
  const displayMode = props.displayMode ?? "truncate";

  const norm = React.useMemo(() => normalizeTitle(props.title), [props.title]);
  const displayTitle = norm.isDefault ? placeholder : norm.raw;

  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (!editing) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  const stopPropagation = props.stopPropagation
    ? (e: React.SyntheticEvent) => {
        e.stopPropagation();
      }
    : undefined;

  const startEdit = () => {
    if (props.disabled) return;
    setError(null);
    setDraft(norm.isDefault ? "" : norm.raw);
    setEditing(true);
  };

  const cancelEdit = () => {
    setError(null);
    setEditing(false);
  };

  const save = async () => {
    if (props.disabled || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/conversations/${props.conversationId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: draft }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `Rename failed (${res.status})`);
      }
      const json = (await res.json()) as PatchResponse;
      props.onTitleChange(json.conversation.title ?? null);
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to rename");
    } finally {
      setSaving(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void save();
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancelEdit();
    }
  };

  const titleSpanClasses =
    displayMode === "wrap"
      ? "whitespace-normal break-words"
      : "inline-block max-w-[calc(100%-64px)] truncate align-baseline";

  return (
    <div className={cn("min-w-0 max-w-full", props.className)}>
      {editing ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2" onClick={stopPropagation}>
          <input
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            disabled={props.disabled || saving}
            placeholder={placeholder}
            className="h-9 min-w-0 flex-1 rounded-md border border-white/10 bg-black/20 px-3 text-sm text-white outline-none focus:border-white/30 disabled:opacity-60"
          />
          <Button variant="default" size="sm" disabled={props.disabled || saving} onClick={save}>
            {saving ? "Saving…" : "Save"}
          </Button>
          <Button variant="ghost" size="sm" disabled={props.disabled || saving} onClick={cancelEdit}>
            Cancel
          </Button>
        </div>
      ) : (
        <Display className={cn("min-w-0", props.displayClassName)}>
          <span className={titleSpanClasses}>{displayTitle}</span>{" "}
          <span className="inline-block align-baseline" onClick={stopPropagation}>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 border border-white/15 bg-black/20 px-2 text-[11px] text-white/80 hover:bg-white/10 hover:text-white"
              disabled={props.disabled}
              onClick={startEdit}
            >
              Rename
            </Button>
          </span>
        </Display>
      )}
      {error ? <div className="mt-1 text-xs text-red-200">{error}</div> : null}
    </div>
  );
}

