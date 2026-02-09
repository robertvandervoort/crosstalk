"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";

import { api } from "../_shared/api";

export function GeneralClient() {
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [userName, setUserName] = React.useState<string>("");
  const [userNameSaved, setUserNameSaved] = React.useState<string>("");
  const [userNameSaving, setUserNameSaving] = React.useState(false);

  const [aboutMe, setAboutMe] = React.useState<string>("");
  const [aboutMeSaved, setAboutMeSaved] = React.useState<string>("");
  const [aboutMeSaving, setAboutMeSaving] = React.useState(false);
  const aboutMeRef = React.useRef<HTMLTextAreaElement | null>(null);

  const [responseGuidelines, setResponseGuidelines] = React.useState<string>("");
  const [responseGuidelinesSaved, setResponseGuidelinesSaved] = React.useState<string>("");
  const [responseGuidelinesSaving, setResponseGuidelinesSaving] = React.useState(false);
  const responseGuidelinesRef = React.useRef<HTMLTextAreaElement | null>(null);

  const [summaryDisplayMode, setSummaryDisplayMode] = React.useState<
    "modal_only" | "inline_collapsed" | "inline_expanded"
  >("modal_only");
  const [summaryDisplayModeSaved, setSummaryDisplayModeSaved] = React.useState<
    "modal_only" | "inline_collapsed" | "inline_expanded"
  >("modal_only");
  const [summaryDisplayModeSaving, setSummaryDisplayModeSaving] = React.useState(false);

  const autosizeAboutMe = React.useCallback(() => {
    const el = aboutMeRef.current;
    if (!el) return;
    // Auto-grow to fit content while still allowing manual resize.
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  const autosizeResponseGuidelines = React.useCallback(() => {
    const el = responseGuidelinesRef.current;
    if (!el) return;
    // Auto-grow to fit content while still allowing manual resize.
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const settings = await api<{
        userName: string;
        aboutMe: string;
        responseGuidelines: string;
        summaryDisplayMode: "modal_only" | "inline_collapsed" | "inline_expanded";
      }>("/api/settings");
      setUserName(settings.userName);
      setUserNameSaved(settings.userName);
      setAboutMe(settings.aboutMe ?? "");
      setAboutMeSaved(settings.aboutMe ?? "");
      setResponseGuidelines(settings.responseGuidelines ?? "");
      setResponseGuidelinesSaved(settings.responseGuidelines ?? "");
      setSummaryDisplayMode(settings.summaryDisplayMode ?? "modal_only");
      setSummaryDisplayModeSaved(settings.summaryDisplayMode ?? "modal_only");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load settings");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const userNameDirty = userName.trim() !== userNameSaved.trim();
  const aboutMeDirty = aboutMe !== aboutMeSaved;
  const responseGuidelinesDirty = responseGuidelines !== responseGuidelinesSaved;
  const summaryDisplayModeDirty = summaryDisplayMode !== summaryDisplayModeSaved;

  React.useEffect(() => {
    autosizeAboutMe();
  }, [aboutMe, autosizeAboutMe]);

  React.useEffect(() => {
    autosizeResponseGuidelines();
  }, [responseGuidelines, autosizeResponseGuidelines]);

  return (
    <div className="space-y-6">
      {error ? (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">
          {error}
        </div>
      ) : null}

      <section className="rounded-xl border border-white/10 bg-white/5 p-5">
        <h2 className="text-base font-semibold">Your name</h2>
        <p className="mt-1 text-sm text-white/70">
          This name is shown in the chat and used in prompt attribution.
        </p>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="grid flex-1 gap-1 text-sm">
            <span className="text-white/80">Display name</span>
            <input
              className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
              value={userName}
              onChange={(e) => setUserName(e.target.value)}
              placeholder={loading ? "Loading…" : "e.g. Ryan"}
              disabled={loading}
            />
          </label>
          <Button
            variant="secondary"
            disabled={loading || userNameSaving || !userNameDirty}
            onClick={async () => {
              setUserNameSaving(true);
              setError(null);
              try {
                const res = await api<{ userName: string }>("/api/settings", {
                  method: "PATCH",
                  body: JSON.stringify({ userName }),
                });
                setUserName(res.userName);
                setUserNameSaved(res.userName);
              } catch (e) {
                setError(e instanceof Error ? e.message : "Failed to save name");
              } finally {
                setUserNameSaving(false);
              }
            }}
          >
            {userNameSaving ? "Saving…" : "Save"}
          </Button>
        </div>
        <div className="mt-6 border-t border-white/10 pt-6">
          <h3 className="text-base font-semibold">About me</h3>
          <p className="mt-1 text-sm text-white/70">
            Share your preferences, background, goals, and communication style. This is injected
            into the LLM system prompt (similar to Scenarios) so agents can tailor responses to
            you.
          </p>

          <div className="mt-4 grid gap-3">
            <label className="grid gap-1 text-sm">
              <span className="text-white/80">About me</span>
              <textarea
                ref={aboutMeRef}
                className="min-h-28 resize-y rounded-md border border-white/10 bg-black/20 px-3 py-2 text-sm outline-none focus:border-white/30"
                value={aboutMe}
                onChange={(e) => setAboutMe(e.target.value)}
                placeholder={
                  loading
                    ? "Loading…"
                    : "Examples: writing style preferences, domain knowledge level, what you care about, constraints, tone, etc."
                }
                disabled={loading}
              />
            </label>

            <div className="flex items-center justify-end gap-2">
              <Button
                variant="secondary"
                disabled={loading || aboutMeSaving || !aboutMeDirty}
                onClick={async () => {
                  setAboutMeSaving(true);
                  setError(null);
                  try {
                    const res = await api<{ aboutMe: string }>("/api/settings", {
                      method: "PATCH",
                      body: JSON.stringify({ aboutMe }),
                    });
                    setAboutMe(res.aboutMe ?? "");
                    setAboutMeSaved(res.aboutMe ?? "");
                  } catch (e) {
                    setError(e instanceof Error ? e.message : "Failed to save About me");
                  } finally {
                    setAboutMeSaving(false);
                  }
                }}
              >
                {aboutMeSaving ? "Saving…" : "Save"}
              </Button>
            </div>
          </div>
        </div>
        <div className="mt-6 border-t border-white/10 pt-6">
          <h3 className="text-base font-semibold">Response guidelines</h3>
          <p className="mt-1 text-sm text-white/70">
            Optional. This is injected into the LLM system prompt to guide response format and
            style (for example: natural dialogue, avoid tables/lists unless asked).
          </p>

          <div className="mt-4 grid gap-3">
            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Response guidelines</span>
              <textarea
                ref={responseGuidelinesRef}
                className="min-h-28 resize-y rounded-md border border-white/10 bg-black/20 px-3 py-2 text-sm outline-none focus:border-white/30"
                value={responseGuidelines}
                onChange={(e) => setResponseGuidelines(e.target.value)}
                placeholder={
                  loading
                    ? "Loading…"
                    : "Example: Keep responses conversational and concise. Avoid tables and bullet lists unless explicitly requested. Ask short follow-up questions when needed."
                }
                disabled={loading}
              />
            </label>

            <div className="flex items-center justify-end gap-2">
              <Button
                variant="secondary"
                disabled={loading || responseGuidelinesSaving || !responseGuidelinesDirty}
                onClick={async () => {
                  setResponseGuidelinesSaving(true);
                  setError(null);
                  try {
                    const res = await api<{ responseGuidelines: string }>("/api/settings", {
                      method: "PATCH",
                      body: JSON.stringify({ responseGuidelines }),
                    });
                    setResponseGuidelines(res.responseGuidelines ?? "");
                    setResponseGuidelinesSaved(res.responseGuidelines ?? "");
                  } catch (e) {
                    setError(
                      e instanceof Error ? e.message : "Failed to save Response guidelines",
                    );
                  } finally {
                    setResponseGuidelinesSaving(false);
                  }
                }}
              >
                {responseGuidelinesSaving ? "Saving…" : "Save"}
              </Button>
            </div>
          </div>
        </div>

        <div className="mt-6 border-t border-white/10 pt-6">
          <h3 className="text-base font-semibold">Conversation summaries</h3>
          <p className="mt-1 text-sm text-white/70">
            Control whether stored conversation summaries show up inline in the chat transcript.
          </p>

          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className="grid flex-1 gap-1 text-sm">
              <span className="text-white/80">Display mode</span>
              <select
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                value={summaryDisplayMode}
                onChange={(e) =>
                  setSummaryDisplayMode(
                    e.target.value as "modal_only" | "inline_collapsed" | "inline_expanded",
                  )
                }
                disabled={loading || summaryDisplayModeSaving}
              >
                <option value="modal_only">Modal only</option>
                <option value="inline_collapsed">Inline (collapsed)</option>
                <option value="inline_expanded">Inline (expanded)</option>
              </select>
            </label>

            <Button
              variant="secondary"
              disabled={loading || summaryDisplayModeSaving || !summaryDisplayModeDirty}
              onClick={async () => {
                setSummaryDisplayModeSaving(true);
                setError(null);
                try {
                  const res = await api<{ summaryDisplayMode: string }>("/api/settings", {
                    method: "PATCH",
                    body: JSON.stringify({ summaryDisplayMode }),
                  });
                  const mode =
                    res.summaryDisplayMode === "inline_collapsed" ||
                    res.summaryDisplayMode === "inline_expanded" ||
                    res.summaryDisplayMode === "modal_only"
                      ? (res.summaryDisplayMode as any)
                      : "modal_only";
                  setSummaryDisplayMode(mode);
                  setSummaryDisplayModeSaved(mode);
                } catch (e) {
                  setError(e instanceof Error ? e.message : "Failed to save summary display mode");
                } finally {
                  setSummaryDisplayModeSaving(false);
                }
              }}
            >
              {summaryDisplayModeSaving ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}

