import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import {
  RAZAO_NAO_SELECIONADA,
  prospectingInputSchema,
  razaoDeAbordarSelecionado,
} from "@/lib/prospecting/schema";

const UUID = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("action `select` no schema", () => {
  it("aceita a nova ação com lista de candidatos e booleano", () => {
    expect(
      prospectingInputSchema.safeParse({
        action: "select",
        id: UUID(1),
        candidate_ids: [UUID(2), UUID(3)],
        selected: false,
      }).success,
    ).toBe(true);
  });

  it("rejeita `select` sem lista, com lista vazia ou com campo a mais", () => {
    expect(
      prospectingInputSchema.safeParse({
        action: "select",
        id: UUID(1),
        candidate_ids: [],
        selected: false,
      }).success,
    ).toBe(false);
    expect(
      prospectingInputSchema.safeParse({
        action: "select",
        id: UUID(1),
        selected: false,
      }).success,
    ).toBe(false);
    expect(
      prospectingInputSchema.safeParse({
        action: "select",
        id: UUID(1),
        candidate_ids: [UUID(2)],
        selected: false,
        extra: true,
      }).success,
    ).toBe(false);
  });
});

describe("decisão da ativação (função pura)", () => {
  it("o não-marcado NUNCA entra na fila — vai para Não abordado com o motivo exato", () => {
    expect(razaoDeAbordarSelecionado(false)).toBe(RAZAO_NAO_SELECIONADA);
    expect(RAZAO_NAO_SELECIONADA).toBe("Not selected by the operator.");
  });

  it("o marcado segue o caminho normal (a função não inventa motivo)", () => {
    expect(razaoDeAbordarSelecionado(true)).toBeNull();
  });
});

describe("a ativação cola a decisão na fila (leitura do store.ts)", () => {
  const fonte = fs.readFileSync(
    path.resolve(__dirname, "../../lib/prospecting/store.ts"),
    "utf8",
  );

  it("decide pela seleção de CADA candidato, no `status='new'`", () => {
    expect(fonte).toMatch(/razaoDeAbordarSelecionado\(p\.selected\)/);
  });

  it("o não-marcado vira `skipped` sem entrar na fila, usando o motivo decidido", () => {
    const i = fonte.indexOf("razaoDeAbordarSelecionado(p.selected)");
    const bloco = fonte.slice(i, i + 400);
    expect(bloco).toMatch(/update prospecting_candidates set status='skipped'/);
    expect(bloco).toMatch(/error=\$3/);
    expect(bloco).toMatch(/selectionReason/);
    expect(bloco).toMatch(/continue;/);
  });

  it("o `Candidate` carrega `selected` do banco para a decisão", () => {
    expect(fonte).toMatch(/selected: boolean/);
  });

  it("os motivos pré-existentes de `skipped` continuam lá (a seleção não suprime o resto)", () => {
    expect(fonte).toMatch(/No valid Brazilian phone number\./);
    expect(fonte).toMatch(/Contact already exists in the CRM; conversation kept\./);
  });
});

describe("a rota expõe e persiste a seleção (leitura da route)", () => {
  const rota = fs.readFileSync(
    path.resolve(__dirname, "../../app/api/v1/prospecting/route.ts"),
    "utf8",
  );

  it("o GET devolve `p.selected` de cada candidato", () => {
    expect(rota).toMatch(/p\.selected/);
  });

  it("a ação `select` só altera candidato de campanha em `draft`", () => {
    expect(rota).toMatch(/status='draft'/);
  });

  it("a ação `select` só altera candidato ainda `new` (não reescreve em andamento)", () => {
    expect(rota).toMatch(/status='new'/);
  });
});