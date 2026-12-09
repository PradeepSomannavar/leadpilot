import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import type * as AgendaConsulta from "@/lib/calendar/consulta";
import type { McpContext } from "@/lib/mcp/types";

vi.mock("@/lib/calendar/consulta", async (original) => {
  const real = await original<typeof AgendaConsulta>();
  return { ...real, listAppointments: vi.fn() };
});

const { listAppointments: listAppointments } = await import("@/lib/calendar/consulta");
const { crmListAppointments } = await import("@/lib/mcp/tools/agendamento");

const OWNER = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";

const ctx: McpContext = {
  organizationId: "org-1",
  role: "agent",
  actor: { type: "ai_agent", id: "ag-1", role: "ai_operator" },
  apiTokenId: "tok-1",
  requestId: "req-1",
  supabase: {

    from: () => ({
      select: () => ({
        eq: () => ({ in: async () => ({ data: [{ user_id: OWNER }], error: null }) }),
      }),
    }),
    rpc: async (functionValue: string, args: { p_org: string; p_ids: string[] }) => {
      if (functionValue !== "fn_nomes_dos_membros") return { data: null, error: { message: "rpc inesperado" } };
      return {
        data: args.p_ids
          .filter((id) => id === OWNER)
          .map((id) => ({ user_id: id, full_name: "Ana Souza", email: "ana@clinica.com.br" })),
        error: null,
      };
    },
  } as unknown as SupabaseClient,
};

const ITEM = {
  id: "9a1f0000-0000-4000-8000-0000000000aa",
  titulo: "Consulta inicial",
  iniciaEm: "2026-09-12T15:00:00.000Z",
  terminaEm: "2026-09-12T15:30:00.000Z",
  fuso: "America/Sao_Paulo",
  situacao: "confirmed",
  donoId: OWNER,
  contatoId: CONTACT,
  contatoNome: "Maria Silva",
  tipo: { id: "7c1f0000-0000-4000-8000-0000000000bb", slug: "consulta", nome: "Consultation" },
  local: { tipo: "in_person", descricao: "Sala 2" },
  leadIds: ["33333333-3333-4333-8333-333333333333"],
};

beforeEach(() => vi.clearAllMocks());

describe("new parameters arrive at the rule", () => {
  it("⭐ `de`, `ate` and `depois_de` are passed on, with the requested link", async () => {
    vi.mocked(listAppointments).mockResolvedValue({ ok: true, agendamentos: [] });

    await crmListAppointments.handler(
      {
        de: "2026-09-01T00:00:00-03:00",
        ate: "2026-09-08T00:00:00-03:00",
        depois_de: "eyJpbmljaW8iOiIyMDI2",
        limite: 30,
      },
      ctx,
    );

    const params = vi.mocked(listAppointments).mock.calls[0]![2];
    expect(params.de).toBe("2026-09-01T00:00:00-03:00");
    expect(params.ate).toBe("2026-09-08T00:00:00-03:00");
    expect(params.depoisDe).toBe("eyJpbmljaW8iOiIyMDI2");
    expect(params.limite).toBe(30);


    expect(params.comLeadIds).toBe(true);
  });

  it("the schema accepts ISO instant with time zone and rejects date without time", () => {
    const shape = crmListAppointments.inputSchema;
    expect(() => shape.de.parse("2026-09-01T00:00:00-03:00")).not.toThrow();
    expect(() => shape.de.parse("2026-09-01")).toThrow();
    expect(() => shape.ate.parse("2026-09-08T00:00:00Z")).not.toThrow();
  });

  it("the tool description announces the period, ceiling and cursor", () => {
    const d = crmListAppointments.description;
    expect(d).toContain("de+ate");
    expect(d).toContain("Lists the appointments with a SET TIME");
    expect(d).toContain("windows of up to 62 days");

    expect(d).toContain("depois_de");
    expect(d).toContain("proximo");
  });

  it("⭐ the `dia` field says that the day belongs to the ORGANIZATION time zone", () => {
    const day = crmListAppointments.inputSchema.dia as unknown as { description?: string };
    expect(day.description ?? "").toMatch(/organization's time zone/i);
    expect(day.description ?? "").toContain("YYYY-MM-DD");
  });
});

describe("the answer has what a calendar shows (issue #1744)", () => {
  it("⭐ contact, attendant, type, location and links in the same item", async () => {
    vi.mocked(listAppointments).mockResolvedValue({ ok: true, agendamentos: [ITEM] });

    const r = (await crmListAppointments.handler({ de: "2026-09-01T00:00:00Z", ate: "2026-09-08T00:00:00Z" }, ctx)) as {
      compromissos: Array<Record<string, unknown>>;
      proximo: string | null;
    };

    expect(r.compromissos).toHaveLength(1);
    expect(r.compromissos[0]).toMatchObject({
      id: ITEM.id,
      titulo: ITEM.titulo,
      inicio: ITEM.iniciaEm,
      fim: ITEM.terminaEm,
      fuso: ITEM.fuso,
      quando: 'sábado 12/09 às 12:00',
      fim_quando: 'sábado 12/09 às 12:30',
      situacao: ITEM.situacao,
      contato: { id: CONTACT, nome: "Maria Silva" },
      atendente: { id: OWNER, nome: "Ana Souza" },
      tipo: { slug: "consulta", nome: "Consultation" },
      local: { tipo: "in_person", descricao: "Sala 2" },
      lead_ids: ["33333333-3333-4333-8333-333333333333"],
    });
    expect(r.proximo).toBeNull();
  });

  it("⭐ the old contato_id/attendente_id keys remain in the response (compatibility)", async () => {
    vi.mocked(listAppointments).mockResolvedValue({ ok: true, agendamentos: [ITEM] });

    const r = (await crmListAppointments.handler({ contact_id: CONTACT }, ctx)) as {
      compromissos: Array<Record<string, unknown>>;
    };



    expect(r.compromissos[0]?.contato_id).toBe(CONTACT);
    expect(r.compromissos[0]?.atendente_id).toBe(OWNER);
  });

  it("⭐ the attendant's name comes from the helper — and ONLY the name comes out", async () => {
    vi.mocked(listAppointments).mockResolvedValue({ ok: true, agendamentos: [ITEM] });

    const r = await crmListAppointments.handler({ contact_id: CONTACT }, ctx);
    const json = JSON.stringify(r);


    expect(json).toContain("Ana Souza");
    expect(json).not.toContain("ana@clinica.com.br");
    expect(json).not.toContain("+5511999990000");

    expect(json).toContain("Maria Silva");
  });

  it("commitment without owner does not consult anyone or promise a name", async () => {
    vi.mocked(listAppointments).mockResolvedValue({
      ok: true,
      agendamentos: [{ ...ITEM, donoId: null }],
    });

    const r = (await crmListAppointments.handler({ contact_id: CONTACT }, ctx)) as {
      compromissos: Array<{ atendente: { id: string | null; nome: string | null } }>;
    };
    expect(r.compromissos[0]!.atendente).toEqual({ id: null, nome: null });
  });

  it("⭐ `proximo` is passed on — it is the member who decides to continue", async () => {
    vi.mocked(listAppointments).mockResolvedValue({
      ok: true,
      agendamentos: [ITEM],
      proximo: "eyJpbmljaW8iOiIyMDI2In0",
    });

    const r = (await crmListAppointments.handler({ de: "2026-09-01T00:00:00Z", ate: "2026-09-08T00:00:00Z" }, ctx)) as {
      proximo: string | null;
    };
    expect(r.proximo).toBe("eyJpbmljaW8iOiIyMDI2In0");
  });
});

describe("refusals come out as a RESPONSE, in front of the customer (DECISION 20)", () => {
  it.each([
    ["janela_invalida", "Divida em partes de até"],
    ["cursor_invalido", "Comece de novo do início"],
    ["sem_alvo", "Pergunte de qual cliente"],
  ])("%s becomes { appointments: [], reason, message } without exception", async (code, excerpt) => {
    vi.mocked(listAppointments).mockResolvedValue({
      ok: false,
      codigo: code,
      motivoParaOperador: `operador: ${code}`,
      motivoParaCliente: excerpt,
    } as never);

    const r = (await crmListAppointments.handler({ de: "2026-09-01T00:00:00Z", ate: "2026-10-10T00:00:00Z" }, ctx)) as {
      compromissos: unknown[];
      motivo: string;
      mensagem: string;
    };

    expect(r.compromissos).toEqual([]);
    expect(r.motivo).toBe(code);
    expect(r.mensagem).toBe(excerpt);

    expect(r.motivo).not.toContain("operador:");
  });

  it("CONTROL: success brings no reason or message", async () => {


    vi.mocked(listAppointments).mockResolvedValue({ ok: true, agendamentos: [] });
    const r = (await crmListAppointments.handler({ contact_id: CONTACT }, ctx)) as {
      motivo?: string;
      mensagem?: string;
      compromissos: unknown[];
    };
    expect(r.motivo).toBeUndefined();
    expect(r.mensagem).toBeUndefined();
    expect(r.compromissos).toEqual([]);
  });
});
