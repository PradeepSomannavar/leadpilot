import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { loadAuthUser } from "@/lib/auth/server";
import { apiActiveOrganization } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";
import { listMessagesHandler } from "@/app/api/v1/messages/_handler";
import { GET } from "@/app/api/v1/conversations/[id]/messages/route";
import type { Message } from "@/lib/types/messaging";

vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ apiActiveOrganization: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/users/nome-do-atendente", () => ({ nomesDosAtendentes: vi.fn() }));
vi.mock("@/app/api/v1/messages/_handler", () => ({ listMessagesHandler: vi.fn() }));
vi.mock("@/lib/audit", () => ({ isServiceRoleConfigured: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const CONVERSATION = "11111111-1111-4111-8111-111111111111";

function message(over: Partial<Message>): Message {
  return {
    id: "m1",
    organization_id: "org-1",
    conversation_id: CONVERSATION,
    channel_session_id: "s1",
    contact_id: "ct1",
    external_id: null,
    type: "text",
    direction: "outbound",
    status: "sent",
    ack: null,
    error_code: null,
    error_message: null,
    body: "texto",
    media_url: null,
    media_mime: null,
    media_size_bytes: null,
    media_storage_path: null,
    sent_via: "user",
    sent_by_user_id: null,
    sent_at: "2026-11-05T12:00:00.000Z",
    delivered_at: null,
    read_at: null,
    metadata: {},
    edited_at: null,
    revoked_at: null,
    reply_to_message_id: null,
    created_at: "2026-11-05T12:00:00.000Z",
    ...over,
  };
}

let latestOrgsChecked: string[] = [];

const run = () =>
  GET(new NextRequest(`https://crm.example/api/v1/conversations/${CONVERSATION}/messages?limit=50`), {
    params: Promise.resolve({ id: CONVERSATION }),
  });

beforeEach(() => {
  vi.mocked(nomesDosAtendentes).mockReset();
  vi.mocked(listMessagesHandler).mockReset();
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: "u-eu" } }, error: null }) },
  } as never);
  vi.mocked(loadAuthUser).mockResolvedValue({ id: "u-eu", idioma: "pt-BR" } as never);
  vi.mocked(apiActiveOrganization).mockResolvedValue({ ok: true, org: { orgId: "org-1" } } as never);

  const orgsChecked: string[] = [];
  vi.mocked(createAdminClient).mockReturnValue({
    from: () => ({
      select: () => ({
        eq: (c: string, orgId: string) => {
          orgsChecked.push(orgId);
          return {
            in: async (c_2: string, ids: string[]) => ({
              data: orgId === "org-1" ? ids.map((user_id) => ({ user_id })) : [],
              error: null,
            }),
          };
        },
      }),
    }),
  } as never);
  latestOrgsChecked = orgsChecked;
  vi.mocked(nomesDosAtendentes).mockResolvedValue(
    new Map([
      ["u-andreia", "Andreia Cristina de Souza"],
      ["u-thamyres", "Thamyres Lima"],
    ]),
  );
});

describe("#4031 — the history gives the name of the sender", () => {
  it("the payload contains sent_by_user_name of the two consultants and keeps the AI without human names", async () => {
    vi.mocked(listMessagesHandler).mockResolvedValue({
      messages: [
        message({ id: "m-andreia", sent_by_user_id: "u-andreia" }),
        message({
          id: "m-ia",
          sent_via: "ai",
          sent_by_user_id: null,
          metadata: { ai_actor_name: "Clara" },
        }),
        message({ id: "m-thamyres", sent_by_user_id: "u-thamyres" }),
      ],
      cursor: "abc",
      has_more: true,
    });

    const body = (await (await run()).json()) as {
      data: Message[];
      meta: { cursor: string; has_more: boolean };
    };

    expect(body.data.map((m) => [m.id, m.sent_by_user_name])).toEqual([
      ["m-andreia", "Andreia Cristina de Souza"],
      ["m-ia", null],
      ["m-thamyres", "Thamyres Lima"],
    ]);
    expect(body.meta).toEqual({ cursor: "abc", has_more: true });
  });

  it("name reading is ONE per page — 50 messages from 2 people did not see 50 queries", async () => {
    const page = Array.from({ length: 50 }, (_, i) =>
      message({ id: `m${i}`, sent_by_user_id: i % 2 === 0 ? "u-andreia" : "u-thamyres" }),
    );
    vi.mocked(listMessagesHandler).mockResolvedValue({
      messages: page,
      cursor: null,
      has_more: false,
    });

    const body = (await (await run()).json()) as { data: Message[] };

    expect(body.data).toHaveLength(50);
    expect(vi.mocked(nomesDosAtendentes)).toHaveBeenCalledOnce();
    expect(vi.mocked(nomesDosAtendentes).mock.calls[0]![1]).toEqual(["u-andreia", "u-thamyres"]);

    expect(latestOrgsChecked).toEqual(["org-1"]);
  });

  it("page without message from person does not consult GoTrue", async () => {
    vi.mocked(listMessagesHandler).mockResolvedValue({
      messages: [message({ id: "m-ia", sent_via: "ai", sent_by_user_id: null })],
      cursor: null,
      has_more: false,
    });

    await run();

    expect(vi.mocked(nomesDosAtendentes)).not.toHaveBeenCalled();
  });
});
