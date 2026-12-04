// @vitest-environment node
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { extractPdfText } from "@/lib/ai/rag/extractors/pdf";
import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/users/nome-do-atendente", () => ({ nomesDosAtendentes: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(), isServiceRoleConfigured: () => true }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/i18n/dicionario", () => ({ traduzir: (text: string) => text }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/propostas/marca-da-organizacao-para-pdf", () => ({
  marcaDaOrganizacaoParaPdf: vi.fn(async () => ({
    appName: "Clínica Bem Viver",
    accentHex: "#0f766e",
    logoUrl: null,
  })),
}));

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { audit } from "@/lib/audit";

import { IDIOMA_PADRAO, type Idioma } from "@/lib/i18n/idiomas";

import {
  LIMITE_DE_MENSAGENS,
  linhasDoHistorico,
  montarPdfDaConversa,
  type ConversaParaPdf,
  type MensagemParaPdf,
} from "./exporta-pdf";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const CONV_ID = "33333333-3333-4333-8333-333333333333";
const CONTACT_ID = "44444444-4444-4444-8444-444444444444";
const ATTENDANT_ID = "11111111-1111-4111-8111-111111111111";

const t = (textLocal: string) => textLocal;

const conversation: ConversaParaPdf = {
  id: CONV_ID,
  channel: "whatsapp",
  status: "open",
  created_at: "2026-08-31T10:00:00.000Z",
  contato: { name: "José da Silva", display_name: null, phone_number: "+5511999990000" },
};

function threeMessages(): MensagemParaPdf[] {
  const base = { type: "text", media_derived_text: null, edited_at: null, revoked_at: null, metadata: {} };
  return [
    {
      ...base,
      id: "m3",
      direction: "outbound",
      body: "Terceira mensagem do atendente",
      sent_via: "user",
      sent_by_user_id: ATTENDANT_ID,
      sent_at: "2026-09-01T12:05:00.000Z",
      created_at: "2026-09-01T12:05:00.000Z",
    },
    {
      ...base,
      id: "m1",
      direction: "inbound",
      body: "Primeira mensagem do cliente",
      sent_via: "external_device",
      sent_by_user_id: null,
      sent_at: "2026-09-01T12:00:00.000Z",
      created_at: "2026-09-01T12:00:00.000Z",
    },
    {
      ...base,
      id: "m2",
      direction: "inbound",
      body: "Segunda mensagem do cliente",
      sent_via: "external_device",
      sent_by_user_id: null,
      sent_at: "2026-09-01T12:02:00.000Z",
      created_at: "2026-09-01T12:02:00.000Z",
    },
  ];
}

const namesOfUsers: Map<string, string | null> = new Map([[ATTENDANT_ID, "Ana Souza"]]);

type Row = Record<string, unknown>;

function customerFake(
  adjust: (tables: Record<string, Row[]>) => void = () => {},
  errorIn: string | null = null,
  afterRead?: (table: string, filters: ReadonlyArray<[string, unknown]>) => void,
): SupabaseClient {
  const tablesLocal: Record<string, Row[]> = {
    organizations: [
      {
        id: ORG_ID,
        legal_name: "Clínica Bem Viver LTDA",
        display_name: "Clínica Bem Viver",
        timezone: "America/Sao_Paulo",
      },
    ],
    conversations: [
      {
        id: CONV_ID,
        organization_id: ORG_ID,
        contact_id: CONTACT_ID,
        channel: "whatsapp",
        status: "open",
        created_at: "2026-08-31T10:00:00.000Z",
      },
    ],
    contacts: [
      {
        id: CONTACT_ID,
        organization_id: ORG_ID,
        name: "José da Silva",
        display_name: null,
        phone_number: "+5511999990000",
      },
    ],
    messages: [
      {
        id: "m3",
        organization_id: ORG_ID,
        conversation_id: CONV_ID,
        direction: "outbound",
        type: "text",
        body: "Terceira mensagem do atendente",
        sent_via: "user",
        sent_by_user_id: ATTENDANT_ID,
        sent_at: "2026-09-01T12:05:00.000Z",
        created_at: "2026-09-01T12:05:00.000Z",
        metadata: {},
      },
      {
        id: "m2",
        organization_id: ORG_ID,
        conversation_id: CONV_ID,
        direction: "inbound",
        type: "text",
        body: "Segunda mensagem do cliente",
        sent_via: "external_device",
        sent_by_user_id: null,
        sent_at: "2026-09-01T12:02:00.000Z",
        created_at: "2026-09-01T12:02:00.000Z",
        metadata: {},
      },
      {
        id: "m1",
        organization_id: ORG_ID,
        conversation_id: CONV_ID,
        direction: "inbound",
        type: "text",
        body: "Primeira mensagem do cliente",
        sent_via: "external_device",
        sent_by_user_id: null,
        sent_at: "2026-09-01T12:00:00.000Z",
        created_at: "2026-09-01T12:00:00.000Z",
        metadata: {},
      },
    ],
  };

  adjust(tablesLocal);

  const create = (tableLocal: string) => {
    const filtersLocal: Array<[string, unknown]> = [];
    const denied: Array<[string, unknown]> = [];
    const sortLocal: Array<{ campo: string; asc: boolean }> = [];
    let limitLocal: number | null = null;

    const selectLocal = (): Row[] => {
      let output = (tablesLocal[tableLocal] ?? []).filter(
        (l) => filtersLocal.every(([c, v]) => l[c] === v) && denied.every(([c, v]) => l[c] !== v),
      );
      if (sortLocal.length > 0) {
        output = [...output].sort((a, b) => {
          for (const orderLocal of sortLocal) {
            const x = String(a[orderLocal.campo] ?? "");
            const y = String(b[orderLocal.campo] ?? "");
            const difference = orderLocal.asc ? x.localeCompare(y) : y.localeCompare(x);
            if (difference !== 0) return difference;
          }
          return 0;
        });
      }
      const page = limitLocal === null ? output : output.slice(0, limitLocal);
      const copy = page.map((row) => ({ ...row }));
      afterRead?.(tableLocal, filtersLocal);
      return copy;
    };

    const chain = {
      select: () => chain,
      eq: (column: string, value: unknown) => {
        filtersLocal.push([column, value]);
        return chain;
      },
      is: (columnLocal: string, valueLocal: unknown) => {
        filtersLocal.push([columnLocal, valueLocal]);
        return chain;
      },
      not: (columnLocal2: string, operator: string, valueLocal2: unknown) => {
        if (operator !== "is") throw new Error(`Operador não implementado no dublê: ${operator}`);
        denied.push([columnLocal2, valueLocal2]);
        return chain;
      },
      order: (field: string, opts?: { ascending?: boolean }) => {
        sortLocal.push({ campo: field, asc: opts?.ascending ?? true });
        return chain;
      },
      limit: (n: number) => {
        limitLocal = n;
        return chain;
      },
      maybeSingle: async () =>
        tableLocal === errorIn
          ? { data: null, error: { message: "falha simulada" } }
          : { data: selectLocal()[0] ?? null, error: null },
      then: (
        onGive: ((v: unknown) => unknown) | null | undefined,
        onFail: ((e: unknown) => unknown) | null | undefined,
      ) =>
        Promise.resolve(
          tableLocal === errorIn ? { data: null, error: { message: "falha simulada" } } : { data: selectLocal(), error: null },
        ).then(onGive, onFail),
    };
    return chain;
  };

  return { from: (tableLocal2: string) => create(tableLocal2) } as unknown as SupabaseClient;
}

function request(query = "formato=pdf"): NextRequest {
  return new NextRequest(`http://localhost/api/v1/conversations/${CONV_ID}/export?${query}`);
}

function ctx(id = CONV_ID): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

function allow(): void {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: ATTENDANT_ID, idioma: "en", full_name: "Carlos Supervisor", email: "carlos@clinicabr.com" },
    org: { orgId: ORG_ID, name: "Clínica Bem Viver", role: "agent" },
  } as never);
}

async function route() {
  return import("@/app/api/v1/conversations/[id]/export/route");
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(nomesDosAtendentes).mockResolvedValue(new Map(namesOfUsers));
  vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true, count: 1, limit: 5, window_sec: 60 });
});

describe("conversas/exporta-pdf", () => {
  it("Orders all 3 fake-conversation messages chronologically with author and time", async () => {
    const pdf = await montarPdfDaConversa(customerFake(), ORG_ID, conversation, threeMessages(), {
      t,
      exportadoPor: "Carlos Supervisor",
      nomesDosUsuarios: namesOfUsers,
      geradoEm: "2026-10-03T15:30:00.000Z",
    });

    expect(pdf.ok).toBe(true);
    if (!pdf.ok) throw new Error(pdf.motivo);
    expect(pdf.nomeDoArquivo).toBe("historico-conversa-jose-da-silva-2026-10-03.pdf");

    const textLocal2 = await extractPdfText(pdf.buffer);

    const p1 = textLocal2.indexOf("Primeira mensagem do cliente");
    const p2 = textLocal2.indexOf("Segunda mensagem do cliente");
    const p3 = textLocal2.indexOf("Terceira mensagem do atendente");
    expect([p1, p2, p3].every((p) => p >= 0)).toBe(true);
    expect(p1).toBeLessThan(p2);
    expect(p2).toBeLessThan(p3);

    expect(textLocal2).toContain("José da Silva · 01/09/2026 09:00 · received");
    expect(textLocal2).toContain("José da Silva · 01/09/2026 09:02 · received");
    expect(textLocal2).toContain("Ana Souza · 01/09/2026 09:05 · sent");

    expect(textLocal2).toContain("Conversation history");
    expect(textLocal2).toContain("José da Silva · whatsapp");
    expect(textLocal2).toContain("Messages: 3");
    expect(textLocal2).toContain("Exported by: Carlos Supervisor on 03/10/2026 12:30");
    expect(textLocal2).toContain("Clínica Bem Viver LTDA");
  });

  it("linhasDoHistorico orders by time with author, time and direction in every row", () => {
    const rows = linhasDoHistorico(conversation, threeMessages(), { t, nomesDosUsuarios: namesOfUsers });

    expect(rows.map((l) => l.id)).toEqual(["m1", "m2", "m3"]);
    expect(rows.map((l) => l.horario)).toEqual([
      "01/09/2026 09:00",
      "01/09/2026 09:02",
      "01/09/2026 09:05",
    ]);
    expect(rows.map((l) => l.autor)).toEqual(["José da Silva", "José da Silva", "Ana Souza"]);
    expect(rows.map((l) => l.direcao)).toEqual(["inbound", "inbound", "outbound"]);
    expect(rows.map((l) => l.texto)).toEqual([
      "Primeira mensagem do cliente",
      "Segunda mensagem do cliente",
      "Terceira mensagem do atendente",
    ]);
  });


  it("A sender-deleted message remains as a row without removed text", () => {
    const deleted = threeMessages()[0] as MensagemParaPdf;
    const rowsLocal = linhasDoHistorico(conversation, [
      { ...deleted, body: "o texto que a pessoa apagou", revoked_at: "2026-09-01T12:10:00.000Z" },
    ], { t });

    expect(rowsLocal).toHaveLength(1);
    expect(rowsLocal[0]?.texto).toBe("Message deleted by the author.");
    expect(rowsLocal[0]?.texto).not.toContain("o texto que a pessoa apagou");
  });

  it("GET with viewer role returns 403 without database access", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden_role", "Insufficient permission. Requires role >= agent.", 403, {
        requestId: "req-403",
      }),
    } as never);

    const { GET } = await route();
    const res = await GET(request(), ctx());

    expect(res.status).toBe(403);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("GET with the correct role returns a downloadable dated PDF and audits without PII", async () => {
    allow();
    vi.mocked(createClient).mockResolvedValue(customerFake() as never);

    const { GET } = await route();
    const res = await GET(request(), ctx());

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Content-Disposition")).toMatch(
      /^attachment; filename="historico-conversa-jose-da-silva-\d{4}-\d{2}-\d{2}\.pdf"$/,
    );
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    const textLocal3 = await extractPdfText(Buffer.from(await res.arrayBuffer()));
    expect(textLocal3).toContain("Primeira mensagem do cliente");
    expect(textLocal3).toContain("José da Silva · 01/09/2026 09:00 · received");
    expect(textLocal3).toContain("Ana Souza · 01/09/2026 09:05 · sent");

    expect(audit).toHaveBeenCalledWith({
      action: "conversation.exported",
      actorUserId: ATTENDANT_ID,
      organizationId: ORG_ID,
      resourceType: "conversation",
      resourceId: CONV_ID,
      requestId: expect.any(String),
      metadata: { mensagens: 3, formato: "pdf" },
    });
  });

  it("GET requesting another format returns 422 instead of silently returning PDF", async () => {
    allow();

    const { GET } = await route();
    const res = await GET(request("formato=csv"), ctx());

    expect(res.status).toBe(422);
    expect(createClient).not.toHaveBeenCalled();
  });
  it("An anonymized contact uses the anonymous label in PDF and filename, never the old name", async () => {
    allow();
    vi.mocked(createClient).mockResolvedValue(
      customerFake((tablesLocal2) => {
        tablesLocal2.contacts = [
          {
            id: CONTACT_ID,
            organization_id: ORG_ID,
            name: "Cliente Anonimizado #7",
            display_name: "Cliente Anonimizado #7",
            phone_number: null,
          },
        ];
        tablesLocal2.messages = (tablesLocal2.messages ?? []).map((m) => ({ ...m, body: "[mensagem anonimizada]", metadata: {} }));
      }) as never,
    );

    const { GET } = await route();
    const res = await GET(request(), ctx());

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toMatch(/filename="historico-conversa-cliente-anonimizado-7-/);
    const textLocal4 = await extractPdfText(Buffer.from(await res.arrayBuffer()));
    expect(textLocal4).toContain("Cliente Anonimizado #7");
    expect(textLocal4).toContain("[mensagem anonimizada]");
    expect(textLocal4).not.toContain("José");
    expect(textLocal4).not.toContain("99999");
    expect(textLocal4).not.toContain("Primeira mensagem do cliente");
  });

  it("Footer and header date prefix are translated without fixed Portuguese wording", async () => {
    const inEnglish: Record<string, string> = {
      "página {atual} de {total}": "page {atual} of {total}",
      "{quem} em {quando}": "{quem} on {quando}",
    };
    const pdf = await montarPdfDaConversa(customerFake(), ORG_ID, conversation, threeMessages(), {
      t: (textLocal5: string) => inEnglish[textLocal5] ?? textLocal5,
      exportadoPor: "Carlos Supervisor",
      geradoEm: "2026-10-03T15:30:00.000Z",
    });
    expect(pdf.ok).toBe(true);
    if (!pdf.ok) return;
    const textLocal6 = await extractPdfText(pdf.buffer);
    expect(textLocal6).toContain("page 1 of 1");
    expect(textLocal6).not.toContain("página 1 de 1");
    expect(textLocal6).toContain("Carlos Supervisor on 03/10/2026 12:30");
    expect(textLocal6).not.toContain("Carlos Supervisor em");
  });

  it("GET exceeding export limits returns 429 with Retry-After without reading the database", async () => {
    allow();
    vi.mocked(checkRateLimit).mockResolvedValueOnce({ allowed: false, count: 6, limit: 5, window_sec: 60 });

    const { GET } = await route();
    const res = await GET(request(), ctx());

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
    expect(checkRateLimit).toHaveBeenCalledTimes(1);
    expect(createClient).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("GET within the person limit but beyond the organization limit returns organization-level 429", async () => {
    allow();
    vi.mocked(checkRateLimit)
      .mockResolvedValueOnce({ allowed: true, count: 1, limit: 5, window_sec: 60 })
      .mockResolvedValueOnce({ allowed: false, count: 21, limit: 20, window_sec: 60 });

    const { GET } = await route();
    const res = await GET(request(), ctx());

    expect(res.status).toBe(429);
    expect(res.headers.get("X-RateLimit-Limit")).toBe("20");
    expect(vi.mocked(checkRateLimit).mock.calls[1]?.[0]).toBe(`conversa-export-org:${ORG_ID}`);
    expect(createClient).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("Contact-read failure returns 500 instead of a nameless PDF", async () => {
    allow();
    vi.mocked(createClient).mockResolvedValue(customerFake(() => {}, "contacts") as never);

    const { GET } = await route();
    const res = await GET(request(), ctx());

    expect(res.status).toBe(500);
    expect(audit).not.toHaveBeenCalled();
  });
  it("Truncation notice appears only ABOVE the limit and oldest messages are removed", async () => {
    const NOTICE = "Note: this conversation exceeds the message limit per file";
    const conversationWith = (n: number) =>
      customerFake((tablesLocal3) => {
        tablesLocal3.messages = Array.from({ length: n }, (_, i) => ({
          id: `g${String(i).padStart(4, "0")}`,
          organization_id: ORG_ID,
          conversation_id: CONV_ID,
          direction: "inbound",
          type: "text",
          body: `mensagem numero ${i}`,
          sent_via: "external_device",
          sent_by_user_id: null,
          sent_at: new Date(Date.parse("2026-09-01T12:00:00.000Z") + i * 60_000).toISOString(),
          created_at: new Date(Date.parse("2026-09-01T12:00:00.000Z") + i * 60_000).toISOString(),
          metadata: {},
        }));
      });
    const { GET } = await route();
    allow();

    vi.mocked(createClient).mockResolvedValue(conversationWith(LIMITE_DE_MENSAGENS) as never);
    const full = await GET(request(), ctx());
    expect(full.status).toBe(200);
    expect(await extractPdfText(Buffer.from(await full.arrayBuffer()))).not.toContain(NOTICE);

    vi.mocked(audit).mockClear();
    vi.mocked(createClient).mockResolvedValue(conversationWith(LIMITE_DE_MENSAGENS + 1) as never);
    const truncated = await GET(request(), ctx());
    const textLocal7 = await extractPdfText(Buffer.from(await truncated.arrayBuffer()));
    expect(textLocal7).toContain(NOTICE);
    expect(textLocal7).toContain(`mensagem numero ${LIMITE_DE_MENSAGENS}`);
    expect(textLocal7).not.toContain("mensagem numero 0");
    expect(vi.mocked(audit).mock.calls[0]?.[0]).toMatchObject({ metadata: { mensagens: LIMITE_DE_MENSAGENS } });
  }, 60_000);

  it("Late import preserves recent service and messages without send timestamps", async () => {
    allow();
    vi.mocked(createClient).mockResolvedValue(customerFake((tablesLocal4) => {
      const common = {
        organization_id: ORG_ID,
        conversation_id: CONV_ID,
        direction: "inbound",
        type: "text",
        sent_via: "external_device",
        sent_by_user_id: null,
        media_derived_text: null,
        edited_at: null,
        revoked_at: null,
      };
      tablesLocal4.messages = [
        ...Array.from({ length: LIMITE_DE_MENSAGENS }, (_, i) => ({
          ...common,
          id: `importada-${i}`,
          body: `Mensagem antiga importada ${i}`,
          sent_at: new Date(Date.parse("2026-01-01T12:00:00.000Z") + i * 60_000).toISOString(),
          created_at: "2026-11-12T12:00:00.000Z",
          metadata: { historico_importado: "true" },
        })),
        {
          ...common,
          id: "recente",
          body: "ATENDIMENTO MAIS RECENTE SINTETICO",
          sent_at: "2026-11-11T12:00:00.000Z",
          created_at: "2026-11-11T12:00:00.000Z",
          metadata: {},
        },
        {
          ...common,
          id: "sem-envio",
          body: "AGUARDANDO ENVIO SINTETICO",
          sent_at: null,
          created_at: "2026-11-12T13:00:00.000Z",
          metadata: {},
        },
      ];
    }) as never);
    const { GET } = await route();

    const res = await GET(request(), ctx());
    expect(res.status).toBe(200);
    const textLocal8 = await extractPdfText(Buffer.from(await res.arrayBuffer()));

    expect(textLocal8).toContain("ATENDIMENTO MAIS RECENTE SINTETICO");
    expect(textLocal8).toContain("AGUARDANDO ENVIO SINTETICO");
    expect(textLocal8).not.toContain("Mensagem antiga importada 0");
    expect(textLocal8).toContain("this conversation exceeds the message limit per file — only the most recent ones are included in this history.");
    expect(vi.mocked(audit).mock.calls.at(-1)?.[0]).toMatchObject({
      metadata: { mensagens: LIMITE_DE_MENSAGENS },
    });
  }, 60_000);

  it("Send confirmation arriving between reads appears once with the confirmed timestamp", async () => {
    allow();
    let pending: Row;
    vi.mocked(createClient).mockResolvedValue(customerFake(
      (tablesLocal5) => {
        pending = tablesLocal5.messages![1]!;
        pending.sent_at = null;
      },
      null,
      (tableLocal3, filtersLocal2) => {
        if (tableLocal3 === "messages" && filtersLocal2.some(([columnLocal3, valueLocal3]) => columnLocal3 === "sent_at" && valueLocal3 === null)) {
          pending.sent_at = "2026-09-01T12:06:00.000Z";
        }
      },
    ) as never);
    const { GET } = await route();

    const res = await GET(request(), ctx());
    const textLocal9 = await extractPdfText(Buffer.from(await res.arrayBuffer()));

    expect(res.status).toBe(200);
    expect(textLocal9.match(/Segunda mensagem do cliente/g)).toHaveLength(1);
    expect(textLocal9.indexOf("Segunda mensagem do cliente")).toBeGreaterThan(
      textLocal9.indexOf("Terceira mensagem do atendente"),
    );
    expect(vi.mocked(audit).mock.calls.at(-1)?.[0]).toMatchObject({
      metadata: { mensagens: 3 },
    });
  });

});
