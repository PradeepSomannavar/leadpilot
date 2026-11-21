// app/app/campaigns/new/_client.test.tsx
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { NovaCampanha } from "./_client";

const previa = vi.hoisted(() => ({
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
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/campanhas/useCampanhas", () => ({
  useCriarCampanha: () => ({ mutateAsync: vi.fn(), isPending: false }),
  usePreviaDaAudiencia: () => previa,
  // Número por QR: o formulário mostra o campo de texto, que é o caso deste teste.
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

const AVISO = /bateu o teto de 20\.000 negócios desta prévia/;

describe("prévia da nova campanha: o aviso do teto de 20.000", () => {
  beforeEach(() => {
    previa.data.truncado = false;
    previa.isPending = false;
  });

  it("recorte truncado: o operador VÊ o aviso na prévia", () => {
    previa.data.truncado = true;
    render(<NovaCampanha />);
    expect(screen.getByText(AVISO)).toBeInTheDocument();
  });

  it("recorte inteiro: nenhum aviso — o campo não vira ruído", () => {
    render(<NovaCampanha />);
    expect(screen.queryByText(AVISO)).not.toBeInTheDocument();
  });
});

describe("nova campanha: a opção E-mail segue o módulo campanha_por_email", () => {
  it("desligado (o padrão): não há escolha de canal nem campo de assunto", () => {
    render(<NovaCampanha />);
    expect(screen.queryByRole("radio", { name: "Email" })).not.toBeInTheDocument();
    expect(screen.queryByText("How the campaign reaches people")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Email subject")).not.toBeInTheDocument();
    // O número continua onde sempre esteve.
    expect(screen.getByLabelText("Send via the number")).toBeInTheDocument();
  });

  it("ligado: a opção aparece, e escolhê-la troca o número pelo assunto", () => {
    render(<NovaCampanha emailLigado />);
    const radio = screen.getByRole("radio", { name: "Email" });
    expect(radio).not.toBeChecked();
    expect(screen.queryByLabelText("Email subject")).not.toBeInTheDocument();

    fireEvent.click(radio);
    expect(screen.getByLabelText("Email subject")).toBeInTheDocument();
    expect(screen.queryByLabelText("Send via the number")).not.toBeInTheDocument();
  });
});
