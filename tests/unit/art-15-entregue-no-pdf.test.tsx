import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

const database = vi.hoisted(() => ({
  org: {} as Record<string, unknown>,
  mensagens: [] as Array<Record<string, unknown>>,
  agentes: [] as Array<Record<string, unknown>>,
  conversas: [] as Array<Record<string, unknown>>,
}));

vi.mock("@sentry/nextjs", () => ({ captureMessage: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/email/roteador", () => ({
  sendEmail: vi.fn(async () => ({ ok: true, id: "m1" })),
}));

vi.mock("@/lib/supabase/admin", () => {
  const rowsLocal = (table: string): Array<Record<string, unknown>> =>
    table === "organizations"
      ? [database.org]
      : table === "messages"
        ? database.mensagens
        : table === "ai_agents"
          ? database.agentes
          : table === "conversations"
            ? database.conversas
            : [];
  const ofValue = (table: string) => {
    const rows = rowsLocal(table);
    const state = { offset: 0, size: undefined as number | undefined, head: false };
    const q: Record<string, unknown> = {
      select: (cols: string, opts?: { head?: boolean }) => {
        state.head = Boolean(opts?.head);
        return q;
      },
      eq: () => q,
      in: () => q,
      or: () => q,
      order: () => q,
      limit: (n: number) => {
        state.size = n;
        return q;
      },
      range: (a: number, b: number) => {
        state.offset = a;
        state.size = b - a + 1;
        return q;
      },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      single: async () => ({ data: rows[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => {
        const slice =
          state.size === undefined ? rows : rows.slice(state.offset, state.offset + state.size);
        return Promise.resolve({
          data: state.head ? [] : slice,
          error: null,
          count: rows.length,
        }).then(ok, ko);
      },
    };
    return q;
  };
  return {
    createAdminClient: () => ({ from: ofValue, rpc: async () => ({ data: null, error: null }) }),
  };
});

import { COUNTRY_PROFILES, countryProfile, type CountryProfile } from "@/lib/legal/perfil-do-pais";
import { sendEmail } from "@/lib/email/roteador";
import { sendExportEmail } from "@/lib/lgpd/email-delivery";
import { collectExportData, type ExportPayload } from "@/lib/lgpd/export-collector";
import { LgpdExportPdf } from "@/lib/lgpd/pdf-renderer";


const TOTAL_MESSAGES = 120;

const SETTINGS_FILLED = {
  art15: {
    finalidades: "Atendimento ao cliente, gestão de pedidos e faturação.",
    destinatarios: "Prestadores de serviços de alojamento e de envio de e-mail, dentro da UE.",
    prazo_conservacao: "5 anos depois do último contacto.",
  },
};

function org(country: string | null, settings?: unknown) {
  database.org = {
    legal_name: "Clínica Bem Viver, Lda.",
    display_name: "Bem Viver",
    dpo_email: "dpo@bv.test",
    country,
    timezone: country === "PT" ? "Europe/Lisbon" : "America/Sao_Paulo",
    ...(settings === undefined ? {} : { settings }),
  };
}

beforeEach(() => {
  database.mensagens = Array.from({ length: TOTAL_MESSAGES }, (_, i) => ({
    id: `m${i}`,
    conversation_id: "cv1",
    direction: i % 2 === 0 ? "inbound" : "outbound",
    type: "text",
    status: "delivered",
    body: `mensagem ${i}`,
    media_url: null,
    media_derived_text: null,
    sent_at: null,
    created_at: `2026-09-${String((i % 28) + 1).padStart(2, "0")}T10:00:00.000Z`,
  }));
  database.conversas = [];
  database.agentes = [

    agent({ id: "a1", name: "Agente de Atendimento", operation_mode: "automatic" }),
    agent({ id: "a2", name: "Agente Assistente", operation_mode: "assisted" }),
    agent({ id: "a3", name: "Agente Arquivado", archived_at: "2026-02-01T00:00:00.000Z" }),
    agent({ id: "a4", name: "Agente Pausado", paused_at: "2026-02-01T00:00:00.000Z" }),

    agent({ id: "a5", name: "Agente Rascunho", is_active: true, published_version_id: null }),
  ];
});

afterEach(() => {
  delete COUNTRY_PROFILES.XI;
});

function agent(fields: Record<string, unknown>): Record<string, unknown> {
  return {
    kind: "mcp_agent",
    is_active: false,
    operation_mode: "automatic",
    paused_at: null,
    published_version_id: "v1",
    archived_at: null,
    created_at: "2026-01-01T00:00:00.000Z",
    ...fields,
  };
}


function bulletH(payload: ExportPayload): string {
  expect(payload.art15, "o bloco do art. 15.º sumiu do data.json").toBeDefined();
  return payload.art15!.decisoes_automatizadas;
}

async function coleta(country: string | null, settings?: unknown): Promise<ExportPayload> {
  org(country, settings);
  return collectExportData({
    organizationId: "org-1",
    requestId: "r1",
    contactId: "c1",
    externalCustomerId: null,
  });
}

function texts(inValue: ReactNode): string[] {
  if (inValue === null || inValue === undefined || typeof inValue === "boolean") return [];
  if (typeof inValue === "string") return [inValue];
  if (typeof inValue === "number") return [String(inValue)];
  if (Array.isArray(inValue)) return inValue.flatMap(texts);
  const el = inValue as ReactElement<{ children?: ReactNode }>;
  if (el.props && "children" in el.props) return texts(el.props.children);
  return [];
}


function pdf(payload: ExportPayload): string {
  return texts(LgpdExportPdf({ data: payload })).join(" ").replace(/\s+/g, " ");
}

describe("art. 15th, no. 1 — paragraph by paragraph in PDF", () => {
  it("Portugal: delivery a), c), d), e), f) and h) with the profile authority", async () => {
    const payload = await coleta("PT", SETTINGS_FILLED);
    expect(payload.art15, "o bloco do art. 15.º sumiu do data.json").toBeDefined();
    const everything = pdf(payload);


    expect(everything).toContain("a) Finalidades:");
    expect(everything).toContain("Atendimento ao cliente, gestão de pedidos e faturação.");
    expect(everything).toContain("c) Recipients:");
    expect(everything).toContain("Prestadores de serviços de alojamento e de envio de e-mail, dentro da UE.");
    expect(everything).toContain("d) Retention:");
    expect(everything).toContain("5 anos depois do último contacto.");


    expect(everything).toContain("e) Direitos");
    expect(everything).toContain("The right to ask the controller to rectify or erase your personal data and to restrict the processing concerning you, as well as the right to object to that processing (Articles 16, 17, 18 and 21 of the GDPR).");
    expect(everything).toContain("The right to ask the controller to rectify or erase your personal data and to restrict the processing concerning you, as well as the right to object to that processing (Articles 16, 17, 18 and 21 of the GDPR).");


    expect(everything).toContain("f) Complaint to a supervisory authority");
    expect(everything).toContain("National Data Protection Commission (CNPD)");
    expect(everything).toContain("https://www.cnpd.pt");


    expect(everything).toContain("h) Automated decisions");
    expect(everything).toContain("Agente de Atendimento");
    expect(everything).not.toContain("Agente Arquivado");
    expect(everything).not.toContain("Agente Pausado");
    expect(everything).not.toContain("Agente Rascunho");


    expect(everything).toContain("data.json");
    expect(everything).toContain("Art. 15(3)");
    expect(everything).toContain("being processed, in a commonly used electronic format");
    expect(everything).toContain("secoes_no_limite");
    expect(everything).not.toMatch(/complete copy|structured format/i);
  });

  it("Portugal: without the person responsible filling it out, each item says that it was not informed", async () => {
    const payload = await coleta("PT");
    const everything = pdf(payload);

    expect(
      everything.match(/not provided by the controller/g),
      "as 3 alíneas vazias",
    ).toHaveLength(3);

    expect(everything).not.toContain("Atendimento ao cliente");
  });

  it("Brazil: without the art. 15th in PDF; data.json takes all messages (doc 110, 2A)", async () => {
    const payload = await coleta(null, SETTINGS_FILLED);
    expect(payload.art15).toBeUndefined();
    const everything = pdf(payload);
    expect(everything).not.toContain("h) Automated decisions");
    expect(everything).not.toContain("Art. 15(3)");
    expect(everything).not.toContain("CNPD");
    expect(everything, "o PDF brasileiro não cita a ressalva").not.toContain("secoes_no_limite");
    expect(Object.keys(payload)).not.toContain("art15");
    expect(payload.messages_recent).toHaveLength(100);
    expect(payload.messages_completas, "o Brasil ficou no recorte de 100").toHaveLength(TOTAL_MESSAGES);
  });

  it("country without revised citation does not inherit the GDPR list nor Portugal's CNPD", async () => {
    COUNTRY_PROFILES.XI = {
      ...countryProfile("PT"),
      codigo: "XI",
      nome: "Xistão",
      lei: null,
    } as CountryProfile;
    org("XI", SETTINGS_FILLED);
    const payload = await collectExportData({
      organizationId: "org-1",
      requestId: "r1",
      contactId: "c1",
      externalCustomerId: null,
    });
    expect(payload.art15).toBeUndefined();
    expect(pdf(payload)).not.toContain("CNPD");
  });
});

describe("art. 15th, no. 1, al. h) — only what the system knows", () => {
  it("agent published with is_active:false in automatic mode: says it responds alone", async () => {
    database.agentes = [agent({ id: "a1", name: "Agente de Atendimento" })];
    const h = bulletH(await coleta("PT"));
    expect(h).toContain("1 AI assistant(s) automatically reply to your messages: Agente de Atendimento.");
    expect(h).not.toContain("suggest replies");

    expect(h).not.toContain("não decide por si só");
    expect(h).not.toMatch(/^Yes\./);
    expect(h).toContain("22), it's the controller who informs you.");
  });

  it("assisted mode only: AI suggests and a person decides", async () => {
    database.agentes = [agent({ id: "a2", name: "Agente Assistente", operation_mode: "assisted" })];
    const h = bulletH(await coleta("PT"));
    expect(h).toContain("1 AI assistant(s) suggest replies that a person reviews and decides to send: Agente Assistente.");
    expect(h).not.toContain("automatically reply");
  });

  it("both modes at the same time: each agent in the sentence in their own way", async () => {
    const h = bulletH(await coleta("PT"));
    expect(h).toContain("1 AI assistant(s) automatically reply to your messages: Agente de Atendimento.");
    expect(h).toContain("1 AI assistant(s) suggest replies that a person reviews and decides to send: Agente Assistente.");
  });

  it("no agent live (paused, archived, draft with is_active:true): no assistant responding", async () => {
    database.agentes = database.agentes.filter((a) => ["a3", "a4", "a5"].includes(a.id as string));
    const h = bulletH(await coleta("PT"));
    expect(h).toBe("There's no AI assistant replying to your messages in this organization.");

    expect(h).not.toMatch(/perfil|decisão/i);
  });
});

describe("art. 15th, no. 3 — the copy", () => {
  it("data.json declares the sections that hit the line ceiling", async () => {
    database.conversas = Array.from({ length: 500 }, (_, i) => ({ id: `cv${i}`, is_group: false }));
    const full = await coleta("PT");
    expect(full.secoes_no_limite).toEqual(["conversations"]);

    database.conversas = [{ id: "cv1", is_group: false }];
    const folgado = await coleta("PT");
    expect(folgado.secoes_no_limite, "nenhuma seção no teto é lista vazia, não ausência").toEqual([]);


    database.conversas = Array.from({ length: 500 }, (_, i) => ({ id: `cv${i}`, is_group: false }));
    expect((await coleta(null)).secoes_no_limite).toEqual(["conversations"]);
  });

  it("data.json takes ALL messages, compared to the 100 in the PDF clipping", async () => {
    const payload = await coleta("PT");
    expect(payload.messages_recent).toHaveLength(100);
    expect(payload.messages_completas, "a cópia completa ficou no recorte").toHaveLength(
      TOTAL_MESSAGES,
    );
    expect(payload.messages_count_total).toBe(TOTAL_MESSAGES);
    expect(payload.messages_completas!.map((m) => m.id)).toContain("m119");
  });

  it("the email to the holder delivers the data.json link (outside Brazil)", async () => {
    await sendExportEmail({
      to: "titular@x.test",
      requestId: "3f2a9c10-0000-4000-8000-000000000001",
      signedUrl: "https://storage.test/report.pdf?token=abc",
      signedUrlDados: "https://storage.test/data.json?token=abc",
      expiresAt: new Date("2026-10-08T12:00:00.000Z"),
      marca: { nome: "Bem Viver", logoUrl: null, accent: "#2f6f4e", accentFg: "#fff", origens: { nome: "banco", cor: "banco" } },
      perfil: countryProfile("PT"),
      fuso: "Europe/Lisbon",
    });
    const sent = (sendEmail as unknown as Mock).mock.calls[0]![0] as {
      text: string;
      html: string;
    };
    for (const body of [sent.text, sent.html]) {
      expect(body).toContain("data.json");
      expect(body).toContain("https://storage.test/data.json?token=abc");
    }
    expect(sent.text).toContain("The copy of your personal data (data.json) is at:");
    for (const body of [sent.text, sent.html]) {
      expect(body).not.toMatch(/complete copy|structured format/i);
    }
  });
});
