import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  linhas: [] as Array<Record<string, unknown>>,
  validarOficial: vi.fn(),
  validarParceiro: vi.fn(),
  validarEspelho: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(async () => ({
    ok: true,
    user: { id: "33333333-3333-4333-8333-333333333333", idioma: "pt-BR" },
    org: { orgId: ORG, role: "admin" },
  })),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: vi.fn(async () => "cifrado"),
  decryptWebhookSecret: vi.fn(async () => null),
}));
vi.mock("@/lib/webhooks/url-publica", () => ({
  basePublicaDaInstalacao: () => "https://crm.test",
  basePublicaDoWebhookMeta: () => "https://crm.test",
}));
vi.mock("@/lib/channels/meta/validate-credentials", () => ({
  validateMetaCredentials: h.validarOficial,
}));
vi.mock("@/lib/channels/meta/webhook-da-sessao", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  registerSessionWebhook: vi.fn(async () => null),
}));
vi.mock("@/lib/channels/connect", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  validatePartnerCredentials: h.validarParceiro,
}));
vi.mock("@/lib/channels/graph-parceiro/credentials", () => ({
  graphPartnerChannelEnabled: () => true,
  GRAPH_PARTNER_LABEL: "Parceiro",
}));
vi.mock("@/lib/channels/graph-parceiro/validate-credentials", () => ({
  validateGraphPartnerCredentials: h.validarEspelho,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => doubleDatabase() }));

import { PATCH as renomear } from "@/app/api/v1/channel-sessions/[id]/name/route";
import { POST as salvarEspelho } from "@/app/api/v1/channels/graph-partner/route";
import { POST as salvarOficial } from "@/app/api/v1/channels/official/route";
import { POST as salvarParceiro } from "@/app/api/v1/channels/partner/route";
import { CHANNEL_PROVIDER_DATAFY, CHANNEL_PROVIDER_META } from "@/lib/channels/capabilities";
import { PARTNER_CHANNEL_PROVIDER } from "@/lib/channels/connect";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";


function doubleDatabase() {
  return {
    from() {
      const filters: Array<[string, unknown]> = [];
      let op: "select" | "update" | "insert" | "delete" = "select";
      let bodyLocal: Record<string, unknown> = {};
      let single = false;
      let withReturn = false;
      const match = () =>
        h.linhas.filter((l) => filters.every(([c, v]) => (l[c] ?? null) === v));
      const run = () => {

        if (op === "delete") return { error: null, count: 0 };
        if (op === "insert") {
          const newValue = { id: CHANNEL, archived_at: null, ...bodyLocal };
          h.linhas.push(newValue);
          return { data: newValue, error: null };
        }
        const achadas = match();
        if (op === "update") {
          for (const l of achadas) Object.assign(l, bodyLocal);
          if (!withReturn) return { data: null, error: null };
        }
        return { data: single ? (achadas[0] ?? null) : achadas, error: null };
      };
      const q = {
        select: () => ((withReturn = true), q),
        eq: (c: string, v: unknown) => (filters.push([c, v]), q),
        is: (c: string, v: unknown) => (filters.push([c, v]), q),
        neq: () => q,
        order: () => q,
        limit: () => q,
        maybeSingle: () => ((single = true), q),
        single: () => ((single = true), q),
        update: (p: Record<string, unknown>) => ((op = "update"), (bodyLocal = p), (withReturn = false), q),
        insert: (p: Record<string, unknown>) => ((op = "insert"), (bodyLocal = p), q),
        delete: () => ((op = "delete"), q),
        then: (ok: (r: unknown) => unknown, error?: (e: unknown) => unknown) =>
          Promise.resolve(run()).then(ok, error),
      };
      return q;
    },
  };
}

const order = (url: string, method: string, body: unknown) =>
  new NextRequest(`https://crm.test${url}`, { method, body: JSON.stringify(body) });

async function renameTo(name: string) {
  const r = await renomear(order(`/api/v1/channel-sessions/${CHANNEL}/name`, "PATCH", { display_name: name }), {
    params: Promise.resolve({ id: CHANNEL }),
  });
  expect(r.status).toBe(200);
}

function channel(provider: string): Record<string, unknown> {
  return {
    id: CHANNEL,
    organization_id: ORG,
    provider,
    display_name: "Nome do provedor",
    webhook_path_token: "tok123456789",
    archived_at: null,
    status: "WORKING",
    created_at: "2026-10-01T00:00:00.000Z",
  };
}

const PATHS = [
  {
    nome: "canal oficial",
    provider: CHANNEL_PROVIDER_META,
    salvar: () =>
      salvarOficial(
        order("/api/v1/channels/official", "POST", {
          phone_number_id: "1234567",
          waba_id: "7654321",
          token: "t".repeat(30),
        }),
      ),
  },
  {
    nome: "partner provider",
    provider: PARTNER_CHANNEL_PROVIDER,
    salvar: () =>
      salvarParceiro(order("/api/v1/channels/partner", "POST", { account_id: "conta-1", api_key: "k".repeat(20) })),
  },
  {
    nome: "parceiro que espelha a Cloud API",
    provider: CHANNEL_PROVIDER_DATAFY,
    salvar: () => salvarEspelho(order("/api/v1/channels/graph-partner", "POST", { token: "x".repeat(30) })),
  },
];

beforeEach(() => {
  h.linhas.length = 0;
  h.validarOficial.mockResolvedValue({ ok: true, displayPhoneNumber: "5531999990000", verifiedName: "Nome do provedor" });
  h.validarParceiro.mockResolvedValue({ ok: true, phoneNumber: "5531999990000", displayName: "Nome do provedor", qualityRating: null });
  h.validarEspelho.mockResolvedValue({
    ok: true,
    phoneNumberId: "1234567",
    wabaId: "7654321",
    displayPhoneNumber: "5531999990000",
    verifiedName: "Nome do provedor",
  });
});

describe.each(PATHS)("$nome", ({ provider, salvar: save }) => {
  it("rename → save credential again → name given to hand continues", async () => {
    h.linhas.push(channel(provider));
    await renameTo("WA | Fixo 7906");

    const r = await save();

    expect(r.status).toBe(200);
    expect(h.linhas).toHaveLength(1);
    expect(h.linhas[0]!.display_name).toBe("WA | Fixo 7906");
  });

  it("the first connection continues to receive the name of the provider", async () => {
    const r = await save();

    expect(r.status).toBe(200);
    expect(h.linhas).toHaveLength(1);
    expect(h.linhas[0]!.display_name).toBe("Nome do provedor");
  });
});
