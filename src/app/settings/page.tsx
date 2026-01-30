import { SettingsClient } from "./settings-client";

export default function SettingsPage() {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="text-sm text-white/70">
          Configure endpoints (connections) and agents (characters), fetch models, and test connectivity.
        </p>
      </div>

      <SettingsClient />
    </div>
  );
}


