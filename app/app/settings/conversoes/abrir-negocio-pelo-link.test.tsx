// app/app/settings/conversoes/abrir-negocio-pelo-link.test.tsx
import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import type { LinhaDoHistorico } from "@/lib/conversoes/historico";
import { HistoricoDeEnvios } from "./_historico";
import { LinkDoNegocio, caminhoDoNegocio } from "./_linkDoNegocio";

afterEach(cleanup);

const FILTROS = {
  periodo: "30d",
  situacao: "todas",
  evento: "",
  plataforma: "",
  busca: "",
  pagina: 1,
} as const;

const LINHA: LinhaDoHistorico = {
  id: "d-1",
  leadId: "negocio-h1",
  tituloDoLead: "Compra da loja",
  plataforma: "meta_ads",
  evento: "Purchase",
  status: "sent",
  motivo: null,
  detalhe: null,
  eventoId: "ev-1",
  protocolo: "proto-1",
  acaoGoogle: null,
  valorCentavos: 15000,
  moeda: "BRL",
  ocorridoEm: "2026-10-20T12:00:00Z",
  tentadoEm: "2026-10-20T12:00:05Z",
};

const fonte = (arquivo: string) => readFileSync(new URL(arquivo, import.meta.url), "utf8");

describe("#3062 — 'Abrir negócio' (Histórico de envios tab)", () => {
  it("points to the deal's STABLE URL with the correct id", () => {
    const { container } = render(
      <HistoricoDeEnvios linhas={[LINHA]} total={1} filtros={FILTROS} regras={[]} idioma="en" />,
    );

    const link = screen.getByRole("link", { name: "Open deal" });
    expect(link).toHaveAttribute("href", "/app/leads/negocio-h1");
    // E o rótulo continua sendo o que a pessoa lê na tela.
    expect(link).toHaveTextContent("Open deal");
    expect(container.querySelectorAll('a[href^="/app/kanban"]')).toHaveLength(0);
  });

  it("leaves no href to the pipeline list with `?lead=` in the row", () => {
    const { container } = render(
      <HistoricoDeEnvios linhas={[LINHA]} total={1} filtros={FILTROS} regras={[]} idioma="en" />,
    );

    const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "");
    expect(hrefs.some((h) => h.includes("lead="))).toBe(false);
  });
});

describe("#3062 — deal name in the pending-items table (Configuração tab)", () => {
  it("uses the SAME stable link and keeps the deal title as text", () => {
    render(<LinkDoNegocio leadId="negocio-pend-1">{LINHA.tituloDoLead}</LinkDoNegocio>);

    const link = screen.getByRole("link", { name: "Compra da loja" });
    expect(link).toHaveAttribute("href", "/app/leads/negocio-pend-1");
  });

  it("the Conversões page mounts the column with that link, not `/app/kanban`", () => {
    const pagina = fonte("./page.tsx");
    const historico = fonte("./_historico.tsx");

    // A coluna "Negócio" das pendências usa o componente, com o id do negócio.
    expect(pagina).toMatch(/<LinkDoNegocio[^>]*leadId=\{p\.leadId\}/);
    // E o "Abrir negócio" do histórico, com o id da linha.
    expect(historico).toMatch(/<LinkDoNegocio[^>]*leadId=\{l\.leadId\}/);
    // O href errado não volta por descuido: nenhum dos dois arquivos o menciona.
    expect(pagina).not.toContain("/app/kanban");
    expect(historico).not.toContain("/app/kanban");
  });
});

describe("#3062 — the stable URL is the screen's only deal resolution", () => {
  it("`caminhoDoNegocio` returns `/app/leads/<id>` — never the pipeline list", () => {
    expect(caminhoDoNegocio("l-9")).toBe("/app/leads/l-9");
    expect(caminhoDoNegocio("l-9")).not.toContain("/app/kanban");
  });
});
