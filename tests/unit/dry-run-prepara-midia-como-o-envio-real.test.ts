import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { DEFAULT_CHANNEL_PROVIDER } from "@/lib/channels";
import { tool } from "@/lib/agent-engine/edge/llm/run-model-call";
import { type GateContext } from "@/lib/agent-engine/guardrails/before-send";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { SPINNING_DEFAULTS } from "@/lib/agent-engine/spinning/defaults";
import {
  PASTA_DE_TESTE_DE_MIDIA,
  prepararFotosDoProduto,
} from "@/lib/agent-engine/agent/fotos-do-produto";
import {
  applyPreviewPolicy,
  newPreviewResult,
  scenarioContext,
  type TurnPreview,
} from "@/lib/agent-engine/agent/preview";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const PRODUCT = "bbbbbbbb-0000-4000-8000-000000000001";
const COVER = `${ORG}/${PRODUCT}/11111111-2222-4333-8444-555555555555.jpg`;
const SECOND = `${ORG}/${PRODUCT}/66666666-7777-4888-8999-000000000000.png`;


const gate = (): GateContext => ({
  now: new Date("2026-09-07T15:00:00Z"),
  body: "iPhone 15 por R$ 5.499",
  optedOut: false,
  provider: DEFAULT_CHANNEL_PROVIDER,
  messagingWindow: { lastInboundAt: new Date("2026-09-07T14:00:00Z") },
  pacing: {
    knobs: PACING_DEFAULTS,
    state: { lastSentAt: null, sentToday: 0, numberActivatedAt: null },
    crmDailyLimit: null,
  },
  spinning: { knobs: SPINNING_DEFAULTS, window: [] },
  promise: { table: null },
  semanticPromise: null,
  disclosure: { template: null, isFirstOutbound: false, mode: "inject" },
  lgpd: null,
  casesEnabled: false,
  hasOpenCase: false,
  openedCaseThisTurn: false,
});

const preview = () =>
  ({
    kind: "sandbox",
    organizationId: ORG,
    runId: "preview-run",
    contactId: null,
    channelId: null,
    agent: {},
    context: scenarioContext([]),
    result: newPreviewResult(),
  }) as TurnPreview;


function catalog(products: Record<string, { fotos: string[] } | undefined>) {
  const query = vi.fn(async (sql: string, values: unknown[]) => {
    const row = products[String(values[1])];
    return { rows: row ? [{ id: PRODUCT, fotos: row.fotos }] : [] };
  });
  return { db: { query } as never, query };
}

const definition = () =>
  tool({
    inputSchema: z.object({ body: z.string(), produto_codigo: z.string().optional() }),

    execute: vi.fn(async () => ({ ok: true })),
  });

function scenario(
  db: never,
  opts: { copiar?: (origin: string, destination: string) => Promise<boolean>; semPreparador?: boolean } = {},
) {
  const p = preview();
  const original = definition();
  const copy = opts.copiar ?? (async () => true);
  const prepare = opts.semPreparador
    ? undefined
    : (code: string) =>
        prepararFotosDoProduto(db, copy, {
          tenantId: ORG,
          conversationId: PASTA_DE_TESTE_DE_MIDIA,
          codigo: code,
        });
  const tools = applyPreviewPolicy(
    { send_message: original },
    p,
    gate(),
    () => [],
    undefined,
    undefined,
    prepare,
  );
  const call = (args: unknown) =>
    tools.send_message!.execute!(args, { toolCallId: "test", messages: [], context: undefined });
  return { p, chamar: call, original, copiar: copy };
}

describe("dry-run prepares product media like actual shipping (#2490)", () => {
  it("product with photos: resolve in the catalogue, prepare both and register the expected attachments", async () => {
    const { db } = catalog({ IP15: { fotos: [COVER, SECOND] } });
    const { p, chamar: call, original } = scenario(db);

    const r = await call({ body: "iPhone 15 por R$ 5.499", produto_codigo: "IP15" });

    expect(r.ok).toBe(true);

    expect(p.result.candidates).toHaveLength(1);
    expect(original.execute).not.toHaveBeenCalled();
    expect(p.result.impediments).toEqual([]);
    expect(p.result.midia).toEqual([
      {
        codigo: "IP15",
        produtoResolvido: true,
        fotosCadastradas: 2,
        fotosPreparadas: 2,
        anexos: [
          {
            kind: "image",
            storagePath: `${ORG}/${PASTA_DE_TESTE_DE_MIDIA}/catalogo-11111111-2222-4333-8444-555555555555.jpg`,
            mime: "image/jpeg",
          },
          {
            kind: "image",
            storagePath: `${ORG}/${PASTA_DE_TESTE_DE_MIDIA}/catalogo-66666666-7777-4888-8999-000000000000.png`,
            mime: "image/png",
          },
        ],
      },
    ]);
  });

  it("the copy goes to the TEST folder — never to a conversation folder", async () => {
    const { db } = catalog({ IP15: { fotos: [COVER] } });
    const copias: Array<[origem: string, destino: string]> = [];
    const { chamar: call } = scenario(db, {
      copiar: async (origin, destination) => {
        copias.push([origin, destination]);
        return true;
      },
    });

    await call({ body: "Segue a foto", produto_codigo: "IP15" });

    expect(copias).toEqual([
      [COVER, `${ORG}/${PASTA_DE_TESTE_DE_MIDIA}/catalogo-11111111-2222-4333-8444-555555555555.jpg`],
    ]);


    expect(copias.every(([, destination]) => destination.startsWith(`${ORG}/${PASTA_DE_TESTE_DE_MIDIA}/`))).toBe(
      true,
    );
  });

  it("product without photos: continues with the text and NOTICES that no image would appear", async () => {
    const { db } = catalog({ SEMFOTO: { fotos: [] } });
    const { p, chamar: call } = scenario(db);

    await call({ body: "Temos o item", produto_codigo: "SEMFOTO" });

    expect(p.result.candidates).toHaveLength(1);
    expect(p.result.impediments).toEqual([]);
    expect(p.result.midia[0]).toMatchObject({
      codigo: "SEMFOTO",
      produtoResolvido: true,
      fotosCadastradas: 0,
      fotosPreparadas: 0,
      anexos: [],
    });
    expect(p.result.midia[0]?.falha).toBeUndefined();
    expect(p.result.warnings.map((w) => w.code)).toContain("midia_sem_fotos");
  });

  it("non-existent code: EXPLICIT failure, no candidate — dry-run turns red", async () => {
    const { db } = catalog({});
    const { p, chamar: call, original } = scenario(db);

    const r = await call({ body: "Segue a foto", produto_codigo: "NAO-EXISTE" });

    expect(r.ok).toBe(false);
    expect(p.result.candidates).toEqual([]);
    expect(original.execute).not.toHaveBeenCalled();
    expect(p.result.impediments[0]?.code).toBe("produto_nao_encontrado");
    expect(p.result.midia[0]).toMatchObject({ codigo: "NAO-EXISTE", produtoResolvido: false });
    expect(p.result.midia[0]?.falha?.code).toBe("produto_nao_encontrado");
  });

  it("photo that did not copy: fails with error, DOES NOT degrade to text only", async () => {
    const { db } = catalog({ IP15: { fotos: [COVER, SECOND] } });
    const { p, chamar: call } = scenario(db, { copiar: async (origin) => origin !== COVER });

    const r = await call({ body: "Segue a foto", produto_codigo: "IP15" });


    expect(r.ok).toBe(false);
    expect(p.result.candidates).toEqual([]);
    expect(p.result.impediments[0]?.code).toBe("midia_nao_preparada");
    expect(p.result.midia[0]).toMatchObject({ fotosCadastradas: 2, fotosPreparadas: 1 });
    expect(p.result.midia[0]?.falha?.code).toBe("midia_nao_preparada");
  });

  it("without product_code no preparation runs — as in actual shipping", async () => {
    const { db, query } = catalog({ IP15: { fotos: [COVER] } });
    const copy = vi.fn(async () => true);
    const { p, chamar: call } = scenario(db, { copiar: copy });

    await call({ body: "Olá, posso ajudar?" });

    expect(copy).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
    expect(p.result.midia).toEqual([]);
    expect(p.result.candidates).toHaveLength(1);
  });

  it("product_codigo WITHOUT injected preparer does not pass the test as approved", async () => {
    const { p, chamar: call } = scenario(catalog({ IP15: { fotos: [COVER] } }).db, { semPreparador: true });

    const r = await call({ body: "Segue a foto", produto_codigo: "IP15" });

    expect(r.ok).toBe(false);
    expect(p.result.candidates).toEqual([]);
    expect(p.result.impediments[0]?.code).toBe("midia_nao_preparada");
    expect(p.result.midia[0]?.falha?.code).toBe("midia_nao_preparada");
  });

  it("preview the production path: the shift injects prepareFotosDoProduto", () => {
    const source = readFileSync(join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");
    const start = source.indexOf("applyPreviewPolicy(");
    const end = source.indexOf(": rawTools;", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const block = source.slice(start, end);
    expect(block).toContain("prepararFotosDoProduto(pool, copiarFotoNoStorage(");
    expect(block).toContain(`conversationId: PASTA_DE_TESTE_DE_MIDIA`);

    const send = source.slice(source.indexOf("send_message: tool({"), source.indexOf("update_lead_state: tool({"));
    expect(send).toContain("prepararFotosDoProduto(pool, copiarFotoNoStorage(runLog),");
  });
});
