"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { ConversationTitleEditor } from "@/components/conversation-title-editor";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type ConversationPreviewClient = {
  id: string;
  title: string | null;
  archived: boolean;
  updatedAtLabel: string;
  forkedFromConversationId: string | null;
  forkedFromMessageId: string | null;
  messageCount: number;
  lastMessage: null | {
    role: "USER" | "ASSISTANT" | "SYSTEM" | "TOOL";
    content: string;
    agentName: string | null;
  };
};

export function ChatsClient(props: { initialConversations: ConversationPreviewClient[] }) {
  const router = useRouter();
  const [conversations, setConversations] = React.useState<ConversationPreviewClient[]>(
    props.initialConversations,
  );
  const [showArchived, setShowArchived] = React.useState(false);
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() => new Set());
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const selectedCount = selectedIds.size;
  const selectionMode = selectedCount > 0;

  const clearSelection = React.useCallback(() => setSelectedIds(new Set()), []);

  const toggleSelected = React.useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const loadConversations = React.useCallback(async (opts: { includeArchived: boolean }) => {
    setBusy(true);
    setError(null);
    try {
      const qs = opts.includeArchived ? "?includeArchived=1" : "";
      const res = await fetch(`/api/conversations${qs}`, { method: "GET" });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `Failed (${res.status})`);
      }
      const json = (await res.json()) as { conversations: ConversationPreviewClient[] };
      setConversations(Array.isArray(json.conversations) ? json.conversations : []);
      clearSelection();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load conversations");
    } finally {
      setBusy(false);
    }
  }, [clearSelection]);

  const bulkAction = React.useCallback(
    async (action: "archive" | "delete") => {
      if (busy) return;
      const ids = Array.from(selectedIds);
      if (ids.length === 0) return;

      if (action === "delete") {
        const ok = window.confirm(
          `Delete ${ids.length} chat${ids.length === 1 ? "" : "s"} permanently? This cannot be undone.`,
        );
        if (!ok) return;
      }

      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/conversations/bulk", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, conversationIds: ids }),
        });
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          throw new Error(text || `Failed (${res.status})`);
        }

        clearSelection();
        await loadConversations({ includeArchived: showArchived });
      } catch (e) {
        setError(e instanceof Error ? e.message : "Action failed");
      } finally {
        setBusy(false);
      }
    },
    [busy, clearSelection, loadConversations, selectedIds, showArchived],
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <label className="flex items-center gap-2 text-sm text-white/80">
          <input
            type="checkbox"
            className="h-4 w-4 accent-white"
            checked={showArchived}
            disabled={busy}
            onChange={(e) => {
              const next = e.target.checked;
              setShowArchived(next);
              void loadConversations({ includeArchived: next });
            }}
          />
          Show archived chats
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-white/60">
            {selectedCount} selected
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled={busy || selectedCount === 0}
            onClick={() => void bulkAction("archive")}
          >
            Archive
          </Button>
          <Button
            variant="danger"
            size="sm"
            disabled={busy || selectedCount === 0}
            onClick={() => void bulkAction("delete")}
          >
            Delete
          </Button>
          {selectedCount ? (
            <Button variant="ghost" size="sm" disabled={busy} onClick={clearSelection}>
              Clear
            </Button>
          ) : null}
        </div>
      </div>

      {error ? (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">
          {error}
        </div>
      ) : null}

      {conversations.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-white/5 p-4 text-sm text-white/70">
          {showArchived
            ? "No conversations yet. Create one to get started."
            : "No chats in this view. Create a new conversation, or toggle “Show archived chats” to include archived ones."}
        </div>
      ) : (
        <div className="grid gap-3">
          {conversations.map((c) => {
            const last = c.lastMessage;
            const preview =
              last?.content?.trim()
                ? last.content.trim().slice(0, 160) + (last.content.trim().length > 160 ? "…" : "")
                : "";
            const speaker =
              last?.role === "ASSISTANT"
                ? last.agentName || "AI"
                : last?.role === "USER"
                  ? "You"
                  : last?.role === "SYSTEM"
                    ? "System"
                    : last?.role === "TOOL"
                      ? "Tool"
                    : "";

            const selected = selectedIds.has(c.id);

            return (
              <div
                key={c.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (selectionMode) toggleSelected(c.id);
                  else router.push(`/chat/${c.id}`);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    if (selectionMode) toggleSelected(c.id);
                    else router.push(`/chat/${c.id}`);
                  }
                }}
                className={cn(
                  "relative cursor-pointer rounded-xl border border-white/10 bg-white/5 p-4 pl-11 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40",
                  selected && "border-white/20 bg-white/10",
                )}
              >
                <input
                  type="checkbox"
                  className="absolute left-4 top-4 h-4 w-4 accent-white"
                  checked={selected}
                  onChange={() => toggleSelected(c.id)}
                  onClick={(e) => e.stopPropagation()}
                  aria-label={selected ? "Deselect chat" : "Select chat"}
                />

                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <ConversationTitleEditor
                        conversationId={c.id}
                        title={c.title}
                        onTitleChange={(next) => {
                          setConversations((prev) =>
                            prev.map((x) => (x.id === c.id ? { ...x, title: next } : x)),
                          );
                        }}
                        displayAs="h2"
                        displayClassName="truncate text-sm font-semibold"
                        stopPropagation
                      />

                      {c.archived ? (
                        <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 text-[11px] text-white/60">
                          Archived
                        </span>
                      ) : null}
                      {c.forkedFromConversationId ? (
                        <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 text-[11px] text-white/70">
                          Fork
                        </span>
                      ) : null}
                      <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 text-[11px] text-white/60">
                        {c.messageCount} messages
                      </span>
                    </div>

                    {preview ? (
                      <p className="mt-1 line-clamp-2 text-sm text-white/70">
                        <span className="text-white/80">{speaker}:</span> {preview}
                      </p>
                    ) : (
                      <p className="mt-1 text-sm text-white/50">No messages yet</p>
                    )}
                  </div>

                  <div className="shrink-0 text-right text-xs text-white/50">
                    <div>Updated</div>
                    <div className="font-mono">{c.updatedAtLabel}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

