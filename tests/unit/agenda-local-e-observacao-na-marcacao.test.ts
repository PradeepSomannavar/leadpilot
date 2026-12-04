import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

describe("address and note exist in the appointment and arrive at the appointment", () => {
  const screen = readFileSync("app/app/agenda/_client.tsx", "utf8");
  const handler = readFileSync("app/api/v1/agenda/agendamentos/_handler.ts", "utf8");
  const route = readFileSync("app/api/v1/agenda/agendamentos/route.ts", "utf8");
  const detalhe = readFileSync("components/agenda/DetalheDoCompromisso.tsx", "utf8");
  const get = readFileSync("app/api/v1/agenda/agendamentos/[id]/route.ts", "utf8");
  const mcp = readFileSync("lib/mcp/tools/agendamento.ts", "utf8");

  it("the marking screen has both fields, and only when creating", () => {
    const field = readFileSync("components/agenda/EnderecoDaMarcacao.tsx", "utf8");
    expect(field).toContain('data-testid="endereco-do-compromisso"');
    expect(field).toContain('role="combobox"');
    expect(screen).toContain("EnderecoDaMarcacao");
    expect(screen).toContain('data-testid="observacao-do-compromisso"');

    const block = screen.slice(
      screen.search(/\{!(?:remarcandoId|reschedulingId) \? \(/),
      screen.indexOf("<PainelDeMarcacao"),
    );
    expect(block).toContain("EnderecoDaMarcacao");
    expect(block).toContain("observacao-do-compromisso");
  });

  it("POST sends location_details and description — no notes", () => {
    const start = screen.search(/return (?:marcar|book)\b/);
    expect(start).toBeGreaterThan(-1);
    const block = screen.slice(start, screen.indexOf(".then((r) => {", start));
    expect(block).toContain("location_details:");
    expect(block).toContain("description:");
    expect(block, "observação em notes nunca chega ao calendário").not.toContain("notes:");
  });

  it("the route accepts both fields, and the handler writes description (not notes)", () => {
    expect(route).toContain("description: z.string().max(2000).optional()");
    expect(route).toContain("location_details: z.string().max(300).optional()");
    expect(handler).toContain("input.location_details !== undefined");
    expect(handler).toContain("description: input.description !== undefined");
  });

  it("detail reads and shows what was recorded", () => {
    expect(get).toMatch(/select\(\s*"id,title,description,notes,location_kind,location_details,/);
    expect(detalhe).toContain('data-testid="compromisso-local"');
    expect(detalhe).toContain('data-testid="compromisso-observacao"');
  });

  it("the marking tool is also supported, and notes remain internal", () => {
    expect(mcp).toContain("note visible on the calendar (appointment description)");
    expect(mcp).toContain("address or location of THIS appointment.");
    expect(mcp).toContain("INTERNAL team note.");
  });
});
