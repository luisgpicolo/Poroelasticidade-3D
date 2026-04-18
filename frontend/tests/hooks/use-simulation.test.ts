import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import React from "react";

// Mock the api-client module
vi.mock("@/lib/api-client", () => ({
  apiClient: {
    getSimulations: vi.fn(),
    getSimulation: vi.fn(),
    createSimulation: vi.fn(),
    runSimulation: vi.fn(),
    deleteSimulation: vi.fn(),
  },
}));

// Mock @tanstack/react-query
vi.mock("@tanstack/react-query", () => {
  const actual = vi.importActual("@tanstack/react-query");
  return {
    ...actual,
    useQuery: vi.fn().mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    }),
    useMutation: vi.fn().mockReturnValue({
      mutate: vi.fn(),
      mutateAsync: vi.fn(),
      isPending: false,
      isError: false,
      error: null,
    }),
    useQueryClient: vi.fn().mockReturnValue({
      invalidateQueries: vi.fn(),
    }),
  };
});

import {
  useSimulations,
  useSimulation,
  useCreateSimulation,
  useRunSimulation,
  useDeleteSimulation,
} from "@/hooks/use-simulation";

describe("useSimulations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calls useQuery with correct key", () => {
    const { useQuery } = require("@tanstack/react-query");
    useSimulations();
    expect(useQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ["simulations"],
      })
    );
  });

  it("returns query result shape", () => {
    const result = useSimulations();
    expect(result).toHaveProperty("data");
    expect(result).toHaveProperty("isLoading");
    expect(result).toHaveProperty("isError");
  });
});

describe("useSimulation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calls useQuery with simulation ID", () => {
    const { useQuery } = require("@tanstack/react-query");
    useSimulation("sim-123");
    expect(useQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ["simulations", "sim-123"],
        enabled: true,
      })
    );
  });

  it("is disabled when id is undefined", () => {
    const { useQuery } = require("@tanstack/react-query");
    useSimulation(undefined);
    expect(useQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        enabled: false,
      })
    );
  });

  it("returns data when available", () => {
    const { useQuery } = require("@tanstack/react-query");
    const mockSim = { id: "sim-123", name: "Test", status: "completed" };
    (useQuery as ReturnType<typeof vi.fn>).mockReturnValueOnce({
      data: mockSim,
      isLoading: false,
      isError: false,
    });

    const result = useSimulation("sim-123");
    expect(result.data).toEqual(mockSim);
  });
});

describe("useCreateSimulation", () => {
  it("calls useMutation", () => {
    const { useMutation } = require("@tanstack/react-query");
    useCreateSimulation();
    expect(useMutation).toHaveBeenCalled();
  });

  it("returns mutation functions", () => {
    const result = useCreateSimulation();
    expect(result).toHaveProperty("mutate");
    expect(result).toHaveProperty("mutateAsync");
  });
});

describe("useRunSimulation", () => {
  it("calls useMutation", () => {
    const { useMutation } = require("@tanstack/react-query");
    useRunSimulation();
    expect(useMutation).toHaveBeenCalled();
  });
});

describe("useDeleteSimulation", () => {
  it("calls useMutation", () => {
    const { useMutation } = require("@tanstack/react-query");
    useDeleteSimulation();
    expect(useMutation).toHaveBeenCalled();
  });
});
