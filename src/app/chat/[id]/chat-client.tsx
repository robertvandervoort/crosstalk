"use client";

import * as React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { Button } from "@/components/ui/button";
import { ParticipantsPanel, type ParticipantLists } from "./participants-panel";

type DbMessage = {
  id: string;
  conversationId: string;
  agentId: string | null;
  role: "USER" | "ASSISTANT" | "SYSTEM";
  content: string;
  createdAt: string;
};

type ScenarioPublic = {
  id: string;
  scenarioName: string;
  enabled: boolean;
};

type ConversationPublic = {
  id: string;
  scenarioId: string | null;
};

type AutopilotSettings = {
  toolEnabled: boolean;
  notifySound: boolean;
  notifyModal: boolean;
  notifyDesktop: boolean;
};

type SummaryDisplayMode = "modal_only" | "inline_collapsed" | "inline_expanded";

type ConversationSummaryPublic = {
  id: string;
  conversationId: string;
  upToMessageId: string;
  trigger: "MANUAL" | "AUTO";
  content: string;
  createdAt: string;
  systemEndpointId: string | null;
  systemModel: string | null;
};

type RenderMessage = {
  key: string;
  role: "user" | "assistant" | "system";
  agentId: string | null;
  messageId?: string;
  createdAt?: string;
  content: string;
  streaming?: boolean;
  error?: boolean;
};

const MarkdownMessage = React.memo(function MarkdownMessage({ content }: { content: string }) {
  return (
    <div className="break-words text-sm leading-6">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => <p className="my-2">{children}</p>,
          a: ({ children, href }) => (
            <a
              href={href}
              target="_blank"
              rel="noreferrer noopener"
              className="underline underline-offset-4 hover:opacity-90"
            >
              {children}
            </a>
          ),
          ul: ({ children }) => <ul className="my-2 list-disc pl-5">{children}</ul>,
          ol: ({ children }) => <ol className="my-2 list-decimal pl-5">{children}</ol>,
          li: ({ children }) => <li className="my-1">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-2 border-l-2 border-white/20 pl-3 text-white/80">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-3 border-white/10" />,
          h1: ({ children }) => <h1 className="my-3 text-lg font-semibold">{children}</h1>,
          h2: ({ children }) => <h2 className="my-3 text-base font-semibold">{children}</h2>,
          h3: ({ children }) => <h3 className="my-2 text-sm font-semibold">{children}</h3>,
          table: ({ children }) => (
            <div className="my-3 overflow-x-auto">
              <table className="w-full border-collapse text-sm">{children}</table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="border-b border-white/10 bg-white/5">{children}</thead>
          ),
          tbody: ({ children }) => <tbody className="divide-y divide-white/10">{children}</tbody>,
          tr: ({ children }) => <tr className="align-top">{children}</tr>,
          th: ({ children }) => (
            <th className="px-3 py-2 text-left font-semibold text-white/80">{children}</th>
          ),
          td: ({ children }) => <td className="px-3 py-2 text-white/80">{children}</td>,
          pre: ({ children }) => (
            <pre className="my-2 overflow-x-auto rounded-lg border border-white/10 bg-black/30 p-3 text-xs leading-5">
              {children}
            </pre>
          ),
          code: ({ node: _node, className, children }) => {
            const text = Array.isArray(children)
              ? children.join("")
              : typeof children === "string"
                ? children
                : String(children ?? "");
            const isBlock = Boolean(className) || text.includes("\n");
            return isBlock ? (
              <code className={["font-mono", className].filter(Boolean).join(" ")}>
                {children}
              </code>
            ) : (
              <code
                className={[
                  "rounded bg-white/10 px-1 py-0.5 font-mono text-[0.85em]",
                  className,
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                {children}
              </code>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(text || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

function toRenderMessages(db: DbMessage[]): RenderMessage[] {
  return db.map((m) => ({
    key: m.id,
    messageId: m.id,
    createdAt: m.createdAt,
    role: m.role === "USER" ? "user" : m.role === "ASSISTANT" ? "assistant" : "system",
    agentId: m.agentId,
    content: m.content,
  }));
}

const MessageBubble = React.memo(function MessageBubble(props: {
  message: RenderMessage;
  userName: string;
  agentNameById: Record<string, string>;
  actionsDisabled: boolean;
  onForkMessage: (messageId: string) => void;
  onRegenerateMessage: (messageId: string) => void;
}) {
  const m = props.message;
  const speakerLabel =
    m.role === "user"
      ? props.userName
      : m.agentId
        ? props.agentNameById[m.agentId] ?? "AI"
        : "System";

  return (
    <div
      className={
        m.role === "user"
          ? "ml-auto max-w-[90%] rounded-xl bg-white text-neutral-950 p-3"
          : m.error
            ? "mr-auto max-w-[90%] rounded-xl border border-red-500/30 bg-red-500/10 p-3"
            : "mr-auto max-w-[90%] rounded-xl border border-white/10 bg-black/20 p-3"
      }
    >
      <div className="mb-1 flex items-center justify-between gap-3 text-xs">
        <span className={m.role === "user" ? "text-neutral-700" : "text-white/60"}>
          {speakerLabel}
        </span>
        <span className="flex items-center gap-2">
          {m.streaming ? <span className="text-xs text-white/50">generating…</span> : null}

          {m.role === "assistant" && m.messageId && m.agentId && !m.streaming && !m.error ? (
            <button
              type="button"
              className="rounded-md border border-white/10 bg-black/20 px-2 py-0.5 text-[11px] text-white/70 hover:bg-white/10 disabled:opacity-60"
              onClick={() => props.onRegenerateMessage(m.messageId!)}
              disabled={props.actionsDisabled}
              title="Regenerate this agent response"
            >
              Regenerate
            </button>
          ) : null}

          {m.messageId && !m.streaming ? (
            <button
              type="button"
              className="rounded-md border border-white/10 bg-black/20 px-2 py-0.5 text-[11px] text-white/70 hover:bg-white/10"
              onClick={() => props.onForkMessage(m.messageId!)}
              title="Create a new chat copied up to this message"
            >
              Fork
            </button>
          ) : null}
        </span>
      </div>

      {m.role === "assistant" && !m.streaming && !m.error ? (
        <MarkdownMessage content={m.content} />
      ) : m.role === "system" && !m.streaming && !m.error ? (
        <MarkdownMessage content={m.content} />
      ) : (
        <pre className="whitespace-pre-wrap break-words text-sm leading-6">{m.content}</pre>
      )}
    </div>
  );
});

const ChatTranscript = React.memo(function ChatTranscript(props: {
  loading: boolean;
  messages: RenderMessage[];
  userName: string;
  agentNameById: Record<string, string>;
  actionsDisabled: boolean;
  bottomRef: React.RefObject<HTMLDivElement | null>;
  onForkMessage: (messageId: string) => void;
  onRegenerateMessage: (messageId: string) => void;
  summaries?: ConversationSummaryPublic[];
  summaryDisplayMode?: SummaryDisplayMode;
}) {
  if (props.loading) return <div className="text-sm text-white/60">Loading…</div>;
  if (props.messages.length === 0)
    return (
      <div className="text-sm text-white/60">
        No messages yet. It’s your turn—type a message or Skip.
      </div>
    );

  const showInlineSummaries =
    props.summaryDisplayMode === "inline_collapsed" || props.summaryDisplayMode === "inline_expanded";

  const summariesByUpToId = React.useMemo(() => {
    if (!showInlineSummaries) return new Map<string, ConversationSummaryPublic[]>();
    const map = new Map<string, ConversationSummaryPublic[]>();
    for (const s of props.summaries ?? []) {
      const list = map.get(s.upToMessageId) ?? [];
      list.push(s);
      map.set(s.upToMessageId, list);
    }
    return map;
  }, [props.summaries, showInlineSummaries]);

  return (
    <div className="space-y-4">
      {props.messages.map((m) => {
        const after = showInlineSummaries && m.messageId ? summariesByUpToId.get(m.messageId) : null;
        return (
          <React.Fragment key={m.key}>
            <MessageBubble
              message={m}
              userName={props.userName}
              agentNameById={props.agentNameById}
              actionsDisabled={props.actionsDisabled}
              onForkMessage={props.onForkMessage}
              onRegenerateMessage={props.onRegenerateMessage}
            />
            {after?.length
              ? after.map((s) => (
                  <SummaryInlineCard
                    key={s.id}
                    summary={s}
                    defaultExpanded={props.summaryDisplayMode === "inline_expanded"}
                  />
                ))
              : null}
          </React.Fragment>
        );
      })}
      <div ref={props.bottomRef} />
    </div>
  );
});

const SummaryInlineCard = React.memo(function SummaryInlineCard(props: {
  summary: ConversationSummaryPublic;
  defaultExpanded: boolean;
}) {
  const [expanded, setExpanded] = React.useState(props.defaultExpanded);
  React.useEffect(() => {
    setExpanded(props.defaultExpanded);
  }, [props.defaultExpanded]);

  return (
    <div className="mr-auto max-w-[90%] rounded-xl border border-white/10 bg-black/10 p-3">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 text-left"
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="text-xs font-medium text-white/80">
          Summary · {props.summary.trigger} · {new Date(props.summary.createdAt).toLocaleString()}
        </span>
        <span className="text-white/60">{expanded ? "▾" : "▸"}</span>
      </button>
      {expanded ? (
        <div className="mt-2">
          <MarkdownMessage content={props.summary.content} />
        </div>
      ) : null}
    </div>
  );
});

export function ChatClient({ conversationId }: { conversationId: string }) {
  const [messages, setMessages] = React.useState<RenderMessage[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [userName, setUserName] = React.useState<string>("You");
  const [summaryDisplayMode, setSummaryDisplayMode] = React.useState<SummaryDisplayMode>(
    "modal_only",
  );
  const messagesRef = React.useRef<RenderMessage[]>(messages);
  React.useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  const [autopilotSettings, setAutopilotSettings] =
    React.useState<AutopilotSettings>({
      toolEnabled: true,
      notifySound: true,
      notifyModal: true,
      notifyDesktop: false,
    });
  const autopilotSettingsRef = React.useRef<AutopilotSettings>(autopilotSettings);
  React.useEffect(() => {
    autopilotSettingsRef.current = autopilotSettings;
  }, [autopilotSettings]);

  const [autopilotNotice, setAutopilotNotice] = React.useState<null | {
    agentName: string;
    message: string;
  }>(null);
  React.useEffect(() => {
    if (!autopilotNotice) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAutopilotNotice(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [autopilotNotice]);

  const [scenarios, setScenarios] = React.useState<ScenarioPublic[]>([]);
  const [scenarioId, setScenarioId] = React.useState<string | null>(null);
  const [participants, setParticipants] = React.useState<ParticipantLists>({
    active: [],
    available: [],
  });
  const [participantsSaving, setParticipantsSaving] = React.useState(false);
  const [scenarioSaving, setScenarioSaving] = React.useState(false);

  const [input, setInput] = React.useState("");
  const [running, setRunning] = React.useState(false);
  const [autopilot, setAutopilot] = React.useState(false);

  const streamAbortRef = React.useRef<AbortController | null>(null);
  const summaryAbortRef = React.useRef<AbortController | null>(null);
  // Refs for race-free checks inside timers/async code.
  const runningRef = React.useRef(false);
  const autopilotRef = React.useRef(false);
  const regenMessageIdRef = React.useRef<string | null>(null);
  const regenOriginalByMessageIdRef = React.useRef<Record<string, string>>({});
  const inputRef = React.useRef("");
  const bottomRef = React.useRef<HTMLDivElement | null>(null);

  const [summaryOpen, setSummaryOpen] = React.useState(false);
  const [summaries, setSummaries] = React.useState<ConversationSummaryPublic[]>([]);
  const [summaryGenerating, setSummaryGenerating] = React.useState(false);
  const [summaryText, setSummaryText] = React.useState("");
  const [summaryError, setSummaryError] = React.useState<string | null>(null);
  const [expandedSummaryIds, setExpandedSummaryIds] = React.useState<Record<string, boolean>>({});
  const summaryRunIdRef = React.useRef<string>("");

  const agentNameById = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of participants.active) map[p.agentId] = p.agent.name;
    for (const p of participants.available) map[p.agentId] = p.agent.name;
    return map;
  }, [participants.active, participants.available]);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [msgs, settings, parts, convo, scs] = await Promise.all([
        api<{ messages: DbMessage[] }>(`/api/conversations/${conversationId}/messages`),
        api<{
          userName: string;
          autopilot: AutopilotSettings;
          summaryDisplayMode?: SummaryDisplayMode;
        }>("/api/settings"),
        api<ParticipantLists>(`/api/conversations/${conversationId}/participants`),
        api<{ conversation: ConversationPublic }>(`/api/conversations/${conversationId}`),
        api<{ scenarios: ScenarioPublic[] }>("/api/scenarios"),
      ]);
      setMessages(toRenderMessages(msgs.messages));
      setUserName(settings.userName || "You");
      setAutopilotSettings(settings.autopilot);
      setSummaryDisplayMode(settings.summaryDisplayMode ?? "modal_only");
      setParticipants(parts);
      setScenarioId(convo.conversation.scenarioId ?? null);
      setScenarios(scs.scenarios.filter((s) => s.enabled));
      // Load summaries for inline display mode.
      if (settings.summaryDisplayMode && settings.summaryDisplayMode !== "modal_only") {
        try {
          await refreshSummaries();
        } catch {
          // ignore
        }
      } else {
        setSummaries([]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load chat");
    } finally {
      setLoading(false);
    }
  }, [conversationId]);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  async function refreshSummaries() {
    const data = await api<{ summaries: ConversationSummaryPublic[] }>(
      `/api/conversations/${conversationId}/summaries`,
    );
    setSummaries(data.summaries ?? []);
    // Default: expand newest.
    const newest = (data.summaries ?? []).slice().reverse().find((s) => s.id);
    if (newest?.id) {
      setExpandedSummaryIds((prev) => ({ ...prev, [newest.id]: true }));
    }
  }

  function abortActiveSummaryStream() {
    try {
      summaryAbortRef.current?.abort();
    } catch {
      // ignore
    }
    summaryAbortRef.current = null;
  }

  async function summarizeNow(opts?: { planOnly?: boolean }) {
    const planOnly = Boolean(opts?.planOnly);
    setSummaryError(null);
    setSummaryText("");
    setSummaryGenerating(true);
    summaryRunIdRef.current = `summary_${Date.now()}`;

    // #region agent log summary (H3)
    fetch("http://127.0.0.1:7242/ingest/c53b378c-df22-4c09-a7de-e530092bf135", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        runId: summaryRunIdRef.current,
        hypothesisId: "H3_concurrent_or_double_start",
        location: "src/app/chat/[id]/chat-client.tsx:summarizeNow:start",
        message: "summarize_start",
        data: {
          conversationId,
          planOnly,
          running: runningRef.current,
          hadExistingAbortController: Boolean(summaryAbortRef.current),
        },
        timestamp: Date.now(),
      }),
    }).catch(() => {});
    // #endregion

    // Abort any prior summary stream
    abortActiveSummaryStream();
    const ac = new AbortController();
    summaryAbortRef.current = ac;

    try {
      const planSuffix = planOnly ? "?planOnly=1" : "";
      const res = await fetch(`/api/conversations/${conversationId}/summaries${planSuffix}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ac.signal,
      });
      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `Summarize failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const lines = frame.split("\n").filter(Boolean);
          const eventLine = lines.find((l) => l.startsWith("event:"));
          const dataLine = lines.find((l) => l.startsWith("data:"));
          const event = eventLine ? eventLine.slice("event:".length).trim() : "message";
          const dataRaw = dataLine ? dataLine.slice("data:".length).trimStart() : "{}";

          let data: any;
          try {
            data = JSON.parse(dataRaw);
          } catch {
            data = {};
          }

          if (event === "summary_delta") {
            setSummaryText((t) => t + String(data.delta ?? ""));
          } else if (event === "summary_debug") {
            // #region agent log summary (H1/H2/H4/H5)
            fetch("http://127.0.0.1:7242/ingest/c53b378c-df22-4c09-a7de-e530092bf135", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                runId: summaryRunIdRef.current,
                hypothesisId: "H1_H2_H4_H5_summary_debug_events",
                location: "src/app/chat/[id]/chat-client.tsx:summarizeNow:sse",
                message: "summary_debug_event",
                data: { conversationId, planOnly, event: data?.event, debug: data },
                timestamp: Date.now(),
              }),
            }).catch(() => {});
            // #endregion
          } else if (event === "summary_error" || event === "error") {
            setSummaryError(String(data.message ?? "Summary failed"));
            // #region agent log summary (H1/H2)
            fetch("http://127.0.0.1:7242/ingest/c53b378c-df22-4c09-a7de-e530092bf135", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                runId: summaryRunIdRef.current,
                hypothesisId: "H1_H2_summary_error",
                location: "src/app/chat/[id]/chat-client.tsx:summarizeNow:sse",
                message: "summary_error_event",
                data: { conversationId, planOnly, error: data?.message ?? null, raw: data },
                timestamp: Date.now(),
              }),
            }).catch(() => {});
            // #endregion
          } else if (event === "summary_finished") {
            // Refresh list to include the new summary
            try {
              await refreshSummaries();
            } catch {
              // ignore
            }

            // #region agent log summary (H3)
            fetch("http://127.0.0.1:7242/ingest/c53b378c-df22-4c09-a7de-e530092bf135", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                runId: summaryRunIdRef.current,
                hypothesisId: "H3_summary_finished",
                location: "src/app/chat/[id]/chat-client.tsx:summarizeNow:sse",
                message: "summary_finished_event",
                data: { conversationId, planOnly, raw: data },
                timestamp: Date.now(),
              }),
            }).catch(() => {});
            // #endregion
          }
        }
      }
    } catch (e) {
      if ((e as any)?.name === "AbortError") return;
      setSummaryError(e instanceof Error ? e.message : "Summary failed");
    } finally {
      abortActiveSummaryStream();
      setSummaryGenerating(false);
    }
  }

  React.useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, running]);

  const isUsersTurn = !running;
  const actionLabel = input.trim() ? "Send" : "Skip";

  React.useEffect(() => {
    if (!autopilot) return;
    if (!isUsersTurn) return;
    if (runningRef.current) return;
    if (inputRef.current.trim()) return; // if user started typing, don't auto-skip

    // Give UI a moment to render the “your turn” state before auto-skipping.
    const t = window.setTimeout(() => {
      if (!autopilotRef.current) return;
      if (runningRef.current) return;
      if (inputRef.current.trim()) return; // if user started typing, don't auto-skip
      void startTurn(undefined, true);
    }, 200);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autopilot, isUsersTurn, input]);

  async function startTurn(userText?: string, autopilotMode?: boolean) {
    if (runningRef.current) return;
    runningRef.current = true;
    setError(null);
    setRunning(true);
    // Clear old transient per-agent errors when starting a new turn.
    setMessages((prev) => prev.filter((m) => !m.error));

    const text = (userText ?? "").trim();
    const wantsAutopilot = Boolean(autopilotMode);

    // Optimistically render the user message if present.
    if (text) {
      setMessages((prev) => [
        ...prev,
        {
          key: `local-user-${Date.now()}`,
          role: "user",
          agentId: null,
          content: text,
        },
      ]);
    }

    const ac = new AbortController();
    streamAbortRef.current = ac;

    try {
      const body: Record<string, unknown> = {};
      if (text) body.userText = text;
      if (wantsAutopilot) body.autopilot = true;

      const res = await fetch(`/api/conversations/${conversationId}/turn`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: ac.signal,
      });
      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `Turn failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      const pushAgentMessageIfNeeded = (agentId: string) => {
        setMessages((prev) => {
          const last = prev[prev.length - 1];
          if (last && last.streaming && last.agentId === agentId) return prev;
          return [
            ...prev,
            {
              key: `stream-${agentId}-${Date.now()}`,
              role: "assistant",
              agentId,
              content: "",
              streaming: true,
            },
          ];
        });
      };

      const appendDelta = (agentId: string, delta: string) => {
        setMessages((prev) => {
          const next = prev.slice();
          const last = next[next.length - 1];
          if (!last || last.role !== "assistant" || last.agentId !== agentId) {
            next.push({
              key: `stream-${agentId}-${Date.now()}`,
              role: "assistant",
              agentId,
              content: delta,
              streaming: true,
            });
            return next;
          }
          next[next.length - 1] = {
            ...last,
            content: last.content + delta,
            streaming: true,
          };
          return next;
        });
      };

      const finishAgent = (agentId: string) => {
        setMessages((prev) => {
          const next = prev.slice();
          const last = next[next.length - 1];
          if (last && last.agentId === agentId && last.streaming) {
            next[next.length - 1] = { ...last, streaming: false };
          }
          return next;
        });
      };

      const discardStreaming = () => {
        setMessages((prev) => {
          const next = prev.slice();
          const last = next[next.length - 1];
          if (last?.streaming) next.pop();
          return next;
        });
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const lines = frame.split("\n").filter(Boolean);
          const eventLine = lines.find((l) => l.startsWith("event:"));
          const dataLine = lines.find((l) => l.startsWith("data:"));
          const event = eventLine ? eventLine.slice("event:".length).trim() : "message";
          const dataRaw = dataLine ? dataLine.slice("data:".length).trimStart() : "{}";

          let data: any;
          try {
            data = JSON.parse(dataRaw);
          } catch {
            data = {};
          }

          if (event === "agent_started") {
            pushAgentMessageIfNeeded(String(data.agentId));
          } else if (event === "agent_delta") {
            appendDelta(String(data.agentId), String(data.delta ?? ""));
          } else if (event === "agent_finished") {
            finishAgent(String(data.agentId));
          } else if (event === "autopilot_stopped") {
            // Disable autopilot immediately so it can't auto-restart.
            autopilotRef.current = false;
            setAutopilot(false);

            const agentId = String(data.agentId ?? "");
            const agentName =
              String(data.agentName ?? "").trim() ||
              (agentId ? agentNameById[agentId] : "") ||
              "AI";
            const message = String(data.message ?? "Conversation complete");

            const prefs = autopilotSettingsRef.current;
            if (prefs.notifySound) playDing();
            if (prefs.notifyDesktop) {
              try {
                if ("Notification" in window && Notification.permission === "granted") {
                  new Notification("Crosstalk: Autopilot stopped", {
                    body: `${agentName}: ${message}`,
                  });
                }
              } catch {
                // ignore
              }
            }
            if (prefs.notifyModal) {
              setAutopilotNotice({ agentName, message });
            }
          } else if (event === "agent_error") {
            const agentId = String(data.agentId ?? "");
            const message = String(data.message ?? "Provider error");

            setMessages((prev) => {
              const next = prev.slice();
              // Remove any streaming placeholder for this agent.
              for (let i = next.length - 1; i >= 0; i--) {
                if (next[i]?.streaming && next[i]?.agentId === agentId) {
                  next.splice(i, 1);
                  break;
                }
              }

              next.push({
                key: `agent-error-${agentId}-${Date.now()}`,
                role: "assistant",
                agentId: agentId || null,
                content: `Error: ${message}`,
                error: true,
              });
              return next;
            });
          } else if (event === "stopped") {
            discardStreaming();
          } else if (event === "error") {
            discardStreaming();
            setError(String(data.message ?? "Error"));
          }
        }
      }

      // Sync from DB at the end to ensure persisted history matches client view.
      const latest = await api<{ messages: DbMessage[] }>(
        `/api/conversations/${conversationId}/messages`,
      );
      setMessages((prev) => {
        const transientErrors = prev.filter((m) => m.error);
        return [...toRenderMessages(latest.messages), ...transientErrors];
      });
    } catch (e) {
      // `stop()` aborts the client-side stream to return control immediately; don't show this as an error.
      if ((e as any)?.name === "AbortError") return;
      setError(e instanceof Error ? e.message : "Turn failed");
    } finally {
      streamAbortRef.current = null;
      runningRef.current = false;
      setRunning(false);
    }
  }

  async function stop() {
    setError(null);
    // In autopilot mode, "Stop" should return control to the user (pause the AI-only loop).
    autopilotRef.current = false;
    setAutopilot(false);
    // Abort the client-side stream immediately so the UI returns to "your turn" right away.
    try {
      streamAbortRef.current?.abort();
    } catch {
      // ignore
    }
    streamAbortRef.current = null;
    // Discard any partial streaming message per requirements.
    setMessages((prev) => {
      const next = prev.slice();
      const regenId = regenMessageIdRef.current;
      if (regenId) {
        const original = regenOriginalByMessageIdRef.current[regenId] ?? "";
        for (let i = next.length - 1; i >= 0; i--) {
          if (next[i]?.messageId === regenId) {
            next[i] = { ...next[i], content: original, streaming: false };
            break;
          }
        }
        delete regenOriginalByMessageIdRef.current[regenId];
        regenMessageIdRef.current = null;
        return next;
      }

      const last = next[next.length - 1];
      if (last?.streaming) next.pop();
      return next;
    });
    runningRef.current = false;
    setRunning(false);
    try {
      await fetch(`/api/conversations/${conversationId}/stop`, { method: "POST" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Stop failed");
    }
  }

  const forkFromMessage = React.useCallback(
    async (messageId: string) => {
      setError(null);
      try {
        const res = await fetch(`/api/conversations/${conversationId}/fork`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messageId }),
        });
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          throw new Error(text || `Fork failed (${res.status})`);
        }
        const json = (await res.json()) as { conversation: { id: string } };
        window.location.href = `/chat/${json.conversation.id}`;
      } catch (e) {
        setError(e instanceof Error ? e.message : "Fork failed");
      }
    },
    [conversationId],
  );

  const regenerateMessage = React.useCallback(async (messageId: string) => {
    if (runningRef.current) return;
    runningRef.current = true;
    setError(null);
    setRunning(true);
    // Regeneration is a manual action; pause autopilot to avoid racing auto-turns.
    autopilotRef.current = false;
    setAutopilot(false);
    // Clear old transient per-message errors when starting regeneration.
    setMessages((prev) => prev.filter((m) => !m.error));

    // Mark the target message as streaming and clear content, but keep the original so we can
    // restore it if the user stops or the provider errors.
    const original = messagesRef.current.find((m) => m.messageId === messageId)?.content ?? "";
    regenMessageIdRef.current = messageId;
    regenOriginalByMessageIdRef.current[messageId] = original;
    setMessages((prev) =>
      prev.map((m) =>
        m.messageId === messageId ? { ...m, content: "", streaming: true } : m,
      ),
    );

    const ac = new AbortController();
    streamAbortRef.current = ac;

    const restoreOriginal = () => {
      const regenId = regenMessageIdRef.current;
      if (!regenId) return;
      const orig = regenOriginalByMessageIdRef.current[regenId] ?? "";
      setMessages((prev) =>
        prev.map((m) =>
          m.messageId === regenId ? { ...m, content: orig, streaming: false } : m,
        ),
      );
      delete regenOriginalByMessageIdRef.current[regenId];
      regenMessageIdRef.current = null;
    };

    try {
      const res = await fetch(`/api/conversations/${conversationId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "regenerate", messageId }),
        signal: ac.signal,
      });
      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `Regenerate failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      const appendDelta = (delta: string) => {
        if (regenMessageIdRef.current !== messageId) return;
        setMessages((prev) =>
          prev.map((m) =>
            m.messageId === messageId
              ? { ...m, content: m.content + delta, streaming: true }
              : m,
          ),
        );
      };

      const finish = () => {
        if (regenMessageIdRef.current !== messageId) return;
        setMessages((prev) =>
          prev.map((m) =>
            m.messageId === messageId ? { ...m, streaming: false } : m,
          ),
        );
        delete regenOriginalByMessageIdRef.current[messageId];
        if (regenMessageIdRef.current === messageId) regenMessageIdRef.current = null;
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const lines = frame.split("\n").filter(Boolean);
          const eventLine = lines.find((l) => l.startsWith("event:"));
          const dataLine = lines.find((l) => l.startsWith("data:"));
          const event = eventLine ? eventLine.slice("event:".length).trim() : "message";
          const dataRaw = dataLine ? dataLine.slice("data:".length).trimStart() : "{}";

          let data: any;
          try {
            data = JSON.parse(dataRaw);
          } catch {
            data = {};
          }

          if (event === "message_regen_delta") {
            appendDelta(String(data.delta ?? ""));
          } else if (event === "message_regen_finished") {
            finish();
          } else if (event === "message_regen_error") {
            restoreOriginal();
            setError(String(data.message ?? "Regenerate failed"));
          } else if (event === "stopped") {
            restoreOriginal();
          } else if (event === "error") {
            restoreOriginal();
            setError(String(data.message ?? "Error"));
          }
        }
      }

      // Sync from DB at the end to ensure persisted history matches client view.
      const latest = await api<{ messages: DbMessage[] }>(
        `/api/conversations/${conversationId}/messages`,
      );
      setMessages((prev) => {
        const transientErrors = prev.filter((m) => m.error);
        return [...toRenderMessages(latest.messages), ...transientErrors];
      });
    } catch (e) {
      // `stop()` aborts the client-side stream to return control immediately; don't show this as an error.
      if ((e as any)?.name === "AbortError") return;
      restoreOriginal();
      setError(e instanceof Error ? e.message : "Regenerate failed");
    } finally {
      streamAbortRef.current = null;
      runningRef.current = false;
      setRunning(false);
      if (regenMessageIdRef.current === messageId) regenMessageIdRef.current = null;
      delete regenOriginalByMessageIdRef.current[messageId];
    }
  }, [conversationId]);

  const playDing = React.useCallback(() => {
    try {
      const AudioCtx =
        (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 880;
      gain.gain.value = 0.06;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.16);
      osc.onended = () => {
        try {
          ctx.close();
        } catch {
          // ignore
        }
      };
    } catch {
      // ignore
    }
  }, []);

  return (
    <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
      {autopilotNotice ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Autopilot stopped"
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/70"
            aria-label="Close"
            onClick={() => setAutopilotNotice(null)}
          />
          <div className="relative w-full max-w-lg rounded-xl border border-white/10 bg-neutral-950 p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-semibold">Autopilot stopped</h3>
                <p className="mt-1 text-sm text-white/70">
                  Stopped by {autopilotNotice.agentName}
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                type="button"
                onClick={() => setAutopilotNotice(null)}
              >
                Close
              </Button>
            </div>
            <div className="mt-4 rounded-lg border border-white/10 bg-black/20 p-3 text-sm text-white/80">
              <pre className="whitespace-pre-wrap break-words">
                {autopilotNotice.message}
              </pre>
            </div>
          </div>
        </div>
      ) : null}

      {summaryOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Conversation summary"
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/70"
            aria-label="Close"
            onClick={() => {
              setSummaryOpen(false);
              setSummaryError(null);
              abortActiveSummaryStream();
            }}
          />
          <div className="relative flex w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-white/10 bg-neutral-950 shadow-xl max-h-[calc(100vh_-_2rem)]">
            <div className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-base font-semibold">Summary</h3>
                  <p className="mt-1 text-sm text-white/70">
                    Summarizes the saved chat history (excluding system messages).
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    type="button"
                    onClick={() => void summarizeNow({ planOnly: true })}
                    disabled={summaryGenerating}
                  >
                    Plan only
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    type="button"
                    onClick={() => void summarizeNow()}
                    disabled={summaryGenerating}
                  >
                    {summaryGenerating ? "Summarizing…" : "Summarize now"}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    type="button"
                    onClick={() => {
                      setSummaryOpen(false);
                      setSummaryError(null);
                      abortActiveSummaryStream();
                    }}
                  >
                    Close
                  </Button>
                </div>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-5">
              {summaryError ? (
                <div className="mt-1 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">
                  {summaryError}
                </div>
              ) : null}

              {summaryText ? (
                <div className="mt-4 rounded-lg border border-white/10 bg-black/20 p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <div className="text-xs text-white/60">
                      Latest generated summary {summaryGenerating ? "(streaming)" : ""}
                    </div>
                  </div>
                  <MarkdownMessage content={summaryText} />
                </div>
              ) : null}

              <div className="mt-5 border-t border-white/10 pt-4">
                <div className="text-sm font-semibold">Past summaries</div>
                <div className="mt-3 grid gap-2">
                  {summaries.length === 0 ? (
                    <div className="text-sm text-white/60">No summaries yet.</div>
                  ) : (
                    summaries.map((s) => {
                      const expanded = Boolean(expandedSummaryIds[s.id]);
                      return (
                        <div
                          key={s.id}
                          className="rounded-lg border border-white/10 bg-black/20"
                        >
                          <button
                            type="button"
                            className="flex w-full items-center justify-between gap-3 p-3 text-left"
                            onClick={() =>
                              setExpandedSummaryIds((prev) => ({
                                ...prev,
                                [s.id]: !Boolean(prev[s.id]),
                              }))
                            }
                          >
                            <div className="min-w-0">
                              <div className="text-xs text-white/80">
                                {new Date(s.createdAt).toLocaleString()} · {s.trigger}
                              </div>
                              <div className="truncate text-[11px] text-white/50">
                                Up to message: {s.upToMessageId}
                              </div>
                            </div>
                            <div className="text-white/60">{expanded ? "▾" : "▸"}</div>
                          </button>
                          {expanded ? (
                            <div className="border-t border-white/10 p-3">
                              <MarkdownMessage content={s.content} />
                            </div>
                          ) : null}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <aside className="space-y-4">
        <div className="rounded-xl border border-white/10 bg-white/5 p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="text-sm font-semibold">Scenario</div>
              <div className="text-xs text-white/60">
                Sets the shared context for all agents.
              </div>
            </div>
          </div>

          <div className="mt-3 grid gap-2">
            <select
              className="h-10 w-full rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30 disabled:opacity-60"
              value={scenarioId ?? ""}
              disabled={scenarioSaving || running}
              onChange={async (e) => {
                const next = e.target.value || null;
                setScenarioSaving(true);
                setError(null);
                setScenarioId(next);
                try {
                  await api<{ conversation: ConversationPublic }>(
                    `/api/conversations/${conversationId}`,
                    {
                      method: "PATCH",
                      body: JSON.stringify({ scenarioId: next }),
                    },
                  );
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Failed to set scenario");
                  // reload server state if it failed
                  try {
                    const convo = await api<{ conversation: ConversationPublic }>(
                      `/api/conversations/${conversationId}`,
                    );
                    setScenarioId(convo.conversation.scenarioId ?? null);
                  } catch {
                    // ignore
                  }
                } finally {
                  setScenarioSaving(false);
                }
              }}
            >
              <option value="">(none)</option>
              {scenarios.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.scenarioName}
                </option>
              ))}
            </select>
            <div className="text-[11px] text-white/50">
              {scenarioSaving ? "Saving…" : running ? "Applies next turn" : "Applies immediately"}
            </div>
          </div>
        </div>

        <ParticipantsPanel
          data={participants}
          saving={participantsSaving}
          onChange={setParticipants}
          onSave={async (next) => {
            setParticipantsSaving(true);
            setError(null);
            try {
              await api<ParticipantLists>(`/api/conversations/${conversationId}/participants`, {
                method: "PUT",
                body: JSON.stringify({
                  activeAgentIds: next.active.map((p) => p.agentId),
                  availableAgentIds: next.available.map((p) => p.agentId),
                }),
              });
            } catch (e) {
              setError(e instanceof Error ? e.message : "Failed to save participants");
              // Reload server state so client doesn't drift.
              try {
                const parts = await api<ParticipantLists>(
                  `/api/conversations/${conversationId}/participants`,
                );
                setParticipants(parts);
              } catch {
                // ignore
              }
            } finally {
              setParticipantsSaving(false);
            }
          }}
        />
      </aside>

      <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Chat</h1>
          <p className="text-sm text-white/70">
            Conversation: <span className="font-mono text-white/80">{conversationId}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 rounded-md border border-white/10 bg-white/5 px-3 py-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 accent-white"
              checked={autopilot}
              onChange={(e) => {
                const next = e.target.checked;
                autopilotRef.current = next;
                setAutopilot(next);
                // When disabling autopilot, stop the continuous run immediately.
                if (!next && runningRef.current) void stop();
              }}
              disabled={!isUsersTurn && !autopilot}
            />
            Autopilot
          </label>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setSummaryOpen(true);
              setSummaryError(null);
              setSummaryText("");
              void refreshSummaries();
            }}
            disabled={loading}
          >
            Summarize
          </Button>
          <Button
            variant="danger"
            size="sm"
            onClick={() => void stop()}
            disabled={!running}
          >
            Stop
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void refresh()} disabled={loading}>
            Refresh
          </Button>
        </div>
      </div>

      {participants.active.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-white/5 p-4 text-sm text-white/70">
          No active participants. Configure in the left sidebar or in{" "}
          <a className="underline" href="/settings">
            Settings
          </a>
          .
        </div>
      ) : (
        <div className="rounded-xl border border-white/10 bg-white/5 p-4 text-sm text-white/70">
          Responders (in order):{" "}
          {participants.active.map((p, i) => (
            <span key={p.agentId} className="text-white/80">
              {i ? " → " : ""}
              {p.agent.name}
              <span className="text-white/50">
                {" "}
                ({p.agent.endpoint.providerType}
                {p.agent.selectedModel ? ` · ${p.agent.selectedModel}` : ""})
              </span>
            </span>
          ))}
        </div>
      )}

      {error ? (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">
          {error}
        </div>
      ) : null}

      <div className="rounded-xl border border-white/10 bg-white/5">
        <div className="max-h-[60vh] overflow-y-auto p-4">
          <ChatTranscript
            loading={loading}
            messages={messages}
            userName={userName}
            agentNameById={agentNameById}
            actionsDisabled={running}
            bottomRef={bottomRef}
            onForkMessage={forkFromMessage}
            onRegenerateMessage={regenerateMessage}
            summaries={summaries}
            summaryDisplayMode={summaryDisplayMode}
          />
        </div>

        <div className="border-t border-white/10 p-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <label className="grid gap-1">
              <span className="text-xs text-white/60">
                {isUsersTurn ? "Your turn" : "AIs are responding…"}
              </span>
              <textarea
                className="min-h-20 rounded-md border border-white/10 bg-black/20 px-3 py-2 text-sm outline-none focus:border-white/30 disabled:opacity-60"
                value={input}
                onChange={(e) => {
                  inputRef.current = e.target.value;
                  setInput(e.target.value);
                }}
                placeholder="Type a message…"
                disabled={!isUsersTurn}
              />
            </label>
            <Button
              variant="default"
              onClick={() => {
                const text = input;
                inputRef.current = "";
                setInput("");
                void startTurn(text, autopilot);
              }}
              disabled={!isUsersTurn}
            >
              {actionLabel}
            </Button>
          </div>
          <p className="mt-2 text-xs text-white/50">
            If the box is empty, {actionLabel === "Skip" ? "Skip" : "Send"} will advance the conversation.
          </p>
        </div>
      </div>
      </div>
    </div>
  );
}


