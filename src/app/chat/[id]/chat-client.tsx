"use client";

import * as React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import "katex/dist/katex.min.css";

import { AgentAvatar, agentAvatarUrl } from "@/components/agent-avatar";
import { Button } from "@/components/ui/button";
import { ConversationTitleEditor } from "@/components/conversation-title-editor";
import { StickToBottom, type StickToBottomHandle } from "@/components/stick-to-bottom";
import { normalizeMathDelimiters } from "@/lib/markdown/math";
import type { ToolEvent } from "@/lib/tools/run";
import { readToolRecords } from "@/lib/tools/types";
import { SpeechPlayer } from "@/lib/voice/player";
import { startRecording, type Microphone, type Recording } from "@/lib/voice/recorder";
import {
  ParticipantsPanel,
  type AvailableParticipantsPageInfo,
  type ParticipantLists,
} from "./participants-panel";
import { GreetingPicker } from "./greeting-picker";

type DbMessage = {
  id: string;
  conversationId: string;
  agentId: string | null;
  role: "USER" | "ASSISTANT" | "SYSTEM";
  content: string;
  toolCalls?: unknown;
  createdAt: string;
  agent?: { name: string; avatar?: { updatedAt: string } | null } | null;
};

type ScenarioPublic = {
  id: string;
  scenarioName: string;
  enabled: boolean;
};

type ConversationPublic = {
  id: string;
  scenarioId: string | null;
  title: string | null;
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
  agentName?: string | null;
  avatarUrl?: string | null;
  messageId?: string;
  createdAt?: string;
  content: string;
  tools?: ToolEvent[];
  streaming?: boolean;
  error?: boolean;
};

const SUMMARY_DEBUG_INGEST_URL = process.env.NEXT_PUBLIC_SUMMARY_DEBUG_INGEST_URL;
const AVAILABLE_PARTICIPANTS_PAGE_SIZE = 5;

type ParticipantsResponse = ParticipantLists & { availablePage: AvailableParticipantsPageInfo };

function normalizeMarkdownForDisplay(raw: string): string {
  let s = String(raw ?? "");
  // Repair a common model typo: `<br•` (missing closing '>') before bullets.
  s = s.replace(/<br(?=\s*•)/gi, "<br>");
  // Models sometimes emit `<br>` instead of newlines between Markdown table lines.
  // Convert those *only* when the next non-space char starts a table row (`|`).
  s = s.replace(/<br\s*\/?>\s*(?=\|)/gi, "\n");
  // If the model inlined the header separator row without a newline, repair it:
  // `| Topic | Key | |-----|-----|` -> `| Topic | Key |\n|-----|-----|`
  s = s.replace(/\|\s*(?=\|[-:]{3,}\s*\|)/g, "|\n");

  // Repair malformed table separator rows like `|-------||` that break GFM table parsing.
  const lines = s.split(/\r?\n/);
  const splitTableRow = (line: string): string[] => {
    let t = line.trim();
    if (t.startsWith("|")) t = t.slice(1);
    if (t.endsWith("|")) t = t.slice(0, -1);
    return t.split("|").map((c) => c.trim());
  };
  const isSeparatorRow = (line: string): boolean => {
    const t = line.trim();
    return t.includes("|") && t.includes("-") && /^[\s|:-]+$/.test(t);
  };
  const coerceSepCell = (cell: string): string => {
    const c = cell.trim();
    if (!c) return "---";
    return /^:?-{3,}:?$/.test(c) ? c : "---";
  };
  for (let i = 0; i < lines.length - 1; i++) {
    const header = lines[i];
    const sep = lines[i + 1];
    if (!header.includes("|") || !isSeparatorRow(sep)) continue;
    const headerCells = splitTableRow(header);
    if (headerCells.length < 2) continue;

    const sepCells = splitTableRow(sep);
    const fixed = Array.from({ length: headerCells.length }, (_, idx) =>
      coerceSepCell(sepCells[idx] ?? ""),
    );
    lines[i + 1] = `|${fixed.join("|")}|`;
  }
  s = lines.join("\n");
  return normalizeMathDelimiters(s);
}

const SANITIZE_SCHEMA = {
  ...defaultSchema,
  tagNames: Array.from(
    new Set([
      ...((defaultSchema as any).tagNames ?? []),
      "br",
      "table",
      "thead",
      "tbody",
      "tr",
      "th",
      "td",
    ]),
  ).filter((t) => !["img", "video", "audio", "iframe", "object", "embed"].includes(String(t))),
  attributes: {
    ...defaultSchema.attributes,
    // remark-math marks formulas with these classes; rehype-katex needs them.
    code: [["className", /^language-./, "math-inline", "math-display"]],
  },
} as any;

function ingestSummaryDebugEvent(payload: unknown) {
  if (!SUMMARY_DEBUG_INGEST_URL) return;
  try {
    void fetch(SUMMARY_DEBUG_INGEST_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => {});
  } catch {
    // ignore
  }
}

const MarkdownMessage = React.memo(function MarkdownMessage({ content }: { content: string }) {
  const normalized = React.useMemo(() => normalizeMarkdownForDisplay(content), [content]);
  return (
    <div className="break-words text-sm leading-6">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: false }]]}
        // KaTeX runs after sanitizing: model HTML is still cleaned, KaTeX's own markup is kept.
        rehypePlugins={[
          rehypeRaw,
          [rehypeSanitize, SANITIZE_SCHEMA],
          [rehypeKatex, { strict: "ignore", errorColor: "var(--danger)" }],
        ]}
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
            <blockquote className="my-2 border-l-2 border-ink/20 pl-3 text-ink/80">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-3 border-ink/10" />,
          h1: ({ children }) => <h1 className="my-3 text-lg font-semibold">{children}</h1>,
          h2: ({ children }) => <h2 className="my-3 text-base font-semibold">{children}</h2>,
          h3: ({ children }) => <h3 className="my-2 text-sm font-semibold">{children}</h3>,
          table: ({ children }) => (
            <div className="my-3 overflow-x-auto">
              <table className="w-full border-collapse text-sm">{children}</table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="border-b border-ink/10 bg-ink/5">{children}</thead>
          ),
          tbody: ({ children }) => <tbody className="divide-y divide-ink/10">{children}</tbody>,
          tr: ({ children }) => <tr className="align-top">{children}</tr>,
          th: ({ children }) => (
            <th className="px-3 py-2 text-left font-semibold text-ink/80">{children}</th>
          ),
          td: ({ children }) => <td className="px-3 py-2 text-ink/80">{children}</td>,
          pre: ({ children }) => (
            <pre className="my-2 overflow-x-auto rounded-lg border border-ink/10 bg-well-strong p-3 text-xs leading-5">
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
                  "rounded bg-ink/10 px-1 py-0.5 font-mono text-[0.85em]",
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
        {normalized}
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
    agentName: m.agent?.name ? String(m.agent.name || "").trim() : null,
    avatarUrl:
      m.agentId && m.agent?.avatar
        ? agentAvatarUrl(m.agentId, new Date(m.agent.avatar.updatedAt).getTime())
        : null,
    content: m.content,
    tools: readToolRecords(m.toolCalls).map((t, i) => ({
      id: `${m.id}-${i}`,
      name: t.name,
      arguments: t.arguments,
      status: t.ok ? "done" : "failed",
      result: t.result,
    })),
  }));
}

/** Adds a tool use to a message, or updates the one that is already shown. */
function withTool(tools: ToolEvent[] | undefined, tool: ToolEvent): ToolEvent[] {
  return [...(tools ?? []).filter((t) => t.id !== tool.id), tool];
}

function ToolUse({ tool }: { tool: ToolEvent }) {
  const hasArguments = Object.keys(tool.arguments).length > 0;
  return (
    <details className="mb-2 rounded-lg border border-ink/10 bg-ink/5 px-2 py-1 text-xs text-ink/70">
      <summary className="cursor-pointer">
        {tool.status === "running" ? "Using" : tool.status === "failed" ? "Could not use" : "Used"}{" "}
        <span className="font-mono">{tool.name}</span>
        {tool.status === "running" ? "…" : ""}
      </summary>
      {hasArguments ? (
        <pre className="mt-1 whitespace-pre-wrap break-words">{JSON.stringify(tool.arguments, null, 2)}</pre>
      ) : null}
      {tool.status !== "running" ? (
        <pre className="mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap break-words border-t border-ink/10 pt-1">
          {tool.result}
        </pre>
      ) : null}
    </details>
  );
}

const MessageBubble = React.memo(function MessageBubble(props: {
  message: RenderMessage;
  userName: string;
  agentNameById: Record<string, string>;
  avatarUrlById: Record<string, string | null>;
  actionsDisabled: boolean;
  onForkMessage: (messageId: string) => void;
  onRegenerateMessage: (messageId: string) => void;
}) {
  const m = props.message;
  const speakerLabel =
    m.role === "user"
      ? props.userName
      : m.role === "assistant"
        ? (String(m.agentName || "").trim() ||
          (m.agentId ? props.agentNameById[m.agentId] ?? "AI" : "AI"))
        : "System";

  return (
    <div
      className={
        m.role === "user"
          ? "ml-auto max-w-[90%] rounded-xl bg-ink text-on-ink p-3"
          : m.error
            ? "mr-auto max-w-[90%] rounded-xl border border-red-500/30 bg-red-500/10 p-3"
            : "mr-auto max-w-[90%] rounded-xl border border-ink/10 bg-well p-3"
      }
    >
      <div className="mb-1 flex items-center justify-between gap-3 text-xs">
        <span
          className={
            m.role === "user" ? "text-on-ink/75" : "flex min-w-0 items-center gap-2 text-ink/60"
          }
        >
          {m.role === "assistant" ? (
            <AgentAvatar
              name={speakerLabel}
              src={m.avatarUrl ?? (m.agentId ? (props.avatarUrlById[m.agentId] ?? null) : null)}
            />
          ) : null}
          {speakerLabel}
        </span>
        <span className="flex items-center gap-2">
          {m.streaming ? <span className="text-xs text-ink-faint">generating…</span> : null}

          {m.role === "assistant" && m.messageId && m.agentId && !m.streaming && !m.error ? (
            <button
              type="button"
              className="rounded-md border border-ink/10 bg-well px-2 py-0.5 text-[11px] text-ink/70 hover:bg-ink/10 disabled:opacity-60"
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
              className={
                m.role === "user"
                  ? "rounded-md border border-on-ink/20 px-2 py-0.5 text-[11px] text-on-ink/75 hover:bg-on-ink/10"
                  : "rounded-md border border-ink/10 bg-well px-2 py-0.5 text-[11px] text-ink/70 hover:bg-ink/10"
              }
              onClick={() => props.onForkMessage(m.messageId!)}
              title="Create a new chat copied up to this message"
            >
              Fork
            </button>
          ) : null}
        </span>
      </div>

      {m.tools?.map((t) => <ToolUse key={t.id} tool={t} />)}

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
  avatarUrlById: Record<string, string | null>;
  actionsDisabled: boolean;
  onForkMessage: (messageId: string) => void;
  onRegenerateMessage: (messageId: string) => void;
  summaries?: ConversationSummaryPublic[];
  summaryDisplayMode?: SummaryDisplayMode;
}) {
  if (props.loading) return <div className="text-sm text-ink/60">Loading…</div>;
  if (props.messages.length === 0)
    return (
      <div className="text-sm text-ink/60">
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
              avatarUrlById={props.avatarUrlById}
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
    <div className="mr-auto max-w-[90%] rounded-xl border border-ink/10 bg-well-soft p-3">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 text-left"
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="text-xs font-medium text-ink/80">
          Summary · {props.summary.trigger} · {new Date(props.summary.createdAt).toLocaleString()}
        </span>
        <span className="text-ink/60">{expanded ? "▾" : "▸"}</span>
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
  const [conversationTitle, setConversationTitle] = React.useState<string | null>(null);
  const [conversationTitleAutoError, setConversationTitleAutoError] = React.useState<string | null>(
    null,
  );
  const [leftPanelsCollapsed, setLeftPanelsCollapsed] = React.useState(false);
  const [participants, setParticipants] = React.useState<ParticipantLists>({
    active: [],
    available: [],
  });
  const [availablePage, setAvailablePage] = React.useState<AvailableParticipantsPageInfo | null>(
    null,
  );
  const availablePageRef = React.useRef<AvailableParticipantsPageInfo | null>(availablePage);
  React.useEffect(() => {
    availablePageRef.current = availablePage;
  }, [availablePage]);
  const [participantsSaving, setParticipantsSaving] = React.useState(false);
  const [participantsPaging, setParticipantsPaging] = React.useState(false);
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
  const playerRef = React.useRef<SpeechPlayer | null>(null);
  const recordingRef = React.useRef<Recording | null>(null);
  const [mic, setMic] = React.useState<"off" | "starting" | "recording" | "transcribing">("off");
  const [micLevel, setMicLevel] = React.useState(0);
  const [microphones, setMicrophones] = React.useState<Microphone[]>([]);
  const [microphoneId, setMicrophoneId] = React.useState("");
  const [voicesOn, setVoicesOn] = React.useState(true);
  const [speaking, setSpeaking] = React.useState(false);
  const voicesOnRef = React.useRef(true);
  const transcriptRef = React.useRef<StickToBottomHandle | null>(null);
  const transcriptRevealedRef = React.useRef(false);

  const [summaryOpen, setSummaryOpen] = React.useState(false);
  const [summaries, setSummaries] = React.useState<ConversationSummaryPublic[]>([]);
  const [summaryGenerating, setSummaryGenerating] = React.useState(false);
  const [summaryText, setSummaryText] = React.useState("");
  const [summaryError, setSummaryError] = React.useState<string | null>(null);
  const [summaryLastPlanOnly, setSummaryLastPlanOnly] = React.useState(false);
  const [summaryDebugEvents, setSummaryDebugEvents] = React.useState<any[]>([]);
  const [expandedSummaryIds, setExpandedSummaryIds] = React.useState<Record<string, boolean>>({});
  const [summaryChunkCount, setSummaryChunkCount] = React.useState<number | null>(null);
  const [summaryChunkIndex, setSummaryChunkIndex] = React.useState<number | null>(null);
  const [summarySystemModel, setSummarySystemModel] = React.useState<string | null>(null);
  const [summaryStartedAt, setSummaryStartedAt] = React.useState<number | null>(null);
  const summaryRunIdRef = React.useRef<string>("");

  const agentNameById = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of participants.active) map[p.agentId] = p.agent.name;
    for (const p of participants.available) map[p.agentId] = p.agent.name;
    return map;
  }, [participants.active, participants.available]);

  const avatarUrlById = React.useMemo(() => {
    const map: Record<string, string | null> = {};
    for (const p of [...participants.active, ...participants.available])
      map[p.agentId] = agentAvatarUrl(p.agentId, p.agent.avatarVersion);
    return map;
  }, [participants.active, participants.available]);

  const loadParticipantsPage = React.useCallback(
    async (offset: number) => {
      setParticipantsPaging(true);
      setError(null);
      try {
        const data = await api<ParticipantsResponse>(
          `/api/conversations/${conversationId}/participants?availableOffset=${offset}&availableLimit=${AVAILABLE_PARTICIPANTS_PAGE_SIZE}`,
        );
        setParticipants({ active: data.active, available: data.available });
        setAvailablePage(data.availablePage ?? null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load participants");
      } finally {
        setParticipantsPaging(false);
      }
    },
    [conversationId],
  );

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const participantsOffset = availablePageRef.current?.offset ?? 0;
      const [msgs, settings, parts, convo, scs] = await Promise.all([
        api<{ messages: DbMessage[] }>(`/api/conversations/${conversationId}/messages`),
        api<{
          userName: string;
          autopilot: AutopilotSettings;
          summaryDisplayMode?: SummaryDisplayMode;
        }>("/api/settings"),
        api<ParticipantsResponse>(
          `/api/conversations/${conversationId}/participants?availableOffset=${participantsOffset}&availableLimit=${AVAILABLE_PARTICIPANTS_PAGE_SIZE}`,
        ),
        api<{ conversation: ConversationPublic }>(`/api/conversations/${conversationId}`),
        api<{ scenarios: ScenarioPublic[] }>("/api/scenarios"),
      ]);
      setMessages(toRenderMessages(msgs.messages));
      setUserName(settings.userName || "You");
      setAutopilotSettings(settings.autopilot);
      setSummaryDisplayMode(settings.summaryDisplayMode ?? "modal_only");
      setParticipants({ active: parts.active, available: parts.available });
      setAvailablePage(parts.availablePage ?? null);
      setScenarioId(convo.conversation.scenarioId ?? null);
      setConversationTitle(convo.conversation.title ?? null);
      setConversationTitleAutoError(null);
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
    setSummaryLastPlanOnly(planOnly);
    setSummaryDebugEvents([]);
    setSummaryChunkCount(null);
    setSummaryChunkIndex(null);
    setSummarySystemModel(null);
    setSummaryStartedAt(Date.now());
    setSummaryGenerating(true);
    summaryRunIdRef.current = `summary_${Date.now()}`;

    // #region agent log summary (H3)
    ingestSummaryDebugEvent({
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
    });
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
          } else if (event === "summary_replace") {
            setSummaryText(String(data.content ?? ""));
          } else if (event === "summary_debug") {
            if (data?.event === "meta") {
              const m = String(data?.systemModel ?? "").trim();
              if (m) setSummarySystemModel(m);
            } else if (data?.event === "chunk_plan") {
              const n = Number(data?.chunkCount);
              if (Number.isFinite(n) && n > 0) setSummaryChunkCount(n);
            } else if (data?.event === "chunk_start") {
              const idx = Number(data?.chunkIndex);
              const cnt = Number(data?.chunkCount);
              if (Number.isFinite(cnt) && cnt > 0) setSummaryChunkCount(cnt);
              if (Number.isFinite(idx) && idx >= 0) setSummaryChunkIndex(idx);
            } else if (data?.event === "done") {
              setSummaryChunkIndex(null);
            }
            setSummaryDebugEvents((prev) => {
              const next = [...prev, data];
              return next.length > 200 ? next.slice(next.length - 200) : next;
            });
            // #region agent log summary (H1/H2/H4/H5)
            ingestSummaryDebugEvent({
              runId: summaryRunIdRef.current,
              hypothesisId: "H1_H2_H4_H5_summary_debug_events",
              location: "src/app/chat/[id]/chat-client.tsx:summarizeNow:sse",
              message: "summary_debug_event",
              data: { conversationId, planOnly, event: data?.event, debug: data },
              timestamp: Date.now(),
            });
            // #endregion
          } else if (event === "summary_error" || event === "error") {
            setSummaryError(String(data.message ?? "Summary failed"));
            setSummaryChunkIndex(null);
            // #region agent log summary (H1/H2)
            ingestSummaryDebugEvent({
              runId: summaryRunIdRef.current,
              hypothesisId: "H1_H2_summary_error",
              location: "src/app/chat/[id]/chat-client.tsx:summarizeNow:sse",
              message: "summary_error_event",
              data: { conversationId, planOnly, error: data?.message ?? null, raw: data },
              timestamp: Date.now(),
            });
            // #endregion
          } else if (event === "summary_finished") {
            // Refresh list to include the new summary
            try {
              await refreshSummaries();
            } catch {
              // ignore
            }

            // #region agent log summary (H3)
            ingestSummaryDebugEvent({
              runId: summaryRunIdRef.current,
              hypothesisId: "H3_summary_finished",
              location: "src/app/chat/[id]/chat-client.tsx:summarizeNow:sse",
              message: "summary_finished_event",
              data: { conversationId, planOnly, raw: data },
              timestamp: Date.now(),
            });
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

  // Opening a chat scrolls the page to the transcript once; after that only the
  // transcript itself follows new text (see StickToBottom).
  React.useEffect(() => {
    if (loading || messages.length === 0 || transcriptRevealedRef.current) return;
    transcriptRevealedRef.current = true;
    transcriptRef.current?.revealPane();
  }, [loading, messages]);

  React.useEffect(() => {
    const on = window.localStorage.getItem("crosstalk.voices") !== "off";
    voicesOnRef.current = on;
    setVoicesOn(on);
    return () => {
      playerRef.current?.stop();
      recordingRef.current?.cancel();
    };
  }, []);

  function changeVoicesOn(next: boolean) {
    voicesOnRef.current = next;
    setVoicesOn(next);
    window.localStorage.setItem("crosstalk.voices", next ? "on" : "off");
    if (!next) playerRef.current?.stop();
  }

  const hasVoices = participants.active.some((p) => p.agent.voice);
  const isUsersTurn = !running;
  const actionLabel = input.trim() ? "Send" : "Skip";
  const hasUserMessage = React.useMemo(
    () => messages.some((m) => m.role === "user" && m.content.trim().length > 0),
    [messages],
  );

  React.useEffect(() => {
    if (!autopilot) return;
    if (!isUsersTurn) return;
    if (runningRef.current) return;
    if (inputRef.current.trim()) return; // if user started typing, don't auto-skip
    if (mic !== "off") return; // the user is talking

    // Give UI a moment to render the “your turn” state before auto-skipping.
    const t = window.setTimeout(() => {
      if (!autopilotRef.current) return;
      if (runningRef.current) return;
      if (inputRef.current.trim()) return; // if user started typing, don't auto-skip
      void startTurn(undefined, true);
    }, 200);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autopilot, isUsersTurn, input, mic]);

  async function startTalking() {
    setError(null);
    playerRef.current?.stop();
    setMic("starting");
    try {
      const recording = await startRecording(
        window.localStorage.getItem("crosstalk.microphone"),
        setMicLevel,
      );
      recordingRef.current = recording;
      setMicrophones(recording.microphones);
      setMicrophoneId(recording.microphone.id);
      setMic("recording");
    } catch (e) {
      setMic("off");
      setError(e instanceof Error ? e.message : "The microphone could not be started");
    }
  }

  function changeMicrophone(id: string) {
    window.localStorage.setItem("crosstalk.microphone", id);
    recordingRef.current?.cancel();
    recordingRef.current = null;
    void startTalking();
  }

  async function finishTalking() {
    const recording = recordingRef.current;
    recordingRef.current = null;
    if (!recording) return;
    setMic("transcribing");
    try {
      const wav = await recording.finish();
      const res = await fetch(`/api/conversations/${conversationId}/transcribe`, {
        method: "POST",
        headers: { "Content-Type": "audio/wav" },
        body: wav,
      });
      if (!res.ok) throw new Error((await res.text()) || `Transcription failed (${res.status})`);
      const { text } = (await res.json()) as { text: string };
      if (!text) throw new Error("No words were heard. Press Talk and check that the level bar moves when you speak. If it does not, pick another microphone.");
      transcriptRef.current?.scrollToEnd();
      void startTurn(text, autopilotRef.current);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Transcription failed");
    } finally {
      setMic("off");
    }
  }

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
      body.timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (hasVoices && voicesOnRef.current) {
        body.speak = true;
        playerRef.current ??= new SpeechPlayer(setSpeaking);
        playerRef.current.unlock();
      }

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

      const showTool = (agentId: string, tool: ToolEvent) => {
        setMessages((prev) =>
          prev.map((m, i) =>
            i === prev.length - 1 && m.streaming && m.agentId === agentId
              ? { ...m, tools: withTool(m.tools, tool) }
              : m,
          ),
        );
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
          } else if (event === "agent_tool") {
            showTool(String(data.agentId), data.tool as ToolEvent);
          } else if (event === "agent_audio") {
            if (voicesOnRef.current && !ac.signal.aborted) {
              playerRef.current?.enqueue(String(data.pcm), Number(data.sampleRate));
            }
          } else if (event === "agent_finished") {
            finishAgent(String(data.agentId));
          } else if (event === "conversation_titled") {
            const title = String(data.title ?? "").trim();
            setConversationTitle(title || null);
            if (title) setConversationTitleAutoError(null);
          } else if (event === "conversation_title_error") {
            const msg = String(data.message ?? "").trim() || "Auto-title failed";
            setConversationTitleAutoError(msg);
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
      const [latest, latestConvo] = await Promise.all([
        api<{ messages: DbMessage[] }>(`/api/conversations/${conversationId}/messages`),
        api<{ conversation: ConversationPublic }>(`/api/conversations/${conversationId}`),
      ]);
      setMessages((prev) => {
        const transientErrors = prev.filter((m) => m.error);
        return [...toRenderMessages(latest.messages), ...transientErrors];
      });
      {
        const nextTitle = latestConvo.conversation.title ?? null;
        setConversationTitle(nextTitle);
        const normalized = String(nextTitle ?? "").trim();
        if (normalized && normalized.toLowerCase() !== "untitled") {
          setConversationTitleAutoError(null);
        }
      }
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
    playerRef.current?.stop();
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
        m.messageId === messageId ? { ...m, content: "", tools: [], streaming: true } : m,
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
        body: JSON.stringify({
          action: "regenerate",
          messageId,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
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
          } else if (event === "message_regen_tool") {
            const tool = data.tool as ToolEvent;
            setMessages((prev) =>
              prev.map((m) => (m.messageId === messageId ? { ...m, tools: withTool(m.tools, tool) } : m)),
            );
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
    <div
      className={[
        "grid gap-4 transition-all duration-200",
        leftPanelsCollapsed ? "lg:grid-cols-[56px_1fr]" : "lg:grid-cols-[360px_1fr]",
      ].join(" ")}
    >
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
          <div className="relative w-full max-w-lg rounded-xl border border-ink/10 bg-background p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-semibold">Autopilot stopped</h3>
                <p className="mt-1 text-sm text-ink/70">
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
            <div className="mt-4 rounded-lg border border-ink/10 bg-well p-3 text-sm text-ink/80">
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
          <div className="relative flex w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-ink/10 bg-background shadow-xl max-h-[calc(100vh_-_2rem)]">
            <div className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-base font-semibold">Summary</h3>
                  <p className="mt-1 text-sm text-ink/70">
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
                    onClick={() => abortActiveSummaryStream()}
                    disabled={!summaryGenerating}
                  >
                    Cancel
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
                <div className="mt-1 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-danger">
                  {summaryError}
                </div>
              ) : null}

              {summaryGenerating && !summaryError ? (
                <div className="mt-4 rounded-lg border border-ink/10 bg-well-soft p-3 text-xs text-ink/70">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-ink/80">Working…</span>
                    {summarySystemModel ? (
                      <span className="rounded-full border border-ink/10 bg-well px-2 py-0.5 text-[11px] text-ink/70">
                        {summarySystemModel}
                      </span>
                    ) : null}
                    {summaryChunkCount ? (
                      <span className="rounded-full border border-ink/10 bg-well px-2 py-0.5 text-[11px] text-ink/70">
                        {summaryChunkIndex !== null
                          ? `Chunk ${summaryChunkIndex + 1}/${summaryChunkCount}`
                          : `Chunks: ${summaryChunkCount}`}
                      </span>
                    ) : null}
                    {summaryStartedAt ? (
                      <span className="text-[11px] text-ink-faint">
                        {Math.max(0, Math.floor((Date.now() - summaryStartedAt) / 1000))}s elapsed
                      </span>
                    ) : null}
                  </div>
                  {!summaryText ? (
                    <div className="mt-2 text-[11px] text-ink-faint">
                      Tip: for long chats, the summary text may only appear near the end of the run.
                    </div>
                  ) : null}
                </div>
              ) : null}

              {summaryText ? (
                <div className="mt-4 rounded-lg border border-ink/10 bg-well p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <div className="text-xs text-ink/60">
                      {summaryLastPlanOnly ? "Plan-only output" : "Latest generated summary"}{" "}
                      {summaryGenerating ? "(streaming)" : ""}
                    </div>
                  </div>
                  <MarkdownMessage content={summaryText} />
                </div>
              ) : null}

              {summaryDebugEvents.length ? (
                <details
                  className="mt-4 rounded-lg border border-ink/10 bg-well-soft p-3"
                  open={summaryLastPlanOnly}
                >
                  <summary className="cursor-pointer text-xs text-ink/60">
                    Debug events ({summaryDebugEvents.length})
                  </summary>
                  <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words text-[11px] leading-4 text-ink/80">
                    {summaryDebugEvents
                      .map((e) => {
                        try {
                          return JSON.stringify(e);
                        } catch {
                          return String(e);
                        }
                      })
                      .join("\n")}
                  </pre>
                </details>
              ) : null}

              <div className="mt-5 border-t border-ink/10 pt-4">
                <div className="text-sm font-semibold">Past summaries</div>
                <div className="mt-3 grid gap-2">
                  {summaries.length === 0 ? (
                    <div className="text-sm text-ink/60">No summaries yet.</div>
                  ) : (
                    summaries.map((s) => {
                      const expanded = Boolean(expandedSummaryIds[s.id]);
                      return (
                        <div
                          key={s.id}
                          className="rounded-lg border border-ink/10 bg-well"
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
                              <div className="text-xs text-ink/80">
                                {new Date(s.createdAt).toLocaleString()} · {s.trigger}
                              </div>
                              <div className="truncate text-[11px] text-ink-faint">
                                Up to message: {s.upToMessageId}
                              </div>
                            </div>
                            <div className="text-ink/60">{expanded ? "▾" : "▸"}</div>
                          </button>
                          {expanded ? (
                            <div className="border-t border-ink/10 p-3">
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

      <aside
        className={leftPanelsCollapsed ? "flex flex-col items-center" : "space-y-4"}
        aria-label="Left side panels"
      >
        {leftPanelsCollapsed ? (
          <div className="rounded-xl border border-ink/10 bg-ink/5 p-2">
            <div className="flex flex-col items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                className="h-10 w-10 border border-ink/10 bg-well px-0"
                title="Expand panels"
                aria-label="Expand panels"
                onClick={() => setLeftPanelsCollapsed(false)}
              >
                <span className="text-lg leading-none">›</span>
              </Button>

              <Button
                variant="ghost"
                size="sm"
                className="h-10 w-10 border border-ink/10 bg-well px-0"
                title="Scenario"
                aria-label="Scenario"
                onClick={() => setLeftPanelsCollapsed(false)}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-5 w-5"
                  aria-hidden="true"
                >
                  <path d="M4 19.5V5a2 2 0 0 1 2-2h14v18H6a2 2 0 0 0-2 2.5Z" />
                  <path d="M8 3v18" />
                </svg>
              </Button>

              <Button
                variant="ghost"
                size="sm"
                className="h-10 w-10 border border-ink/10 bg-well px-0"
                title="Participants"
                aria-label="Participants"
                onClick={() => setLeftPanelsCollapsed(false)}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-5 w-5"
                  aria-hidden="true"
                >
                  <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                  <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="rounded-xl border border-ink/10 bg-ink/5 p-2">
              <div className="flex justify-end">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-10 w-10 border border-ink/10 bg-well px-0"
                  title="Collapse panels"
                  aria-label="Collapse panels"
                  onClick={() => setLeftPanelsCollapsed(true)}
                >
                  <span className="text-lg leading-none">‹</span>
                </Button>
              </div>

              <div className="mt-2 space-y-4">
                <div className="rounded-xl border border-ink/10 bg-ink/5 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="text-sm font-semibold">Scenario</div>
                      <div className="text-xs text-ink/60">
                        Sets the shared context for all agents.
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 grid gap-2">
                    <select
                      className="h-10 w-full rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30 disabled:opacity-60"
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
                            setConversationTitle(convo.conversation.title ?? null);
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
                    <div className="text-[11px] text-ink-faint">
                      {scenarioSaving
                        ? "Saving…"
                        : running
                          ? "Applies next turn"
                          : "Applies immediately"}
                    </div>
                  </div>
                </div>

                <ParticipantsPanel
                  data={participants}
                  saving={participantsSaving || participantsPaging}
                  onChange={setParticipants}
                  onSave={async (next) => {
                    setParticipantsSaving(true);
                    setError(null);
                    try {
                      const offset = availablePageRef.current?.offset ?? 0;
                      const data = await api<ParticipantsResponse>(
                        `/api/conversations/${conversationId}/participants?availableOffset=${offset}&availableLimit=${AVAILABLE_PARTICIPANTS_PAGE_SIZE}`,
                        {
                          method: "PUT",
                          body: JSON.stringify({
                            activeAgentIds: next.active.map((p) => p.agentId),
                          }),
                        },
                      );
                      setParticipants({ active: data.active, available: data.available });
                      setAvailablePage(data.availablePage ?? null);
                    } catch (e) {
                      setError(e instanceof Error ? e.message : "Failed to save participants");
                      // Reload server state so client doesn't drift.
                      try {
                        const offset = availablePageRef.current?.offset ?? 0;
                        const data = await api<ParticipantsResponse>(
                          `/api/conversations/${conversationId}/participants?availableOffset=${offset}&availableLimit=${AVAILABLE_PARTICIPANTS_PAGE_SIZE}`,
                        );
                        setParticipants({ active: data.active, available: data.available });
                        setAvailablePage(data.availablePage ?? null);
                      } catch {
                        // ignore
                      }
                    } finally {
                      setParticipantsSaving(false);
                    }
                  }}
                  availablePage={availablePage}
                  onAvailablePageChange={(nextOffset) => void loadParticipantsPage(nextOffset)}
                  collapseAvailableByDefault={hasUserMessage && participants.active.length > 0}
                />
              </div>
            </div>
          </>
        )}
      </aside>

      <div className="min-w-0 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <ConversationTitleEditor
            conversationId={conversationId}
            title={conversationTitle}
            onTitleChange={setConversationTitle}
            disabled={loading || running}
            displayAs="h1"
            displayMode="wrap"
            displayClassName="text-lg font-semibold leading-snug tracking-tight sm:text-xl"
          />
          <p className="text-sm text-ink/70">
            Conversation: <span className="font-mono text-ink/80">{conversationId}</span>
          </p>
          {conversationTitleAutoError ? (
            <p className="text-xs text-warning">
              Auto-title didn’t run: {conversationTitleAutoError}{" "}
              <a className="underline" href="/settings/endpoints">
                (System Endpoint settings)
              </a>
            </p>
          ) : null}
        </div>

        <div className="shrink-0 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 rounded-md border border-ink/10 bg-ink/5 px-3 py-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 accent-ink"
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
          {hasVoices ? (
            <label className="flex items-center gap-2 rounded-md border border-ink/10 bg-ink/5 px-3 py-2 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4 accent-ink"
                checked={voicesOn}
                onChange={(e) => changeVoicesOn(e.target.checked)}
              />
              Voices
            </label>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setSummaryOpen(true);
              setSummaryError(null);
              setSummaryText("");
              setSummaryLastPlanOnly(false);
              setSummaryDebugEvents([]);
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
            disabled={!running && !speaking}
          >
            Stop
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void refresh()} disabled={loading}>
            Refresh
          </Button>
        </div>
      </div>

      {participants.active.length === 0 ? (
        <div className="rounded-xl border border-ink/10 bg-ink/5 p-4 text-sm text-ink/70">
          No active participants. Configure in the left sidebar or in{" "}
          <a className="underline" href="/settings">
            Settings
          </a>
          .
        </div>
      ) : (
        <div className="rounded-xl border border-ink/10 bg-ink/5 p-4 text-sm text-ink/70">
          Responders (in order):{" "}
          {participants.active.map((p, i) => (
            <span key={p.agentId} className="text-ink/80">
              {i ? " → " : ""}
              {p.agent.name}
              <span className="text-ink-faint">
                {" "}
                ({p.agent.endpoint.providerType}
                {p.agent.selectedModel ? ` · ${p.agent.selectedModel}` : ""})
              </span>
            </span>
          ))}
        </div>
      )}

      {error ? (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-danger">
          {error}
        </div>
      ) : null}

      <div className="rounded-xl border border-ink/10 bg-ink/5">
        <StickToBottom ref={transcriptRef} className="max-h-[60vh] p-4">
          <ChatTranscript
            loading={loading}
            messages={messages}
            userName={userName}
            agentNameById={agentNameById}
            avatarUrlById={avatarUrlById}
            actionsDisabled={running}
            onForkMessage={forkFromMessage}
            onRegenerateMessage={regenerateMessage}
            summaries={summaries}
            summaryDisplayMode={summaryDisplayMode}
          />
          {!loading && messages.length === 0 ? (
            <GreetingPicker
              conversationId={conversationId}
              reloadKey={[
                participantsSaving,
                scenarioSaving,
                scenarioId,
                ...participants.active.map((p) => p.agentId),
              ].join("|")}
              disabled={running}
              onAdded={() => void refresh()}
            />
          ) : null}
        </StickToBottom>

        <div className="border-t border-ink/10 p-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <label className="grid gap-1">
              <span className="text-xs text-ink/60">
                {isUsersTurn ? "Your turn" : "AIs are responding…"}
              </span>
              <textarea
                className="min-h-20 rounded-md border border-ink/10 bg-well px-3 py-2 text-sm outline-none focus:border-ink/30 disabled:opacity-60"
                value={input}
                onChange={(e) => {
                  inputRef.current = e.target.value;
                  setInput(e.target.value);
                }}
                placeholder="Type a message…"
                disabled={!isUsersTurn}
              />
            </label>
            <div className="flex gap-2">
              {hasVoices ? (
                <Button
                  variant={mic === "recording" ? "danger" : "secondary"}
                  onClick={() => void (mic === "recording" ? finishTalking() : startTalking())}
                  disabled={!isUsersTurn || mic === "starting" || mic === "transcribing"}
                >
                  {mic === "recording"
                    ? "Send speech"
                    : mic === "transcribing"
                      ? "Listening…"
                      : "Talk"}
                </Button>
              ) : null}
              <Button
                variant="default"
                onClick={() => {
                  const text = input;
                  inputRef.current = "";
                  setInput("");
                  transcriptRef.current?.scrollToEnd();
                  void startTurn(text, autopilot);
                }}
                disabled={!isUsersTurn || mic !== "off"}
              >
                {actionLabel}
              </Button>
            </div>
          </div>
          {mic === "recording" ? (
            <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
              <label className="flex items-center gap-2">
                <span className="text-ink/80">Microphone</span>
                <select
                  className="h-9 max-w-72 rounded-md border border-ink/10 bg-well px-2 text-sm outline-none focus:border-ink/30"
                  value={microphoneId}
                  onChange={(e) => changeMicrophone(e.target.value)}
                >
                  {microphones.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>
              <div
                role="meter"
                aria-label="Microphone level"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(micLevel * 100)}
                className="h-2 w-40 overflow-hidden rounded-full bg-ink/10"
              >
                <div className="h-full bg-green-600" style={{ width: `${micLevel * 100}%` }} />
              </div>
              <span className="text-xs text-ink/60">The bar moves when you are heard.</span>
            </div>
          ) : null}
          <p className="mt-2 text-xs text-ink-faint">
            If the box is empty, {actionLabel === "Skip" ? "Skip" : "Send"} will advance the conversation.
          </p>
        </div>
      </div>
      </div>
    </div>
  );
}


