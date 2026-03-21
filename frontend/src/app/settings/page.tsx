"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

interface SettingsForm {
  apiUrl: string;
  wsUrl: string;
  defaultSolver: string;
  maxParallelJobs: number;
  autoRefreshInterval: number;
  theme: "system" | "light" | "dark";
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<SettingsForm>({
    apiUrl: process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000",
    wsUrl: process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:8000",
    defaultSolver: "direct",
    maxParallelJobs: 4,
    autoRefreshInterval: 5,
    theme: "system",
  });

  const [saved, setSaved] = useState(false);

  const handleSave = () => {
    // In a real application, persist settings to the backend or localStorage
    localStorage.setItem("poro3d-settings", JSON.stringify(settings));
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const update = <K extends keyof SettingsForm>(
    key: K,
    value: SettingsForm[K]
  ) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-gray-500">
          Configure application preferences
        </p>
      </div>

      {/* Connection Settings */}
      <section className="card space-y-4">
        <h2 className="text-lg font-semibold">Connection</h2>
        <div>
          <label className="mb-1 block text-sm font-medium">API URL</label>
          <input
            type="url"
            value={settings.apiUrl}
            onChange={(e) => update("apiUrl", e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">WebSocket URL</label>
          <input
            type="url"
            value={settings.wsUrl}
            onChange={(e) => update("wsUrl", e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          />
        </div>
      </section>

      {/* Simulation Defaults */}
      <section className="card space-y-4">
        <h2 className="text-lg font-semibold">Simulation Defaults</h2>
        <div>
          <label className="mb-1 block text-sm font-medium">Default Solver</label>
          <select
            value={settings.defaultSolver}
            onChange={(e) => update("defaultSolver", e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          >
            <option value="direct">Direct (LU)</option>
            <option value="iterative">Iterative (CG)</option>
            <option value="multigrid">Multigrid</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">
            Max Parallel Jobs
          </label>
          <input
            type="number"
            min={1}
            max={32}
            value={settings.maxParallelJobs}
            onChange={(e) => update("maxParallelJobs", parseInt(e.target.value, 10))}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          />
        </div>
      </section>

      {/* UI Preferences */}
      <section className="card space-y-4">
        <h2 className="text-lg font-semibold">Preferences</h2>
        <div>
          <label className="mb-1 block text-sm font-medium">Theme</label>
          <select
            value={settings.theme}
            onChange={(e) => update("theme", e.target.value as SettingsForm["theme"])}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          >
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">
            Auto-refresh Interval (seconds)
          </label>
          <input
            type="number"
            min={1}
            max={60}
            value={settings.autoRefreshInterval}
            onChange={(e) =>
              update("autoRefreshInterval", parseInt(e.target.value, 10))
            }
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          />
        </div>
      </section>

      {/* Actions */}
      <div className="flex items-center justify-end gap-3">
        {saved && (
          <span className="text-sm text-green-600">Settings saved.</span>
        )}
        <Button onClick={handleSave}>Save Settings</Button>
      </div>
    </div>
  );
}
