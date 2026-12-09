// @vitest-environment node
import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { EventRow } from "@/lib/event-log/dispatcher";
import type * as PerfilDoPais from "@/lib/legal/perfil-do-pais";
import type * as Saida from "@/lib/branding/saida";
import type { ExportPayload } from "@/lib/lgpd/export-collector";

const ORG = "11111111-1111-4111-8111-111111111111";
const ORDER = "22222222-2222-4222-8222-222222222222";
const ADMIN = "33333333-3333-4333-8333-333333333333";
const TITULAR = "ana@exemplo.invalid";
const BUCKET = "lgpd-exports";

const d = vi.hoisted(() => ({
  admin: { valor: null as unknown },
  collectExportData: vi.fn(),
  perfil: vi.fn(),
  marca: vi.fn(),
  instalacao: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => d.admin.valor }));
vi.mock("@/lib/lgpd/export-collector", () => ({ collectExportData: d.collectExportData }));
vi.mock("@/lib/lgpd/pades-signer", () => ({
  isPadesConfigured: () => false,
  signPdfPades: async (bytes: Buffer) => ({
    signed: bytes,
    sha256: "sha256-do-teste",
    signed_pades: false,
    warning: null,
  }),
}));
vi.mock("@/lib/audit", () => ({ audit: async () => undefined }));
vi.mock("@/lib/installation/config", () => ({ installationValue: d.instalacao }));
vi.mock("@/lib/branding/saida", async (importOriginal) => {
  const real = await importOriginal<typeof Saida>();
  return { ...real, outputBranding: d.marca };
});
vi.mock("@/lib/legal/perfil-do-pais", async (importOriginal) => {
  const real = await importOriginal<typeof PerfilDoPais>();
  return { ...real, organizationProfile: d.perfil };
});


const sent = vi.hoisted(() => [] as Array<{ to: string; subject: string; html: string; text: string }>);
vi.mock("@/lib/email/roteador", () => ({
  sendEmail: async (msg: { to: string; subject: string; html: string; text: string }) => {
    sent.push(msg);
    return { ok: true, id: "msg-do-teste" };
  },
}));

import { countryProfile } from "@/lib/legal/perfil-do-pais";
import { processLgpdExport } from "@/workers/lgpd-export-worker";

type Order = Record<string, unknown>;

interface Subida {
  path: string;
  bytes: Buffer;
}

function createAdmin() {
  const orders: Order[] = [
    {
      id: ORDER,
      organization_id: ORG,
      request_type: "data_request",
      status: "received",
      attempts: 0,
      export_claimed_at: null,
      result: null,
      contact_id: "contato-1",
      external_customer_id: null,
      request_payload: { delivery: { method: "email", address: TITULAR } },
    },
  ];
  const effects = { subidas: [] as Subida[], assinaturas: [] as Array<{ path: string; expires: number }>, rpcs: [] as string[] };

  const evaluateTerm = (p: Order, term: string): boolean => {
    const [col = "", op = "", ...rest] = term.split(".");
    const value = rest.join(".");
    if (op === "is" && value === "null") return p[col] === null || p[col] === undefined;
    if (op === "lt") return p[col] != null && String(p[col]) < value;
    throw new Error(`filtro não suportado no banco falso: ${term}`);
  };

  type Pred = (p: Order) => boolean;

  class Chain {
    ops: Pred[] = [];
    patch: Order | null = null;

    eq(col: string, val: unknown) {
      this.ops.push((p) => p[col] === val);
      return this;
    }
    neq(col: string, val: unknown) {
      this.ops.push((p) => p[col] !== val);
      return this;
    }
    or(expr: string) {
      const termos = expr.split(",");
      this.ops.push((p) => termos.some((t) => evaluateTerm(p, t.trim())));
      return this;
    }
    select(columns: string) {
      return this;
    }
    private executar() {
      const matched = orders.filter((p) => this.ops.every((f) => f(p)));
      if (this.patch) for (const p of matched) Object.assign(p, this.patch);
      return matched;
    }
    maybeSingle() {
      const [first] = this.executar();
      return Promise.resolve({ data: first ?? null, error: null });
    }
    then(onF?: (v: unknown) => unknown, onR?: (e: unknown) => unknown) {
      const matched = this.executar().map((p) => ({ id: p.id }));
      return Promise.resolve({ data: matched, error: null }).then(onF, onR);
    }
  }

  const admin = {
    from(table: string) {
      if (table !== "lgpd_requests") throw new Error(`tabela inesperada: ${table}`);
      return {
        select: (columns: string) => new Chain(),
        update: (patch: Order) => {
          const c = new Chain();
          c.patch = patch;
          return c;
        },
      };
    },
    rpc: async (name: string) => {
      effects.rpcs.push(name);
      return { data: null, error: null };
    },
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, body: unknown) => {
          const pieces: Buffer[] = [];
          if (body && typeof (body as AsyncIterable<Buffer>)[Symbol.asyncIterator] === "function") {
            for await (const piece of body as AsyncIterable<Buffer>) pieces.push(Buffer.from(piece));
          } else {
            pieces.push(Buffer.from(body as Buffer));
          }
          effects.subidas.push({ path, bytes: Buffer.concat(pieces) });
          return { data: { path }, error: null };
        },
        createSignedUrl: async (path: string, expires: number) => {
          effects.assinaturas.push({ path, expires });
          return { data: { signedUrl: `https://storage.test/${bucket}/${path}?token=1` }, error: null };
        },
      }),
    },
  };

  return { admin, efeitos: effects, pedido: () => orders[0]! };
}


function event(): EventRow {
  return {
    id: "evt-1",
    organization_id: ORG,
    event_type: "lgpd.data_request_received",
    entity_kind: "lgpd_request",
    entity_id: ORDER,
    payload: {
      request_id: ORDER,
      manually_approved: true,
      approved_by: ADMIN,
      approved_reason: "conferido com o titular",
    },
    metadata: { manually_approved: true },
    consumed_by: [],
    attempts: 0,
  };
}

const PARITY = [
  "Ana Souza",
  TITULAR,
  "+55 11 98888-7777",
  "Campinas",
  "Quero remarcar a consulta de terça",
  "whatsapp",
  "NV-4411",
  "Revisão do plano",
  "Trocar para manhã",
  "marketing",
  "Ação do suporte",
];

function payloadRico(): ExportPayload {
  return {
    request_id: ORDER,
    organization_id: ORG,
    organization_legal_name: "Clínica Bem Viver LTDA",
    organization_display_name: "Bem Viver",
    dpo_email: "dpo@bv.test",
    lei_citada: "LGPD Art. 18, II (Lei nº 13.709/2018)",
    documento_rotulo: "CPF",
    generated_at: "2030-01-02T13:05:00.000Z",
    fuso: "America/Sao_Paulo",
    no_local_footprint: false,
    secoes_no_limite: [],
    contact: {
      id: "contato-1",
      organization_id: ORG,
      name: "Ana Souza",
      email: TITULAR,
      phone_number: "+55 11 98888-7777",
      cpf_present: false,
      cpf_informado_na_conversa: true,
      custom_fields: { cpf: "123.456.789-01" },
      campos_legiveis: [{ rotulo: "City", valor: "Campinas" }],
      source: "whatsapp",
      created_at: "2029-12-01T10:00:00.000Z",
      is_anonymized: false,
    },
    consents: [{ scope: "marketing", granted: true, granted_at: "2029-12-01T10:00:00.000Z" }],
    conversations: [
      {
        id: "conversa-1",
        channel: "whatsapp",
        status: "open",
        created_at: "2029-12-01T10:00:00.000Z",
        last_message_at: "2030-01-02T12:00:00.000Z",
      },
    ],
    messages_count_total: 7,
    messages_recent: [
      {
        id: "mensagem-1",
        conversation_id: "conversa-1",
        direction: "inbound",
        type: "text",
        status: "delivered",
        body: "Quero remarcar a consulta de terça",
        has_media: false,
        media_derived_text: null,
        created_at: "2030-01-02T12:00:00.000Z",
      },
    ],
    messages_completas: [
      {
        id: "mensagem-1",
        conversation_id: "conversa-1",
        direction: "inbound",
        type: "text",
        status: "delivered",
        body: "Quero remarcar a consulta de terça",
        created_at: "2030-01-02T12:00:00.000Z",
      },
    ],
    leads: [
      {
        id: "lead-1",
        title: "Ação do suporte",
        status: "open",
        value_cents: 150000,
        currency: "BRL",
        created_at: "2029-12-02T10:00:00.000Z",
      },
    ],
    lead_field_proposals: [],
    honorarios_contratos: [],
    honorarios_parcelas: [],
    orders: [
      {
        id: "pedido-1",
        external_provider: "nuvemshop",
        external_id: "NV-4411",
        status: "paid",
        total_cents: 24990,
        currency: "BRL",
        ordered_at: "2029-12-03T10:00:00.000Z",
      },
    ],
    activities: [],
    appointments: [
      {
        id: "compromisso-1",
        notes: "Trocar para manhã",
        starts_at: "2030-01-05T13:00:00.000Z",
        status: "confirmed",
        created_at: "2030-01-02T11:00:00.000Z",
      },
    ],
    sales: [],
    proposals: [
      {
        id: "proposta-1",
        numero: 12,
        ano: 2030,
        titulo: "Revisão do plano",
        status: "enviada",
        total_cents: 99000,
        moeda: "BRL",
        created_at: "2030-01-01T10:00:00.000Z",
        sent_at: null,
        tem_pdf: false,
      },
    ],
    tasks: [],
    webhook_captures: [],
    audit_log_extract: [],
    reply_drafts: [],
    meeting_deliveries: [],
    appointment_notices: [],
    voice_calls: [],
    prospecting_candidates: [],
    cases: [],
    case_events: [],
    case_chat_messages: [],
    checkpoints: [],
    passagens: [],
    avisos_de_caso: [],
    demandas: [],
    campaign_recipients: [],
    campaign_suppressions: [],
    channel_session_groups: [],
    group_messages_authored: [],
    conversation_drafts: [],
    conversation_notes: [],
    contact_field_proposals: [],
    lead_attachments: [],
    lead_notes: [],
    ai_agent_runs: [],
    lead_state: [],
  } as unknown as ExportPayload;
}


function payloadEmpty(): ExportPayload {
  const base = payloadRico() as unknown as Record<string, unknown>;
  const empty: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(base)) {
    empty[key] = Array.isArray(value) ? [] : value;
  }
  empty.contact = null;
  empty.no_local_footprint = true;
  empty.messages_count_total = 0;
  return empty as unknown as ExportPayload;
}


function payloadOfPortugal(): ExportPayload {
  const base = payloadRico() as unknown as ExportPayload;
  return {
    ...base,
    lei_citada: "RGPD (Regulamento (UE) 2016/679)",
    documento_rotulo: "NIF",
    fuso: "Europe/Lisbon",
    art15: {
      finalidades: "Atendimento ao cliente e gestão de marcações.",
      destinatarios: "Prestadores de alojamento e de e-mail, dentro da UE.",
      prazo_conservacao: "5 anos depois do último contacto.",
      autoridade: { nome: "CNPD", site: "https://www.cnpd.pt" },
      decisoes_automatizadas: "A IA responde sozinha às mensagens recebidas.",
    },
  } as unknown as ExportPayload;
}

async function textDoPdf(bytes: Buffer): Promise<string> {
  const sources =
    join(dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")), "standard_fonts") + sep;
  const doc = await getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: sources }).promise;
  const pages: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const content = await (await doc.getPage(n)).getTextContent();
    pages.push(content.items.map((i) => ("str" in i ? i.str : "")).join(" "));
  }
  return pages.join("\n").replace(/\s+/g, " ");
}

let database: ReturnType<typeof createAdmin>;

beforeEach(() => {
  vi.clearAllMocks();
  sent.length = 0;
  database = createAdmin();
  d.admin.valor = database.admin;
  d.collectExportData.mockImplementation(async () => payloadRico());
  d.perfil.mockImplementation(async () => countryProfile("BR"));
  d.marca.mockImplementation(async () => ({
    nome: "Bem Viver",
    logoUrl: null,
    accent: "#0a7ea4",
    accentFg: "#ffffff",
    origens: { nome: "org", cor: "org" },
  }));
  d.instalacao.mockImplementation(async () => ({ valor: null }));
});

describe("the holder package takes the data.json that the PDF summarizes (#2341)", () => {
  it("⭐ the holder's email takes TWO separate links, each one to their artifact", async () => {
    const result = await processLgpdExport(event());

    expect(result.status, `o worker não concluiu: ${result.detail ?? ""}`).toBe("ok");
    expect(database.pedido().status).toBe("completed");

    const paths = database.efeitos.subidas.map((s) => s.path).sort();
    expect(paths).toEqual([`${ORG}/${ORDER}/data.json`, `${ORG}/${ORDER}/report.pdf`]);



    const signatures = database.efeitos.assinaturas;
    expect(signatures.map((a) => a.path).sort()).toEqual(paths);
    expect(new Set(signatures.map((a) => a.expires)).size, "prazos diferentes nos dois links").toBe(1);

    expect(sent).toHaveLength(1);
    const [email] = sent;
    expect(email!.to).toBe(TITULAR);
    const urlPdf = `https://storage.test/${BUCKET}/${ORG}/${ORDER}/report.pdf?token=1`;
    const urlData = `https://storage.test/${BUCKET}/${ORG}/${ORDER}/data.json?token=1`;
    expect(email!.text).toContain(urlPdf);
    expect(email!.text, "o titular recebe o PDF e não recebe o arquivo").toContain(urlData);
    expect(email!.html).toContain(urlData);


    const resultLocal = database.pedido().result as Record<string, unknown>;
    expect(resultLocal.json_path).toBe(`${ORG}/${ORDER}/data.json`);
    expect(resultLocal.pdf_path).toBe(`${ORG}/${ORDER}/report.pdf`);
  });

  it("⭐ the file that the link points to is the one that uploaded, and it parses", async () => {
    await processLgpdExport(event());

    const subida = database.efeitos.subidas.find((s) => s.path.endsWith("/data.json"));
    expect(subida, "nada subiu como data.json").toBeDefined();
    const file = JSON.parse(subida!.bytes.toString("utf-8")) as Record<string, unknown>;
    expect(file.request_id).toBe(ORDER);
    expect(file.organization_id).toBe(ORG);
    expect(file.messages_count_total).toBe(7);
    expect((file.contact as Record<string, unknown>).name).toBe("Ana Souza");

    expect(JSON.stringify(file)).toContain("123.456.789-01");
  });

  it("⭐ parity: what the PDF prints from the holder is in the file, with the same text", async () => {
    await processLgpdExport(event());

    const pdfBytes = database.efeitos.subidas.find((s) => s.path.endsWith("/report.pdf"))!.bytes;
    const text = await textDoPdf(pdfBytes);
    const file = database.efeitos.subidas.find((s) => s.path.endsWith("/data.json"))!.bytes.toString("utf-8");

    for (const value of PARITY) {
      expect(text, `o PDF deixou de imprimir "${value}" — a lista desta prova envelheceu`).toContain(value);
      expect(file, `o PDF imprime "${value}" e o arquivo que o titular recebe não tem`).toContain(value);
    }

    expect(text).toContain("***.***.*89-01");
    expect(text, "o PDF voltou a imprimir o CPF inteiro").not.toContain("123.456.789-01");

    expect(text).not.toContain("valor no arquivo de dados");
  });

  it("Portugal: the PDF promises art. 15th, no. 3 and the email delivers the link", async () => {
    d.collectExportData.mockImplementation(async () => payloadOfPortugal());
    d.perfil.mockImplementation(async () => countryProfile("PT"));

    const result = await processLgpdExport(event());
    expect(result.status).toBe("ok");

    const pdfBytes = database.efeitos.subidas.find((s) => s.path.endsWith("/report.pdf"))!.bytes;
    const text = await textDoPdf(pdfBytes);
    expect(
      text,
      "o relatório deixou de citar a cópia do art. 15.º, n.º 3 — ou o texto mudou de país",
    ).toContain("no ficheiro data.json que acompanha este relatório");

    const [email] = sent;
    expect(email!.text, "o PDF promete a cópia e o e-mail não leva a ligação").toContain(
      `https://storage.test/${BUCKET}/${ORG}/${ORDER}/data.json?token=1`,
    );

    expect(email!.text).toContain("A cópia dos seus dados pessoais (data.json) está em:");
    expect(email!.text).not.toContain("LGPD");
  });

  it("control: EMPTY payload continues generating a valid data.json, in the same package", async () => {
    d.collectExportData.mockImplementation(async () => payloadEmpty());

    const result = await processLgpdExport(event());
    expect(result.status).toBe("ok");

    const subida = database.efeitos.subidas.find((s) => s.path.endsWith("/data.json"));
    expect(subida, "sem dado, o arquivo deixou de existir — 'vazio' virou 'sem cópia'").toBeDefined();
    const file = JSON.parse(subida!.bytes.toString("utf-8")) as Record<string, unknown>;
    expect(file.contact).toBeNull();
    expect(file.messages_recent).toEqual([]);

    for (const key of ["request_id", "organization_id", "generated_at", "contact", "messages_recent", "consents"]) {
      expect(file, `o envelope perdeu "${key}" no caminho vazio`).toHaveProperty([key]);
    }

    const [email] = sent;
    expect(email!.text).toContain(`https://storage.test/${BUCKET}/${ORG}/${ORDER}/data.json?token=1`);

    const pdfBytes = database.efeitos.subidas.find((s) => s.path.endsWith("/report.pdf"))!.bytes;
    const text = await textDoPdf(pdfBytes);
    expect(text).toContain("Nenhum consentimento registrado");
  });
});
