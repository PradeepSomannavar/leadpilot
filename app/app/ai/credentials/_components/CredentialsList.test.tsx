import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CredentialsList } from "./CredentialsList";
import type { CredentialRow } from "@/hooks/ai/useCredentials";

const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("../_actions", () => ({ refreshCredentialsView: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() } }));

const checked = (over: Partial<CredentialRow>): CredentialRow => ({
  id: "c1",
  organization_id: "o1",
  provider: "typesafe",
  label: "Jev (TypeSafe AI)",
  api_key_last4: "cdef",
  validated_at: "2026-09-20T12:00:00.000Z",
  validation_error: null,
  models_available: ["jev-latest"],
  is_active: true,
  created_by: null,
  created_at: "2026-09-20T12:00:00.000Z",
  updated_at: "2026-09-20T12:00:00.000Z",
  ...over,
});

describe("CredentialsList — Jev's key follows its provider", () => {
  it("marks the OpenRouter credential as used by Jev rather than TypeSafe when Jev uses OpenRouter", () => {
    const rows = [
      checked({}),
      checked({ id: "c2", provider: "openrouter", label: "Conversa (OpenRouter)", api_key_last4: "9876" }),
    ];
    api.get.mockResolvedValue({ data: rows });

    render(
      <QueryClientProvider client={new QueryClient()}>
        <CredentialsList
          initialData={rows}
          canWrite
          usageMap={{}}
          jev={{ tarefas: ["Clima da conversa"], temIaPrincipal: true, origem: "openrouter" }}
        />
      </QueryClientProvider>,
    );

    const marks = screen.getAllByTestId("credencial-usada-em");
    expect(marks).toHaveLength(1);
    const card = marks[0]!.closest("li");
    expect(card).toHaveTextContent("Conversa (OpenRouter)");
    expect(card).not.toHaveTextContent("Jev (TypeSafe AI)");
  });
});
