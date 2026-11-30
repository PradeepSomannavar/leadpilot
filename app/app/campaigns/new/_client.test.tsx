// app/app/campaigns/new/_client.test.tsx
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { NovaCampanha } from "./_client";

const preview = vi.hoisted(() => ({
  isPending: false,
  mutate: vi.fn(),
  data: {
    total: 20_001,
    elegiveis: 500,
    excluidos: 0,
    motivos: {} as Record<string, number>,
    truncado: false,
    amostra: [] as Array<{ nome: string | null; motivo: string | null }>,
    legenda: {} as Record<string, string>,
  },
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (key: string) => key }));
vi.mock("@/hooks/campanhas/useCampanhas", () => ({
  useCriarCampanha: () => ({ mutateAsync: vi.fn(), isPending: false }),
  usePreviaDaAudiencia: () => preview,
// QR-connected number: the form shows the text field, which is what this test exercises.
  useModelosDaCampanha: () => ({ data: { modo: "text", modelos: [] }, isLoading: false }),
}));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [], isLoading: false }),
  channelLabel: (c: { display_name?: string | null }) => c.display_name ?? "Unnamed number",
}));
vi.mock("@/hooks/campanhas/useDestinoDaCampanha", () => ({
  useFunis: () => ({ data: [], isLoading: false }),
  useEtapas: () => ({ data: [], isLoading: false }),
  useAgentesPublicados: () => ({ data: [], isLoading: false }),
}));

const WARNING = /bateu o teto de 20\.000 negócios desta prévia/;

describe("new campaign preview: the 20.000 limit warning", () => {
  beforeEach(() => {
    preview.data.truncado = false;
    preview.isPending = false;
  });

  it("truncated selection: the operator SEES the warning in the preview", () => {
    preview.data.truncado = true;
    render(<NovaCampanha />);
    expect(screen.getByText(WARNING)).toBeInTheDocument();
  });

  it("complete selection: no warning — the field does not become noise", () => {
    render(<NovaCampanha />);
    expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
  });
});

describe("new campaign: the E-mail option follows the campanha_por_email module", () => {
  it("disabled (the default): no channel choice or subject field", () => {
    render(<NovaCampanha />);
    expect(screen.queryByRole("radio", { name: "Email" })).not.toBeInTheDocument();
    expect(screen.queryByText("How the campaign reaches people")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Email subject")).not.toBeInTheDocument();
    // The number stays where it has always been.
    expect(screen.getByLabelText("Send via the number")).toBeInTheDocument();
  });

  it("enabled: the option appears, and selecting it replaces the number with the subject", () => {
    render(<NovaCampanha emailLigado />);
    const radio = screen.getByRole("radio", { name: "Email" });
    expect(radio).not.toBeChecked();
    expect(screen.queryByLabelText("Email subject")).not.toBeInTheDocument();

    fireEvent.click(radio);
    expect(screen.getByLabelText("Email subject")).toBeInTheDocument();
    expect(screen.queryByLabelText("Send via the number")).not.toBeInTheDocument();
  });
});
