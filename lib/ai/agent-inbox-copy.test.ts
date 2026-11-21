import { describe, expect, it } from "vitest";
import {
  copyDaPromessaSemDono,
  kindLabel,
  KIND_LABEL,
  SEVERITY_LABEL,
  type PromessaSemDono,
} from "./agent-inbox-copy";

describe("agent-inbox-copy — rótulos leigos dos avisos do runtime", () => {
  it("traduz kinds conhecidos do schema (agent_inbox_items.kind)", () => {
    expect(kindLabel("qr_rescan")).toContain("QR");
    expect(kindLabel("budget_exceeded")).toContain("budget");
    expect(kindLabel("handoff")).toContain("The assistant handed a conversation off to a human");
  });

  it("kind desconhecido cai no rótulo genérico sem quebrar", () => {
    expect(kindLabel("kind_novo_do_engine")).toBe("Assistant alert");
  });

  it("todo rótulo é frase em pt-BR, não o identificador cru", () => {
    const chaves = Object.keys(KIND_LABEL);
    expect(chaves.length).toBeGreaterThan(0);
    for (const k of chaves) {
      const rotulo = KIND_LABEL[k as keyof typeof KIND_LABEL];
      expect(rotulo, `sem rótulo para kind '${k}'`).toBeTruthy();
      expect(rotulo, `rótulo de '${k}' é o próprio identificador`).not.toBe(k);
      expect(rotulo, `rótulo de '${k}' vazou snake_case`).not.toMatch(/[a-z]+_[a-z]+/);
    }
  });

  it("o item ambíguo se anuncia pelo que pede, não pelo genérico", () => {
    expect(kindLabel("next_action_ambiguous")).not.toBe("Assistant alert");
    expect(kindLabel("next_action_ambiguous")).toContain("Next action with no deal defined — needs your choice");
  });

  it("severidades têm rótulo leigo", () => {
    expect(SEVERITY_LABEL.info).toBe("informational");
    expect(SEVERITY_LABEL.warn).toBe("attention");
    expect(SEVERITY_LABEL.critical).toBe("critical");
  });
});

describe("copyDaPromessaSemDono — o aviso só afirma o que foi apurado", () => {
  const MOTIVOS: PromessaSemDono[] = [
    "operador_sem_ferramentas",
    "operador_nao_agiu",
    "operador_nao_rodou",
  ];

  it("NENHUM texto fala em cumprimento — nem no título, nem no corpo", () => {
    for (const porque of MOTIVOS) {
      const { title, body } = copyDaPromessaSemDono(1, porque);
      const texto = `${title} ${body}`.toLowerCase();
      for (const proibido of ["cumpriu", "cumprida", "cumprido", "cumprimento", "fulfilled", "fulfillment"]) {
        expect(texto, `o motivo ${porque} voltou a afirmar cumprimento ("${proibido}")`).not.toContain(
          proibido,
        );
      }
    }
  });

  it("o rótulo do kind também não afirma cumprimento", () => {
    // O rótulo é o que aparece na lista da Central, antes de alguém abrir o item
    // — se ele afirma e o corpo não, a tela se contradiz.
    expect(kindLabel("promise_unfulfilled").toLowerCase()).not.toMatch(/cumpri|fulfill/);
    expect(kindLabel("promise_unfulfilled")).toContain("no one was left in charge");
  });

  it("sem capacidade marcada, manda para a tela do assistente", () => {
    const { body } = copyDaPromessaSemDono(1, "operador_sem_ferramentas");
    expect(body).toContain("It doesn't have any capability marked yet to record this in the system, so nothing was scheduled or noted.");
    expect(body).toContain("on the assistant's screen, mark what it can do");
  });

  it("com capacidade e sem ação, NÃO manda configurar nada — manda decidir", () => {
    const { body } = copyDaPromessaSemDono(1, "operador_nao_agiu");
    expect(body).not.toContain("mark what it can do");
    expect(body).toContain("Open the conversation, check what was agreed, and decide who'll do it.");
  });

  it("plural: o título conta as promessas", () => {
    expect(copyDaPromessaSemDono(3, "operador_nao_agiu").title).toContain("3 promises");
    expect(copyDaPromessaSemDono(1, "operador_nao_agiu").title).not.toContain("1 promises");
  });

  it("nenhum texto carrega vocabulário interno", () => {
    for (const porque of MOTIVOS) {
      const { title, body } = copyDaPromessaSemDono(2, porque);
      const texto = `${title} ${body}`;
      for (const jargao of ["operador_", "operator", "mcp", "tool", "payload", "job"]) {
        expect(texto.toLowerCase(), `jargão "${jargao}" no texto de ${porque}`).not.toContain(jargao);
      }
    }
  });
});

describe("copyDaPromessaSemDono — no idioma de quem lê", () => {
  it("renders the stored title and body in English", () => {
    const { title, body } = copyDaPromessaSemDono(1, "operador_nao_agiu", "en");
    expect(title).toBe("The assistant promised something to the client and no one was left in charge");
    expect(body).toContain("Open the conversation, check what was agreed, and decide who'll do it.");
  });
});
