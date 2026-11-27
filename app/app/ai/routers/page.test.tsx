import { describe, expect, it, vi } from "vitest";

const { requireAuthMock, resolveActiveOrgMock, createClientMock, selectableMock } = vi.hoisted(() => ({
  requireAuthMock: vi.fn(),
  resolveActiveOrgMock: vi.fn(),
  createClientMock: vi.fn(),
  selectableMock: vi.fn(),
}));

vi.mock("@/lib/auth/server", () => ({
  requireAuth: requireAuthMock,
  resolveActiveOrg: resolveActiveOrgMock,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("@/lib/channels/selectable", () => ({ listSelectableChannels: selectableMock }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));
vi.mock("./_client", () => ({ RoutersClient: () => null }));

import RoutersPage from "./page";
import { lerEstadoDosRoteadores, rotuloDoNumero } from "./estado-dos-numeros";
import type { SelectableChannel } from "@/lib/channels/selectable";
import type { RouterListItem } from "@/hooks/ai/useRouters";

/** O `RoutersClient` do JSX (o componente é `null`; o que interessa são as props). */
function clientProps(no: unknown): Record<string, unknown> | null {
  if (no === null || typeof no !== "object") return null;
  const element = no as { props?: Record<string, unknown> };
  const props = element.props;
  if (props && "initialState" in props) return props;
  const children = (props?.children ?? []) as unknown;
  for (const filho of Array.isArray(children) ? children : [children]) {
    const found = clientProps(filho);
    if (found !== null) return found;
  }
  return null;
}

const ORG = "22222222-2222-4222-8222-222222222222";
const ROUTER_FOR_OLD_NUMBER = "55555555-5555-4555-8555-555555555551";
const VALID_ROUTER = "55555555-5555-4555-8555-555555555552";
const OLD_CHANNEL = "44444444-4444-4444-8444-444444444441";
const NEW_CHANNEL = "44444444-4444-4444-8444-444444444442";
const CHANNEL_WITH_ROUTER = "44444444-4444-4444-8444-444444444443";

const ROUTERS_FIXTURE = [
  {
    id: ROUTER_FOR_OLD_NUMBER,
    name: "Support",
    channel_session_id: OLD_CHANNEL,
    is_active: true,
    fallback_agent_id: null,
    updated_at: "2026-10-01T00:00:00Z",
  },
  {
    id: VALID_ROUTER,
    name: "Suporte",
    channel_session_id: CHANNEL_WITH_ROUTER,
    is_active: true,
    fallback_agent_id: null,
    updated_at: "2026-10-01T00:00:00Z",
  },
];

  /** The old number is NOT here: it was archived. The new number has no router. */
const CHANNELS_FIXTURE = [
  {
    id: NEW_CHANNEL,
    display_name: "Appointment",
    status: "connected",
    phone_number: "5511999990000",
    aceitaMensagemLivre: true,
  },
  {
    id: CHANNEL_WITH_ROUTER,
    display_name: "Suporte",
    status: "connected",
    phone_number: "5511999990001",
    aceitaMensagemLivre: true,
  },
] as unknown as SelectableChannel[];

function chain(result: unknown) {
  const q = {
    select() {
      return q;
    },
    eq() {
      return q;
    },
    is() {
      return q;
    },
    order: () => Promise.resolve({ data: result, error: null }),
    maybeSingle: () => Promise.resolve({ data: result, error: null }),
  };
  return q;
}

describe("#4340 router list — reflect number state, not just the row", () => {
  it("marks a router for a removed number INACTIVE and lists numbers without routers", async () => {
    requireAuthMock.mockResolvedValue({ is_platform_admin: true, support: false, idioma: "pt-BR" });
    resolveActiveOrgMock.mockResolvedValue({ orgId: ORG, role: "admin" });
    selectableMock.mockResolvedValue(CHANNELS_FIXTURE);
    createClientMock.mockReturnValue({
      from: (table: string) =>
        chain(
          table === "ai_routers"
            ? ROUTERS_FIXTURE
            : table === "ai_router_members"
              ? [{ router_id: VALID_ROUTER }]
              : [],
        ),
    });

    const props = clientProps(await RoutersPage()) as unknown as {
      initialState: { routers: RouterListItem[] };
      numerosSemRoteador: Array<{ id: string; rotulo: string }>;
    };
    const byId = new Map(props.initialState.routers.map((r) => [r.id, r]));

  // The bug: a router pointing to an archived number remained "active."
    expect(
      byId.get(ROUTER_FOR_OLD_NUMBER)?.is_active,
      "o roteador de número removido continua parecendo ativo",
    ).toBe(false);
  // A router whose number still exists is unaffected.
    expect(byId.get(VALID_ROUTER)?.is_active).toBe(true);
  // The NEW number, with no router, must appear with the notice.
    expect(props.numerosSemRoteador).toEqual([
      { id: NEW_CHANNEL, rotulo: "Agendamento · 5511999990000" },
    ]);
  });

  it("does not show a notice for an available number that already has a router", () => {
    const state = lerEstadoDosRoteadores(
      ROUTERS_FIXTURE.map((r) => ({ ...r, member_count: 0 })) as RouterListItem[],
      CHANNELS_FIXTURE,
    );

    expect(state.numerosRemovidos).toEqual([ROUTER_FOR_OLD_NUMBER]);
    expect(state.numerosSemRoteador.map((n) => n.id)).toEqual([NEW_CHANNEL]);
    expect(state.itens).toHaveLength(2);
  });

  it("uses the same number label on every screen", () => {
    expect(rotuloDoNumero({ ...CHANNELS_FIXTURE[0]!, phone_number: null })).toBe("Appointment");
  });
});
