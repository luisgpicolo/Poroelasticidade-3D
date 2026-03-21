"use client";

import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
} from "recharts";
import { apiClient } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import type { SurrogateModel, SensitivityResult } from "@/types/analytics";

export default function AnalyticsPage() {
  const [selectedModel, setSelectedModel] = useState<string | null>(null);

  const { data: models, isLoading: modelsLoading } = useQuery<SurrogateModel[]>({
    queryKey: ["surrogate-models"],
    queryFn: () => apiClient.getSurrogateModels(),
  });

  const { data: sensitivity } = useQuery<SensitivityResult>({
    queryKey: ["sensitivity", selectedModel],
    queryFn: () => apiClient.getSensitivityAnalysis(selectedModel!),
    enabled: !!selectedModel,
  });

  const trainMutation = useMutation({
    mutationFn: (config: { model_type: string; training_data_source: string }) =>
      apiClient.trainSurrogateModel(config),
  });

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Analytics</h1>
        <p className="mt-1 text-sm text-gray-500">
          Surrogate model training and sensitivity analysis
        </p>
      </div>

      {/* Surrogate Model Training */}
      <section className="card space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Surrogate Models</h2>
          <Button
            onClick={() =>
              trainMutation.mutate({
                model_type: "gaussian_process",
                training_data_source: "completed_simulations",
              })
            }
            disabled={trainMutation.isPending}
          >
            {trainMutation.isPending ? "Training..." : "Train New Model"}
          </Button>
        </div>

        {modelsLoading && (
          <div className="space-y-2">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="h-12 animate-pulse rounded bg-gray-100" />
            ))}
          </div>
        )}

        {models && models.length === 0 && (
          <p className="py-6 text-center text-sm text-gray-400">
            No surrogate models trained yet.
          </p>
        )}

        {models && models.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-gray-200">
            <table className="w-full text-left text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500">
                <tr>
                  <th className="px-4 py-3">Model</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">R² Score</th>
                  <th className="px-4 py-3">Trained At</th>
                  <th className="px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {models.map((model) => (
                  <tr key={model.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3 font-medium">{model.name}</td>
                    <td className="px-4 py-3">{model.model_type}</td>
                    <td className="px-4 py-3">{model.r2_score?.toFixed(4) ?? "--"}</td>
                    <td className="px-4 py-3 text-gray-500">
                      {new Date(model.created_at).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        onClick={() => setSelectedModel(model.id)}
                        className="text-blue-600 hover:underline"
                      >
                        Sensitivity
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Training History Chart */}
      {models && models.length > 0 && (
        <section className="card">
          <h2 className="mb-4 text-lg font-semibold">Model Performance History</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={models}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis
                  dataKey="created_at"
                  tickFormatter={(v) => new Date(v).toLocaleDateString()}
                />
                <YAxis domain={[0, 1]} />
                <Tooltip
                  labelFormatter={(v) => new Date(v as string).toLocaleString()}
                />
                <Line
                  type="monotone"
                  dataKey="r2_score"
                  stroke="#3b82f6"
                  strokeWidth={2}
                  dot={{ r: 4 }}
                  name="R² Score"
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {/* Sensitivity Analysis */}
      {sensitivity && (
        <section className="card">
          <h2 className="mb-4 text-lg font-semibold">Sensitivity Analysis</h2>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={sensitivity.parameters} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis type="number" domain={[0, 1]} />
                <YAxis type="category" dataKey="name" width={150} />
                <Tooltip />
                <Bar
                  dataKey="sensitivity_index"
                  fill="#3b82f6"
                  radius={[0, 4, 4, 0]}
                  name="Sensitivity Index"
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}
    </div>
  );
}
