import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

import type { ChannelSendResult } from "@/lib/agent-engine/channel-adapter";
import { audit } from "@/lib/audit";
import { campaignConfigSchema } from "@/lib/prospecting/schema";
import {
  comSaida,
  problemaNoTextoDaSaida,
  problemaNoTextoDaSaidaNoIdioma,
  rodapeDeSaida,
  TAMANHO_MAXIMO_DO_TEXTO_DA_SAIDA,
  temSaida,
  textoDaSaidaEfetivo,
} from "@/lib/prospecting/rodape-de-saida";
import { enviarComSaidaConfiguravel } from "@/lib/prospecting/saida-configuravel";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
const auditMock = vi.mocked(audit);


type RecordAudited = { action: string; metadata: Record<string, unknown> };
function recordAudited(index: number): RecordAudited | undefined {
  return (auditMock.mock.calls as unknown as Array<[RecordAudited]>)[index]?.[0];
}

const ROOT = path.resolve(__dirname, "../..");


const PATTERN_PT = "If you don't want to receive any more messages, reply PARAR.";
const PATTERN_ES = "If you don't want to receive any more messages, reply BAJA.";
const PATTERN_EN = "If you'd rather not receive these messages, reply STOP.";


const TEXT_DO_OWNER = "Se não fizer sentido pra vocês, é só escrever PARAR que eu não chamo mais.";

const BASE = {
  agent_id: "00000000-0000-4000-8000-000000000001",
  channel_session_id: "00000000-0000-4000-8000-000000000002",
  pipeline_id: "00000000-0000-4000-8000-000000000003",
  stage_id: "00000000-0000-4000-8000-000000000004",
  qualified_stage_id: "00000000-0000-4000-8000-000000000005",
  instruction: "Apresente o site e pergunte se faz sentido para a clínica.",
  qualification: "Confirmar se quem responde decide sobre o site.",
  legal_basis_ref: "LIA-2026-11",
};


function dbFalse(responses: ReadonlyArray<readonly [string, unknown[]]>) {
  const sqls: Array<{ sql: string; params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    sqls.push({ sql, params: [...params] });
    const found = responses.find(([excerpt]) => sql.includes(excerpt));
    return { rows: found ? found[1] : [] };
  });
  return { query, sqls };
}

describe("(3) campaign without its own text: today’s phrase, byte by byte", () => {
  it("the default footer has not changed in any language", () => {

    expect(rodapeDeSaida("pt-BR")).toBe(PATTERN_PT);
    expect(rodapeDeSaida("es-AR")).toBe(PATTERN_ES);
    expect(rodapeDeSaida("en-US")).toBe(PATTERN_EN);
    expect(rodapeDeSaida(null)).toBe(PATTERN_PT);
  });

  it("empty, absent or just space = the SAME sentence, in the same place in the body", () => {
    const expected = `Oi, tudo bem?\n\n${PATTERN_PT}`;
    expect(comSaida("Oi, tudo bem?", "pt-BR", "")).toBe(expected);
    expect(comSaida("Oi, tudo bem?", "pt-BR", undefined)).toBe(expected);
    expect(comSaida("Oi, tudo bem?", "pt-BR", "   ")).toBe(expected);


    expect(comSaida("Oi, tudo bem?", "pt-BR")).toBe(expected);
  });
});

describe("(1) and (2) campaign with the owner's text: theirs comes out, and only if it contains the word", () => {
  it("the owner's text REPLACES the standard phrase — does not add to it", () => {
    const body = comSaida("Oi! Vi a clínica de vocês no mapa.", "pt-BR", TEXT_DO_OWNER);
    expect(body).toBe(`Oi! Vi a clínica de vocês no mapa.\n\n${TEXT_DO_OWNER}`);
    expect(
      body.includes(PATTERN_PT),
      "a frase padrão continuou saindo junto do texto do dono — a saída virou duas frases",
    ).toBe(false);
  });

  it("does not duplicate when the body already ends with the owner's text", () => {
    const one = comSaida("Bom dia.", "pt-BR", TEXT_DO_OWNER);
    expect(temSaida(one, "pt-BR", TEXT_DO_OWNER)).toBe(true);
    expect(comSaida(one, "pt-BR", TEXT_DO_OWNER)).toBe(one);
  });

  it("text without the opt-out word is REFUSED in schema validation", () => {
    const refused = campaignConfigSchema.safeParse({
      ...BASE,
      texto_da_saida: "Se não fizer sentido, é só me avisar que eu não chamo mais.",
    });
    expect(refused.success, "texto sem PARAR passou na validação").toBe(false);
    const refusal = refused.success
      ? undefined
      : refused.error.issues.find((i) => i.path.join(".") === "texto_da_saida");
    expect(
      refusal,
      "a recusa tem de ser DO CAMPO `texto_da_saida`, e não um 'chave desconhecida'",
    ).toBeDefined();
  });

  it("text with the word passes validation and reaches the schema as it came", () => {
    const ok = campaignConfigSchema.safeParse({ ...BASE, texto_da_saida: TEXT_DO_OWNER });
    expect(ok.success, ok.success ? "" : JSON.stringify(ok.error.issues)).toBe(true);
    expect(ok.success ? ok.data.texto_da_saida : null).toBe(TEXT_DO_OWNER);
  });
});

describe("(2) the word required is that of the installation LANGUAGE", () => {
  it("server and screen ruler refuse word from OTHER language", () => {
    expect(problemaNoTextoDaSaidaNoIdioma(TEXT_DO_OWNER, "pt-BR")).toBeNull();
    expect(
      problemaNoTextoDaSaidaNoIdioma("Si no tiene sentido, escriba BAJA y no escribo más.", "es-AR"),
    ).toBeNull();


    expect(problemaNoTextoDaSaidaNoIdioma(TEXT_DO_OWNER, "es-AR")).toBe("sem_palavra");
  });

  it("text from another language recorded outside falls into the language standard — never promises a dead word", () => {
    expect(textoDaSaidaEfetivo(TEXT_DO_OWNER, "es-AR")).toBe(PATTERN_ES);
    expect(textoDaSaidaEfetivo(TEXT_DO_OWNER, "pt-BR")).toBe(TEXT_DO_OWNER);
    expect(comSaida("Hola", "es-AR", TEXT_DO_OWNER)).toBe(`Hola\n\n${PATTERN_ES}`);
  });

  it("size and link, without word, and empty as valid", () => {
    expect(problemaNoTextoDaSaida("Se não fizer sentido, é só me avisar.")).toBe("sem_palavra");
    expect(
      problemaNoTextoDaSaida(`Responda PARAR que eu não chamo mais. ${"a".repeat(TAMANHO_MAXIMO_DO_TEXTO_DA_SAIDA)}`),
    ).toBe("longo");
    expect(problemaNoTextoDaSaida("Para sair, escreva PARAR em https://exemplo.com/sair")).toBe(
      "link",
    );

    expect(problemaNoTextoDaSaida("")).toBeNull();
    expect(problemaNoTextoDaSaida("   ")).toBeNull();
    expect(problemaNoTextoDaSaida(undefined)).toBeNull();
  });
});

describe("(4) the departure reservation continues to happen in the SAME shipment as before", () => {
  beforeEach(() => {
    auditMock.mockClear();
  });

  const NOW = "2026-11-11T13:00:00.000000Z";

  function count(extra: Record<string, unknown> = {}) {
    return [
      ["exit_offer_message_id", [{ id: "msg-1" }]],
      [
        "returning p.id as candidato_id",
        [
          {
            candidato_id: "cand-1",
            campanha_id: "camp-1",
            exit_offered_at: NOW,
            leva_a_saida: true,
            numero_da_mensagem: 2,
            locale: "pt-BR",
            reservada_em_texto: NOW,
            ...extra,
          },
        ],
      ],
    ] as ReadonlyArray<readonly [string, unknown[]]>;
  }

  it("Whoever makes the reservation takes the owner's text, and the reservation is tied to THIS message", async () => {
    const { query, sqls } = dbFalse(count({ texto_da_saida: TEXT_DO_OWNER }));
    const send = vi.fn(async (bodyLocal: string): Promise<ChannelSendResult> => ({
      kind: "sent",
      idempotencyKey: "k",
      messageId: "m",
    }));

    await enviarComSaidaConfiguravel(
      {
        db: { query } as never,
        organizationId: "org-a",
        conversationId: "conv-1",
        via: "inbound_turn",
        mensagem: { jobId: "job-1", seq: 1 },
        avisar: vi.fn(),
      },
      "só cumprimento",
      send,
    );


    expect(send.mock.calls[0]?.[0]).toContain(TEXT_DO_OWNER);

    const tie = sqls.find(({ sql }) => sql.includes("exit_offer_message_id = alvo.id"));
    expect(tie, "o envio que reserva tem de amarrar a saída à mensagem").toBeDefined();
    expect(tie!.params[3]).toBe(TEXT_DO_OWNER);


    const countLocal = sqls.find(({ sql }) => sql.includes("automatic_sends = p.automatic_sends + 1"));
    expect(countLocal, "a contagem atômica da saída continua no caminho").toBeDefined();
    expect(countLocal!.sql).toContain("p.exit_offered_at is null");
    expect(countLocal!.sql).toContain("c.config->>'exit_offer' = 'second_message'");


    expect(
      sqls.some(({ sql }) => sql.includes("greatest(automatic_sends - 1, 0)")),
      "a reserva foi desfeita mesmo com a mensagem enviada",
    ).toBe(false);
    expect(auditMock).toHaveBeenCalledTimes(1);
    const record = recordAudited(0);
    expect(record, "a saída oferecida tem de continuar auditada").toBeDefined();
    expect(record!.action).toBe("prospecting.exit_offered");
    expect(record!.metadata).toMatchObject({
      message_number: 2,
      texto_personalizado: true,
    });
  });

  it("without its own text, the same sending audits texto_personalizado=false", async () => {
    const { query } = dbFalse(count({ texto_da_saida: null }));
    const send = vi.fn(async (bodyLocal: string): Promise<ChannelSendResult> => ({
      kind: "sent",
      idempotencyKey: "k",
      messageId: "m",
    }));
    await enviarComSaidaConfiguravel(
      {
        db: { query } as never,
        organizationId: "org-a",
        conversationId: "conv-1",
        via: "inbound_turn",
        mensagem: { jobId: "job-1", seq: 1 },
        avisar: vi.fn(),
      },
      "só cumprimento",
      send,
    );
    expect(send.mock.calls[0]?.[0]).toBe(`só cumprimento\n\n${PATTERN_PT}`);
    const record = recordAudited(0);
    expect(record, "a saída padrão também é auditada").toBeDefined();
    expect(record!.metadata).toMatchObject({ texto_personalizado: false });
  });
});

describe("the sending path reads the CAMPAIGN text, not the template text", () => {
  it("the worker passes `cfg.texto_da_saida` to the `comSaida` of the 1st bubble", () => {
    const worker = fs.readFileSync(path.join(ROOT, "lib/prospecting/worker.ts"), "utf8");
    expect(
      worker,
      "o modo `first_message` não usa o texto configurado da campanha",
    ).toMatch(/comSaida\([^)]*cfg\.texto_da_saida/);
    expect(worker).not.toMatch(/generated\.texto\s*\+\s*["'`]/);
  });
});
