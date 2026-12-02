// lib/leads/radar-de-risco.test.ts
import { describe, expect, it, vi, beforeEach } from "vitest";
import { carregaRadarDeRisco } from "./radar-de-risco";

interface ProposalRow {
  id: string;
  lead_id: string | null;
  status: string;
  numero: number | null;
  ano: number | null;
  valid_until: string | null;
  versao: number;
  created_at: string;
  titulo?: string | null;
  contact_id?: string | null;
}

interface OpenNotice {
  ref_id: string;
}

interface ContactRow {
  id: string;
  name: string | null;
  display_name: string | null;
}

const ORG_ID = "22222222-2222-4222-8222-222222222222";

function buildAdmin(
  proposals: ProposalRow[],
  leadsOpenItems?: string[],
  extras?: { avisos?: OpenNotice[]; contatos?: ContactRow[] },
) {
  const idsOpenItems = leadsOpenItems ?? [...new Set(proposals.map((p) => p.lead_id).filter((id): id is string => id !== null))];
  const noticesOpenItems = extras?.avisos ?? [];
  const contacts = extras?.contatos ?? [];
  const calls: Array<{ tabela: string; filtros: Array<[string, unknown]> }> = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin: any = {
    from: vi.fn((table: string) => {
      const filters: Array<[string, unknown]> = [];
      calls.push({ tabela: table, filtros: filters });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chain: any = {
        select: () => chain,
        eq: (field: string, value: unknown) => {
          filters.push([field, value]);
          return chain;
        },
        not: (field: string, op: string, value: unknown) => {
          filters.push([`not:${field}:${op}`, value]);
          return chain;
        },
        order: () => chain,
        limit: () => chain,
        is: () => chain,
        in: (field: string, values: unknown) => {
          filters.push([`in:${field}`, values]);
          return chain;
        },
        gt: () => chain,
        then: (resolve: (r: { data: unknown[]; error: null }) => void) => {
          if (table === "crm_proposals") return resolve({ data: [...proposals], error: null });
          if (table === "agent_inbox_items") return resolve({ data: [...noticesOpenItems], error: null });
          if (table === "contacts") {
            const request = filters.find(([field]) => field === "in:id")?.[1] as string[] | undefined;
            const rows = request ? contacts.filter((c) => request.includes(c.id)) : [...contacts];
            return resolve({ data: rows, error: null });
          }
          if (table === "crm_leads") {
            return resolve({
              data: idsOpenItems.map((id) => ({
                id,
                title: "",
                contact_id: null,
                owner_user_id: null,
                owner_kind: null,
                owner_agent_id: null,
                stage_id: null,
                last_activity_at: null,
                created_at: "2026-01-01T00:00:00Z",
                pipeline_id: "pipeline-1",
              })),
              error: null,
            });
          }
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    }),
  };
  return { admin, chamadas: calls };
}

describe("carregaRadarDeRisco — expired proposals without resumption (N3)", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("deal with EXPIRED proposal and NO newer proposal enters propostas_vencidas_sem_retomada", async () => {
    const { admin } = buildAdmin([
      { id: "prop-1", lead_id: "lead-1", status: "vencida", numero: 1, ano: 2026, valid_until: "2026-01-01", versao: 1, created_at: "2026-01-01T00:00:00Z" },
    ]);
    const radar = await carregaRadarDeRisco(admin, { organizationId: ORG_ID });
    expect(radar.propostas_vencidas_sem_retomada.map((p) => p.lead_id)).toContain("lead-1");
    expect(radar.propostas_vencidas_sem_retomada[0]).toMatchObject({ proposal_id: "prop-1", numero: 1, ano: 2026 });
  });

  it("deal with expired proposal BUT newer sent/accepted proposal stays OUT", async () => {
    const { admin } = buildAdmin([
      { id: "prop-v1", lead_id: "lead-1", status: "vencida", numero: 1, ano: 2026, valid_until: "2026-01-01", versao: 1, created_at: "2026-01-01T00:00:00Z" },
      { id: "prop-v2", lead_id: "lead-1", status: "enviada", numero: 1, ano: 2026, valid_until: "2026-06-01", versao: 2, created_at: "2026-02-01T00:00:00Z" },
    ]);
    const radar = await carregaRadarDeRisco(admin, { organizationId: ORG_ID });
    expect(radar.propostas_vencidas_sem_retomada.map((p) => p.lead_id)).not.toContain("lead-1");
  });

  it("orphan proposal (null lead_id) stays out: no deal, no radar row", async () => {
    const { admin } = buildAdmin([
      { id: "prop-orfa", lead_id: null, status: "vencida", numero: 1, ano: 2026, valid_until: "2026-01-01", versao: 1, created_at: "2026-01-01T00:00:00Z" },
    ]);
    const radar = await carregaRadarDeRisco(admin, { organizationId: ORG_ID });
    expect(radar.propostas_vencidas_sem_retomada).toEqual([]);
  });

  it("deal with TWO chains (old expired, newer in flight): NEW chain wins, stays out", async () => {
    const { admin } = buildAdmin([

      { id: "prop-cadeia-velha-v2", lead_id: "lead-1", status: "vencida", numero: 5, ano: 2026, valid_until: "2026-01-01", versao: 2, created_at: "2026-01-15T00:00:00Z" },

      { id: "prop-cadeia-nova-v1", lead_id: "lead-1", status: "enviada", numero: 9, ano: 2026, valid_until: "2026-06-01", versao: 1, created_at: "2026-03-01T00:00:00Z" },
    ]);
    const radar = await carregaRadarDeRisco(admin, { organizationId: ORG_ID });
    expect(radar.propostas_vencidas_sem_retomada.map((p) => p.lead_id)).not.toContain("lead-1");
  });

  it("CLOSED deal outside crm_leads.status='open' with expired proposal stays OUT", async () => {
    const { admin } = buildAdmin(
      [{ id: "prop-1", lead_id: "lead-fechado", status: "vencida", numero: 1, ano: 2026, valid_until: "2026-01-01", versao: 1, created_at: "2026-01-01T00:00:00Z" }],
      [], // nenhum lead aberto — lead-fechado não está na lista
    );
    const radar = await carregaRadarDeRisco(admin, { organizationId: ORG_ID });
    expect(radar.propostas_vencidas_sem_retomada).toEqual([]);
  });

  it("all queries filter organization_id (isolation)", async () => {
    const { admin, chamadas: calls } = buildAdmin([]);
    await carregaRadarDeRisco(admin, { organizationId: ORG_ID });
    const ofProposals = calls.filter((c) => c.tabela === "crm_proposals");
    expect(ofProposals.length).toBeGreaterThan(0);
    for (const c of ofProposals) {
      expect(c.filtros).toContainEqual(["organization_id", ORG_ID]);
    }
  });
});

describe("carregaRadarDeRisco — proposals awaiting review (C6)", () => {
  beforeEach(() => vi.restoreAllMocks());

  const DRAFT = {
    id: "prop-1",
    lead_id: "lead-1",
    status: "rascunho",
    numero: null,
    ano: null,
    valid_until: "2026-10-16",
    versao: 1,
    created_at: "2026-09-26T00:00:00Z",
    titulo: "Site catálogo",
    contact_id: "c-1",
  };

  it("draft with open notice enters with title, contact and created_at", async () => {
    const { admin } = buildAdmin([DRAFT], undefined, {
      avisos: [{ ref_id: "prop-1" }],
      contatos: [{ id: "c-1", name: "Maria", display_name: null }],
    });
    const radar = await carregaRadarDeRisco(admin, { organizationId: ORG_ID });
    expect(radar.propostas_esperando_revisao).toEqual([
      {
        proposal_id: "prop-1",
        lead_id: "lead-1",
        titulo: "Site catálogo",
        contact_name: "Maria",
        created_at: "2026-09-26T00:00:00Z",
      },
    ]);
  });

  it("draft notice does not retain closed deal in general radar", async () => {
    const { admin } = buildAdmin([DRAFT], [], { avisos: [{ ref_id: "prop-1" }] });
    const radar = await carregaRadarDeRisco(admin, { organizationId: ORG_ID });
    expect(radar.propostas_esperando_revisao).toEqual([]);
  });

  it("draft WITHOUT open notice stays out", async () => {
    const { admin } = buildAdmin([DRAFT], undefined, { avisos: [] });
    const radar = await carregaRadarDeRisco(admin, { organizationId: ORG_ID });
    expect(radar.propostas_esperando_revisao).toEqual([]);
  });

  it("only drafts enter: sent proposal with open notice is not awaiting review", async () => {
    const { admin } = buildAdmin(
      [{ ...DRAFT, status: "enviada" }],
      undefined,
      { avisos: [{ ref_id: "prop-1" }] },
    );
    const radar = await carregaRadarDeRisco(admin, { organizationId: ORG_ID });
    expect(radar.propostas_esperando_revisao).toEqual([]);
  });

  it("orphan without lead_id and open notice stays out: no deal, no radar row", async () => {
    const { admin } = buildAdmin(
      [{ ...DRAFT, lead_id: null }],
      [],
      { avisos: [{ ref_id: "prop-1" }] },
    );
    const radar = await carregaRadarDeRisco(admin, { organizationId: ORG_ID });
    expect(radar.propostas_esperando_revisao).toEqual([]);
  });

  it("notice from another organization never enters: filters organization_id, kind and status", async () => {
    const { admin, chamadas: calls } = buildAdmin([DRAFT], undefined, {
      avisos: [{ ref_id: "prop-1" }],
    });
    await carregaRadarDeRisco(admin, { organizationId: ORG_ID });
    const ofNotices = calls.filter((c) => c.tabela === "agent_inbox_items");
    expect(ofNotices.length).toBeGreaterThan(0);
    for (const c of ofNotices) {
      expect(c.filtros).toContainEqual(["organization_id", ORG_ID]);
      expect(c.filtros).toContainEqual(["kind", "proposta_pronta_para_revisao"]);
      expect(c.filtros).toContainEqual(["status", "open"]);
    }
  });
});

function buildCappedAdmin(leads: Array<{ id: string; status: string; last_activity_at: string }>) {
  const proposals = ["lead-ativo", "lead-fechado"].map((lead_id, i) => ({
    id: `prop-${i}`, lead_id, status: "rascunho", numero: null, ano: null, valid_until: null,
    versao: 1, created_at: "2026-11-04T00:00:00Z", titulo: "x", contact_id: null,
  }));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin: any = {
    from: vi.fn((table: string) => {
      let limit = Infinity;
      let status: unknown;
      let ids: string[] | undefined;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chain: any = {
        select: () => chain, not: () => chain, order: () => chain, is: () => chain, gt: () => chain,
        eq: (field: string, value: unknown) => { if (field === "status") status = value; return chain; },
        in: (field: string, values: string[]) => { if (field === "id") ids = values; return chain; },
        limit: (n: number) => { limit = n; return chain; },
        then: (resolve: (r: { data: unknown[]; error: null }) => void) => {
          if (table === "crm_proposals") return resolve({ data: proposals, error: null });
          if (table === "agent_inbox_items") return resolve({ data: proposals.map((p) => ({ ref_id: p.id })), error: null });
          if (table === "crm_leads") {
            const rows = leads
              .filter((l) => status === undefined || l.status === status)
              .filter((l) => ids === undefined || ids.includes(l.id))
              .sort((a, b) => a.last_activity_at.localeCompare(b.last_activity_at))
              .slice(0, limit)
              .map((l) => ({
                id: l.id, title: "", contact_id: null, owner_user_id: null, owner_kind: null, owner_agent_id: null,
                stage_id: null, last_activity_at: l.last_activity_at, created_at: l.last_activity_at, pipeline_id: "pipeline-1",
              }));
            return resolve({ data: rows, error: null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    }),
  };
  return admin;
}

describe("carregaRadarDeRisco — review with over 500 open deals (C6)", () => {
  const stalled = Array.from({ length: 500 }, (_, i) => ({ id: `parado-${i}`, status: "open", last_activity_at: "2025-01-01T00:00:00Z" }));

  it("draft notice on OPEN recently active deal remains in general radar", async () => {
    const admin = buildCappedAdmin([
      ...stalled,
      { id: "lead-ativo", status: "open", last_activity_at: "2026-11-04T00:00:00Z" },
      { id: "lead-fechado", status: "won", last_activity_at: "2026-11-04T00:00:00Z" },
    ]);
    const radar = await carregaRadarDeRisco(admin, { organizationId: ORG_ID });
    expect(radar.propostas_esperando_revisao.map((p) => p.lead_id)).toEqual(["lead-ativo"]);
  });
});
