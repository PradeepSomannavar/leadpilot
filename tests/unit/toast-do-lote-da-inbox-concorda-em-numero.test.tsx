import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

import {
  useBulkConversations,
  type AcaoEmLote,
  type RelatorioDoLote,
} from "@/hooks/inbox/useBulkConversations";


let idiomaOfScreen: Idioma = "en";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({
  useT: () => (s: string) => translate(s, idiomaOfScreen),
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: { post: vi.fn() } }));

function report(feitos: number, refused: number, action: AcaoEmLote): { data: RelatorioDoLote } {
  const results = [
    ...Array.from({ length: feitos }, (_, i) => ({ id: `f-${i}`, feito: true })),
    ...Array.from({ length: refused }, (_, i) => ({
      id: `r-${i}`,
      feito: false,
      motivo: "Fora.",
    })),
  ];
  return {
    data: { acao: action, teto: 100, total: feitos + refused, feitos, recusados: refused, resultados: results },
  };
}


async function run(
  feitos: number,
  refused: number,
  action: AcaoEmLote = "close",
): Promise<string | undefined> {
  vi.mocked(apiClient.post).mockResolvedValueOnce(report(feitos, refused, action));
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useBulkConversations(), { wrapper });
  result.current.mutate({
    ids: ["x"],
    action: action,
    ...(action === "transfer" ? { to_user_id: "u" } : {}),
  });
  await waitFor(() =>
    expect(
      vi.mocked(toast.success).mock.calls.length + vi.mocked(toast.warning).mock.calls.length,
    ).toBeGreaterThan(0),
  );
  if (refused === 0) return vi.mocked(toast.success).mock.calls[0]?.[0] as string | undefined;
  return vi.mocked(toast.warning).mock.calls[0]?.[0] as string | undefined;
}

beforeEach(() => {
  vi.clearAllMocks();
  idiomaOfScreen = "en";
});

describe("Inbox batch in PT-BR — the key is the text itself", () => {
  it("close A: success in the singular, not counting conversations in the plural", async () => {
    expect(await run(1, 0, "close")).toBe("1 conversation closed.");
  });

  it("close 3: plural of both sides", async () => {
    expect(await run(3, 0, "close")).toBe("3 conversations closed.");
  });

  it("partial lot of 1: singular on BOTH sides — it was '1 closed, 1 refused'", async () => {
    expect(await run(1, 1, "close")).toBe("1 closed, 1 rejected.");
  });

  it("partial lot of 2 and 3: plural on both sides", async () => {
    expect(await run(2, 3, "close")).toBe("2 closed, 3 rejected.");
  });

  it("mark as read A: the verb of then is 'updated', in the singular", async () => {
    expect(await run(1, 0, "mark-read")).toBe("1 conversation updated.");
  });

  it("file 4: plural", async () => {
    expect(await run(4, 0, "archive")).toBe("4 conversations updated.");
  });

  it("partial batch of 1 in 'updated': '1 updated, 1 rejected'", async () => {
    expect(await run(1, 1, "pause-ai")).toBe("1 updated, 1 rejected.");
  });

  it("zero done takes the plural, as in Contacts", async () => {
    expect(await run(0, 1, "reactivate-bot")).toBe("0 updated, 1 rejected.");
  });
});

