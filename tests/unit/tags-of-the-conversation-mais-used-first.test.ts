import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
const logWarn = vi.hoisted(() => vi.fn());
vi.mock("@/lib/logger", () => ({
  logger: { warn: logWarn, error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const ORG = "org-1";

type Conversation = { tags: string[] | null; updated_at?: string };

function databaseFalse(args: {
  canonicas?: string[];
  emUso?: string[];
  conversas?: Conversation[];
  erroDaContagem?: { message: string } | null;
}) {
  const from = (table: string) => {
    if (table === "organizations") {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { settings: { canonical_conversation_tags: args.canonicas ?? [] } },
              error: null,
            }),
          }),
        }),
      };
    }
    let limit = Infinity;
    const chain = {
      select: () => chain,
      eq: () => chain,
      neq: () => chain,
      order: () => chain,
      limit: (n: number) => ((limit = n), chain),
      then: (response: (v: unknown) => unknown) =>
        Promise.resolve({
          data: args.erroDaContagem ? null : (args.conversas ?? []).slice(0, limit),
          error: args.erroDaContagem ?? null,
        }).then(response),
    };
    return chain;
  };
  return {
    from,
    rpc: async () => ({
      data: (args.emUso ?? []).map((tag) => ({ tag })),
      error: null,
    }),
  } as never;
}

async function callsRoute() {
  const { GET } = await import("@/app/api/v1/conversation-tags/route");
  const response = await GET(new NextRequest("http://x/api/v1/conversation-tags"));
  return { status: response.status, body: (await response.json()) as { data?: string[] } };
}

beforeEach(() => {
  logWarn.mockReset();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: ORG, name: "Org", role: "agent" },
  } as never);
});

describe("GET /api/v1/conversation-tags", () => {
  it("the most used come first, not the first in the alphabet", async () => {


    vi.mocked(createClient).mockResolvedValue(
      databaseFalse({
        canonicas: ["aaa-semente"],
        emUso: ["abelha", "zebra", "aaa-semente"],
        conversas: [{ tags: ["zebra"] }, { tags: ["zebra"] }, { tags: ["abelha"] }],
      }),
    );

    const { status, body } = await callsRoute();

    expect(status).toBe(200);


    expect(body.data).toEqual(["zebra", "abelha", "aaa-semente"]);
  });

  it("the list comes out in one piece and the count stops at the sample ceiling", async () => {
    vi.mocked(createClient).mockResolvedValue(
      databaseFalse({
        emUso: ["abelha", "zebra"],
        conversas: [
          ...Array.from({ length: 1000 }, () => ({ tags: ["abelha"] })),
          ...Array.from({ length: 2000 }, () => ({ tags: ["zebra"] })),
        ],
      }),
    );

    const { body } = await callsRoute();

    expect(body.data).toEqual(["abelha", "zebra"]);
  });

  it("Count failure does not drop the list: alphabetical order and the cause in the log", async () => {
    vi.mocked(createClient).mockResolvedValue(
      databaseFalse({
        canonicas: ["aaa-semente"],
        emUso: ["abelha", "zebra"],
        erroDaContagem: { message: "boom" },
      }),
    );

    const { status, body } = await callsRoute();

    expect(status).toBe(200);
    expect(body.data).toEqual(["aaa-semente", "abelha", "zebra"]);
    expect(logWarn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ orgId: ORG, cause: "boom" }),
    );
  });
});
