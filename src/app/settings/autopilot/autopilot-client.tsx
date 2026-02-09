"use client";

import * as React from "react";

import { api } from "../_shared/api";
import type { AutopilotSettingsPublic } from "../_shared/types";

export function AutopilotClient() {
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [autopilotSettings, setAutopilotSettings] = React.useState<AutopilotSettingsPublic>({
    toolEnabled: true,
    notifySound: true,
    notifyModal: true,
    notifyDesktop: false,
  });
  const [autopilotSaving, setAutopilotSaving] = React.useState(false);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const settings = await api<{ autopilot: AutopilotSettingsPublic }>("/api/settings");
      setAutopilotSettings(settings.autopilot);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load settings");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div className="space-y-6">
      {error ? (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">
          {error}
        </div>
      ) : null}

      <section className="rounded-xl border border-white/10 bg-white/5 p-5">
        <h2 className="text-base font-semibold">Autopilot</h2>
        <p className="mt-1 text-sm text-white/70">
          Configure how autopilot runs and how you’re notified when the agents decide the
          conversation is done.
        </p>

        {loading ? <div className="mt-4 text-sm text-white/60">Loading…</div> : null}

        <div className="mt-4 grid gap-4">
          <label className="flex items-start gap-3 rounded-lg border border-white/10 bg-black/20 p-3">
            <input
              type="checkbox"
              className="mt-1 h-4 w-4 accent-white"
              checked={autopilotSettings.toolEnabled}
              disabled={loading || autopilotSaving}
              onChange={async (e) => {
                const next = e.target.checked;
                setAutopilotSaving(true);
                setError(null);
                setAutopilotSettings((s) => ({ ...s, toolEnabled: next }));
                try {
                  const res = await api<{ autopilot: AutopilotSettingsPublic }>("/api/settings", {
                    method: "PATCH",
                    body: JSON.stringify({ autopilot: { toolEnabled: next } }),
                  });
                  setAutopilotSettings(res.autopilot);
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Failed to save");
                } finally {
                  setAutopilotSaving(false);
                }
              }}
            />
            <div className="grid gap-0.5">
              <span className="text-sm font-medium text-white/80">
                Allow agents to stop autopilot when the conversation is done
              </span>
              <span className="text-xs text-white/60">
                When enabled, agents can call a stop tool to end autopilot and return control to
                you.
              </span>
            </div>
          </label>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="flex items-center gap-2 rounded-lg border border-white/10 bg-black/20 p-3 text-sm text-white/80">
              <input
                type="checkbox"
                className="h-4 w-4 accent-white"
                checked={autopilotSettings.notifySound}
                disabled={loading || autopilotSaving}
                onChange={async (e) => {
                  const next = e.target.checked;
                  setAutopilotSaving(true);
                  setError(null);
                  setAutopilotSettings((s) => ({ ...s, notifySound: next }));
                  try {
                    const res = await api<{ autopilot: AutopilotSettingsPublic }>("/api/settings", {
                      method: "PATCH",
                      body: JSON.stringify({ autopilot: { notifySound: next } }),
                    });
                    setAutopilotSettings(res.autopilot);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Failed to save");
                  } finally {
                    setAutopilotSaving(false);
                  }
                }}
              />
              Sound
            </label>

            <label className="flex items-center gap-2 rounded-lg border border-white/10 bg-black/20 p-3 text-sm text-white/80">
              <input
                type="checkbox"
                className="h-4 w-4 accent-white"
                checked={autopilotSettings.notifyModal}
                disabled={loading || autopilotSaving}
                onChange={async (e) => {
                  const next = e.target.checked;
                  setAutopilotSaving(true);
                  setError(null);
                  setAutopilotSettings((s) => ({ ...s, notifyModal: next }));
                  try {
                    const res = await api<{ autopilot: AutopilotSettingsPublic }>("/api/settings", {
                      method: "PATCH",
                      body: JSON.stringify({ autopilot: { notifyModal: next } }),
                    });
                    setAutopilotSettings(res.autopilot);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Failed to save");
                  } finally {
                    setAutopilotSaving(false);
                  }
                }}
              />
              In-app popup
            </label>

            <label className="flex items-center gap-2 rounded-lg border border-white/10 bg-black/20 p-3 text-sm text-white/80">
              <input
                type="checkbox"
                className="h-4 w-4 accent-white"
                checked={autopilotSettings.notifyDesktop}
                disabled={loading || autopilotSaving}
                onChange={async (e) => {
                  const wants = e.target.checked;
                  setAutopilotSaving(true);
                  setError(null);

                  let next = wants;
                  if (wants) {
                    if (typeof window === "undefined" || !("Notification" in window)) {
                      next = false;
                      setError("Desktop notifications are not supported in this browser.");
                    } else if (Notification.permission !== "granted") {
                      const perm = await Notification.requestPermission();
                      if (perm !== "granted") {
                        next = false;
                        setError("Desktop notification permission was not granted.");
                      }
                    }
                  }

                  setAutopilotSettings((s) => ({ ...s, notifyDesktop: next }));
                  try {
                    const res = await api<{ autopilot: AutopilotSettingsPublic }>("/api/settings", {
                      method: "PATCH",
                      body: JSON.stringify({ autopilot: { notifyDesktop: next } }),
                    });
                    setAutopilotSettings(res.autopilot);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Failed to save");
                  } finally {
                    setAutopilotSaving(false);
                  }
                }}
              />
              Desktop notification
            </label>
          </div>

          <p className="text-xs text-white/50">
            Tip: Desktop notifications require browser permission and only work while Crosstalk is
            open.
          </p>
        </div>
      </section>
    </div>
  );
}

