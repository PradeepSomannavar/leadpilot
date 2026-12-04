
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { decidirElegibilidade, montarEstadoDeElegibilidade } from "@/lib/ai/elegibilidade/gate";
import { lerModoDeAcessoDaIa, metadataInicialDoCanal } from "@/lib/ai/elegibilidade/pre-go-live";
import {
  checkPlanoDeEscrita,
  metadataComGate,
  vereditoDepoisDoGate,
  type CtxAtivacao,
} from "../../scripts/lib/gate-ativacao";

const ROOT = process.cwd();
const MIGRATION = "supabase/migrations/20260914210000_0251_acesso_da_ia_volta_a_trilha_do_operador.sql";
const SCRIPT = "scripts/ativar-gate-elegibilidade-ia.ts";
const TTL_MS = 21 * 86_400_000;

const PHONE_OF_TEST = "+551****8888";

const OPEN_WITH_MARCADOR_WON: Record<string, unknown> = {
  ai_gate: "open",
  ai_gate_mode: "pre_go_live",
  ai_test_phone_numbers: [PHONE_OF_TEST],
};


function bodyOfRpc(file: string): string {
  const source = readFileSync(resolve(ROOT, file), "utf8");
  const start = source.lastIndexOf("create or replace function public.fn_configurar_pre_go_live_canal(");
  expect(start, `a RPC do pré-go-live sumiu de ${file}`).toBeGreaterThan(-1);
  return source.slice(start).split("\n$$;")[0]!;
}


function expressionOfKey(body: string, key: string): string {
  const found = new RegExp(`'\\{${key}\\}',\\s*([^,]+),\\s*true`).exec(body);
  expect(found, `a RPC não escreve a chave {${key}}`).not.toBeNull();
  return found![1]!.trim();
}


function decisionEngine(
  metadata: Record<string, unknown>,
  contact: { aiAuthorizedAt: string | null },
  now: Date,
) {
  return decidirElegibilidade(
    montarEstadoDeElegibilidade({
      orgStatus: "active",
      aiGate: metadata.ai_gate,
      aiGateMode: metadata.ai_gate_mode,
      forceHuman: false,
      aiOptOut: false,
      assigneeKind: "ai",
      metadataDaConversa: null,
      botSilencedUntil: null,
      aiAuthorizedAt: contact.aiAuthorizedAt,
      agora: now,
      ttlMs: TTL_MS,
    }),
  );
}

function ctxChannel(metadata: Record<string, unknown>): CtxAtivacao {
  return {
    pool: { query: async () => ({ rows: [] }) },
    organizationId: "d1a7e000-0000-4000-8000-00000000f601",
    channelSessionId: "d1a7e000-0000-4000-8000-00000000f602",
    channelMetadata: metadata,
    raiz: ROOT,
    ttlMs: TTL_MS,
    alvoModo: "allowlist",
    rollback: false,
    opcoes: { permitirSemAgente: true, campanhasPerigosasOk: true, tamAmostra: 5 },
  };
}

describe("AI access returns to operator track (issue #602)", () => {
  it("screen RPC writes REAL mode — open to public returns ai_gate_mode = 'open'", () => {


    for (const file of ["supabase/baseline.sql", MIGRATION]) {
      const body = bodyOfRpc(file);
      expect(expressionOfKey(body, "ai_gate_mode"), `${file} grava um literal`).toBe("to_jsonb(p_modo)");
      expect(expressionOfKey(body, "ai_gate")).toBe("to_jsonb(v_gate)");

      expect(body).toContain("case when p_modo = 'pre_go_live' then 'allowlist' else 'open' end");
    }
  });

  it("CLI writing writes BOTH gate fields, from the same source", () => {
    const source = readFileSync(resolve(ROOT, SCRIPT), "utf8");
    const start = source.indexOf("const depois = metadataComGate(");
    expect(start, "o script parou de usar o contrato `metadataComGate`").toBeGreaterThan(-1);
    const block = source.slice(start, source.indexOf('await cliente.query("commit")'));

    expect(block).toMatch(/'\{ai_gate\}'/);
    expect(block).toMatch(/'\{ai_gate_mode\}'/);


    expect(block).toMatch(/\[\s*canal\.id,\s*canal\.organization_id,\s*depois\.ai_gate,\s*depois\.ai_gate_mode\s*\]/);
    expect(block).not.toMatch(/JSON\.stringify\(ALVO_MODO\)/);
  });

  it("new screen → open to the public → CLI turns on the gate → the engine uses authorization by origin", () => {
    const now = new Date("2026-09-14T12:00:00.000Z");


    const toBe = metadataInicialDoCanal();
    expect(toBe).toMatchObject({ ai_gate: "allowlist", ai_gate_mode: "pre_go_live" });



    const open = {
      ...toBe,
      ai_gate: "open",
      ai_gate_mode: "open",
      ai_test_phone_numbers: [PHONE_OF_TEST],
    };
    expect(lerModoDeAcessoDaIa(open)).toBe("open");


    const afterDoCli = metadataComGate(open, "allowlist");



    expect(lerModoDeAcessoDaIa(afterDoCli)).toBe("allowlist");
    expect(decisionEngine(afterDoCli, { aiAuthorizedAt: now.toISOString() }, now)).toEqual({
      permite: true,
      motivo: "autorizado",
      bloqueioPorAllowlist: false,
    });
    expect(decisionEngine(afterDoCli, { aiAuthorizedAt: null }, now).motivo).toBe("sem_autorizacao");
    expect(afterDoCli.ai_test_phone_numbers).toEqual([PHONE_OF_TEST]);
  });

  it("leaving the marker behind is the defect: the engine demands the list of testers again", () => {
    const now = new Date("2026-09-14T12:00:00.000Z");



    const howCliOldDeixava = { ...OPEN_WITH_MARCADOR_WON, ai_gate: "allowlist" };
    expect(decisionEngine(howCliOldDeixava, { aiAuthorizedAt: now.toISOString() }, now)).toEqual({
      permite: false,
      motivo: "fora_da_lista_de_teste",
      bloqueioPorAllowlist: true,
    });



    expect(metadataComGate(OPEN_WITH_MARCADOR_WON, "allowlist")).toEqual({
      ai_gate: "allowlist",
      ai_gate_mode: "allowlist",
      ai_test_phone_numbers: [PHONE_OF_TEST],
    });
  });

  it("CLI preflight promises exactly what the engine performs", () => {
    const now = new Date("2026-09-14T12:00:00.000Z");
    const ctx = ctxChannel(OPEN_WITH_MARCADOR_WON);
    const promise = vereditoDepoisDoGate(ctx, now);
    const plan = checkPlanoDeEscrita(ctx);
    const text = (plan.linhas ?? []).join("\n");


    const readByEngine = decisionEngine(
      metadataComGate(OPEN_WITH_MARCADOR_WON, "allowlist"),
      { aiAuthorizedAt: now.toISOString() },
      now,
    );
    expect(promise.comOrigem).toEqual(readByEngine);
    expect(promise.comOrigem).toEqual({ permite: true, motivo: "autorizado", bloqueioPorAllowlist: false });
    expect(promise.semOrigem.motivo).toBe("sem_autorizacao");


    expect(text).toMatch(/SAI do pré-go-live/);
    expect(text).toContain("(autorizado)");
    expect(text).not.toContain("fora_da_lista_de_teste");
    expect(plan.status).toBe("INFO");
    expect(plan.detalhe).toMatch(/marcador ainda diz "pre_go_live"/);
  });
});
