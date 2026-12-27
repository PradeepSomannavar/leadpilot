import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const postMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: { post: (...a: unknown[]) => postMock(...a) },
}));

const success = vi.fn();
const notice = vi.fn();
const error = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    success: (...a: unknown[]) => success(...a),
    warning: (...a: unknown[]) => notice(...a),
    error: (...a: unknown[]) => error(...a),
  },
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { usePublishFollowupFlow } from "./useFollowupFlow";

const FLOW = "66666666-6666-4666-8666-666666666666";

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

const THREE_NOTICES = [
  {
    code: "silencio_sem_teto",
    message:
      "Without a “maximum silence”, the flow reaches EVERY contact silent for longer than the minimum — including those who disappeared months ago — and starts for all of them on the first sweep, one minute after publishing.",
  },
  {
    code: "silencio_sem_limite_de_repeticoes",
    message:
      "Without a repetition limit, the pause only SPACES OUT the restarts: someone who never replies keeps receiving the flow after each pause, indefinitely.",
  },
  {
    code: "silencio_alcanca_nao_atendido",
    message:
      "Silence is counted from the CUSTOMER's last message, and a team message doesn't reset that count: someone who wrote and wasn't helped also enters the flow. Turn on “Only start if the team has already replied to the customer's last message” if the flow is for people who went quiet, not for people who are waiting.",
  },
];

async function publish(response: unknown) {
  postMock.mockResolvedValue({ data: response });
  const { result } = renderHook(() => usePublishFollowupFlow(FLOW), { wrapper: wrapper });
  result.current.mutate();
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
}

beforeEach(() => vi.clearAllMocks());

describe("publication notices", () => {
  it("a raw silence flow shows all THREE notices individually", async () => {
    await publish({ id: FLOW, status: "active", avisos: THREE_NOTICES });

    expect(notice).toHaveBeenCalledTimes(3);
    const shown = notice.mock.calls.map((c) => c[0] as string);
    expect(shown[0]).toContain("Without a “maximum silence”, the flow reaches EVERY contact silent for longer than the minimum — including those who disappeared months ago — and starts for all of them on the first sweep, one minute after publishing.");
    expect(shown[1]).toContain("Without a repetition limit, the pause only SPACES OUT the restarts:");
    expect(shown[2]).toContain("a team message doesn't reset that count");
  });

  it("the publication success message remains visible — notices do not replace success", async () => {
    await publish({ id: FLOW, avisos: THREE_NOTICES });

    expect(success).toHaveBeenCalledWith("Flow published.");
    expect(error).not.toHaveBeenCalled();
  });

  it("each notice remains visible for 12 s — the long sentence says what to do", async () => {
    await publish({ id: FLOW, avisos: THREE_NOTICES });

    for (const call of notice.mock.calls) {
      expect(call[1]).toEqual({ duration: 12_000 });
    }
  });

  it("a flow with all three knobs filled publishes without notices", async () => {
    await publish({ id: FLOW, avisos: [] });

    expect(notice).not.toHaveBeenCalled();
    expect(success).toHaveBeenCalledWith("Flow published.");
  });

  it("only ONE pending notice: only that one is shown", async () => {
    await publish({ id: FLOW, avisos: [THREE_NOTICES[1]] });

    expect(notice).toHaveBeenCalledTimes(1);
    expect(notice.mock.calls[0]![0]).toContain("Without a repetition limit, the pause only SPACES OUT the restarts:");
  });

  it("a response WITHOUT avisos (older server) neither breaks nor invents notices", async () => {
    await publish({ id: FLOW, status: "active" });

    expect(notice).not.toHaveBeenCalled();
    expect(success).toHaveBeenCalledWith("Flow published.");
    expect(error).not.toHaveBeenCalled();
  });

  it("a non-silence trigger receives an empty list from the server and stays quiet", async () => {
    await publish({ id: FLOW, avisos: [] });

    expect(notice).not.toHaveBeenCalled();
  });
});
