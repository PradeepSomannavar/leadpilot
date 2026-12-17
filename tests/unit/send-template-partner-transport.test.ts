import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/channels/meta/credentials", () => ({ resolveMetaCreds: vi.fn() }));

import { resolveMetaCreds } from "@/lib/channels/meta/credentials";
import { sendTemplateForSession } from "@/lib/channels/meta/send-template-for-session";

const ROW = {
  name: "boas_vindas",
  language: "pt_BR",
  status: "APPROVED",
  contract_hash: "h",
  components: [{ type: "BODY", text: "Olá, tudo bem?" }],
};

let filters: [string, unknown][] = [];
const db = {
  from: () => {
    const q = {
      select: () => q,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return q;
      },
      maybeSingle: async () => ({ data: ROW, error: null }),
    };
    return q;
  },
} as unknown as SupabaseClient;

const SEND = {
  organizationId: "org-1",
  sessionRef: "PN",
  to: "5531999998888",
  name: "boas_vindas",
  language: "pt_BR",
  values: {},
  channelSessionId: "sess-1",
  transport: {
    phoneNumberId: "PN",
    token: "sk_live_parceiro",
    graphBase: "https://cloud.example.test/v1",
    errorPrefix: "datafy",
  },
};

beforeEach(() => {
  filters = [];
  vi.mocked(resolveMetaCreds).mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe("model with partner transport", () => {
  it("exits through the partner's host and token, without consulting the Meta's credential", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ messages: [{ id: "wamid.P" }] }), { status: 200 }));

    expect(await sendTemplateForSession(db, SEND)).toBe("wamid.P");

    expect(resolveMetaCreds).not.toHaveBeenCalled();
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("https://cloud.example.test/v1/PN/messages");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer sk_live_parceiro");
    expect(filters).toContainEqual(["channel_session_id", "sess-1"]);
  });

  it("platform refusal goes up with channel prefix", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 132001, message: "template does not exist" } }), { status: 400 }),
    );
    await expect(sendTemplateForSession(db, SEND)).rejects.toThrow(/^datafy_132001/);
  });
});
