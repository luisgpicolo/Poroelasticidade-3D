import { describe, it, expect, vi, beforeEach } from "vitest";

// Use vi.hoisted so these are available when vi.mock factory runs (hoisted to top)
const { useQuerySpy, useMutationSpy, useQueryClientSpy } = vi.hoisted(() => ({
  useQuerySpy: vi.fn().mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
  useMutationSpy: vi.fn().mockReturnValue({
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
    isPending: false,
    isError: false,
    error: null,
  }),
  useQueryClientSpy: vi.fn().mockReturnValue({
    invalidateQueries: vi.fn(),
    setQueryData: vi.fn(),
  }),
}));

// Mock the api-client module
vi.mock("@/lib/api-client", () => ({
  apiClient: {
    getSimulations: vi.fn(),
    getSimulation: vi.fn(),
    createSimulation: vi.fn(),
    runSimulation: vi.fn(),
    deleteSimulation: vi.fn(),
  },
  lsSaveSimulations: vi.fn(),
}));

// Mock @tanstack/react-query using the spies
vi.mock("@tanstack/react-query", async () => {
  const actual = await vi.importActual("@tanstack/react-query");
  return {
    ...actual,
    useQuery: useQuerySpy,
    useMutation: useMutationSpy,
    useQueryClient: useQueryClientSpy,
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
    useQuerySpy.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    useMutationSpy.mockReturnValue({
      mutate: vi.fn(),
      mutateAsync: vi.fn(),
      isPending: false,
      isError: false,
      error: null,
    });
  });

  it("calls useQuery with correct key", () => {
    useSimulations();
    expect(useQuerySpy).toHaveBeenCalledWith(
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
    useQuerySpy.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it("calls useQuery with simulation ID", () => {
    useSimulation("sim-123");
    expect(useQuerySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ["simulations", "sim-123"],
        enabled: true,
      })
    );
  });

  it("is disabled when id is undefined", () => {
    useSimulation(undefined);
    expect(useQuerySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        enabled: false,
      })
    );
  });

  it("returns data when available", () => {
    const mockSim = { id: "sim-123", name: "Test", status: "completed" };
    useQuerySpy.mockReturnValueOnce({
      data: mockSim,
      isLoading: false,
      isError: false,
    });

    const result = useSimulation("sim-123");
    expect(result.data).toEqual(mockSim);
  });
});

describe("useCreateSimulation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useMutationSpy.mockReturnValue({
      mutate: vi.fn(),
      mutateAsync: vi.fn(),
      isPending: false,
      isError: false,
      error: null,
    });
  });

  it("calls useMutation", () => {
    useCreateSimulation();
    expect(useMutationSpy).toHaveBeenCalled();
  });

  it("returns mutation functions", () => {
    const result = useCreateSimulation();
    expect(result).toHaveProperty("mutate");
    expect(result).toHaveProperty("mutateAsync");
  });
});

describe("useRunSimulation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useMutationSpy.mockReturnValue({
      mutate: vi.fn(),
      mutateAsync: vi.fn(),
      isPending: false,
      isError: false,
      error: null,
    });
  });

  it("calls useMutation", () => {
    useRunSimulation();
    expect(useMutationSpy).toHaveBeenCalled();
  });
});

describe("useDeleteSimulation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useMutationSpy.mockReturnValue({
      mutate: vi.fn(),
      mutateAsync: vi.fn(),
      isPending: false,
      isError: false,
      error: null,
    });
  });

  it("calls useMutation", () => {
    useDeleteSimulation();
    expect(useMutationSpy).toHaveBeenCalled();
  });
});
