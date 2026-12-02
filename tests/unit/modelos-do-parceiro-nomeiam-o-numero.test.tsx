import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const queries = vi.hoisted(() => ({ chaves: [] as Array<{ chave: unknown[]; enabled: boolean }> }));

vi.mock("@tanstack/react-query", () => ({
  useQuery: (o: { queryKey: unknown[]; enabled?: boolean }) => {
    queries.chaves.push({ chave: o.queryKey, enabled: o.enabled !== false });
    if (o.queryKey[0] === "canal-parceiro-cabecalho") {
      return o.enabled === false
        ? { data: undefined, isLoading: false }
        : { data: { phone_number: "+5511955554444", account_id: "conta-1" }, isLoading: false };
    }
    return { data: { data: { templates: [] } }, isLoading: false };
  },
  useMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));

import { TemplatesParceiroClient } from "@/components/connections/TemplatesParceiroClient";

describe("partner models: what number are they", () => {
  it("⭐ the partner tab shows the connection number next to the phrase", () => {
    queries.chaves = [];
    render(<TemplatesParceiroClient />);
    expect(screen.getByTestId("numero-dos-modelos").textContent).toBe("+5511955554444");
  });

  it("the same screen used by OTHER route does not ask for the partner number", () => {
    queries.chaves = [];
    render(<TemplatesParceiroClient rota="/api/v1/channels/outra/templates" />);
    expect(screen.queryByTestId("numero-dos-modelos")).toBeNull();
    const header = queries.chaves.find((c) => c.chave[0] === "canal-parceiro-cabecalho");
    expect(header?.enabled).toBe(false);
  });
});
