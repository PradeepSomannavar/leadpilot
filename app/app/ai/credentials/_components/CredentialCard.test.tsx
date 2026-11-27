import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CredentialCard } from "./CredentialCard";
import type { CredentialRow } from "@/hooks/ai/useCredentials";
import { AO_EXCLUIR_A_CHAVE_DO_JEV } from "@/lib/ai/decisao/textos";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("../_actions", () => ({ refreshCredentialsView: vi.fn() }));

export function credencial(extra: Partial<CredentialRow> = {}): CredentialRow {
  return {
    id: "c1",
    organization_id: "o1",
    provider: "anthropic",
    label: "Production",
    api_key_last4: "abcd",
    validated_at: "2026-09-02T00:00:00Z",
    validation_error: null,
    models_available: null,
    is_active: true,
    created_by: null,
    created_at: "2026-09-02T00:00:00Z",
    updated_at: "2026-09-02T00:00:00Z",
    ...extra,
  };
}

export function montar(
  row: CredentialRow,
  props: { canWrite?: boolean; usageCount?: number; usadaEm?: string[]; avisoAoExcluir?: string[] } = {},
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CredentialCard
        credential={row}
        canWrite={props.canWrite ?? true}
        usageCount={props.usageCount ?? 0}
        usadaEm={props.usadaEm}
        avisoAoExcluir={props.avisoAoExcluir}
      />
    </QueryClientProvider>,
  );
}

describe("CredentialCard — Jev's key", () => {
  const WARNING = /Without it, Jev turns off/;

  it("shows where the key is used and warns before deletion that Jev will be disabled", () => {
    montar(credencial({ provider: "typesafe", label: "Jev" }), {
      usadaEm: ["Measure the conversation's mood"],
      avisoAoExcluir: [AO_EXCLUIR_A_CHAVE_DO_JEV.usada, AO_EXCLUIR_A_CHAVE_DO_JEV.climaComIa],
    });
    expect(screen.getByTestId("credencial-usada-em")).toHaveTextContent(
      "Used in: Measure the conversation's mood",
    );
    // Unlike agent-version usage, this does not block deletion.
    fireEvent.click(screen.getByRole("button", { name: "Delete credential" }));
    expect(screen.getByText(WARNING)).toBeInTheDocument();
  });

  it("describes Jev rather than linked agents when editing Jev's key", () => {
    montar(credencial({ provider: "typesafe", label: "Jev" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit credential" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(/Changing the key here keeps Jev active: its next message will already use the new key\. Leave the key blank to change only the name\./);
    expect(dialog).not.toHaveTextContent(/agentes ligados/);
    expect(screen.getByRole("link", { name: "Where to get the key" })).toHaveAttribute(
      "href",
      "https://console.typesafe.ai/keys",
    );
  });

  it("names TypeSafe when it rejects Jev's key", () => {
    montar(credencial({ provider: "typesafe", validated_at: null, validation_error: "auth_failed_401" }));
    expect(screen.getByText(/^TypeSafe rejected the key\./)).toBeInTheDocument();
  });

  it("omits the usage row and warning for a key Jev does not use", () => {
    montar(credencial({ provider: "typesafe", label: "Jev reserva" }));
    expect(screen.queryByTestId("credencial-usada-em")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Delete credential" }));
    expect(screen.queryByText(WARNING)).toBeNull();
  });
});

describe("CredentialCard — models", () => {
  it("shows the model count rather than the raw list", () => {
    montar(credencial({ models_available: ["claude-a", "claude-b", "claude-c"] }));
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.queryByText(/claude-a,claude-b/)).toBeNull();
  });

  it("shows a dash when the list is not available yet", () => {
    montar(credencial({ models_available: null }));
    expect(screen.getByText("—")).toBeInTheDocument();
  });
});

describe("CredentialCard — validation errors", () => {
  it("explains a 401 and links to get a new key", () => {
    montar(credencial({ validated_at: null, validation_error: "auth_failed_401" }));
    expect(screen.getByText(/The provider rejected the key\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Where to get the key" })).toHaveAttribute(
      "href",
      "https://console.anthropic.com/settings/keys",
    );
    expect(screen.queryByText("auth_failed_401")).toBeNull();
  });

  it("omits the replacement-key link for a network error", () => {
    montar(credencial({ validated_at: null, validation_error: "network_error" }));
    expect(screen.queryByRole("link", { name: "Where to get the key" })).toBeNull();
  });
});

describe("CredentialCard — where text is processed", () => {
  it("shows the declared country, source, and date", () => {
    montar(credencial({ provider: "deepseek", label: "DeepSeek" }));
    const row = screen.getByTestId("onde-o-texto-e-processado");
    expect(row).toHaveAttribute("data-situacao", "declarado");
    expect(row).toHaveTextContent("China");
    expect(row).toHaveTextContent("checked on 12/11/2026");
    expect(screen.getByRole("link", { name: "source: provider policy" })).toHaveAttribute(
      "href",
      "https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html",
    );
  });

  it("shows a warning rather than hiding the row if the country is undeclared", () => {
    // Requesty does not declare a country (the catalog deliberately marks it
    // unknown); Anthropic has declared its headquarters since #4520.
    montar(credencial({ provider: "requesty" }));
    const row = screen.getByTestId("onde-o-texto-e-processado");
    expect(row).toHaveAttribute("data-situacao", "desconhecido");
    expect(row).toHaveTextContent("The provider doesn't declare the country; check its policy");
  });

  it("shows the country name, not its code, for a catalog country with no provider source", () => {
    montar(credencial({ provider: "anthropic" }));
    const row = screen.getByTestId("onde-o-texto-e-processado");
    expect(row).toHaveAttribute("data-situacao", "declarado");
    expect(row).toHaveTextContent("United States");
    expect(row).not.toHaveTextContent(/\bUS\b/);
  });

  it("also shows the processing row for voice providers", () => {
    montar(credencial({ provider: "elevenlabs", label: "Voice" }));
    expect(screen.getByTestId("onde-o-texto-e-processado")).toHaveAttribute(
      "data-situacao",
      "desconhecido",
    );
  });
});
