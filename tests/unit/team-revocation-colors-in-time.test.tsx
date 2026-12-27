import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor, act } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TeamMember } from "@/hooks/team/useTeamMembers";

const post = vi.fn();
const toastSuccess = vi.fn();
const errorShown = vi.fn();

vi.mock("@/lib/api/client", () => ({ apiClient: { post: (...a: unknown[]) => post(...a) } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({
  showApiError: (...a: unknown[]) => errorShown(...a),
}));
vi.mock("sonner", () => ({ toast: { success: (...a: unknown[]) => toastSuccess(...a) } }));


vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

import { useReactivateMember } from "@/hooks/team/useReactivateMember";
import { useRevokeMember } from "@/hooks/team/useRevokeMember";

const MEMBERS_KEY = ["team", "members"] as const;
const ANA = "11111111-1111-4111-8111-111111111111";
const BRUNO = "22222222-2222-4222-8222-222222222222";

function member(userId: string, revokedAt: string | null): TeamMember {
  return {
    user_id: userId,
    role: "agent",
    invited_at: null,
    accepted_at: "2026-09-01T12:00:00.000Z",
    revoked_at: revokedAt,
    created_at: "2026-09-01T12:00:00.000Z",
    email: `${userId.slice(0, 4)}@exemplo.com.br`,
    full_name: null,
    last_sign_in_at: null,
  };
}

let qc: QueryClient;


function pending() {
  let resolve!: (v: unknown) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise((response, rej) => {
    resolve = response;
    reject = rej;
  });
  post.mockImplementation(() => promise);


  promise.catch(() => undefined);
  return { resolver: resolve, rejeitar: reject };
}

const row = (userId: string) =>
  qc.getQueryData<{ data: TeamMember[] }>(MEMBERS_KEY)?.data.find((m) => m.user_id === userId);

function envolve({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client: qc }, children);
}

beforeEach(() => {
  vi.clearAllMocks();
  qc = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });

  qc.setQueryData(MEMBERS_KEY, {
    data: [member(ANA, null), member(BRUNO, "2026-09-05T09:00:00.000Z")],
  });
});

describe("INSTRUMENT CONTROL", () => {
  it("the seeded cache starts from the state that the cases assume", () => {


    expect(row(ANA)?.revoked_at).toBeNull();
    expect(row(BRUNO)?.revoked_at).toBe("2026-09-05T09:00:00.000Z");
  });
});

describe("useRevokeMember", () => {
  it("colors the line BEFORE the server responds", async () => {
    const { resolver: resolve } = pending();
    const { result } = renderHook(() => useRevokeMember(), { wrapper: envolve });

    act(() => result.current.mutate(ANA));

    await waitFor(() =>
      expect(
        row(ANA)?.revoked_at,
        "a linha só mudou depois da resposta — quem clicou ficou sem retorno, " +
          "que é o defeito inteiro desta correção",
      ).not.toBeNull(),
    );

    expect(row(BRUNO)?.revoked_at).toBe("2026-09-05T09:00:00.000Z");

    await act(async () => {
      resolve({ data: { user_id: ANA } });
    });
  });

  it("Undo when the server refuses — otherwise the screen lies", async () => {
    const { rejeitar: reject } = pending();
    const { result } = renderHook(() => useRevokeMember(), { wrapper: envolve });

    act(() => result.current.mutate(ANA));
    await waitFor(() => expect(row(ANA)?.revoked_at).not.toBeNull());

    await act(async () => {
      reject(new Error("403"));
    });

    await waitFor(() =>
      expect(
        row(ANA)?.revoked_at,
        "o servidor recusou e a tela continuou dizendo que o acesso foi revogado",
      ).toBeNull(),
    );
    expect(errorShown).toHaveBeenCalledTimes(1);
  });
});

describe("useReactivateMember", () => {
  it("colors the line BEFORE the server responds", async () => {
    const { resolver: resolve } = pending();
    const { result } = renderHook(() => useReactivateMember(), { wrapper: envolve });

    act(() => result.current.mutate(BRUNO));

    await waitFor(() => expect(row(BRUNO)?.revoked_at).toBeNull());
    expect(row(ANA)?.revoked_at).toBeNull();

    await act(async () => {
      resolve({ data: { user_id: BRUNO } });
    });
  });

  it("NOTIFY that it worked — revoke it would warn, return it would not", async () => {


    const { resolver: resolve } = pending();
    const { result } = renderHook(() => useReactivateMember(), { wrapper: envolve });

    act(() => result.current.mutate(BRUNO));
    await act(async () => {
      resolve({ data: { user_id: BRUNO } });
    });

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1));
    expect(toastSuccess).toHaveBeenCalledWith("Access restored.");
  });

  it("server refusal undoes and does not celebrate", async () => {
    const { rejeitar: reject } = pending();
    const { result } = renderHook(() => useReactivateMember(), { wrapper: envolve });

    act(() => result.current.mutate(BRUNO));
    await waitFor(() => expect(row(BRUNO)?.revoked_at).toBeNull());

    await act(async () => {
      reject(new Error("403"));
    });

    await waitFor(() => expect(row(BRUNO)?.revoked_at).toBe("2026-09-05T09:00:00.000Z"));
    expect(
      toastSuccess,
      "avisou que o acesso foi devolvido depois de o servidor recusar",
    ).not.toHaveBeenCalled();
    expect(errorShown).toHaveBeenCalledTimes(1);
  });
});
