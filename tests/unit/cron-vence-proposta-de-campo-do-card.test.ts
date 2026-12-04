// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  vencidasNoCard: [] as string[],
  vencidasNoContato: [] as string[],

  orgsPorTabela: {
    contact_field_proposals: [] as { organization_id: string }[],
    lead_field_proposals: [] as { organization_id: string }[],
  },
}));

vi.mock("@/lib/auth/cron-auth", () => ({ authorizeCron: () => true }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: "contact_field_proposals" | "lead_field_proposals") => {
      const b = {
        select: () => b,
        eq: () => b,
        lt: () => b,
        then: (ok: (r: { data: unknown; error: null }) => unknown) =>
          Promise.resolve({ data: h.orgsPorTabela[table], error: null }).then(ok),
      };
      return b;
    },
  }),
}));
vi.mock("@/lib/contacts/proposta-de-dado", () => ({
  vencePropostasDeDado: async (db: unknown, org: string) => {
    h.vencidasNoContato.push(org);
    return { vencidas: 0, itensDeCaixa: 0 };
  },
}));
vi.mock("@/lib/leads/proposta-de-campos-por-documento", () => ({
  vencePropostasDeCampo: async (db: unknown, org: string) => {
    h.vencidasNoCard.push(org);
    return { vencidas: 1 };
  },
}));

import { GET } from "@/app/api/v1/cron/contact-proposals-watcher/route";

beforeEach(() => {
  h.vencidasNoCard = [];
  h.vencidasNoContato = [];
  h.orgsPorTabela = { contact_field_proposals: [], lead_field_proposals: [] };
});

describe("cron beats CARD field proposal (#3316)", () => {
  it("⭐ organization that only has a CARD proposal is swept — and the count is its own", async () => {


    h.orgsPorTabela.lead_field_proposals = [{ organization_id: "org-do-card" }];

    const r = await GET(
      new NextRequest("http://localhost/api/v1/cron/contact-proposals-watcher", {
        headers: { authorization: "Bearer teste" },
      }),
    );
    const body = (await r.json()) as {
      data: { lead_field_proposals_expired: number; proposals_expired: number };
    };

    expect(r.status).toBe(200);
    expect(h.vencidasNoCard).toEqual(["org-do-card"]);
    expect(body.data.lead_field_proposals_expired).toBe(1);


    expect(body.data.proposals_expired).toBe(0);
  });

  it("both queues in the SAME pass, without repeated org", async () => {
    h.orgsPorTabela.contact_field_proposals = [{ organization_id: "org-a" }];
    h.orgsPorTabela.lead_field_proposals = [
      { organization_id: "org-a" },
      { organization_id: "org-b" },
    ];

    await GET(new NextRequest("http://localhost/api/v1/cron/contact-proposals-watcher"));

    expect(h.vencidasNoContato.sort()).toEqual(["org-a", "org-b"]);
    expect(h.vencidasNoCard.sort()).toEqual(["org-a", "org-b"]);
  });
});
