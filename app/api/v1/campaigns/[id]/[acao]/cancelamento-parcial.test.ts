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
const CANCELLED_AT = "2026-11-01T10:00:00.000Z";
type Row = Record<string, unknown>;

function bancada(options: {
  statusDaCampanha?: string;
  destinatarios?: string[];
  /** Quantas gravações em `campaign_recipients` falham, a partir da primeira. */
  falhas?: number;
}) {
  let failures = options.falhas ?? 0;
  const campaign: Row = {
    id: CAMPAIGN,
    organization_id: ORG,
    status: options.statusDaCampanha ?? "ready",
    cancelled_at: options.statusDaCampanha === "cancelled" ? CANCELLED_AT : null,
    provider_broadcast_id: null,
  };
  const recipients: Row[] = (options.destinatarios ?? ["pending"]).map((status, i) => ({
    id: `r-${i + 1}`,
    campaign_id: CAMPAIGN,
    status,
  }));
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const table = url.pathname.split("/").at(-1);
    expect(["campaigns", "campaign_recipients"]).toContain(table);
    if (init?.method === "PATCH" && table === "campaign_recipients" && failures > 0) {
      failures -= 1;
      return Response.json({ code: "57014", message: "canceling statement due to statement timeout" }, { status: 500 });
    }
    const rows = table === "campaigns" ? [campaign] : recipients;
    const match = rows.filter((row) =>
      [...url.searchParams].every(([column, filter]) => {
        if (filter.startsWith("eq.")) return String(row[column]) === filter.slice(3);
        if (filter.startsWith("in.(")) return filter.slice(4, -1).split(",").includes(String(row[column]));
        return true;
      }),
    );
    if (init?.method === "PATCH") for (const l of match) Object.assign(l, JSON.parse(String(init.body)));
    return Response.json(match.map((l) => ({ ...l })));
  };
  const client = criarSupabase("http://postgrest.invalid", "chave-sintetica", {
    global: { fetch: transport },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  vi.mocked(createAdminClient).mockReturnValue(client as never);
  return { campanha: campaign, destinatarios: recipients };
}

async function cancel() {
  return POST(new NextRequest(`http://localhost/api/v1/campaigns/${CAMPAIGN}/cancelar`, { method: "POST" }), {
    params: Promise.resolve({ id: CAMPAIGN, acao: "cancelar" }),
  });
}

describe("cancellation with a failure closing the queue (#4498)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "11111111-1111-4111-8111-111111111111", idioma: "pt-BR" },
      org: { orgId: ORG, name: "Org", role: "manager" },
    } as never);
  });

  it("queue failure returns an error, not «0 cancelled», and the audit says the queue remained open", async () => {
    const { campanha: campaign, destinatarios: recipients } = bancada({ falhas: 1 });
    const response = await cancel();
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.data).toBeUndefined();
    expect(JSON.stringify(body)).toContain("Cancel again to finish.");
    expect(campaign.status).toBe("cancelled");
    expect(recipients[0]!.status).toBe("pending");
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "campaign.cancelled", metadata: { cancelados: 0, fila_fechada: false } }),
    );
  });

  it("retry after the database recovers closes the queue and preserves the cancellation date", async () => {
    const { campanha: campaign, destinatarios: recipients } = bancada({ falhas: 1, destinatarios: ["pending", "queued", "sent"] });
    expect((await cancel()).status).toBe(500);
    const cancelledAt = campaign.cancelled_at;
    vi.mocked(audit).mockClear();

    const attempt = await cancel();
    expect(attempt.status).toBe(200);
    expect(await attempt.json()).toMatchObject({ data: { cancelados: 2, reconciliado: true } });
    expect(recipients.map((d) => d.status)).toEqual(["cancelled", "cancelled", "sent"]);
    expect(campaign.status).toBe("cancelled");
    expect(campaign.cancelled_at).toBe(cancelledAt);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "campaign.cancelled", metadata: { cancelados: 2, reconciliado: true } }),
    );
  });

  it("retry while the database is still down returns another error without auditing", async () => {
    const { destinatarios: recipients } = bancada({ statusDaCampanha: "cancelled", falhas: 1 });
    const attempt = await cancel();
    expect(attempt.status).toBe(500);
    expect(recipients[0]!.status).toBe("pending");
    expect(audit).not.toHaveBeenCalled();
  });

  it("already-cancelled with no queued recipients stays 409, and `sending` is untouched", async () => {
    const { destinatarios: recipients } = bancada({ statusDaCampanha: "cancelled", destinatarios: ["sending", "cancelled"] });
    const attempt = await cancel();
    expect(attempt.status).toBe(409);
    expect(recipients.map((d) => d.status)).toEqual(["sending", "cancelled"]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("control: without errors, cancels the campaign and queue together, with no reconciliation marker", async () => {
    const { campanha: campaign, destinatarios: recipients } = bancada({ destinatarios: ["pending", "queued", "sending"] });
    const response = await cancel();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data).toEqual({ cancelados: 2 });
    expect(campaign.status).toBe("cancelled");
    expect(recipients.map((d) => d.status)).toEqual(["cancelled", "cancelled", "sending"]);
  });
});
