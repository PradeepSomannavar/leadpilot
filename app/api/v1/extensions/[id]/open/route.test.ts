import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { EXTENSION_CAPABILITIES, PORTA_DA_CAPACIDADE } from "@/lib/extensions/capacidades";
import { loadExtensionGuide } from "@/lib/extensions/service";
import { requireSupportWrite } from "@/lib/impersonate/support";

import { POST } from "./route";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/extensions/service", () => ({ loadExtensionGuide: vi.fn() }));

const org = "30000000-0000-4000-8000-000000000001";
const installation = "30000000-0000-4000-8000-000000000002";
const CARD = "um-cartao";

function requestData(capability: string) {
  return new Request(`http://localhost/api/v1/extensions/${installation}/open`, {
    method: "POST",
    headers: { "content-type": "application/json", "X-Expected-Organization-Id": org },
    body: JSON.stringify({ capability, expected_revision: 1, card_id: CARD }),
  });
}

const routeContext = { params: Promise.resolve({ id: installation }) };

function guideWith(capability: string) {
  return {
    revision: 1,
    manifest: { contributions: { crm_cards: [{ id: CARD, action: { capability } }] } },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: org },
    org: { orgId: org },
  } as never);
});

describe("the click route resolves the destination by capability", () => {
  it.each([...EXTENSION_CAPABILITIES])("%s opens its own destination, not Tasks", async (capability) => {
    vi.mocked(loadExtensionGuide).mockResolvedValue(guideWith(capability) as never);

    const response = await POST(requestData(capability), routeContext);
    const responseBody = (await response.json()) as { data?: { href?: string } };

    expect(response.status).toBe(200);
    expect(
      responseBody.data?.href,
      `${capability} devolveu ${responseBody.data?.href}: o botão leva a pessoa para o lugar errado`,
    ).toBe(PORTA_DA_CAPACIDADE[capability].destino);
  });

  it("control: all six destinations are distinct", () => {
    // Without this case, a handler returning the same href would pass the preceding test if the
    // map also pointed everything to one place — exactly what went wrong.
    const destinations = EXTENSION_CAPABILITIES.map((c) => PORTA_DA_CAPACIDADE[c].destino);
    expect(new Set(destinations).size).toBe(destinations.length);
  });

  it("uses the installed version's card and rejects a mismatched capability", async () => {
    // The package names the capability in the request, but the installed card decides.
    vi.mocked(loadExtensionGuide).mockResolvedValue(guideWith("tasks.open") as never);

    const response = await POST(requestData("inbox.open"), routeContext);

    expect(response.status).not.toBe(200);
  });
});
