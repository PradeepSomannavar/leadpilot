import { afterEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { CalendarSkipError, MOTIVO_DO_PULO } from "@/lib/agenda/escolha-no-envio";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { SendMessageInput } from "@/lib/schemas";
import { CHAVE_DO_PULO } from "@/lib/inbox/pulo-da-agenda";
import { criarDubleDoHandler } from "@/tests/helpers/duble-do-handler";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ storage: { from: () => ({ createSignedUrl: vi.fn() }) } }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));



let checks = 0;
vi.mock("@/lib/agenda/efeito", async (original) => ({
  ...(await original<object>()),
  assertCalendarEffectSupabase: vi.fn(async () => {
    checks += 1;
    if (checks >= 2) {
      throw new CalendarSkipError({ adiar: true, motivo: "agendado", appointment_id: "ap-1", reavaliar_em: null });
    }
  }),
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";

let postsToChannel = 0;
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("jump for commitment in the cut recheck", () => {
  async function trigger(calendar: Array<Record<string, unknown>> = []) {
    checks = 0;
    postsToChannel = 0;
    vi.stubEnv("WAHA_API_BASE_URL", "http://localhost:3030");
    vi.stubEnv("WAHA_API_KEY", "hash123");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        if (String(url).includes("/api/sendText")) postsToChannel += 1;
        return new Response(JSON.stringify({ id: { id: "3EB0X" } }), { status: 200 });
      }),
    );
    const { supabase, mensagens: messages } = criarDubleDoHandler({
      agenda: calendar,
      conversation: {
        id: CONV,
        organization_id: ORG,
        contact_id: CONTACT,
        channel_session_id: SESSION,
        is_group: false,
        group_chat_id: null,
        contacts: { phone_number: "+5531999998888", wa_identity: null, wa_lid: null, is_blocked: false },
        channel_sessions: {
          provider: "waha",
          waha_session_name: "default",
          status: "WORKING",
          archived_at: null,
          metadata: {},
        },
      },
    });
    const ctx: HandlerCtx = {
      organization_id: ORG,
      actor: { type: "ai_agent", id: "agent-engine", role: "manager" },
      requestId: "req-1",
      proactiveContext: { organizationId: ORG, contactId: CONTACT, escolhaNoEnvio: "nao_enviar" },
    };

    await expect(
      sendMessageHandler(supabase, ctx, { conversation_id: CONV, type: "text", body: "oi" } as SendMessageInput),
    ).rejects.toBeInstanceOf(CalendarSkipError);

    expect(checks, "o recheck do corte não rodou — o caso não mede o que diz").toBeGreaterThanOrEqual(2);
    expect(postsToChannel).toBe(0);
    expect(messages).toHaveLength(1);
    return messages[0]!;
  }

  it("the line leaves `queued` (the redrive does not resend it) and nothing goes to the channel", async () => {
    const row = await trigger();
    expect(row.status, "linha em `queued` é pedido de reenvio ao watchdog").toBe("failed");
    expect(row.error_code).toBe(MOTIVO_DO_PULO);
  });

  it("the jump takes the portrait of the commitment that blocked the same UPDATE", async () => {
    const row = await trigger([
      { id: "ap-1", organization_id: ORG, contact_id: CONTACT, title: "Avaliação inicial" },
    ]);
    expect(row.metadata).toMatchObject({
      [CHAVE_DO_PULO]: {
        appointment_id: "ap-1",
        motivo: "agendado",
        titulo: "Avaliação inicial",
      },
    });
  });
});
