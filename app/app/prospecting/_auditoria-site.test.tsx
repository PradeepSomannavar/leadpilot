import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { AuditoriaDoCandidato, type PreviaDaAbordagem } from "./_auditoria-site";
import type { Prospect } from "@/lib/prospecting/schema";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

function candidato(site: Prospect["site"]): Prospect {
  return {
    key: "k",
    name: "Clínica Vitta",
    phone: "+5511999990000",
    website: "https://vitta.test/",
    category: "Estética",
    address: "Rua X",
    maps_url: null,
    rating: 5.0,
    reviews: 120,
    emails: [],
    socials: [],
    site,
  };
}

const SITE_OK: NonNullable<Prospect["site"]> = {
  ver: 1,
  classe: "site-ok",
  problemas: [],
  checklist: { tem: ["tel"], falta: [] },
  final_url: "https://vitta.test/",
  http_status: 200,
  tempo_ms: 300,
  conteudo_resumo: null,
  pagespeed: null,
  verificado_em: "2026-10-10T12:00:00.000Z",
  provisorio: false,
  tentativas: 0,
};

function props(data: Prospect) {
  return {
    candidateId: "cand-1",
    data,
    ofertas: ["site"] as Array<"site">,
    nicho: "clínica",
    status: "new",
    disabled: false,
    // Campanha com agente: o caso comum. O caso sem agente é testado à parte.
    temAgente: true,
    onReanalisar: vi.fn(async () => undefined),
    onPrevia: vi.fn(async () => null),
  };
}

beforeAll(() => {
  // jsdom não implementa `scrollIntoView`; o A1 depende dele para trazer a
  // prévia para a área visível da janela.
  Element.prototype.scrollIntoView = vi.fn();
});

describe("AuditoriaDoCandidato: row summary, full details in the modal", () => {
  it("without a website, shows only the pending skeleton without buttons", () => {
    render(<AuditoriaDoCandidato {...props(candidato(null))} />);
    expect(screen.getByText("To check")).toBeVisible();
    expect(document.querySelector("[data-esqueleto]")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "View details" })).toBeNull();
    expect(screen.queryByText(/Score/)).toBeNull();
  });

  it("with a website, shows the score and one-line verdict without full details", () => {
    render(<AuditoriaDoCandidato {...props(candidato({ ...SITE_OK }))} />);
    // "Score" e o número vivem em nós de texto separados dentro do Badge.
    // site-ok + nota 5.0 + 120 avaliações = 40 + 30 + 10 = 80.
    expect(screen.getByText((_, el) => el?.textContent === "Score 80")).toBeVisible();
    // Estratégia e objeções moram no modal, não na linha.
    expect(screen.queryByText("Outreach strategy")).toBeNull();
    expect(screen.queryByRole("button", { name: "Reanalyze website" })).toBeNull();
    expect(screen.getByRole("button", { name: "View details" })).toBeVisible();
  });

  it("opening the modal shows full details and actions, and the preview renders the message", async () => {
    const onPrevia = vi.fn(async () => ({
      mensagem: "Olá!",
      estrategia: { cenario: "", angulo: "", ganchos: [], objecoes: [], proximoPasso: "", complementar: null },
      score: { valor: 0, motivo: "" },
    }));
    render(<AuditoriaDoCandidato {...props(candidato({ ...SITE_OK }))} onPrevia={onPrevia} />);
    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    expect(await screen.findByRole("dialog")).toBeVisible();
    expect(screen.getByRole("button", { name: "Reanalyze website" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Outreach preview" }));
    await waitFor(() => expect(screen.getByText("Olá!")).toBeVisible());
    expect(onPrevia).toHaveBeenCalledWith("cand-1");
  });

  it("a reason identical to the verdict is not repeated in the row", () => {
    const semSite = {
      ver: 1,
      classe: "sem-site",
      problemas: [],
      checklist: { tem: [], falta: ["whatsapp", "tel"] },
      final_url: null,
      http_status: null,
      tempo_ms: 0,
      conteudo_resumo: null,
      pagespeed: null,
      verificado_em: "2026-10-10T12:00:00.000Z",
      provisorio: false,
      tentativas: 0,
    } as NonNullable<Prospect["site"]>;
    const { container } = render(<AuditoriaDoCandidato {...props(candidato(semSite))} />);
    const ocorrencias = container.textContent?.match(/No website of their own/gi) ?? [];
    expect(ocorrencias).toHaveLength(1);
  });

  const PREVIA: PreviaDaAbordagem = {
    mensagem: "Olá, vi o site de vocês.",
    estrategia: { cenario: "", angulo: "", ganchos: [], objecoes: [], proximoPasso: "", complementar: null },
    score: { valor: 0, motivo: "" },
  };

  it("A1: the preview requests scrolling to its own text with block=nearest", async () => {
    const rolagem = vi.mocked(Element.prototype.scrollIntoView);
    rolagem.mockClear();
    const onPrevia = vi.fn(async () => PREVIA);
    render(<AuditoriaDoCandidato {...props(candidato({ ...SITE_OK }))} onPrevia={onPrevia} />);
    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Outreach preview" }));
    await screen.findByText(PREVIA.mensagem);
    await waitFor(() => {
      const rolado = rolagem.mock.contexts.find(
        (alvo) => alvo instanceof Element && alvo.textContent?.includes(PREVIA.mensagem),
      );
      expect(rolado, "o elemento rolado precisa ser o que contém o texto da prévia").toBeTruthy();
    });
    expect(
      rolagem.mock.calls.some(
        ([opcoes]) =>
          typeof opcoes === "object" && opcoes !== null && opcoes.block === "nearest",
      ),
    ).toBe(true);
  });

  it("A2: preview failure appears in the window, not the general warning", async () => {
    const onPrevia = vi.fn(async () => {
      throw new Error("A IA não respondeu a tempo.");
    });
    render(<AuditoriaDoCandidato {...props(candidato({ ...SITE_OK }))} onPrevia={onPrevia} />);
    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    const modal = await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Outreach preview" }));
    const alerta = await within(modal).findByRole("alert");
    expect(alerta).toHaveTextContent("A IA não respondeu a tempo.");
    // Um único alerta: o da janela. Nada vaza para o aviso geral da página.
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("A3: without a campaign agent, the preview is disabled with an adjacent explanation", async () => {
    render(
      <AuditoriaDoCandidato
        {...props(candidato({ ...SITE_OK }))}
        temAgente={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    await screen.findByRole("dialog");
    expect(screen.getByRole("button", { name: "Outreach preview" })).toBeDisabled();
    expect(screen.getByText("Choose the agent in step 2 to see the preview.")).toBeVisible();
  });

  it("A3: with an agent, the preview is enabled and the sentence is absent", async () => {
    render(<AuditoriaDoCandidato {...props(candidato({ ...SITE_OK }))} temAgente />);
    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    await screen.findByRole("dialog");
    expect(screen.getByRole("button", { name: "Outreach preview" })).toBeEnabled();
    expect(screen.queryByText("Choose the agent in step 2 to see the preview.")).toBeNull();
  });
});
