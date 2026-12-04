// @vitest-environment node
import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  AJUSTES_DESLIGADOS,
  aplicarAjustesDeEstilo,
  lerAjustesDeEstiloDaOrg,
  removerTravessaoLongo,
} from "@/lib/agent-engine/guardrails/ajustes-de-estilo-da-org";
import type { Queryable } from "@/lib/agent-engine/queue/queue";

describe("organization style adjustments", () => {
  it("it starts off and does not change the text", () => {
    const text = "Olá — posso te ajudar — agora";
    expect(aplicarAjustesDeEstilo(text, AJUSTES_DESLIGADOS)).toBe(text);
  });

  it("replace long dash in the middle with comma + space", () => {
    expect(removerTravessaoLongo("Olá — posso te ajudar")).toBe("Olá, posso te ajudar");
    expect(removerTravessaoLongo("Olá—posso te ajudar")).toBe("Olá, posso te ajudar");
    expect(removerTravessaoLongo("A — B — C")).toBe("A, B, C");
  });

  it("does not leave an orphan comma when the dash is on the edge", () => {
    expect(removerTravessaoLongo("— Olá")).toBe("Olá");
    expect(removerTravessaoLongo("Até amanhã —")).toBe("Até amanhã");
  });

  it("preserves line breaks and treats edges of each line", () => {
    expect(removerTravessaoLongo("Primeiro\n— Segundo")).toBe("Primeiro\nSegundo");
    expect(removerTravessaoLongo("Primeiro —\nSegundo")).toBe("Primeiro\nSegundo");
    expect(removerTravessaoLongo("Primeiro\nA — B\nTerceiro")).toBe(
      "Primeiro\nA, B\nTerceiro",
    );
  });

  it("turn on the rule by organization configuration", () => {
    expect(
      aplicarAjustesDeEstilo("Olá — tudo bem?", { sem_travessao_longo: true }),
    ).toBe("Olá, tudo bem?");
  });

  it("query choice with explicit organization_id", async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const db = {
      async query(sql: string, params?: unknown[]) {
        calls.push({ sql, params: params ?? [] });
        return {
          rows: [{ layer: "estilo:sem_travessao_longo", enabled: true }],
          rowCount: 1,
          command: "SELECT",
          oid: 0,
          fields: [],
        };
      },
    } as unknown as Queryable;

    await expect(lerAjustesDeEstiloDaOrg(db, "org-1")).resolves.toEqual({
      ajustes: { sem_travessao_longo: true },
      leituraFalhou: false,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.sql).toContain("organization_id = $1");
    expect(calls[0]!.params[0]).toBe("org-1");
  });

  it("reading failure does not drop service and keeps everyone disconnected", async () => {
    const db = {
      async query() {
        throw new Error("db indisponível");
      },
    } as unknown as Queryable;


    await expect(lerAjustesDeEstiloDaOrg(db, "org-1")).resolves.toEqual({
      ajustes: AJUSTES_DESLIGADOS,
      leituraFalhou: true,
    });
  });

  it("punctuation borders: the dash does not become double punctuation or an orphan comma", () => {
    expect(removerTravessaoLongo("Olá: — tudo bem?")).toBe("Olá: tudo bem?");
    expect(removerTravessaoLongo("Oi, — tudo bem?")).toBe("Oi, tudo bem?");
    expect(removerTravessaoLongo("Isso — — aquilo")).toBe("Isso, aquilo");
    expect(removerTravessaoLongo("Fim da linha —\r\n")).toBe("Fim da linha\r\n");
    expect(removerTravessaoLongo("Linha —\r\nSegunda")).toBe("Linha\r\nSegunda");

    expect(removerTravessaoLongo("Primeiro—segundo—terceiro")).toBe("Primeiro, segundo, terceiro");
  });
});

describe("wiring before before_send", () => {
  it("normalizes model text before semantic classifier and GateContext", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "lib/agent-engine/guardrails/before-send.ts"),
      "utf8",
    );
    const adjustment = source.indexOf("const bodyDoModelo =");
    const semantics = source.indexOf("args.classifyPromiseSemantic(bodyDoModelo)");
    const context = source.indexOf("body: bodyDoModelo");

    expect(adjustment).toBeGreaterThan(-1);
    expect(semantics).toBeGreaterThan(adjustment);
    expect(context).toBeGreaterThan(adjustment);
  });

  it("uses presence of enforceInternalVocabulary to also achieve fail-safe re-run", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "lib/agent-engine/guardrails/before-send.ts"),
      "utf8",
    );
    expect(source).toContain("args.enforceInternalVocabulary !== undefined");
    expect(source).not.toContain("args.enforceInternalVocabulary === true\n        ? aplicarAjustesDeEstilo");
  });
});
