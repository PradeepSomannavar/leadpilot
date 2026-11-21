// @vitest-environment node
/**
 * Os dois avisos do assistido (`lib/automation/parada-no-assistido.ts`) — a
 * automação e a sequência paradas — nascem no idioma da ORGANIZAÇÃO, como o
 * aviso de etapa: a Central mostra título e corpo como foram gravados.
 *
 *     pnpm vitest run tests/unit/aviso-parado-no-assistido-no-idioma.test.ts
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it } from "vitest";

import { avisarAcoesParadas, avisarSequenciaParada } from "@/lib/automation/parada-no-assistido";

const ORG = "11111111-1111-4111-8111-111111111111";
const inseridos: Record<string, unknown>[] = [];
const lidos: Array<[string, unknown]> = [];

function admin(locale: string | null): SupabaseClient {
  return {
    from(tabela: string) {
      const q = {
        select: () => q,
        eq: (coluna: string, valor: unknown) => {
          lidos.push([`${tabela}.${coluna}`, valor]);
          return q;
        },
        maybeSingle: async () => ({ data: tabela === "organizations" ? { locale } : null, error: null }),
        insert: async (linha: Record<string, unknown>) => {
          inseridos.push(linha);
          return { error: null };
        },
      };
      return q;
    },
  } as unknown as SupabaseClient;
}

const texto = () => `${String(inseridos[0]!.title)} ${String(inseridos[0]!.body)}`;
/** Palavras que só existem no texto em português destes avisos. */
const PORTUGUES = /aprovação|automação|sequência|inscrição|negócio|ficou parad|mensagem da IA|decisão da IA/;

beforeEach(() => {
  inseridos.length = 0;
  lidos.length = 0;
});

describe("aviso de automação parada no assistido", () => {
  const entrada = {
    organizationId: ORG,
    ruleName: 'Proposta $& "{acoes}"',
    runId: "run-1",
    tipos: ["send_whatsapp_message", "send_email", "send_ai_message", "start_message_flow", "call_webhook", "ai_decide"],
  };

  it("organização em espanhol: título e corpo em espanhol, com a regra e as ações", async () => {
    await avisarAcoesParadas(admin("es"), entrada);
    expect(lidos).toContainEqual(["organizations.id", ORG]);
    expect(inseridos[0]!.title).toBe("Automation waiting for approval to talk to the customer");
    expect(String(inseridos[0]!.body)).toContain('"Proposta $& "{acoes}""');
    expect(String(inseridos[0]!.body)).toContain("(WhatsApp, email, AI message, sequence, Notify another system (webhook), AI decision)");
    expect(texto()).not.toMatch(PORTUGUES);
  });

  it("organização em português (ou sem idioma): o texto de antes", async () => {
    await avisarAcoesParadas(admin(null), { ...entrada, ruleName: "Sent proposal", tipos: ["send_email"] });
    expect(inseridos[0]!.title).toBe("Automation waiting for approval to talk to the customer");
    expect(inseridos[0]!.body).toBe(
      'An AI action in assisted mode triggered the automation "Sent proposal", and what talks to the customer was held (email). The rest of the automation already ran. Send it if you want the message to go out; mark it as resolved to dismiss.',
    );
  });
});

describe("aviso de sequência parada no assistido", () => {
  it.each([1, 3])("organização em espanhol, %i sequência(s): tudo em espanhol", async (quantas) => {
    await avisarSequenciaParada(admin("es"), { organizationId: ORG, leadId: "lead-1", quantas });
    expect(inseridos[0]!.title).toBe("Sequence waiting for approval to talk to the customer");
    expect(String(inseridos[0]!.body)).toContain(quantas === 1 ? "a follow-up sequence, and" : "3 follow-up sequences, and");
    expect(texto()).not.toMatch(PORTUGUES);
    expect(texto()).not.toContain("{quantas}");
  });

  it("organização em português: o texto de antes", async () => {
    await avisarSequenciaParada(admin("pt-BR"), { organizationId: ORG, leadId: "lead-1", quantas: 2 });
    expect(inseridos[0]!.title).toBe("Sequence waiting for approval to talk to the customer");
    expect(String(inseridos[0]!.body)).toContain("An AI action in assisted mode moved the deal to a point that enrolls the contact in 2 follow-up sequences, and the enrollment was held.");
  });
});
