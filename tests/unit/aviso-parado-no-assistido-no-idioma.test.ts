// @vitest-environment node
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it } from "vitest";

import { notifyPausedActions, notifyPausedSequence } from "@/lib/automation/parada-no-assistido";

const ORG = "11111111-1111-4111-8111-111111111111";
const inserted: Record<string, unknown>[] = [];
const read: Array<[string, unknown]> = [];

function admin(locale: string | null): SupabaseClient {
  return {
    from(table: string) {
      const q = {
        select: () => q,
        eq: (column: string, value: unknown) => {
          read.push([`${table}.${column}`, value]);
          return q;
        },
        maybeSingle: async () => ({ data: table === "organizations" ? { locale } : null, error: null }),
        insert: async (row: Record<string, unknown>) => {
          inserted.push(row);
          return { error: null };
        },
      };
      return q;
    },
  } as unknown as SupabaseClient;
}

const text = () => `${String(inserted[0]!.title)} ${String(inserted[0]!.body)}`;

const PORTUGUESE = /aprovação|automação|sequência|inscrição|negócio|ficou parad|mensagem da IA|decisão da IA/;

beforeEach(() => {
  inserted.length = 0;
  read.length = 0;
});

describe("warning of automation stopped in the assisted", () => {
  const entry = {
    organizationId: ORG,
    ruleName: 'Proposta $& "{acoes}"',
    runId: "run-1",
    tipos: ["send_whatsapp_message", "send_email", "send_ai_message", "start_message_flow", "call_webhook", "ai_decide"],
  };

  it("organization in Spanish: title and body in Spanish, with the rule and actions", async () => {
    await notifyPausedActions(admin("es"), entry);
    expect(read).toContainEqual(["organizations.id", ORG]);
    expect(inserted[0]!.title).toBe("Automation waiting for approval to talk to the customer");
    expect(String(inserted[0]!.body)).toContain('"Proposta $& "{acoes}""');
    expect(String(inserted[0]!.body)).toContain("(WhatsApp, email, AI message, sequence, Notify another system (webhook), AI decision)");
    expect(text()).not.toMatch(PORTUGUESE);
  });

  it("organization in Portuguese (or without language): the text from before", async () => {
    await notifyPausedActions(admin(null), { ...entry, ruleName: "Sent proposal", tipos: ["send_email"] });
    expect(inserted[0]!.title).toBe("Automation waiting for approval to talk to the customer");
    expect(inserted[0]!.body).toBe(
      'An AI action in assisted mode triggered the automation "Sent proposal", and what talks to the customer was held (email). The rest of the automation already ran. Send it if you want the message to go out; mark it as resolved to dismiss.',
    );
  });
});

describe("warning of stopped sequence in the assisted", () => {
  it.each([1, 3])("organization in Spanish, %i sequence(s): all in Spanish", async (howmany) => {
    await notifyPausedSequence(admin("es"), { organizationId: ORG, leadId: "lead-1", quantas: howmany });
    expect(inserted[0]!.title).toBe("Sequence waiting for approval to talk to the customer");
    expect(String(inserted[0]!.body)).toContain(howmany === 1 ? "a follow-up sequence, and" : "3 follow-up sequences, and");
    expect(text()).not.toMatch(PORTUGUESE);
    expect(text()).not.toContain("{quantas}");
  });

  it("organization in Portuguese: the text from before", async () => {
    await notifyPausedSequence(admin("pt-BR"), { organizationId: ORG, leadId: "lead-1", quantas: 2 });
    expect(inserted[0]!.title).toBe("Sequence waiting for approval to talk to the customer");
    expect(String(inserted[0]!.body)).toContain("An AI action in assisted mode moved the deal to a point that enrolls the contact in 2 follow-up sequences, and the enrollment was held.");
  });
});
