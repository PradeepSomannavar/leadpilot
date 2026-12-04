import { describe, expect, it } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import { codificarCursorDaLista, listaAgendamentos } from "@/lib/agenda/consulta";

const ORG = "22222222-2222-4222-8222-222222222222";

interface Call {
  metodo: string;
  args: unknown[];
}
interface Query {
  tabela: string;
  chamadas: Call[];
}

interface Options {

  linhas?: Array<Record<string, unknown>>;

  fuso?: string | null;

  vinculos?: Array<{ lead_id: string; target_id: string }>;
}

function db(opts: Options = {}) {
  const queries: Query[] = [];

  const from = (table: string) => {
    const c: Query = { tabela: table, chamadas: [] };
    queries.push(c);
    const b: Record<string, unknown> = {};
    const encadeia =
      (metodo: string) =>
      (...args: unknown[]) => {
        c.chamadas.push({ metodo, args });
        return b;
      };
    for (const m of ["select", "eq", "in", "order", "limit", "gte", "lt", "lte", "or"]) {
      b[m] = encadeia(m);
    }
    b.maybeSingle = async () => {
      c.chamadas.push({ metodo: "maybeSingle", args: [] });
      if (table === "organizations") {
        const tz = opts.fuso;
        return { data: tz ? { timezone: tz } : null, error: null };
      }
      return { data: null, error: null };
    };
    b.then = (ok: (v: unknown) => unknown) => {
      c.chamadas.push({ metodo: "execucao", args: [] });
      if (table === "crm_lead_links") {
        return Promise.resolve(ok({ data: opts.vinculos ?? [], error: null }));
      }
      if (table === "calendar_appointments") {
        return Promise.resolve(ok({ data: opts.linhas ?? [], error: null }));
      }
      return Promise.resolve(ok({ data: [], error: null }));
    };
    return b;
  };

  return { consultas: queries, supabase: { from } as unknown as SupabaseClient };
}

const callsOf = (queries: Query[], table: string): Call[] =>
  queries.filter((c) => c.tabela === table).flatMap((c) => c.chamadas);


const limits = (queries: Query[], metodo: "gte" | "lt") =>
  callsOf(queries, "calendar_appointments")
    .filter((c) => c.metodo === metodo)
    .map((c) => c.args[1]);

describe("the `de`/`ate` window (issue #1744)", () => {
  it("⭐ above the maximum refusal, with the number in the message — and DOES NOT consult the bank", async () => {


    const { supabase, consultas: queries } = db();

    const r = await listaAgendamentos(supabase, ORG, {
      de: "2026-01-01T00:00:00Z",
      ate: "2026-04-01T00:00:00Z",
      limite: 20,
    });

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.codigo).toBe("janela_invalida");

    expect(r.motivoParaOperador).toContain("62");

    expect(r.motivoParaCliente).toMatch(/Split it into parts of up to 62 days and read one at a time\./i);

    expect(r.motivoParaCliente).not.toContain("`");

    expect(queries).toEqual([]);
  });

  it("the 62-day window is ACCEPTED — the ceiling is from the ceiling, not a minor pass", async () => {
    const { supabase, consultas: queries } = db({ linhas: [] });

    const r = await listaAgendamentos(supabase, ORG, {
      de: "2026-01-01T00:00:00Z",
      ate: "2026-03-04T00:00:00Z",
      limite: 20,
    });

    expect(r.ok).toBe(true);
    expect(callsOf(queries, "calendar_appointments").length).toBeGreaterThan(0);
  });

  it("inverted period is refusal, not empty list", async () => {

    const { supabase } = db();

    const r = await listaAgendamentos(supabase, ORG, {
      de: "2026-03-01T00:00:00Z",
      ate: "2026-01-01T00:00:00Z",
      limite: 20,
    });

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.codigo).toBe("janela_invalida");
    expect(r.motivoParaOperador).toContain("ate");
  });

  it("only `de` (without `ate`) is a refusal for an incomplete period, not `sem_alvo`", async () => {


    const { supabase } = db();

    const r = await listaAgendamentos(supabase, ORG, { de: "2026-09-01T00:00:00Z", limite: 20 });

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.codigo).toBe("janela_invalida");
    expect(r.codigo).not.toBe("sem_alvo");
  });

  it("⭐ with both, the ENTIRE organization is listed — no further clippings are requested", async () => {
    const { supabase, consultas: queries } = db({ linhas: [] });

    const r = await listaAgendamentos(supabase, ORG, {
      de: "2026-09-01T00:00:00Z",
      ate: "2026-09-08T00:00:00Z",
      limite: 50,
    });

    expect(r.ok).toBe(true);

    expect(limits(queries, "gte")).toContain("2026-09-01T00:00:00Z");
    expect(limits(queries, "lt")).toContain("2026-09-08T00:00:00Z");


    const eqs = callsOf(queries, "calendar_appointments").filter((c) => c.metodo === "eq");
    expect(eqs.map((c) => c.args[0])).toEqual(["organization_id", "service_block"]);
    expect(eqs[1]?.args).toEqual(["service_block", false]);
  });
});

describe("the `dia` is from the ORGANIZATION zone (issue #1744)", () => {
  it("⭐ 12/09 in São Paulo cuts from 03:00Z to 03:00Z — the 10pm no longer disappears", async () => {
    const { supabase, consultas: queries } = db({ fuso: "America/Sao_Paulo", linhas: [] });

    const r = await listaAgendamentos(supabase, ORG, { dia: "2026-09-12", limite: 20 });

    expect(r.ok).toBe(true);
    expect(limits(queries, "gte")).toEqual(["2026-09-12T03:00:00.000Z"]);
    expect(limits(queries, "lt")).toEqual(["2026-09-13T03:00:00.000Z"]);
  });

  it("POSITIVE offset spindle also closes correctly (Japan, +9)", async () => {


    const { supabase, consultas: queries } = db({ fuso: "Asia/Tokyo", linhas: [] });

    await listaAgendamentos(supabase, ORG, { dia: "2026-09-12", limite: 20 });

    expect(limits(queries, "gte")).toEqual(["2026-09-11T15:00:00.000Z"]);
    expect(limits(queries, "lt")).toEqual(["2026-09-12T15:00:00.000Z"]);
  });

  it("organization WITHOUT declared spindle falls into old cutoff, in UTC — declared degradation", async () => {


    const { supabase, consultas: queries } = db({ fuso: null, linhas: [] });

    await listaAgendamentos(supabase, ORG, { dia: "2026-09-12", limite: 20 });

    expect(limits(queries, "gte")).toEqual(["2026-09-12T00:00:00Z"]);
    expect(limits(queries, "lt")).toEqual(["2026-09-12T23:59:59.999Z"]);
  });

  it("the time zone is only read when `dia` comes — anyone who asks for a period does not pay for the consultation", async () => {
    const { supabase, consultas: queries } = db({ fuso: "America/Sao_Paulo", linhas: [] });

    await listaAgendamentos(supabase, ORG, {
      de: "2026-09-01T00:00:00Z",
      ate: "2026-09-08T00:00:00Z",
      limite: 20,
    });

    expect(callsOf(queries, "organizations")).toEqual([]);
  });
});

describe("pagination by cursor `depois_de` (issue #1744)", () => {
  const START = "2026-09-12T15:00:00.000Z";
  const ID = "9a1f0000-0000-4000-8000-000000000001";

  it("⭐ the cursor becomes the predicate (starts_at, id) — with the tiebreaker, otherwise tied, repeat", async () => {
    const { supabase, consultas: queries } = db({ linhas: [] });

    const r = await listaAgendamentos(supabase, ORG, {
      de: "2026-09-01T00:00:00Z",
      ate: "2026-09-08T00:00:00Z",
      depoisDe: codificarCursorDaLista({ inicio: START, id: ID }),
      limite: 20,
    });

    expect(r.ok).toBe(true);
    const ors = callsOf(queries, "calendar_appointments").filter((c) => c.metodo === "or");
    expect(ors).toHaveLength(1);
    expect(ors[0]!.args[0]).toBe(
      `starts_at.gt.${START},and(starts_at.eq.${START},id.gt.${ID})`,
    );
  });

  it("sorting takes `id` as the second key — without it the cursor does not determine anything", async () => {
    const { supabase, consultas: queries } = db({ linhas: [] });

    await listaAgendamentos(supabase, ORG, { contactId: ID, limite: 20 });

    const orders = callsOf(queries, "calendar_appointments").filter(
      (c) => c.metodo === "order",
    );
    expect(orders.map((c) => c.args[0])).toEqual(["starts_at", "id"]);
  });

  it("cursor that this listing did not issue is refusal `cursor_invalido`, not exception", async () => {
    const { supabase, consultas: queries } = db({ linhas: [] });

    const r = await listaAgendamentos(supabase, ORG, {
      contactId: ID,
      depoisDe: "isto-nao-e-cursor",
      limite: 20,
    });

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.codigo).toBe("cursor_invalido");

    expect(callsOf(queries, "calendar_appointments").filter((c) => c.metodo === "execucao")).toEqual([]);
  });

  it("⭐ `proximo` is born from `limite + 1` — there is more page, and the cursor points to the last VISA", async () => {
    const { supabase } = db({
      linhas: [
        { id: ID, starts_at: START, title: "Consultation", ends_at: START, time_zone: "America/Sao_Paulo", status: "confirmed", revision: 1 },
        { id: "9a1f0000-0000-4000-8000-000000000002", starts_at: "2026-09-12T16:00:00.000Z", title: "Follow-up", ends_at: "2026-09-12T16:30:00.000Z", time_zone: "America/Sao_Paulo", status: "confirmed", revision: 1 },
      ],
    });

    const r = await listaAgendamentos(supabase, ORG, { contactId: ID, limite: 1 });

    expect(r.ok).toBe(true);
    if (!r.ok) return;

    expect(r.agendamentos).toHaveLength(1);
    expect(r.agendamentos[0]!.id).toBe(ID);


    expect(r.proximo).toBeTruthy();
    expect(JSON.parse(Buffer.from(String(r.proximo), "base64url").toString("utf8"))).toEqual({
      inicio: START,
      id: ID,
    });
  });

  it("when the page RUN OUT, `proximo` is `null` — the member stops asking", async () => {
    const { supabase } = db({
      linhas: [
        { id: ID, starts_at: START, title: "Consultation", ends_at: START, time_zone: "America/Sao_Paulo", status: "confirmed", revision: 1 },
      ],
    });

    const r = await listaAgendamentos(supabase, ORG, { contactId: ID, limite: 1 });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proximo).toBeNull();
  });
});

describe("What does the answer bring to a calendar design (issue #1744)", () => {
  const row = {
    id: "9a1f0000-0000-4000-8000-0000000000aa",
    title: "Consulta inicial",
    starts_at: "2026-09-12T15:00:00.000Z",
    ends_at: "2026-09-12T15:30:00.000Z",
    time_zone: "America/Sao_Paulo",
    status: "confirmed",
    revision: 1,
    meeting_state: "none",
    meeting_url: null,
    owner_user_id: "11111111-1111-4111-8111-111111111111",
    contact_id: "22222222-2222-4222-8222-222222222222",
    contacts: { name: "Maria", display_name: "Maria Silva" },
    location_kind: "in_person",
    location_details: "Sala 2",
    calendar_event_types: { id: "t-1", name: "Consultation", slug: "consulta" },
  };

  it("⭐ item with contact, type and location — what the calendar shows", async () => {
    const { supabase } = db({ linhas: [row] });

    const r = await listaAgendamentos(supabase, ORG, { de: "2026-09-01T00:00:00Z", ate: "2026-09-08T00:00:00Z", limite: 20 });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const item = r.agendamentos[0]!;
    expect(item.contatoNome).toBe("Maria");

    expect(item.tipo).toEqual({ id: "t-1", slug: "consulta", nome: "Consultation" });
    expect(item.local).toEqual({ tipo: "in_person", descricao: "Sala 2" });
    expect(item.leadIds).toEqual([]);
  });

  it("commitment WITHOUT type (Google blocking) returns `tipo: null`, never a made-up one", async () => {
    const { supabase } = db({ linhas: [{ ...row, calendar_event_types: null, location_kind: null, location_details: null }] });

    const r = await listaAgendamentos(supabase, ORG, { de: "2026-09-01T00:00:00Z", ate: "2026-09-08T00:00:00Z", limite: 20 });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.agendamentos[0]!.tipo).toBeNull();
    expect(r.agendamentos[0]!.local).toEqual({ tipo: null, descricao: null });
  });

  it("⭐ the link with the business comes when REQUESTED, and the extra consultation happens", async () => {
    const { supabase, consultas: queries } = db({
      linhas: [row],
      vinculos: [{ lead_id: "33333333-3333-4333-8333-333333333333", target_id: row.id }],
    });

    const r = await listaAgendamentos(supabase, ORG, {
      de: "2026-09-01T00:00:00Z",
      ate: "2026-09-08T00:00:00Z",
      comLeadIds: true,
      limite: 20,
    });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.agendamentos[0]!.leadIds).toEqual(["33333333-3333-4333-8333-333333333333"]);
    expect(callsOf(queries, "crm_lead_links").length).toBeGreaterThan(0);
  });

  it("those who DO NOT ask for the link (the screen grid) do not pay for the extra consultation", async () => {


    const { supabase, consultas: queries } = db({ linhas: [row] });

    await listaAgendamentos(supabase, ORG, {
      de: "2026-09-01T00:00:00Z",
      ate: "2026-09-08T00:00:00Z",
      limite: 20,
    });

    expect(callsOf(queries, "crm_lead_links")).toEqual([]);
  });

  it("CONTROL: without any consultation, the above test would be vacuous — there are real lines", async () => {


    const { supabase } = db({ linhas: [row] });
    const r = await listaAgendamentos(supabase, ORG, { de: "2026-09-01T00:00:00Z", ate: "2026-09-08T00:00:00Z", limite: 20 });
    expect(r.ok && r.agendamentos.length).toBeGreaterThan(0);
  });
});
