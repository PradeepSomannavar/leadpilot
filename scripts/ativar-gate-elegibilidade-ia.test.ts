import { describe, expect, it } from "vitest";

import {
  campanhaPerigosa,
  checkCampanhas,
  checkPlanoDeEscrita,
  checkSchema0203,
  checkDenyByDefault,
  type ConsultaPg,
  type CtxAtivacao,
} from "./lib/gate-ativacao";
import type { CampanhaWhatsapp } from "../lib/ai/elegibilidade/campanha";

const DAY = 86_400_000;

function camp(over: Partial<CampanhaWhatsapp> & { valor: string; tipo?: "contains" | "starts_with" }): CampanhaWhatsapp {
  return {
    id: over.id ?? "c1",
    match: { tipo: over.tipo ?? "contains", valor: over.valor },
    ...(over.channel_session_id ? { channel_session_id: over.channel_session_id } : {}),
  };
}

describe("campanhaPerigosa", () => {
  it("a specific long phrase is safe", () => {
    expect(campanhaPerigosa(camp({ valor: "Quero saber mais sobre marketing para incorporadoras" }))).toBeNull();
  });
  it("'contains' with a short phrase is dangerous", () => {
    expect(campanhaPerigosa(camp({ valor: "bom dia" }))).toMatch(/casa conversa comum/);
  });
  it("'contains' with only two words is dangerous", () => {
    expect(campanhaPerigosa(camp({ valor: "quero orçamento" }))).toMatch(/palavra/);
  });
  it("a long 'contains' made entirely of generic words is dangerous", () => {
    expect(campanhaPerigosa(camp({ valor: "quero saber mais informações sobre orçamento" }))).toMatch(/genéricas/);
  });
  it("'starts_with' with a specific prefix is safe", () => {
    expect(campanhaPerigosa(camp({ tipo: "starts_with", valor: "Campanha Meta Incorporadoras 2026" }))).toBeNull();
  });
  it("'starts_with' with a short prefix is dangerous", () => {
    expect(campanhaPerigosa(camp({ tipo: "starts_with", valor: "oi tudo" }))).toMatch(/prefixo de/);
  });
});

// ── pool falso ────────────────────────────────────────────────────────────

function poolFake(routes: Array<{ casa: RegExp; rows: Array<Record<string, unknown>> }>): ConsultaPg {
  return {
    query: async (text: string) => {
      for (const r of routes) if (r.casa.test(text)) return { rows: r.rows };
      return { rows: [] };
    },
  };
}

function ctx(pool: ConsultaPg, over: Partial<CtxAtivacao> = {}): CtxAtivacao {
  return {
    pool,
    organizationId: "org-1",
    channelSessionId: "chan-1",
    channelMetadata: {},
    raiz: "/nao-existe",
    ttlMs: 21 * DAY,
    alvoModo: "allowlist",
    rollback: false,
    opcoes: { permitirSemAgente: false, campanhasPerigosasOk: false, tamAmostra: 25 },
    ...over,
  };
}

describe("checkSchema0203", () => {
  it("missing columns → FAIL", async () => {
    const r = await checkSchema0203(ctx(poolFake([{ casa: /information_schema/, rows: [] }])));
    expect(r.status).toBe("FAIL");
    expect(r.detalhe).toMatch(/migration 0203/);
  });
  it("correct columns → PASS", async () => {
    const r = await checkSchema0203(
      ctx(
        poolFake([
          {
            casa: /information_schema/,
            rows: [
              { column_name: "ai_authorized_at", data_type: "timestamp with time zone", is_nullable: "YES", column_default: null },
              { column_name: "ai_authorized_reason", data_type: "text", is_nullable: "YES", column_default: null },
            ],
          },
        ]),
      ),
    );
    expect(r.status).toBe("PASS");
  });
  it("NOT NULL column or default → FAIL", async () => {
    const r = await checkSchema0203(
      ctx(
        poolFake([
          {
            casa: /information_schema/,
            rows: [
              { column_name: "ai_authorized_at", data_type: "timestamp with time zone", is_nullable: "NO", column_default: "now()" },
              { column_name: "ai_authorized_reason", data_type: "text", is_nullable: "YES", column_default: null },
            ],
          },
        ]),
      ),
    );
    expect(r.status).toBe("FAIL");
  });
});

describe("checkCampanhas", () => {
  const route = (c: unknown) => poolFake([{ casa: /campanhas_whatsapp/, rows: [{ c }] }]);
  it("no campaigns → INFO (nonblocking)", async () => {
    expect((await checkCampanhas(ctx(route(null)))).status).toBe("INFO");
  });
  it("generic campaign → FAIL", async () => {
    const r = await checkCampanhas(ctx(route([{ id: "x", match: { tipo: "contains", valor: "bom dia" } }])));
    expect(r.status).toBe("FAIL");
  });
  it("generic campaign plus flag → WARN", async () => {
    const r = await checkCampanhas(
      ctx(route([{ id: "x", match: { tipo: "contains", valor: "bom dia" } }]), {
        opcoes: { permitirSemAgente: false, campanhasPerigosasOk: true, tamAmostra: 25 },
      }),
    );
    expect(r.status).toBe("WARN");
  });
  it("a generic campaign bound to ANOTHER channel does not block this one", async () => {
    const r = await checkCampanhas(
      ctx(route([{ id: "x", channel_session_id: "00000000-0000-4000-8000-0000000000ff", match: { tipo: "contains", valor: "bom dia" } }])),
    );
    expect(r.status).toBe("PASS");
  });
  it("specific campaign → PASS", async () => {
    const r = await checkCampanhas(
      ctx(route([{ id: "incorp", match: { tipo: "contains", valor: "marketing para incorporadoras premium" } }])),
    );
    expect(r.status).toBe("PASS");
  });
  it("non-array value → FAIL", async () => {
    expect((await checkCampanhas(ctx(route({ foo: 1 })))).status).toBe("FAIL");
  });
});

describe("checkPlanoDeEscrita", () => {
  it("describes the only write and confirms contacts are NOT touched", () => {
    const r = checkPlanoDeEscrita(ctx(poolFake([]), { channelMetadata: {} }));
    expect(r.linhas?.join("\n")).toMatch(/update channel_sessions/);
    expect(r.linhas?.join("\n")).toMatch(/ZERO autorização em massa/);
    expect(r.linhas?.join("\n")).not.toMatch(/update contacts/);
  });
  it("gate already uses allowlist → WARN (no-op)", () => {
    const r = checkPlanoDeEscrita(ctx(poolFake([]), { channelMetadata: { ai_gate: "allowlist" } }));
    expect(r.status).toBe("WARN");
  });
});

describe("checkDenyByDefault", () => {
  it("unauthorized reason outside the vocabulary → FAIL", async () => {
    const r = await checkDenyByDefault(ctx(poolFake([{ casa: /count\(\*\)/, rows: [{ n: 3 }] }])));
    expect(r.status).toBe("FAIL");
    expect(r.detalhe).toMatch(/fora do produto/);
  });
  it("old contact without authorization → unauthorized, PASS", async () => {
    const r = await checkDenyByDefault(
      ctx(
        poolFake([
          { casa: /count\(\*\)/, rows: [{ n: 0 }] },
          {
            casa: /order by ct\.created_at/,
            rows: [
              { id: "velho", created_at: "2024-01-01T00:00:00Z", ai_authorized_at: null, force_human: false, assignee_kind: "ai", bot_silenced_until: null },
            ],
          },
        ]),
      ),
    );
    expect(r.status).toBe("PASS");
    expect(r.linhas?.join("\n")).toMatch(/contato velho.*não autorizado \(sem_autorizacao\)/);
    expect(r.linhas?.join("\n")).not.toMatch(/AUTORIZADO\?!/);
  });
});
