import { describe, expect, it } from "vitest";
import {
  unownedPromiseCopy,
  kindLabel,
  KIND_LABEL,
  SEVERITY_LABEL,
  type UnownedPromise,
} from "./agent-inbox-copy";

describe("agent-inbox-copy — plain-language runtime notification labels", () => {
  it("translates known schema kinds (agent_inbox_items.kind)", () => {
    expect(kindLabel("qr_rescan")).toContain("QR");
    expect(kindLabel("budget_exceeded")).toContain("budget");
    expect(kindLabel("handoff")).toContain("The assistant handed a conversation off to a human");
  });

  it("recognizes the English DB kinds written since W3-03", () => {
    expect(kindLabel("subscription_disconnected")).toBe(kindLabel("assinatura_desconectada"));
    expect(kindLabel("knowledge_not_indexed")).toBe(kindLabel("conhecimento_nao_indexado"));
    expect(kindLabel("billing")).toBe(kindLabel("cobranca"));
    expect(kindLabel("jev_human_request")).toBe(kindLabel("jev_pedido_de_humano"));
    expect(kindLabel("jev_opt_out_request")).toBe(kindLabel("jev_parar_de_receber"));
    expect(kindLabel("unread_media")).toBe(kindLabel("midia_nao_lida"));
    expect(kindLabel("channel_paused")).toBe(kindLabel("canal_pausado"));
    expect(kindLabel("routing_ai_wait_expired")).toBe(kindLabel("routing_ia_wait_expired"));
  });

  it("an unknown kind uses the generic label without breaking", () => {
    expect(kindLabel("kind_novo_do_engine")).toBe("Assistant alert");
  });

  it("every label is a pt-BR phrase, not the raw identifier", () => {
    const keys = Object.keys(KIND_LABEL);
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) {
      const label = KIND_LABEL[k as keyof typeof KIND_LABEL];
      expect(label, `sem rótulo para kind '${k}'`).toBeTruthy();
      expect(label, `rótulo de '${k}' é o próprio identificador`).not.toBe(k);
      expect(label, `rótulo de '${k}' vazou snake_case`).not.toMatch(/[a-z]+_[a-z]+/);
    }
  });

  it("the ambiguous item announces its request rather than a generic label", () => {
    expect(kindLabel("next_action_ambiguous")).not.toBe("Assistant alert");
    expect(kindLabel("next_action_ambiguous")).toContain("Next action with no deal defined — needs your choice");
  });

  it("severities have plain-language labels", () => {
    expect(SEVERITY_LABEL.info).toBe("informational");
    expect(SEVERITY_LABEL.warn).toBe("attention");
    expect(SEVERITY_LABEL.critical).toBe("critical");
  });
});

describe("copyDaPromessaSemDono — the notification only claims established facts", () => {
  const REASONS: UnownedPromise[] = [
    "operador_sem_ferramentas",
    "operador_nao_agiu",
    "operador_nao_rodou",
  ];

  it("NO text claims fulfillment, in either title or body", () => {
    for (const because of REASONS) {
      const { title, body } = unownedPromiseCopy(1, because);
      const text = `${title} ${body}`.toLowerCase();
      for (const forbidden of ["cumpriu", "cumprida", "cumprido", "cumprimento", "fulfilled", "fulfillment"]) {
        expect(text, `o motivo ${because} voltou a afirmar cumprimento ("${forbidden}")`).not.toContain(
          forbidden,
        );
      }
    }
  });

  it("the kind label does not claim fulfillment either", () => {


    expect(kindLabel("promise_unfulfilled").toLowerCase()).not.toMatch(/cumpri|fulfill/);
    expect(kindLabel("promise_unfulfilled")).toContain("no one was left in charge");
  });

  it("without a selected capability, directs to the assistant screen", () => {
    const { body } = unownedPromiseCopy(1, "operador_sem_ferramentas");
    expect(body).toContain("It doesn't have any capability marked yet to record this in the system, so nothing was scheduled or noted.");
    expect(body).toContain("on the assistant's screen, mark what it can do");
  });

  it("with a capability but no action, asks for a decision, NOT configuration", () => {
    const { body } = unownedPromiseCopy(1, "operador_nao_agiu");
    expect(body).not.toContain("mark what it can do");
    expect(body).toContain("Open the conversation, check what was agreed, and decide who'll do it.");
  });

  it("plural: the title counts promises", () => {
    expect(unownedPromiseCopy(3, "operador_nao_agiu").title).toContain("3 promises");
    expect(unownedPromiseCopy(1, "operador_nao_agiu").title).not.toContain("1 promises");
  });

  it("no text carries internal vocabulary", () => {
    for (const because of REASONS) {
      const { title, body } = unownedPromiseCopy(2, because);
      const text = `${title} ${body}`;
      for (const jargon of ["operador_", "operator", "mcp", "tool", "payload", "job"]) {
        expect(text.toLowerCase(), `jargão "${jargon}" no texto de ${because}`).not.toContain(jargon);
      }
    }
  });
});

describe("copyDaPromessaSemDono — in the reader language", () => {
  it("renders the stored title and body in English", () => {
    const { title, body } = unownedPromiseCopy(1, "operador_nao_agiu", "en");
    expect(title).toBe("The assistant promised something to the client and no one was left in charge");
    expect(body).toContain("Open the conversation, check what was agreed, and decide who'll do it.");
  });
});
