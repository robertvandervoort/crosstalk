"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { api } from "../_shared/api";

type McpToolDefinition = {
  name: string;
  description?: string;
  inputSchema?: unknown;
};

type McpServerPublic = {
  id: string;
  name: string;
  transport: "HTTP" | "STDIO";
  baseUrl: string | null;
  enabled: boolean;
  sortOrder: number;
  authType: "NONE" | "BEARER" | "HEADER";
  headerName: string | null;
  hasAuthSecret: boolean;
  instructions: string | null;
  tools: McpToolDefinition[];
  toolsUpdatedAt: string | null;
};

function isInsecureHttpUrl(raw: string | null | undefined): boolean {
  const s = String(raw ?? "").trim();
  if (!s) return false;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  const isLocalhost =
    host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost");
  const isDockerHost =
    host === "host.docker.internal" ||
    host === "docker.for.mac.host.internal" ||
    host === "docker.for.win.host.internal";
  return url.protocol === "http:" && !(isLocalhost || isDockerHost);
}

export function McpClient() {
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [stdioEnabled, setStdioEnabled] = React.useState(false);

  const [servers, setServers] = React.useState<McpServerPublic[]>([]);
  const [expandedById, setExpandedById] = React.useState<Record<string, boolean>>({});

  const [showCreate, setShowCreate] = React.useState(false);
  const [draft, setDraft] = React.useState<{
    name: string;
    transport: "HTTP" | "STDIO";
    baseUrl: string;
    command: string;
    args: string;
    enabled: boolean;
    authType: "NONE" | "BEARER" | "HEADER";
    headerName: string;
    authSecret: string;
  }>({
    name: "Docker Desktop MCP Gateway",
    transport: "HTTP",
    baseUrl: "http://host.docker.internal:8080/mcp",
    command: "docker",
    args: "mcp\ngateway\nrun",
    enabled: true,
    authType: "BEARER",
    headerName: "",
    authSecret: "",
  });

  const [toolsModal, setToolsModal] = React.useState<null | {
    serverId: string;
    serverName: string;
    instructions: string | null;
    tools: McpToolDefinition[];
    toolsUpdatedAt: string | null;
  }>(null);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api<{ servers: McpServerPublic[]; stdioEnabled?: boolean }>(
        "/api/mcp/servers",
      );
      setServers(Array.isArray(data.servers) ? data.servers : []);
      setStdioEnabled(Boolean(data.stdioEnabled));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load MCP servers");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const resetDraft = React.useCallback(() => {
    setDraft({
      name: "Docker Desktop MCP Gateway",
      transport: "HTTP",
      baseUrl: "http://host.docker.internal:8080/mcp",
      command: "docker",
      args: "mcp\ngateway\nrun",
      enabled: true,
      authType: "BEARER",
      headerName: "",
      authSecret: "",
    });
  }, []);

  const toggleExpanded = React.useCallback((id: string) => {
    setExpandedById((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  async function create() {
    setError(null);
    const name = draft.name.trim();
    if (!name) {
      setError("Server name is required.");
      return;
    }

    if (draft.transport === "HTTP") {
      if (!draft.baseUrl.trim()) {
        setError("Base URL is required for HTTP transport.");
        return;
      }
    } else {
      if (!draft.command.trim()) {
        setError("Command is required for STDIO transport.");
        return;
      }
    }

    if (draft.authType === "BEARER" && !draft.authSecret.trim()) {
      setError("Token is required for Bearer auth.");
      return;
    }
    if (draft.authType === "HEADER") {
      if (!draft.headerName.trim()) {
        setError("Header name is required for Header auth.");
        return;
      }
      if (!draft.authSecret.trim()) {
        setError("Header value is required for Header auth.");
        return;
      }
    }

    try {
      setBusy(true);
      const created = await api<{
        server: McpServerPublic;
        discovery?: { tools?: McpToolDefinition[]; instructions?: string | null; warnings?: Array<{ message: string }> };
      }>("/api/mcp/servers", {
        method: "POST",
        body: JSON.stringify({
          name,
          transport: draft.transport,
          baseUrl: draft.transport === "HTTP" ? (draft.baseUrl.trim() || null) : null,
          command: draft.transport === "STDIO" ? (draft.command.trim() || null) : null,
          args:
            draft.transport === "STDIO"
              ? draft.args
                  .split("\n")
                  .map((s) => s.trim())
                  .filter(Boolean)
              : null,
          enabled: draft.enabled,
          sortOrder: servers.length,
          authType: draft.authType,
          headerName: draft.authType === "HEADER" ? draft.headerName.trim() : null,
          authSecret: draft.authType === "NONE" ? null : draft.authSecret,
        }),
      });
      if (created?.discovery && Array.isArray(created.discovery.tools)) {
        setToolsModal({
          serverId: created.server.id,
          serverName: created.server.name,
          instructions: created.discovery.instructions ?? null,
          tools: created.discovery.tools ?? [],
          toolsUpdatedAt: new Date().toISOString(),
        });
      }
      resetDraft();
      setShowCreate(false);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create MCP server");
    }
    finally {
      setBusy(false);
    }
  }

  async function patchServer(id: string, patch: Record<string, unknown>) {
    setError(null);
    setBusy(true);
    try {
      await api<{ server: McpServerPublic }>(`/api/mcp/servers/${id}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function deleteServer(id: string) {
    if (!confirm("Delete this MCP server?")) return;
    setError(null);
    setBusy(true);
    try {
      await fetch(`/api/mcp/servers/${id}`, { method: "DELETE" });
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function connectServer(id: string) {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/mcp/servers/${id}/connect`, { method: "POST" });
      const raw = await res.text().catch(() => "");
      let data: any = null;
      try {
        data = raw ? JSON.parse(raw) : null;
      } catch {
        data = null;
      }
      if (!res.ok || data?.ok === false) {
        const msg = typeof data?.message === "string" ? data.message : raw || `Connect failed (${res.status})`;
        throw new Error(msg);
      }
      await refresh();
      const s = servers.find((x) => x.id === id);
      if (s) {
        setToolsModal({
          serverId: id,
          serverName: s.name,
          instructions: s.instructions ?? null,
          tools: s.tools ?? [],
          toolsUpdatedAt: s.toolsUpdatedAt ?? null,
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Connect failed");
    } finally {
      setBusy(false);
    }
  }

  const serversSorted = React.useMemo(() => {
    return servers
      .slice()
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id.localeCompare(b.id));
  }, [servers]);

  return (
    <div className="space-y-6">
      {toolsModal ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="MCP server tools"
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/70"
            aria-label="Close"
            onClick={() => setToolsModal(null)}
          />
          <div className="relative w-full max-w-2xl rounded-xl border border-white/10 bg-neutral-950 p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-semibold">Tools</h3>
                <p className="mt-1 text-sm text-white/70">
                  {toolsModal.serverName} · {toolsModal.tools.length} tool
                  {toolsModal.tools.length === 1 ? "" : "s"}
                  {toolsModal.toolsUpdatedAt ? (
                    <span> · Updated: {new Date(toolsModal.toolsUpdatedAt).toLocaleString()}</span>
                  ) : null}
                </p>
              </div>
              <Button variant="secondary" size="sm" type="button" onClick={() => setToolsModal(null)}>
                Close
              </Button>
            </div>

            {toolsModal.instructions ? (
              <details className="mt-4 rounded-lg border border-white/10 bg-black/20 p-3">
                <summary className="cursor-pointer text-sm text-white/80">
                  Server instructions
                </summary>
                <pre className="mt-2 max-h-[30vh] overflow-auto whitespace-pre-wrap break-words text-xs text-white/70">
                  {toolsModal.instructions}
                </pre>
              </details>
            ) : null}

            <div className="mt-4 rounded-lg border border-white/10 bg-black/20 p-3">
              <div className="max-h-[55vh] overflow-auto">
                {toolsModal.tools.length ? (
                  <ul className="space-y-1 text-xs text-white/80">
                    {toolsModal.tools
                      .slice()
                      .sort((a, b) => a.name.localeCompare(b.name))
                      .map((t) => (
                        <li key={t.name} className="break-words">
                          <code className="text-white/90">{t.name}</code>
                          {t.description ? (
                            <div className="mt-0.5 text-white/60">{t.description}</div>
                          ) : null}
                        </li>
                      ))}
                  </ul>
                ) : (
                  <div className="text-xs text-white/70">No tools reported by this server.</div>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="whitespace-pre-wrap break-words rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">
          {error}
        </div>
      ) : null}

      <section className="rounded-xl border border-white/10 bg-white/5 p-5">
        <h2 className="text-base font-semibold">MCP Servers</h2>
        <p className="mt-1 text-sm text-white/70">
          Configure Model Context Protocol servers and cache their tool lists. You can then attach
          servers and select tools per agent.
        </p>

        <div className="mt-4 flex items-center justify-end gap-2">
          <Button
            variant="secondary"
            size="sm"
            type="button"
            className={showCreate ? undefined : "addNewButton"}
            onClick={() => {
              if (showCreate) resetDraft();
              setShowCreate((v) => !v);
            }}
          >
            {showCreate ? "Cancel" : "Add MCP server"}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void refresh()} disabled={loading}>
            Refresh
          </Button>
        </div>

        {showCreate ? (
          <form
            className="mt-4 grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="grid gap-1 text-sm">
                <span className="text-white/80">Server label</span>
                <input
                  className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                  value={draft.name}
                  onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                  placeholder="e.g. Docker Desktop MCP Gateway"
                  required
                />
              </label>

              <label className="grid gap-1 text-sm">
                <span className="text-white/80">Transport</span>
                <select
                  className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30 disabled:opacity-60"
                  value={draft.transport}
                  onChange={(e) => setDraft((d) => ({ ...d, transport: e.target.value as any }))}
                  disabled={busy}
                >
                  <option value="HTTP">HTTP(S)</option>
                  <option value="STDIO" disabled={!stdioEnabled}>
                    Local process (stdio){stdioEnabled ? "" : " (disabled)"}
                  </option>
                </select>
                {!stdioEnabled ? (
                  <span className="text-xs text-white/50">
                    Local process MCP is disabled unless <code>CROSSTALK_ENABLE_MCP_STDIO=1</code> is set.
                  </span>
                ) : null}
              </label>
            </div>

            {draft.transport === "HTTP" ? (
              <label className="grid gap-1 text-sm">
                <span className="text-white/80">Base URL</span>
                <input
                  className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                  value={draft.baseUrl}
                  onChange={(e) => setDraft((d) => ({ ...d, baseUrl: e.target.value }))}
                  placeholder="http://host.docker.internal:8080/mcp"
                  required
                  disabled={busy}
                />
                {isInsecureHttpUrl(draft.baseUrl) ? (
                  <span className="text-xs text-amber-200">
                    This URL uses HTTP. Prefer HTTPS when possible.
                  </span>
                ) : (
                  <span className="text-xs text-white/50">HTTPS is preferred; HTTP is allowed for trusted local networks.</span>
                )}
                <span className="text-xs text-white/50">
                  Docker Desktop Gateway (streaming) usually runs at <code>/mcp</code>. Start it with{" "}
                  <code>MCP_GATEWAY_AUTH_TOKEN=… docker mcp gateway run --transport streaming --port 8080</code>.{" "}
                  Health check: <code>http://localhost:8080/health</code>.
                </span>
                <span className="text-xs text-white/50">
                  If Crosstalk runs in Docker, use <code>http://host.docker.internal:8080/mcp</code>. If Crosstalk runs
                  on your host, use <code>http://localhost:8080/mcp</code>. (<code>host.docker.internal</code> won’t
                  resolve in your browser.)
                </span>
              </label>
            ) : (
              <>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="grid gap-1 text-sm">
                    <span className="text-white/80">Command</span>
                    <input
                      className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                      value={draft.command}
                      onChange={(e) => setDraft((d) => ({ ...d, command: e.target.value }))}
                      placeholder="docker"
                      required
                      disabled={busy}
                    />
                  </label>
                </div>
                <label className="grid gap-1 text-sm">
                  <span className="text-white/80">Args (one per line)</span>
                  <textarea
                    className="min-h-20 rounded-md border border-white/10 bg-black/20 px-3 py-2 text-sm outline-none focus:border-white/30"
                    value={draft.args}
                    onChange={(e) => setDraft((d) => ({ ...d, args: e.target.value }))}
                    placeholder={"mcp\ngateway\nrun\n--profile\n<profile-id>"}
                    disabled={busy}
                  />
                </label>
              </>
            )}

            <div className="grid gap-2 sm:grid-cols-2">
              <label className="grid gap-1 text-sm">
                <span className="text-white/80">Auth</span>
                <select
                  className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                  value={draft.authType}
                  onChange={(e) => setDraft((d) => ({ ...d, authType: e.target.value as any }))}
                  disabled={busy}
                >
                  <option value="NONE">None</option>
                  <option value="BEARER">Bearer token</option>
                  <option value="HEADER">Custom header</option>
                </select>
              </label>

              {draft.authType === "HEADER" ? (
                <label className="grid gap-1 text-sm">
                  <span className="text-white/80">Header name</span>
                  <input
                    className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                    value={draft.headerName}
                    onChange={(e) => setDraft((d) => ({ ...d, headerName: e.target.value }))}
                    placeholder="X-API-Key"
                    disabled={busy}
                  />
                </label>
              ) : null}
            </div>

            {draft.authType !== "NONE" ? (
              <label className="grid gap-1 text-sm">
                <span className="text-white/80">
                  {draft.authType === "BEARER" ? "Token" : "Header value"}
                </span>
                <input
                  className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                  type="password"
                  value={draft.authSecret}
                  onChange={(e) => setDraft((d) => ({ ...d, authSecret: e.target.value }))}
                  placeholder={draft.authType === "BEARER" ? "MCP_GATEWAY_AUTH_TOKEN" : "Stored encrypted"}
                  disabled={busy}
                />
              </label>
            ) : null}

            <label className="flex items-center gap-2 text-sm text-white/80">
              <input
                type="checkbox"
                className="h-4 w-4 accent-white"
                checked={draft.enabled}
                onChange={(e) => setDraft((d) => ({ ...d, enabled: e.target.checked }))}
                disabled={busy}
              />
              Enabled
            </label>

            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  resetDraft();
                  setShowCreate(false);
                }}
                disabled={busy}
              >
                Cancel
              </Button>
              <Button type="submit" variant="default" className="addNewButton" disabled={busy}>
                {busy ? "Testing & saving…" : "Save (tests connection)"}
              </Button>
            </div>
          </form>
        ) : null}

        <div className="mt-6 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold">Configured servers</h3>
          </div>

          {loading ? (
            <div className="text-sm text-white/60">Loading…</div>
          ) : serversSorted.length === 0 ? (
            <div className="text-sm text-white/60">No MCP servers yet.</div>
          ) : (
            <div className="grid gap-4">
              {serversSorted.map((s) => {
                const expanded = Boolean(expandedById[s.id]);
                const toolCount = Array.isArray(s.tools) ? s.tools.length : 0;
                const insecure = s.transport === "HTTP" ? isInsecureHttpUrl(s.baseUrl) : false;
                return (
                  <div key={s.id} className="rounded-xl border border-white/10 bg-white/5 p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="truncate text-base font-semibold">{s.name}</h4>
                          <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 text-xs text-white/70">
                            {s.transport === "HTTP" ? "HTTP(S)" : "STDIO"}
                          </span>
                          {!s.enabled ? (
                            <span className="rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-xs text-red-200">
                              Disabled
                            </span>
                          ) : null}
                          {insecure ? (
                            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs text-amber-200">
                              HTTP (insecure)
                            </span>
                          ) : null}
                          <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 text-xs text-white/70">
                            Tools: {toolCount}
                          </span>
                          {s.toolsUpdatedAt ? (
                            <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 text-xs text-white/70">
                              Updated: {new Date(s.toolsUpdatedAt).toLocaleString()}
                            </span>
                          ) : null}
                        </div>
                        {!expanded && s.transport === "HTTP" && s.baseUrl ? (
                          <div className="truncate text-xs text-white/50">{s.baseUrl}</div>
                        ) : null}
                        {expanded ? (
                          <p className="text-xs text-white/50">ID: {s.id}</p>
                        ) : null}
                      </div>

                      <button
                        type="button"
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-white/60 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
                        aria-label={expanded ? "Collapse details" : "Expand details"}
                        aria-expanded={expanded}
                        onClick={() => toggleExpanded(s.id)}
                      >
                        <span className="text-sm leading-none">{expanded ? "▾" : "▸"}</span>
                      </button>
                    </div>

                    {expanded ? (
                      <>
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <Button variant="secondary" size="sm" onClick={() => void connectServer(s.id)}>
                            Connect / Refresh tools
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={!toolCount}
                            onClick={() =>
                              setToolsModal({
                                serverId: s.id,
                                serverName: s.name,
                                instructions: s.instructions ?? null,
                                tools: s.tools ?? [],
                                toolsUpdatedAt: s.toolsUpdatedAt ?? null,
                              })
                            }
                          >
                            View tools
                          </Button>
                          <Button variant="danger" size="sm" onClick={() => void deleteServer(s.id)}>
                            Delete
                          </Button>
                        </div>

                        <div className="mt-4 grid gap-4 sm:grid-cols-2">
                          <label className="grid gap-1 text-sm">
                            <span className="text-white/80">Server label</span>
                            <input
                              className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                              defaultValue={s.name}
                              onBlur={(e) => void patchServer(s.id, { name: e.target.value })}
                            />
                          </label>

                          <label className="grid gap-1 text-sm">
                            <span className="text-white/80">Enabled</span>
                            <select
                              className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                              value={s.enabled ? "true" : "false"}
                              onChange={(e) => void patchServer(s.id, { enabled: e.target.value === "true" })}
                            >
                              <option value="true">Enabled</option>
                              <option value="false">Disabled</option>
                            </select>
                          </label>
                        </div>

                        {s.transport === "HTTP" ? (
                          <label className="mt-4 grid gap-1 text-sm">
                            <span className="text-white/80">Base URL</span>
                            <input
                              className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                              defaultValue={s.baseUrl ?? ""}
                              placeholder="https://mcp.example.com/mcp"
                              onBlur={(e) => void patchServer(s.id, { baseUrl: e.target.value || null })}
                            />
                            {isInsecureHttpUrl(s.baseUrl) ? (
                              <span className="text-xs text-amber-200">
                                This server uses HTTP. Prefer HTTPS when possible.
                              </span>
                            ) : null}
                          </label>
                        ) : null}

                        <div className="mt-4 rounded-lg border border-white/10 bg-black/20 p-3">
                          <div className="text-sm font-medium text-white/80">Auth</div>
                          <div className="mt-2 grid gap-2 sm:grid-cols-2">
                            <label className="grid gap-1 text-sm">
                              <span className="text-white/80">Type</span>
                              <select
                                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                                value={s.authType}
                                onChange={(e) =>
                                  void patchServer(s.id, {
                                    authType: e.target.value,
                                    ...(e.target.value === "NONE"
                                      ? { authSecret: null, headerName: null }
                                      : {}),
                                  })
                                }
                              >
                                <option value="NONE">None</option>
                                <option value="BEARER">Bearer token</option>
                                <option value="HEADER">Custom header</option>
                              </select>
                            </label>

                            {s.authType === "HEADER" ? (
                              <label className="grid gap-1 text-sm">
                                <span className="text-white/80">Header name</span>
                                <input
                                  className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                                  defaultValue={s.headerName ?? ""}
                                  placeholder="X-API-Key"
                                  onBlur={(e) => void patchServer(s.id, { headerName: e.target.value || null })}
                                />
                              </label>
                            ) : null}
                          </div>

                          {s.authType !== "NONE" ? (
                            <div className="mt-3 grid gap-2">
                              <label className="grid gap-1 text-sm">
                                <span className="text-white/80">
                                  {s.authType === "BEARER" ? "Token" : "Header value"}
                                </span>
                                <input
                                  className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                                  type="password"
                                  placeholder={s.hasAuthSecret ? "Enter new value to update" : "Enter value to save"}
                                  onBlur={(e) => {
                                    const next = e.target.value.trim();
                                    if (!next) return;
                                    void patchServer(s.id, { authSecret: next });
                                    e.target.value = "";
                                  }}
                                />
                              </label>
                              <div className="text-xs text-white/50">
                                Stored encrypted; not displayed after save.
                              </div>
                            </div>
                          ) : null}
                        </div>
                      </>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

