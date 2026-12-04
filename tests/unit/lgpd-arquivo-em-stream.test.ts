import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ admin: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mock.admin }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

import { logger } from "@/lib/logger";
import { copiaDoTitular, partesDoArquivoDoTitular } from "@/lib/lgpd/copia-do-titular";
import { collectExportData, type ExportPayload } from "@/lib/lgpd/export-collector";

const ROOT = join(__dirname, "..", "..");
const readsSource = (relativo: string) => readFileSync(join(ROOT, relativo), "utf8");
const mb = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1);


function gcRequired(): (() => void) | null {
  try {
    setFlagsFromString("--expose_gc");
    const gc = runInNewContext("gc") as unknown;
    return typeof gc === "function" ? (gc as () => void) : null;
  } catch {
    return null;
  }
}

const inUse = () => {
  const m = process.memoryUsage();
  return m.heapUsed + m.external;
};


function junta(data: ExportPayload, country: string): string {
  let text = "";
  for (const piece of partesDoArquivoDoTitular(data, country)) text += piece;
  return text;
}


function writes(data: ExportPayload, country: string) {
  let bytes = 0;
  let pico = 0;
  let pieces = 0;
  for (const piece of partesDoArquivoDoTitular(data, country)) {
    const n = Buffer.byteLength(piece, "utf-8");
    bytes += n;
    if (n > pico) pico = n;
    pieces += 1;
  }
  return { bytes, pico, pedacos: pieces };
}


function payloadRico(): ExportPayload {
  return {
    request_id: "P-2576",
    organization_id: "org-1",
    organization_legal_name: 'Bem Viver "LTDA" & Cia',
    organization_display_name: "Bem Viver",
    dpo_email: "dpo@bv.test",
    lei_citada: "LGPD Art. 18, II (Lei nº 13.709/2018)",
    documento_rotulo: "CPF",
    generated_at: "2026-10-09T00:00:00.000Z",
    no_local_footprint: false,
    contact: {
      id: "c1",
      name: "Ana çãõ & <script>",
      custom_fields: { pedido_id: "FICA-dentro-do-jsonb", cpf: "529.982.247-25" },
      source_metadata: { ad_id: "FICA-anuncio" },
      tags: ["vip", "ão-fone"],
      consent: null,
    },
    consents: [
      { scope: "marketing", granted: true, granted_at: "2026-01-02T03:04:05.000Z" },
      { scope: "analytics", granted: false, granted_at: null },
    ],
    conversations: [{ id: "conv-1", status: "open", channel: "whatsapp", is_group: false }],
    messages_count_total: 3,
    messages_recent: [
      { id: "mr1", conversation_id: "conv-1", body: "última dele 😀", has_media: false },
    ],
    messages_completas: [
      { id: "m1", conversation_id: "conv-1", body: "linha \n com \\ barra e \"aspas\"", has_media: false },
      { id: "m2", conversation_id: "conv-1", body: "Unicode: ção, ação, ｎｕｍ", has_media: true },
      { id: "m3", conversation_id: "conv-1", body: null, has_media: false },
    ],
    secoes_no_limite: ["conversations"],
    leads: [{ id: "l1", pipeline_id: "p1", stage_id: "s1", title: "FICA-lead", status: "novo" }],
    orders: [{ id: "o1", external_id: "FICA-pedido", status: "paid" }],
    activities: [{ id: "a1", type: "created", source_module: "SEGREDO-telemetria" }],
    appointments: [
      {
        id: "ag1",
        title: "FICA-consulta",
        notes: "FICA-anotacao-do-pdf",
        meeting_url: "https://meet/x",
        meeting_state: "SEGREDO-estado",
        google_conflict: { x: "SEGREDO-g" },
      },
    ],
    sales: [{ id: "v1", number: 7, notes: "NOTA-comanda", cancel_reason: "FICA-cancelou" }],
    proposals: [],
    tasks: [],
    webhook_captures: [],
    audit_log_extract: [],
    meeting_deliveries: [{ id: "md1", status: "sent", run_after: "SEGREDO-fila" }],
    appointment_notices: [{ id: "an1", title: "SEGREDO-aviso" }],
    voice_calls: [],
    cases: [
      { id: "caso1", status: "open", title: "IA-DIGITOU-titulo", summary: "IA-DIGITOU-resumo" },
    ],
    case_events: [
      { id: "ce1", kind: "noted", actor_kind: "agent", body: "IA-DIGITOU-nota" },
      { id: "ce2", kind: "replied", actor_kind: "human", body: "NOTA-de-quem-resolveu" },
      { id: "ce3", kind: "provided", actor_kind: "lead", body: "FICA-o-que-ele-informou" },
    ],
    demandas: [{ id: "dm1", estado: "aberta", assunto: "IA-DIGITOU-assunto" }],
    case_chat_messages: [{ id: "cc1", body: "SEGREDO-chat-interno" }],
    passagens: [
      {
        id: "pa1",
        origem: "caso_escalado",
        motivo_codigo: "FICA-motivo",
        motor: "SEGREDO-motor",
        body: "SEGREDO-narrativa",
        content: "NOTA-razao-de-quem-escalou",
        title: "FICA-o-que-ele-quer",
        tentativas: ["FICA-tentativa"],
      },
      {
        id: "pa2",
        origem: "mcp_externo",
        motivo_codigo: "FICA-motivo-mcp",
        motor: "SEGREDO-motor",
        title: "IA-DIGITOU-cliente-quer",
        content: "IA-DIGITOU-reason",
        tentativas: [{ o_que: "IA-DIGITOU-tentativa" }],
      },
    ],
    avisos_de_caso: [{ id: "av1", destino_mascarado: "+55 1*****777", tentativas: 2 }],
    campaign_recipients: [],
    campaign_suppressions: [],
    channel_session_groups: [],
    group_messages_authored: [],
    conversation_drafts: [],
    conversation_notes: [
      {
        id: "cn1",
        conversation_id: "conv-1",
        body: "NOTA-nota-interna",
        media_storage_path: "SEGREDO-caminho",
        created_at: "NOTA-data",
        created_by_name: "SEGREDO-funcionario",
      },
    ],
    contact_field_proposals: [{ id: "cfp1", campo: "FICA-campo", motivo_recusa: "NOTA-recusa" }],
    lead_notes: [{ id: "n1", headline: "FICA-memoria", body: "FICA-corpo" }],
    ai_agent_runs: [
      {
        id: "run1",
        created_at: "FICA-quando",
        tool_calls: [
          {
            step: 1,
            tool_calls: [
              {
                tool_name: "FICA-crm_search_contacts",
                args: { query: "SEGREDO-termo", owner_user_id: "SEGREDO-func" },
                result: "SEGREDO-resultado",
              },
            ],
          },
        ],
      },
    ],


    lead_state: undefined,
    b2b: {
      pessoa: { id: "pe1", full_name: "FICA-pessoa", notes: "NOTA-b2b" },
      vinculos: [{ company_id: "co1", job_title: "FICA-cargo", notes: "NOTA-vinculo" }],
      linhas_importadas: [{ id: "li1", batch_id: "l1", error: "SEGREDO-imp" }],
    },
    honorarios_contratos: [],
    honorarios_parcelas: [],
    prospecting_candidates: [{ id: "pc1", campaign_id: "cp1", error: "SEGREDO-e" }],
    reply_drafts: [],
  } as unknown as ExportPayload;
}


function payloadEsquisito(): ExportPayload {
  const withData = {
    id: "ag-com-data",
    starts_at: new Date("2026-10-09T12:00:00.000Z"),
    slots: [, 1, undefined] as unknown[],
  };
  return {
    request_id: "P-esquisito",
    organization_id: "org-1",
    organization_legal_name: "Esquisita",
    organization_display_name: "Esquisita",
    dpo_email: null,
    lei_citada: null,
    documento_rotulo: "CPF",
    generated_at: "2026-10-09T00:00:00.000Z",
    no_local_footprint: true,
    contact: null,
    consents: [],
    conversations: [],
    messages_count_total: 0,
    messages_recent: [],
    leads: [],
    lead_field_proposals: [],
    honorarios_contratos: [],
    honorarios_parcelas: [],
    orders: [],
    activities: [],
    checkpoints: [],
    appointments: [withData] as never,
    sales: [],
    proposals: [],
    tasks: [],
    webhook_captures: [],
    audit_log_extract: [],
    meeting_deliveries: [],
    appointment_notices: [],
    voice_calls: [],
    prospecting_candidates: [],
    cases: [],
    case_events: [],
    demandas: [],
    case_chat_messages: [],
    passagens: [],
    avisos_de_caso: [],
    campaign_recipients: [],
    campaign_suppressions: [],
    channel_session_groups: [],
    group_messages_authored: [],
    lead_notes: [],
    ai_agent_runs: [{ id: "run-vazio", tool_calls: [{ step: 0, tool_calls: [] }] }] as never,
    lead_state: undefined,

    messages_count_total_floaty: Number.NaN,
  } as unknown as ExportPayload;
}

const RECHEIO =
  "Mensagem do titular, com acentuação e pontuação, para o arquivo ficar com um tamanho plausível — ";

function payloadLarge(messages: number): ExportPayload {
  const completas = Array.from({ length: messages }, (_, i) => ({
    id: `m${i}`,
    conversation_id: "conv-1",
    direction: i % 2 === 0 ? "in" : "out",
    type: "text",
    status: "delivered",
    body: `${RECHEIO}nº ${i}`,
    has_media: false,
    media_derived_text: null,
    sent_at: "2026-09-01T00:00:00.000Z",
    created_at: "2026-09-01T00:00:00.000Z",
  }));
  return {
    request_id: "P-grande",
    organization_id: "org-1",
    organization_legal_name: "Empresa Grande",
    organization_display_name: "Grande",
    dpo_email: "dpo@bv.test",
    lei_citada: "LGPD Art. 18, II (Lei nº 13.709/2018)",
    documento_rotulo: "CPF",
    generated_at: "2026-10-09T00:00:00.000Z",
    no_local_footprint: false,
    contact: null,
    consents: [],
    conversations: [{ id: "conv-1", status: "open", channel: "whatsapp", is_group: false }],
    messages_count_total: messages,
    messages_recent: completas.slice(0, 100),
    messages_completas: completas,
    secoes_no_limite: [],
    leads: [],
    lead_field_proposals: [],
    honorarios_contratos: [],
    honorarios_parcelas: [],
    orders: [],
    activities: [],
    checkpoints: [],
    appointments: [],
    sales: [],
    proposals: [],
    tasks: [],
    webhook_captures: [],
    audit_log_extract: [],
    meeting_deliveries: [],
    appointment_notices: [],
    voice_calls: [],
    prospecting_candidates: [],
    cases: [],
    case_events: [],
    demandas: [],
    case_chat_messages: [],
    passagens: [],
    avisos_de_caso: [],
    campaign_recipients: [],
    campaign_suppressions: [],
    channel_session_groups: [],
    group_messages_authored: [],
    lead_notes: [],
    ai_agent_runs: [],
    lead_state: [],
  } as unknown as ExportPayload;
}

const COUNTRIES = ["BR", "PT"] as const;

describe("the file in parts is the same file as always", () => {
  it.each(COUNTRIES)("%s: byte-for-byte equal to the copy's JSON.stringify", (country) => {
    const data = payloadRico();
    const before = JSON.stringify(copiaDoTitular(data, country), null, 2);
    expect(junta(data, country)).toBe(before);
  });

  it("weird cases (undefined, NaN, array with hole, data) also come out the same", () => {
    const data = payloadEsquisito();
    for (const country of COUNTRIES) {
      const before = JSON.stringify(copiaDoTitular(data, country), null, 2);
      expect(junta(data, country), country).toBe(before);
    }

    expect(junta(data, "BR")).not.toContain("lead_state");
    expect(junta(data, "BR")).toContain('"messages_count_total_floaty": null');

    expect(JSON.parse(junta(data, "BR"))).toEqual(
      JSON.parse(JSON.stringify(copiaDoTitular(data, "BR"))),
    );
    expect(JSON.parse(junta(data, "BR")).appointments[0].slots).toEqual([null, 1, null]);
  });
});

describe("constant memory in large file", () => {
  it(
    "the biggest chunk there is at one time is a line, and it doesn't grow when the file grows 4×",
    () => {
      const small = writes(payloadLarge(25_000), "BR");
      const large = writes(payloadLarge(100_000), "BR");
      console.info(
        `#2576 pedaços: 25k → ${mb(small.bytes)} MB em ${small.pedacos} pedaços, pico ${small.pico} B; ` +
          `100k → ${mb(large.bytes)} MB em ${large.pedacos} pedaços, pico ${large.pico} B`,
      );

      expect(large.bytes).toBeGreaterThan(small.bytes * 3);


      expect(small.pico).toBeLessThan(16_384);
      expect(large.pico).toBeLessThan(16_384);
      expect(large.pico).toBeLessThanOrEqual(small.pico + 128);
    },
    120_000,
  );

  it.each([50_000, 100_000])(
    "after: writing the %i message file is nothing more than a heap file",
    (messages) => {
      const gc = gcRequired();
      const data = payloadLarge(messages);
      gc?.();
      const base = inUse();
      const rssBase = process.memoryUsage().rss;
      let pico = 0;
      let bytes = 0;
      let alive = base;
      let rssPico = rssBase;
      let piece = 0;
      for (const part of partesDoArquivoDoTitular(data, "BR")) {
        const n = Buffer.byteLength(part, "utf-8");
        bytes += n;
        if (n > pico) pico = n;
        piece += 1;
        rssPico = Math.max(rssPico, process.memoryUsage().rss);


        if (piece % 5_000 === 0) {
          if (gc) {
            gc();
            alive = Math.max(alive, inUse());
          }
          rssPico = Math.max(rssPico, process.memoryUsage().rss);
        }
      }
      gc?.();
      alive = Math.max(alive, inUse());
      rssPico = Math.max(rssPico, process.memoryUsage().rss);
      console.info(
        `#2576 DEPOIS (${messages} mensagens): heap base ${mb(base)} MB → vivo ${mb(alive)} MB ` +
          `(+${mb(alive - base)} MB), RSS ${mb(rssBase)} → pico ${mb(rssPico)} MB, ` +
          `arquivo de ${mb(bytes)} MB em ${piece} pedaços`,
      );
      expect(bytes).toBeGreaterThan(12 * 1024 * 1024);


      expect(pico).toBeLessThan(16_384);
      if (gc) {
        expect(alive - base).toBeLessThan(bytes);
      }
    },
    180_000,
  );
});

describe("the cause described in the issue is reproduced in the measurement", () => {
  it.each([50_000, 100_000])(
    "the recipe from before with %i messages adds more than an entire file to the payload",
    (messages) => {
      const gc = gcRequired();
      const data = payloadLarge(messages);
      gc?.();
      const base = inUse();
      const rssBase = process.memoryUsage().rss;
      const copyProfunda = JSON.parse(JSON.stringify(data)) as ExportPayload;
      const copy = copiaDoTitular(copyProfunda, "BR");
      const text = JSON.stringify(copy, null, 2);
      const buffer = Buffer.from(text, "utf-8");
      gc?.();
      const extra = inUse() - base;
      const rssAfter = process.memoryUsage().rss;
      console.info(
        `#2576 ANTES (${messages} mensagens): payload ${mb(base)} MB + cópia/string/buffer ` +
          `${mb(extra)} MB (${(extra / buffer.byteLength).toFixed(1)}× o arquivo), RSS ${mb(rssBase)} → ` +
          `${mb(rssAfter)} MB, arquivo de ${mb(buffer.byteLength)} MB (${text.length} caracteres, ` +
          `${copyProfunda.messages_completas?.length} linhas na cópia)`,
      );

      expect(extra).toBeGreaterThan(buffer.byteLength);
      expect(text.length).toBeGreaterThan(0);
    },
    180_000,
  );
});

describe("no deep copy left in the file path", () => {
  it("the copy collector and worker write the file in parts", () => {
    const copy = readsSource("lib/lgpd/copia-do-titular.ts");
    expect(copy).toContain("partesDoArquivoDoTitular");
    expect(copy).not.toContain("JSON.parse(JSON.stringify(");

    const worker = readsSource("workers/lgpd-export-worker.ts");
    expect(worker).toContain("partesDoArquivoDoTitular(data, perfil.codigo)");
    expect(worker).toContain("Readable.from(");

    expect(worker).not.toContain("JSON.stringify(copiaDoTitular(");
    expect(worker).not.toContain("Buffer.from(JSON.stringify(");
  });
});

type Row = Record<string, unknown>;
const ORG = "org-1";
const CONTACT = "contato-1";
let database: Record<string, Row[]>;
let failureInPageOfMessages = false;


function query(table: string): unknown {
  const eqs: [string, unknown][] = [];
  const ins: [string, unknown[]][] = [];
  let head = false;
  let range: [number, number] = [0, Number.MAX_SAFE_INTEGER];
  const run = async () => {
    const filtradas = (database[table] ?? [])
      .filter((r) => eqs.every(([k, v]) => r[k] === v))
      .filter((r) => ins.every(([k, vs]) => vs.includes(r[k])));
    if (head) return { data: null, error: null, count: filtradas.length };

    if (table === "messages" && failureInPageOfMessages && range[0] >= 500) {
      return { data: null, error: { message: "paginação interrompida (simulação #2576)" }, count: 0 };
    }
    const data = filtradas.slice(range[0], range[1] + 1);
    return { data, error: null, count: data.length };
  };
  const q: unknown = new Proxy(
    {},
    {
      get(_, prop) {
        if (prop === "then") return (ok: (v: unknown) => unknown, error: (e: unknown) => unknown) => run().then(ok, error);
        if (prop === "maybeSingle" || prop === "single")
          return async () => {
            const r = (await run()) as { data: Row[] | null };
            return { ...r, data: r.data?.[0] ?? null };
          };
        if (prop === "select")
          return (columns: string, options?: { head?: boolean }) => {
            head = Boolean(options?.head);
            return q;
          };
        if (prop === "eq")
          return (k: string, v: unknown) => {
            eqs.push([k, v]);
            return q;
          };
        if (prop === "in")
          return (k: string, vs: unknown[]) => {
            ins.push([k, vs]);
            return q;
          };
        if (prop === "limit")
          return (n: number) => {
            range = [0, n - 1];
            return q;
          };
        if (prop === "range")
          return (ofValue: number, until: number) => {
            range = [ofValue, until];
            return q;
          };
        return () => q;
      },
    },
  );
  return q;
}

const rowMessage = (i: number): Row => ({
  organization_id: ORG,
  contact_id: CONTACT,
  id: `m${i}`,
  conversation_id: "conv-1",
  direction: "in",
  type: "text",
  status: "delivered",
  body: `MEU-${i}`,
  media_url: null,
  media_derived_text: null,
  sent_at: "2026-09-01T00:00:00.000Z",
  created_at: `2026-09-01T00:00:${String(i % 60).padStart(2, "0")}Z`,
});

beforeEach(() => {
  failureInPageOfMessages = false;
  vi.mocked(logger.warn).mockClear();
  database = {
    organizations: [{ id: ORG, legal_name: "Empresa A", display_name: "A", dpo_email: null }],
    contacts: [{ id: CONTACT, organization_id: ORG, name: "MEU-nome", created_at: "2026-01-01T00:00:00Z" }],
    conversations: [
      { organization_id: ORG, contact_id: CONTACT, id: "conv-1", status: "open", channel: "whatsapp" },
    ],
    messages: Array.from({ length: 600 }, (_, i) => rowMessage(i)),
  };
  mock.admin.mockReturnValue({ from: query, rpc: async () => ({ data: null, error: null }) });
});

const coleta = () =>
  collectExportData({
    organizationId: ORG,
    requestId: "pedido-2576",
    contactId: CONTACT,
    externalCustomerId: null,
    pais: "BR",
  });

describe("the partial file leaves with reservation", () => {
  it("the page that crashes in the middle of messages puts the section in secoes_no_limite", async () => {
    failureInPageOfMessages = true;
    const dataLocal = await coleta();
    expect(dataLocal.messages_completas, "só a primeira página chegou").toHaveLength(500);
    expect(dataLocal.secoes_no_limite, "a ressalva do que pode haver mais").toEqual([
      "messages_completas",
    ]);
    expect(dataLocal.messages_count_total, "a contagem total não mente").toBe(600);
    expect(dataLocal.messages_recent, "a amostra do PDF não muda").toHaveLength(100);
    expect(logger.warn).toHaveBeenCalledWith(
      "[lgpd-export-worker] messages completas load failed",
      expect.objectContaining({ request_id: "pedido-2576" }),
    );
  }, 60_000);

  it("without fail, the list remains empty: reservations do not become noise", async () => {
    const dataLocal = await coleta();
    expect(dataLocal.messages_completas).toHaveLength(600);
    expect(dataLocal.secoes_no_limite).toEqual([]);
    expect(logger.warn).not.toHaveBeenCalled();
  }, 60_000);
});
