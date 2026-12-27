import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const {
  loadAuthUserMock,
  resolveActiveOrgMock,
  createAdminClientMock,
  isConfiguredMock,
  maybeSingleMock,
} = vi.hoisted(() => ({
  loadAuthUserMock: vi.fn(),
  resolveActiveOrgMock: vi.fn(),
  createAdminClientMock: vi.fn(),
  isConfiguredMock: vi.fn(),
  maybeSingleMock: vi.fn(),
}));

vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: loadAuthUserMock,
  resolveActiveOrg: resolveActiveOrgMock,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: createAdminClientMock }));
vi.mock("@/lib/nuvemshop/config", () => ({ isConfigured: isConfiguredMock }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: unknown }) => (
    <a href={typeof href === "string" ? href : ""}>{children as never}</a>
  ),
}));
// The toast reads `useSearchParams`; catalog status has its own test. Here the
// focus is the promise written on the page.
vi.mock("./_components/StatusToast", () => ({ StatusToast: () => null }));
vi.mock("./_components/ConnectButton", () => ({
  ConnectButton: () => <button>conectar</button>,
  DisconnectButton: () => <button>desconectar</button>,
}));
vi.mock("./_components/CatalogState", () => ({
  CatalogState: () => <div data-testid="estado-catalogo" />,
}));

import NuvemshopIntegrationPage from "./page";

const ORG_ID = "11111111-1111-4111-8111-111111111111";

const INTEGRATION = {
  id: "22222222-2222-4222-8222-222222222222",
  status: "healthy",
  scopes: ["read_products", "read_orders"],
  store_metadata: { store_id: "9001" },
  webhook_subscriptions: { product: { id: 1 }, order: { id: 2 } },
  last_sync_at: "2026-11-01T12:00:00.000Z",
};

function userFixture(locale: string) {
  return { id: "u1", locale, is_platform_admin: false, support: false };
}

beforeEach(() => {
  vi.clearAllMocks();
  isConfiguredMock.mockReturnValue(true);
  resolveActiveOrgMock.mockResolvedValue({ orgId: ORG_ID, role: "admin" });
  maybeSingleMock.mockResolvedValue({ data: INTEGRATION });
  const builder = {
    select: () => builder,
    eq: () => builder,
    maybeSingle: maybeSingleMock,
  };
  createAdminClientMock.mockReturnValue({ from: () => builder });
});

describe("the screen's promise points to the right place", () => {
  it("for legacy pt-BR, the English catalog notice points to AI Agent › Knowledge", async () => {
    loadAuthUserMock.mockResolvedValue(userFixture("pt-BR"));

    const html = renderToStaticMarkup(await NuvemshopIntegrationPage());

    // The actual destination, with the source NAME users will find on the library screen.
    expect(html).toContain("AI Agent › Knowledge");
    expect(html).toContain("Product catalog");
    // The link to where the text directs users.
    expect(html).toContain('href="/app/ai/knowledge/sources"');
    // The old promise no longer appears: it sent users looking in the wrong place.
    expect(html).not.toContain("Sincroniza pedidos, produtos e clientes");
  });

  it("for legacy es, the catalog notice gives the same destination in English", async () => {
    loadAuthUserMock.mockResolvedValue(userFixture("es"));

    const html = renderToStaticMarkup(await NuvemshopIntegrationPage());

    expect(html).toContain("AI Agent › Knowledge");
    expect(html).not.toContain("Sincroniza pedidos, produtos e clientes");
  });

  it("positive control: an organization that never connected gets no catalog card and the screen does not break", async () => {
    loadAuthUserMock.mockResolvedValue(userFixture("pt-BR"));
    maybeSingleMock.mockResolvedValue({ data: null });

    const html = renderToStaticMarkup(await NuvemshopIntegrationPage());

    expect(html).toContain("Connect Nuvemshop");
    // The corrected promise remains visible before connecting — it
    // explains where products go when the store is connected.
    expect(html).toContain("AI Agent › Knowledge");
    // Without an integration there is no source to show; the card is not rendered.
    expect(html).not.toContain('data-testid="estado-catalogo"');
  });
});
