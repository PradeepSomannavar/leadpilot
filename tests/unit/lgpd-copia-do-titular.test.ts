import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ admin: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mock.admin }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

import { dataSubjectCopy, WHAT_STAYS, TEAM_SECTIONS } from "@/lib/lgpd/copia-do-titular";
import { collectExportData, type ExportPayload } from "@/lib/lgpd/export-collector";


const SECTIONS_PROIBIDAS = ["conversation_notes", "case_chat_messages", "appointment_notices"];

const NOTAS: Array<[string, string]> = [
  ["sales", "notes"],
  ["passagens", "content"],
  ["contact_field_proposals", "motivo_recusa"],
  ["b2b.pessoa", "notes"],
  ["b2b.vinculos", "notes"],
];


const FIELDS_PROIBIDOS: Array<[string, string]> = [
  ["activities", "source_module"],
  ["appointments", "google_base_projection"],
  ["appointments", "google_conflict"],
  ["appointments", "google_pending_write"],
  ["appointments", "meeting_state"],
  ["case_events", "metadata"],
  ["cases", "title"],
  ["cases", "summary"],
  ["cases", "blocker"],
  ["demandas", "assunto"],
  ["passagens", "motor"],
  ["passagens", "origem"],
  ["passagens", "body"],
  ["honorarios_contratos", "repasse_advogado_pct"],
  ["meeting_deliveries", "run_after"],
  ["avisos_de_caso", "destino_mascarado"],
  ["avisos_de_caso", "erro_codigo"],
  ["avisos_de_caso", "tentativas"],
  ["prospecting_candidates", "error"],
  ["b2b.linhas_importadas", "error"],
];

type Obj = Record<string, unknown>;
const rows = (v: unknown): Obj[] =>
  Array.isArray(v) ? (v as Obj[]) : v && typeof v === "object" ? [v as Obj] : [];
const inPath = (root: Obj, path: string): Obj[] => {
  const [a, b] = path.split(".") as [string, string | undefined];
  return rows(b === undefined ? root[a] : (root[a] as Obj | undefined)?.[b]);
};


function payloadFull(): ExportPayload {
  return {
    request_id: "FICA-protocolo",
    organization_id: "FICA-org",
    organization_legal_name: "FICA-razao",
    generated_at: "2026-10-06T00:00:00.000Z",
    contact: {
      id: "SEGREDO-contato-id",
      name: "FICA-nome",
      custom_fields: { pedido_id: "FICA-dentro-do-jsonb" },
      source_metadata: { ad_id: "FICA-anuncio" },
    },
    messages_recent: [
      { id: "SEGREDO-msg-id", conversation_id: "SEGREDO-conv-id", body: "FICA-mensagem" },
    ],
    leads: [{ id: "SEGREDO-l", pipeline_id: "SEGREDO-p", stage_id: "SEGREDO-s", title: "FICA-lead" }],
    orders: [{ id: "SEGREDO-o", external_id: "FICA-pedido-da-loja", status: "paid" }],
    activities: [{ id: "SEGREDO-a", lead_id: "SEGREDO-al", type: "FICA-tipo", source_module: "SEGREDO-modulo" }],
    appointments: [
      {
        id: "SEGREDO-ag",
        title: "FICA-consulta",
        notes: "FICA-anotacao-que-o-pdf-imprime",
        meeting_url: "FICA-link",
        google_base_projection: { x: "SEGREDO-g1" },
        google_conflict: { x: "SEGREDO-g2" },
        google_pending_write: { x: "SEGREDO-g3" },
        meeting_state: "SEGREDO-estado",
      },
    ],
    sales: [{ id: "SEGREDO-v", number: 7, notes: "NOTA-comanda", cancel_reason: "FICA-cancelou" }],

    cases: [
      {
        id: "SEGREDO-caso",
        conversation_id: "SEGREDO-caso-conv",
        status: "FICA-resolved",
        title: "IA-DIGITOU-titulo-do-caso",
        summary: "IA-DIGITOU-resumo-do-caso",
        blocker: "IA-DIGITOU-bloqueio-do-caso",
        source: "FICA-agent",
        opened_at: "FICA-abriu",
      },
    ],

    demandas: [
      { id: "SEGREDO-dm", agent_case_id: "SEGREDO-dmc", assunto: "IA-DIGITOU-titulo-do-caso", estado: "FICA-resolvida" },
    ],
    case_events: [
      {
        id: "SEGREDO-ce",
        case_id: "SEGREDO-cec",
        kind: "FICA-opened",
        actor_kind: "agent",
        metadata: { destino_mascarado: "SEGREDO-plantao", entrega_id: "SEGREDO-ent" },
      },


      { kind: "agent_noted", actor_kind: "agent", body: "IA-DIGITOU-nota-do-caso", created_at: "FICA-quando-anotou" },

      { kind: "lead_provided", actor_kind: "lead", body: "FICA-o-que-ele-informou" },

      { id: "SEGREDO-ch", actor_kind: "human", human_action: "FICA-resolved", body: "NOTA-de-quem-resolveu" },
    ],
    honorarios_contratos: [
      { id: "SEGREDO-hc", lead_id: "SEGREDO-hcl", modelo: "FICA-modelo", repasse_advogado_pct: "SEGREDO-repasse" },
    ],
    meeting_deliveries: [
      { id: "SEGREDO-md", status: "FICA-enviado", run_after: "SEGREDO-fila", appointment_id: "SEGREDO-mda" },
    ],
    contact_field_proposals: [
      { id: "SEGREDO-cfp", campo: "FICA-campo", trecho: "FICA-trecho", motivo_recusa: "NOTA-recusa" },
    ],
    appointment_notices: [{ id: "SEGREDO-an", title: "SEGREDO-aviso-da-central" }],


    passagens: [
      {
        id: "SEGREDO-pa",
        conversation_id: "SEGREDO-pac",
        caso_id: "SEGREDO-paca",
        motor: "SEGREDO-motor",
        origem: "caso_escalado",
        motivo_codigo: "FICA-motivo",
        title: "FICA-o-que-ele-quer",
        body: 'SEGREDO-narrativa: A pessoa que escalou escreveu: "NOTA-razao-de-quem-escalou"',
        notes: "FICA-ultimas-palavras-do-cliente",
        content: "NOTA-razao-de-quem-escalou",
        tentativas: ["FICA-tentativa"],
      },
      {
        id: "SEGREDO-pa2",
        motor: "SEGREDO-motor",
        origem: "ferramenta_do_modelo",
        motivo_codigo: "FICA-motivo-da-ia",
        body: 'SEGREDO-narrativa: Quem passou escreveu: "IA-DIGITOU-por-que"',


        title: "IA-DIGITOU-cliente-quer",
        content: "IA-DIGITOU-por-que",
        tentativas: [{ o_que: "IA-DIGITOU-o-que-tentei", desfecho: "IA-DIGITOU-desfecho" }],
        notes: "FICA-palavras-dele-na-passagem-da-ia",
      },
      {


        origem: "mcp_externo",
        motivo_codigo: "FICA-motivo-do-mcp",
        body: "SEGREDO-narrativa-do-mcp",
        title: "IA-DIGITOU-cliente-quer-mcp",
        content: "IA-DIGITOU-reason-mcp",
        tentativas: [{ o_que: "IA-DIGITOU-o-que-tentei-mcp" }],
      },
    ],
    avisos_de_caso: [
      {
        id: "SEGREDO-av",
        case_id: "SEGREDO-avc",
        destino_mascarado: "SEGREDO-fone-funcionario",
        erro_codigo: "SEGREDO-erro",
        tentativas: "SEGREDO-n",
        status: "FICA-entregue",
      },
    ],
    prospecting_candidates: [
      { id: "SEGREDO-pc", campaign_id: "SEGREDO-pcc", place_id: "SEGREDO-place", error: "SEGREDO-e", phone: "FICA-fone" },
    ],
    conversation_notes: [
      {
        id: "SEGREDO-cn",
        conversation_id: "SEGREDO-cnc",
        body: "NOTA-nota-interna",
        media_storage_path: "SEGREDO-caminho-do-anexo",
        media_mime: "SEGREDO-mime",
        media_size_bytes: 12345,
        created_at: "NOTA-data-da-nota",
        created_by_name: "SEGREDO-funcionario",
      },
    ],
    case_chat_messages: [{ id: "y", body: "SEGREDO-chat-interno" }],
    ai_agent_runs: [
      {
        id: "SEGREDO-run",
        created_at: "FICA-quando-a-ia-rodou",
        tool_calls: [
          {
            step: 1,
            tool_calls: [
              {
                tool_name: "FICA-crm_book_appointment",
                args: {
                  owner_user_id: "SEGREDO-funcionario-uuid",
                  lead_id: "SEGREDO-args-lead",
                  texto: "SEGREDO-args",
                  repasse: { target_user_id: "SEGREDO-alvo-do-repasse" },
                },
              },
              { tool_name: "FICA-crm_search_contacts", args: { query: "SEGREDO-nome-de-outro-cliente" } },
              {
                tool_name: "FICA-handoff_to_human",
                args: { reason: "SEGREDO-razao-para-a-equipe", attempted: "SEGREDO-o-que-a-ia-tentou" },
                result: "SEGREDO-resultado",
              },
            ],
          },
        ],
      },
    ],
    b2b: {
      pessoa: { id: "SEGREDO-pe", full_name: "FICA-pessoa", notes: "NOTA-b2b" },
      vinculos: [{ company_id: "SEGREDO-co", job_title: "FICA-cargo", notes: "NOTA-vinculo" }],
      linhas_importadas: [
        { id: "SEGREDO-li", batch_id: "SEGREDO-lote", raw_data: { nome: "FICA-planilha" }, error: "SEGREDO-imp" },
      ],
    },
  } as unknown as ExportPayload;
}

const COUNTRIES = ["BR", "PT"] as const;

describe("the holder file (data.json)", () => {
  it.each(COUNTRIES)("%s: does not include any section or field from the prohibited list", (country) => {
    const copy = dataSubjectCopy(payloadFull(), country);
    for (const section of SECTIONS_PROIBIDAS.filter((s) => country === "BR" || s !== "conversation_notes"))
      expect(copy, section).not.toHaveProperty(section);
    for (const [section, field] of FIELDS_PROIBIDOS) {
      const ls = inPath(copy, section);
      expect(ls.length, `${section}: a seção sumiu do teste`).toBeGreaterThan(0);
      for (const l of ls) expect(l, `${section}.${field}`).not.toHaveProperty(field);
    }
  });

  it.each(COUNTRIES)("%s: does not have any bank key — and nothing marked SECRET, anywhere", (country) => {
    const copy = dataSubjectCopy(payloadFull(), country);
    const sections = Object.entries(copy).flatMap(([k, v]) =>
      k === "b2b" ? Object.values(v as Obj).flatMap(rows) : rows(v),
    );
    for (const l of sections)
      for (const field of Object.keys(l))
        expect(field === "id" || (field.endsWith("_id") && field !== "external_id"), field).toBe(false);
    expect(JSON.stringify(copy).match(/SEGREDO[^"]*/g) ?? []).toEqual([]);
  });

  it.each(COUNTRIES)("%s: takes what belongs to the holder, including the key within his jsonb", (country) => {
    const everything = JSON.stringify(payloadFull());
    const copy = JSON.stringify(dataSubjectCopy(payloadFull(), country));
    const stays = everything.match(/FICA-[a-z_-]+/g)!;
    expect(stays.length).toBeGreaterThan(20);
    for (const brand of stays) expect(copy, brand).toContain(brand);
  });

  it.each(COUNTRIES)("%s: does not change the payload from which the PDF is drawn", (country) => {
    const data = payloadFull();
    const before = structuredClone(data);
    dataSubjectCopy(data, country);
    expect(data).toEqual(before);
  });

  it("the worker uploads a copy of the organization's country, draws the PDF of the payload and signs the link for the entire country", () => {
    const source = readFileSync(join(__dirname, "..", "..", "workers", "lgpd-export-worker.ts"), "utf8");

    expect(source).toContain("dataSubjectFileParts(data, perfil.codigo)");
    expect(source).toContain("renderLgpdPdf(data,");
    expect(source).toContain(".createSignedUrl(jsonPath, expiresInSec)");

    expect(source).not.toContain("DEFAULT_COUNTRY");


    expect(source).not.toContain("JSON.stringify(dataSubjectCopy(");
    expect(source).not.toContain("Buffer.from(JSON.stringify(");
  });
});

describe("doc 110 — the owner's three responses", () => {
  it.each(COUNTRIES)(
    "1A (%s): the name of the AI actions and when it ran; nothing she typed",
    (country) => {
      const copy = dataSubjectCopy(payloadFull(), country);
      const [run] = rows(copy.ai_agent_runs);
      expect(run).toEqual({
        created_at: "FICA-quando-a-ia-rodou",
        tool_calls: [
          {
            step: 1,
            tool_calls: [
              { tool_name: "FICA-crm_book_appointment" },
              { tool_name: "FICA-crm_search_contacts" },
              { tool_name: "FICA-handoff_to_human" },
            ],
          },
        ],
      });
    },
  );

  it("3A: in Brazil none of the team's six notes about him come out (doc 103)", () => {
    const copy = dataSubjectCopy(payloadFull(), "BR");
    expect(copy).not.toHaveProperty("conversation_notes");
    for (const [section, field] of NOTAS)
      for (const l of inPath(copy, section)) expect(l, `${section}.${field}`).not.toHaveProperty(field);
    expect(JSON.stringify(copy).match(/NOTA-[a-z-]+/g) ?? []).toEqual([]);
  });

  it("3A: in Portugal, the six notes come out with the text and date, without the name of the person who wrote it or the attachment", () => {
    const copy = dataSubjectCopy(payloadFull(), "PT");
    const text = JSON.stringify(copy);
    for (const note of JSON.stringify(payloadFull()).match(/NOTA-[a-z-]+/g)!) expect(text, note).toContain(note);
    expect(copy.conversation_notes).toEqual([{ body: "NOTA-nota-interna", created_at: "NOTA-data-da-nota" }]);
    for (const [section, field] of NOTAS)
      expect(inPath(copy, section).some((l) => field in l), `${section}.${field}`).toBe(true);

    expect(text).not.toContain("SEGREDO-funcionario");
    expect(text).not.toContain("SEGREDO-caminho-do-anexo");
  });

  it.each(COUNTRIES)(
    "1A (%s): the `por_que` that the AI wrote when calling an attendant does not return through the passage, nor through the narrative",
    (country) => {
      const copy = dataSubjectCopy(payloadFull(), country);
      const passages = rows(copy.passagens);
      expect(passages[1]).toEqual({
        motivo_codigo: "FICA-motivo-da-ia",
        notes: "FICA-palavras-dele-na-passagem-da-ia",
      });
      expect(passages[2]).toEqual({ motivo_codigo: "FICA-motivo-do-mcp" });
      for (const p of passages) expect(p).not.toHaveProperty("body");
      expect(JSON.stringify(copy).match(/IA-DIGITOU[^"]*/g) ?? []).toEqual([]);
    },
  );

  it.each(COUNTRIES)(
    "1A (%s): in the passage that the AI did not type, the order in one line is",
    (country) => {
      const [escalado] = rows(dataSubjectCopy(payloadFull(), country).passagens);
      expect(escalado).toMatchObject({ title: "FICA-o-que-ele-quer", tentativas: ["FICA-tentativa"] });
    },
  );

  it.each(COUNTRIES)(
    "1A (%s): what the AI typed in the case — when opening, in the note, at closing — does not come back; what he reported remains",
    (country) => {
      const copy = dataSubjectCopy(payloadFull(), country);
      expect(rows(copy.cases)).toEqual([{ status: "FICA-resolved", source: "FICA-agent", opened_at: "FICA-abriu" }]);
      expect(rows(copy.demandas)).toEqual([{ estado: "FICA-resolvida" }]);
      const events = rows(copy.case_events);
      expect(events[1]).toEqual({ kind: "agent_noted", actor_kind: "agent", created_at: "FICA-quando-anotou" });
      expect(events[2]).toEqual({ kind: "lead_provided", actor_kind: "lead", body: "FICA-o-que-ele-informou" });
      expect(JSON.stringify(copy).match(/IA-DIGITOU[^"]*/g) ?? []).toEqual([]);
    },
  );

  it("3A: a country without a decision follows Brazil, not Portugal", () => {
    expect(dataSubjectCopy(payloadFull(), "XI")).toEqual(dataSubjectCopy(payloadFull(), "BR"));
  });
});

const ORG = "org-a";
const OTHER_ORG = "org-b";
const CONTACT = "contato-a";
const OTHER_CONTACT = "contato-b";

type Row = Record<string, unknown>;
let database: Record<string, Row[]>;


function query(table: string): unknown {
  const eqs: [string, unknown][] = [];
  const ins: [string, unknown[]][] = [];
  let columns = "";
  let range: [number, number] = [0, Number.MAX_SAFE_INTEGER];
  const runLocal = async () => {
    const data = (database[table] ?? [])
      .filter((r) => eqs.every(([k, v]) => r[k] === v))
      .filter((r) => ins.every(([k, vs]) => vs.includes(r[k])))
      .slice(range[0], range[1] + 1)
      .map((r) =>
        columns.includes("*") || columns === ""
          ? r
          : Object.fromEntries(columns.split(",").map((c) => c.trim()).map((c) => [c, r[c]])),
      );
    return { data, error: null, count: data.length };
  };
  const q: unknown = new Proxy(
    {},
    {
      get(_, prop) {
        if (prop === "then")
          return (ok: (v: unknown) => unknown, error: (e: unknown) => unknown) => runLocal().then(ok, error);
        if (prop === "maybeSingle" || prop === "single")
          return async () => {
            const r = await runLocal();
            return { ...r, data: r.data[0] ?? null };
          };
        if (prop === "select")
          return (c: string) => {
            columns = c;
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
            range = [range[0], range[0] + n - 1];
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

const row = (owner: { org: string; contato: string }, extra: Row): Row => ({
  organization_id: owner.org,
  contact_id: owner.contato,
  created_at: "2026-10-01T00:00:00Z",
  ...extra,
});

beforeEach(() => {
  const my = { org: ORG, contato: CONTACT };
  const doNeighbor = { org: ORG, contato: OTHER_CONTACT };
  const ofOtherOrg = { org: OTHER_ORG, contato: CONTACT };
  database = {
    organizations: [{ id: ORG, legal_name: "Empresa A", display_name: "A", dpo_email: null }],
    contacts: [
      { id: CONTACT, organization_id: ORG, name: "MEU-nome", created_at: "2026-01-01T00:00:00Z" },
      { id: CONTACT, organization_id: OTHER_ORG, name: "OUTRA-ORG-nome", created_at: "2026-01-01T00:00:00Z" },
    ],
    conversations: [
      row(my, { id: "conv-meu", status: "open", channel: "whatsapp" }),
      row(doNeighbor, { id: "conv-vizinho", status: "open", channel: "whatsapp" }),
      row(ofOtherOrg, { id: "conv-outra-org", status: "open", channel: "whatsapp" }),
    ],
    messages: [
      row(my, { id: "m1", conversation_id: "conv-meu", body: "MEU-mensagem", direction: "in" }),
      row(doNeighbor, { id: "m2", conversation_id: "conv-vizinho", body: "VIZINHO-mensagem", direction: "in" }),
      row(ofOtherOrg, { id: "m3", conversation_id: "conv-outra-org", body: "OUTRA-ORG-mensagem", direction: "in" }),
    ],
    crm_leads: [
      row(my, { id: "l1", title: "MEU-lead" }),
      row(doNeighbor, { id: "l2", title: "VIZINHO-lead" }),
      row(ofOtherOrg, { id: "l3", title: "OUTRA-ORG-lead" }),
    ],
    lead_notes: [
      row(my, { id: "n1", headline: "MEU-memoria", body: "MEU-memoria-corpo" }),
      row(doNeighbor, { id: "n2", headline: "VIZINHO-memoria", body: "x" }),
      row(ofOtherOrg, { id: "n3", headline: "OUTRA-ORG-memoria", body: "x" }),
    ],
  };
  mock.admin.mockReturnValue({ from: query, rpc: async () => ({ data: null, error: null }) });
});

describe("isolation of the holder's file", () => {
  it("takes what is his and nothing from any other contact or organization", async () => {
    const data = await collectExportData({
      organizationId: ORG,
      requestId: "pedido-1",
      contactId: CONTACT,
      externalCustomerId: null,
      pais: "BR",
    });
    const file = JSON.stringify(dataSubjectCopy(data, "BR"));
    for (const my of ["MEU-nome", "MEU-mensagem", "MEU-lead", "MEU-memoria"]) expect(file, my).toContain(my);
    expect(file.match(/(VIZINHO|OUTRA-ORG)-[a-z-]+/g) ?? []).toEqual([]);
  });

  it("2A: in Brazil the file contains ALL its messages and the list of sections at the limit", async () => {

    const myLocal = Array.from({ length: 1234 }, (_, i) =>
      row({ org: ORG, contato: CONTACT }, { id: `mm${i}`, conversation_id: "conv-meu", body: `MEU-${i}` }),
    );
    database.messages = [...(database.messages ?? []), ...myLocal];
    const data = await collectExportData({
      organizationId: ORG,
      requestId: "pedido-1",
      contactId: CONTACT,
      externalCustomerId: null,
      pais: "BR",
    });
    const copy = dataSubjectCopy(data, "BR");
    expect(copy.messages_recent, "a amostra do PDF não muda").toHaveLength(100);
    const corpos = rows(copy.messages_completas).map((m) => m.body);
    expect(corpos, "o recorte de 100 voltou").toHaveLength(1235);
    expect(corpos).toContain("MEU-mensagem");
    expect(corpos).toContain("MEU-1233");
    expect(corpos.filter((b) => /VIZINHO|OUTRA-ORG/.test(String(b)))).toEqual([]);
    expect(copy.secoes_no_limite, "o aviso das seções no limite").toEqual([]);
  });

  it("every section that the collector returns has been decided: it goes to the holder or leaves, with the reason", async () => {
    const data = await collectExportData({
      organizationId: ORG,
      requestId: "pedido-1",
      contactId: CONTACT,
      externalCustomerId: null,
      pais: "PT",
    });
    const decided = new Set([...Object.keys(WHAT_STAYS), ...Object.keys(TEAM_SECTIONS)]);
    const full = JSON.parse(
      readFileSync(join(__dirname, "..", "fixtures", "lgpd-brasil-antes-do-doc88", "data-cheio.json"), "utf8"),
    ) as Obj;
    const sections = new Set([...Object.keys(data), ...Object.keys(full), ...Object.keys(payloadFull())]);
    expect(sections.size).toBeGreaterThan(40);
    expect([...sections].filter((s) => !decided.has(s))).toEqual([]);
  });
});
