/** Real route and preparation; real PostgREST client with an in-memory transport. */
import { createClient as criarSupabase } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

import { POST } from "./route";

vi.mock("@/lib/audit", () => ({ audit: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const CAMPAIGN = "33333333-3333-4333-8333-333333333333";
const CONTACT = "44444444-4444-4444-8444-444444444444";
type Row = Record<string, unknown>;

function bancada(failOnCompletion: boolean) {
  const campaign: Row = {
    id: CAMPAIGN,
    organization_id: ORG,
    name: "Campanha de teste",
    status: "draft",
    channel_session_id: "55555555-5555-4555-8555-555555555555",
    message_mode: "text",
    message_body: "Olá, {{nome}}",
    base_legal: "consent",
    audience_filter: { origens: ["import"], limite: 1 },
    content_version: 1,
    audience_version: 0,
  };
  const tables: Record<string, Row[]> = {
    campaigns: [campaign],
    campaign_recipients: [],
    campaign_suppressions: [],
    contacts: [{
      id: CONTACT,
      organization_id: ORG,
      name: "Ana",
      phone_number: "+5581999990000",
      kind: "person",
      source: "import",
      is_merged_into: null,
      is_blocked: false,
      is_personal: false,
      is_anonymized: false,
      created_at: "2026-11-01T12:00:00.000Z",
    }],
  };
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const table = url.pathname.split("/").at(-1)!;
    expect(tables).toHaveProperty(table);
    const metodo = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) as Row | Row[] : null;
    const selected = tables[table]!.filter((l) => [...url.searchParams].every(([column, filter]) => {
      if (filter.startsWith("eq.")) return String(l[column]) === filter.slice(3);
      if (filter.startsWith("neq.")) return String(l[column]) !== filter.slice(4);
      if (filter === "is.null") return l[column] == null;
      if (filter === "not.is.null") return l[column] != null;
      if (filter.startsWith("in.(")) return filter.slice(4, -1).split(",").includes(String(l[column]));
      return true;
    }));
    if (metodo === "PATCH") {
      if (table === "campaigns" && (body as Row).status === "ready" && failOnCompletion) {
        failOnCompletion = false;
        return Response.json({ code: "57014", message: "canceling statement due to statement timeout" }, { status: 500 });
      }
      selected.forEach((l) => Object.assign(l, body));
    } else if (metodo === "DELETE") {
      tables[table] = tables[table]!.filter((l) => !selected.includes(l));
    } else if (metodo === "POST") {
      tables[table]!.push(...(Array.isArray(body) ? body : [body!]).map((l) => ({ ...l })));
    } else {
      expect(["GET", "HEAD"]).toContain(metodo);
    }
    if (metodo === "HEAD") return new Response(null, { headers: { "Content-Range": `*/${selected.length}` } });
    if (metodo === "POST" || metodo === "DELETE" || (metodo === "PATCH" && !url.searchParams.has("select"))) {
      return new Response(null, { status: 204 });
    }
    return Response.json(selected);
  };
  const client = criarSupabase("http://postgrest.invalid", "chave-sintetica", {
    global: { fetch: transport },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  vi.mocked(createAdminClient).mockReturnValue(client as never);
  return { campanha: campaign, tabelas: tables };
}

async function preparar() {
  return POST(new NextRequest(`http://localhost/api/v1/campaigns/${CAMPAIGN}/preparar`, { method: "POST" }), {
    params: Promise.resolve({ id: CAMPAIGN, acao: "preparar" }),
  });
}

describe("campaign preparation confirmation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "11111111-1111-4111-8111-111111111111", idioma: "pt-BR" },
      org: { orgId: ORG, name: "Org", role: "manager" },
    } as never);
  });

  it("does not confirm or audit success when the database refuses completion; allows preparation to be retried", async () => {
    const { campanha: campaign, tabelas: tables } = bancada(true);
    const response = await preparar();
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: { code: "internal_error" } });
    expect(campaign.status).toBe("draft");
    expect(tables.campaign_recipients).toHaveLength(1);
    expect(audit).not.toHaveBeenCalled();

    const attempt = await preparar();
    expect(attempt.status).toBe(200);
    expect(campaign).toMatchObject({ status: "ready", audience_version: 1, snapshot_eligible: 1 });
    expect(tables.campaign_recipients).toHaveLength(1);
    expect(audit).toHaveBeenCalledOnce();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "campaign.prepared" }));
  });

  it("continues confirming and auditing the snapshot that was saved and became ready", async () => {
    const { campanha: campaign, tabelas: tables } = bancada(false);
    const response = await preparar();
    expect(response.status).toBe(200);
    expect(campaign).toMatchObject({ status: "ready", audience_version: 1, snapshot_total: 1, snapshot_eligible: 1 });
    expect(tables.campaign_recipients).toEqual([expect.objectContaining({
      contact_id: CONTACT, campaign_id: CAMPAIGN, status: "pending", eligibility_status: "eligible",
    })]);
    expect(audit).toHaveBeenCalledOnce();
  });
});
