import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

describe("endereço e observação existem na marcação e chegam ao compromisso", () => {
  const tela = readFileSync("app/app/agenda/_client.tsx", "utf8");
  const handler = readFileSync("app/api/v1/agenda/agendamentos/_handler.ts", "utf8");
  const rota = readFileSync("app/api/v1/agenda/agendamentos/route.ts", "utf8");
  const detalhe = readFileSync("components/agenda/DetalheDoCompromisso.tsx", "utf8");
  const get = readFileSync("app/api/v1/agenda/agendamentos/[id]/route.ts", "utf8");
  const mcp = readFileSync("lib/mcp/tools/agendamento.ts", "utf8");

  it("a tela de marcar tem os dois campos, e só na criação", () => {
    const campo = readFileSync("components/agenda/EnderecoDaMarcacao.tsx", "utf8");
    expect(campo).toContain('data-testid="endereco-do-compromisso"');
    expect(campo).toContain('role="combobox"');
    expect(tela).toContain("EnderecoDaMarcacao");
    expect(tela).toContain('data-testid="observacao-do-compromisso"');
    // Remarcar não oferece: o PATCH ainda não aceita estes campos.
    const bloco = tela.slice(
      tela.search(/\{!(?:remarcandoId|reschedulingId) \? \(/),
      tela.indexOf("<PainelDeMarcacao"),
    );
    expect(bloco).toContain("EnderecoDaMarcacao");
    expect(bloco).toContain("observacao-do-compromisso");
  });

  it("o POST manda location_details e description — não notes", () => {
    const inicio = tela.search(/return (?:marcar|book)\b/);
    expect(inicio).toBeGreaterThan(-1);
    const bloco = tela.slice(inicio, tela.indexOf(".then((r) => {", inicio));
    expect(bloco).toContain("location_details:");
    expect(bloco).toContain("description:");
    expect(bloco, "observação em notes nunca chega ao calendário").not.toContain("notes:");
  });

  it("a rota aceita os dois campos, e o handler grava description (não notes)", () => {
    expect(rota).toContain("description: z.string().max(2000).optional()");
    expect(rota).toContain("location_details: z.string().max(300).optional()");
    expect(handler).toContain("input.location_details !== undefined");
    expect(handler).toContain("description: input.description !== undefined");
  });

  it("o detalhe lê e mostra o que foi gravado", () => {
    expect(get).toMatch(/select\(\s*"id,title,description,notes,location_kind,location_details,/);
    expect(detalhe).toContain('data-testid="compromisso-local"');
    expect(detalhe).toContain('data-testid="compromisso-observacao"');
  });

  it("a ferramenta de marcar também aceita, e notes continua interno", () => {
    expect(mcp).toContain("note visible on the calendar (appointment description)");
    expect(mcp).toContain("address or location of THIS appointment.");
    expect(mcp).toContain("INTERNAL team note.");
  });
});
