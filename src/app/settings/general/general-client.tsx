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

  const autosizeAboutMe = React.useCallback(() => {
    const el = aboutMeRef.current;
    if (!el) return;
    // Auto-grow to fit content while still allowing manual resize.
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const settings = await api<{ userName: string; aboutMe: string }>("/api/settings");
      setUserName(settings.userName);
      setUserNameSaved(settings.userName);
      setAboutMe(settings.aboutMe ?? "");
      setAboutMeSaved(settings.aboutMe ?? "");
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

  React.useEffect(() => {
    autosizeAboutMe();
  }, [aboutMe, autosizeAboutMe]);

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
      </section>
    </div>
  );
}

