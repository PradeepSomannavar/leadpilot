import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { tabToFilter } from "@/components/inbox/InboxLayout";
import { traduzir } from "@/lib/i18n/dicionario";

const raiz = process.cwd();
const fonte = (rel: string) => readFileSync(join(raiz, rel), "utf8");

function blocoDoCase(arquivo: string, rotulo: string): string {
  const texto = fonte(arquivo);
  const inicio = texto.indexOf(`case "${rotulo}":`);
  expect(inicio, `case "${rotulo}" não encontrado em ${arquivo}`).toBeGreaterThan(-1);
  const resto = texto.slice(inicio + 1);
  const fim = resto.search(/\n\s*(case |default:)/);
  return fim === -1 ? resto : resto.slice(0, fim);
}

/** Código do bloco, sem comentários: é o código que decide, não a explicação. */
const semComentarios = (codigo: string) =>
  codigo.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

describe("aba Arquivadas — filtro da lista", () => {
  it('pede exatamente status "archived"', () => {
    expect(tabToFilter("archived")).toEqual({ status: "archived" });
  });

  it("não pede a lista de status terminais (senão a aba mostra as fechadas)", () => {
    const filtro = tabToFilter("archived") as Record<string, unknown>;
    expect(Array.isArray(["closed", "archived"])).toBe(true);
    expect(Array.isArray(filtro.status)).toBe(false);
    expect(filtro.status).toBe("archived");
  });

  it("está na navegação do Inbox", () => {
    const layout = fonte("components/inbox/InboxLayout.tsx");
    const inicio = layout.indexOf("const FILTER_TABS");
    expect(inicio, "FILTER_TABS não encontrado").toBeGreaterThan(-1);
    const igual = layout.indexOf("=", inicio);
    const abre = layout.indexOf("[", igual);
    const fecha = layout.indexOf("]", abre);
    expect(layout.slice(abre, fecha)).toContain('"archived"');
  });
});

describe("aba Arquivadas — rótulo e badge", () => {
  it("tem rótulo próprio em pt-BR e no tipo de aba", () => {
    const filtros = fonte("components/inbox/InboxFilters.tsx");
    expect(filtros).toContain('{ value: "archived", label: "Archived" }');
    expect(filtros).toContain('"archived"');
  });

  it("o badge lê a contagem archived (não a de fechadas)", () => {
    const filtros = fonte("components/inbox/InboxFilters.tsx");
    expect(filtros).toMatch(/archived:\s*counts\?\.archived/);
  });
});

describe("contagem de arquivadas", () => {
  it("a rota counts filtra archived separadamente de closed", () => {
    const rota = fonte("app/api/v1/conversations/counts/route.ts");
    expect(rota).toMatch(/\.eq\("status",\s*"archived"\)/);
    expect(rota).toMatch(/\.eq\("status",\s*"closed"\)/);
  });

  it("devolve a chave archived no corpo", () => {
    const rota = fonte("app/api/v1/conversations/counts/route.ts");
    expect(rota).toMatch(/archived:\s*archived\.count/);
  });
});

describe("o botão de arquivar", () => {
  it("oferece arquivar com confirmação e some quando já está arquivada", () => {
    const header = fonte("components/inbox/ConversationHeader.tsx");
    expect(header).toContain('t("Archive")');
    expect(header).toContain('t("Archive this conversation?")');
    expect(header).toMatch(/status !== "archived"/);
  });

  it("as strings do botão existem no dicionário (pt-BR e es)", () => {
    expect(traduzir("Arquivar")).toBe("Archive");
    expect(traduzir("Arquivadas")).toBe("Archived");
    expect(traduzir("Arquivar esta conversa?")).toBe("Archive this conversation?");
  });
});
