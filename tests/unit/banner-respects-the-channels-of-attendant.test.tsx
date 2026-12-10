import type { ReactElement, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "org-1";


const CHANNEL_ATTENDANT = {
  id: "sess-vendas",
  display_name: "Sales",
  phone_number: "5511900000001",
  status: "FAILED",
  waha_session_name: "vendas-1",
};
const CHANNEL_OTHER_SETOR = {
  id: "sess-suporte",
  display_name: null,
  phone_number: "5511900000002",
  status: "SCAN_QR_CODE",
  waha_session_name: "suporte-1",
};

const orders = { sessao: [] as string[], servico: [] as string[] };

function customerFalse(routes: Record<string, unknown[]>, record: string[]) {
  return {
    from(table: string) {
      record.push(table);
      const rows = routes[table] ?? [];
      const query: Record<string, unknown> = {};
      for (const metodo of ["select", "eq", "is", "order", "limit", "in", "neq", "not"]) {
        query[metodo] = () => query;
      }
      const answer = async () => ({ data: rows, error: null });
      query.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
      query.single = query.maybeSingle;
      query.then = (ok: (v: unknown) => unknown, failure: (e: unknown) => unknown) =>
        answer().then(ok, failure);
      return query;
    },
  };
}

const ORGANIZATION = [
  { onboarded_at: "2026-01-01", status: "active", settings: null, timezone: null },
];

const policy = { linhas: [] as unknown[] };
let role: "agent" | "admin" = "agent";

const customerOfSession = customerFalse(
  { channel_sessions: policy.linhas, organizations: ORGANIZATION },
  orders.sessao,
);
const customerOfService = customerFalse(
  { channel_sessions: [CHANNEL_ATTENDANT, CHANNEL_OTHER_SETOR], organizations: ORGANIZATION },
  orders.servico,
);



vi.mock("@/lib/supabase/server", () => ({ createClient: async () => customerOfSession }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => customerOfService }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => ({
    id: "atendente-1",
    idioma: "pt-BR",
    is_platform_admin: false,
    support: null,
    organizations: [],
  }),
  resolveActiveOrg: async () => ({ orgId: ORG, role: role, interface_settings: null }),
  isMfaEnrolled: async () => true,
  requireMfaProof: async () => {},
  requiresMfa: async () => false,
}));
vi.mock("@/lib/auth/revoked-membership", () => ({ wasAccessRevoked: async () => false }));
vi.mock("next/navigation", () => ({
  redirect: (destination: string) => {
    throw new Error(`redirect inesperado para ${destination}`);
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("@/lib/branding/installation", () => ({ installationBranding: async () => ({}) }));
vi.mock("@/lib/branding/organization", () => ({
  resolveOrganizationBranding: () => ({
    name: "Deskcomm",
    logoUrl: null,
    cor: "#000000",
    origens: { nome: "instalacao", logoUrl: "instalacao", cor: "instalacao" },
  }),
}));

function find(inValue: ReactNode, target: unknown): ReactElement | null {
  if (!inValue || typeof inValue !== "object") return null;
  if (Array.isArray(inValue)) {
    for (const child of inValue) {
      const findLocal = find(child as ReactNode, target);
      if (findLocal) return findLocal;
    }
    return null;
  }
  const element = inValue as ReactElement<{ children?: ReactNode }>;
  if (element.type === target) return element;
  return find(element.props?.children, target);
}

type Caida = { id: string; apelido: string; status: string };


async function payloadOfRange(orgId: string): Promise<Caida[] | null> {
  const { ConnectionDownBanner: ConnectionCaidaBanner } = await import("@/components/app/DownConnectionBanner");
  const { default: AppLayout } = await import("@/app/app/layout");

  const tree = (await AppLayout({ children: null })) as ReactElement;
  const range = find(tree, ConnectionCaidaBanner) as ReactElement<{ caidas: Caida[] }> | null;
  if (!range) return null;
  expect(orgId).toBe(ORG);
  return range.props.caidas;
}

function policyReturns(...rows: unknown[]) {
  policy.linhas.length = 0;
  policy.linhas.push(...rows);
}

beforeEach(() => {
  orders.sessao.length = 0;
  orders.servico.length = 0;
  policy.linhas.length = 0;
  role = "agent";
});

describe("the dropped connection range respects the attendant channels", () => {
  it("restricted attendant DOES NOT receive the channel of the other department — neither nickname nor number", async () => {
    policyReturns(CHANNEL_ATTENDANT);

    const falls = await payloadOfRange(ORG);

    expect(falls).not.toBeNull();
    expect(falls!.map((c) => c.id)).toEqual(["sess-vendas"]);


    const payload = JSON.stringify(falls);
    expect(payload).not.toContain("Suporte");
    expect(payload).not.toContain("5511900000002");
  });

  it("POSITIVE CONTROL: the same attendant continues to see his own channel down", async () => {
    policyReturns(CHANNEL_ATTENDANT);

    const falls = await payloadOfRange(ORG);

    expect(falls!.map((c) => c.id)).toContain("sess-vendas");
    expect(falls!.find((c) => c.id === "sess-vendas")?.apelido).toBe("Sales");
    expect(falls!.find((c) => c.id === "sess-vendas")?.status).toBe("FAILED");
  });

  it("admin sees BOTH channels — the full administrative view is preserved", async () => {
    role = "admin";
    policyReturns(CHANNEL_ATTENDANT, CHANNEL_OTHER_SETOR);

    const falls = await payloadOfRange(ORG);

    expect(falls!.map((c) => c.apelido)).toEqual(["Sales", "5511900000002"]);
  });

  it("whoever asks through the channels is the SESSION customer, never the service customer", async () => {
    policyReturns(CHANNEL_ATTENDANT);

    await payloadOfRange(ORG);

    expect(orders.sessao).toContain("channel_sessions");
    expect(orders.servico).not.toContain("channel_sessions");
  });

  it("without visible channel, track does not appear (fails for silent side)", async () => {


    const falls = await payloadOfRange(ORG);

    expect(falls).toEqual([]);
  });
});
