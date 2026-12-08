import { describe, expect, it } from "vitest";

import {
  acceptsCallOutcome,
  callPath,
  withColdCallLossReasons,
  callEnding,
  pipelineConfig,
  scriptLines,
  doNotCallReason,
  sortQueue,
  defaultScript,
  OUTCOMES,
  COLD_CALL_STAGES,
  COLD_CALL_LOSS_REASONS,
} from "./regras";

const SCRIPT_DEFAULT = defaultScript("pt-BR");

const lead = (id: string, stage: string, attempts: number, last: string | null, created = "2026-11-01") => ({
  id,
  etapa: stage,
  tentativas: attempts,
  ultima_tentativa_em: last,
  criado_em: created,
});

describe("Sort queue", () => {
  it("Never-attempted leads come first, then the least recently attempted", () => {
    const queue = sortQueue([
      lead("recente", "nao-atendeu", 1, "2026-11-03"),
      lead("novo", "na-fila", 0, null),
      lead("antigo", "caixa-postal", 1, "2026-11-01"),
    ]);
    expect(queue.map((l) => l.id)).toEqual(["novo", "antigo", "recente"]);
  });

  it("Follow-up and meeting leads leave the queue", () => {
    const queueLocal = sortQueue([lead("a", "follow-up", 1, null), lead("b", "reuniao-pedida", 1, null)]);
    expect(queueLocal).toEqual([]);
  });
});

describe("Pipeline configuration", () => {
  it("Only the marked pipeline is cold call", () => {
    expect(pipelineConfig({ cold_call: { ativo: true, roteiro: "oi" } })).toEqual({ roteiro: "oi" });
    expect(pipelineConfig({})).toBeNull();
    expect(pipelineConfig(null)).toBeNull();
    expect(pipelineConfig({ cold_call: { ativo: false } })).toBeNull();
  });
});

describe("Script lines", () => {
  it("Accepts common ways of writing variables", () => {
    const text = (script: string) =>
      scriptLines(script, { negocio: "Pet Exemplo", quemLiga: "Caio" }).map((l) => l.texto);
    for (const variable of ["[nome da empresa]", "[NOME DA EMPRESA]", "[nome do negocio]", "[empresa]", "[nome do lead]", "[cliente]"]) {
      expect(text(`- É da ${variable}?`)).toEqual(["É da Pet Exemplo?"]);
    }
    expect(text("- Sou o [meu nome].")).toEqual(["Sou o Caio."]);
    for (const variableLocal of ["[nombre del lead]", "[lead name]", "[company name]"]) {
      expect(text(`- ${variableLocal}`)).toEqual(["Pet Exemplo"]);
    }
    expect(text("- [tu nombre] / [your name]")).toEqual(["Caio / Caio"]);
  });

  it("The default script uses the organization name without fixed branding", () => {
    const texts = scriptLines(SCRIPT_DEFAULT, { negocio: "Pet", quemLiga: "Caio", suaEmpresa: "Clínica Sol" }).map((l) => l.texto).join(" ");
    expect(texts).toContain("from Clínica Sol");
    expect(texts).not.toContain("[sua empresa]");
  });

  it("Removes pasted bold and still separates the brand", () => {
    expect(scriptLines("- **[Agendou]** Pegar o **e-mail**.", { negocio: "X", quemLiga: "Y" })).toEqual([
      { tipo: "fala", marca: "Agendou", texto: "Pegar o e-mail." },
    ]);
  });

  it("A name containing a dollar sign enters as text", () => {
    expect(scriptLines("- [empresa]", { negocio: "R$& Cia", quemLiga: "Y" })[0]).toMatchObject({ texto: "R$& Cia" });
  });

  it("Fills gaps and separates title, brand and speech", () => {
    const rows = scriptLines("# Abertura\n- É da [nome do negócio]?\n- [Resposta positiva] Sou o [seu nome].", {
      negocio: "Pet Exemplo",
      quemLiga: "Caio",
    });
    expect(rows).toEqual([
      { tipo: "titulo", texto: "Abertura" },
      { tipo: "fala", marca: null, texto: "É da Pet Exemplo?" },
      { tipo: "fala", marca: "Resposta positiva", texto: "Sou o Caio." },
    ]);
  });

  it("The default script promises no meeting link and leaves no unfilled gap", () => {
    const rowsLocal = scriptLines(SCRIPT_DEFAULT, { negocio: "X", quemLiga: "Y" });
    const textLocal = rowsLocal.map((l) => l.texto).join(" ");
    expect(textLocal).not.toMatch(/\[nome do neg|\[seu nome/);
    expect(textLocal).not.toMatch(/link/i);
  });

  it("The default script is neutral across three languages without product pitches, and gaps are filled", () => {
    for (const language of ["pt-BR", "es", "en"]) {
      const scriptLocal = defaultScript(language);
      expect(scriptLocal).not.toMatch(/\bIA\b|\bAI\b|WhatsApp|Google Meet|atendente/i);
      const textLocal2 = scriptLines(scriptLocal, { negocio: "Pet Exemplo", quemLiga: "Caio", suaEmpresa: "Clínica Sol" })
        .map((l) => l.texto)
        .join(" ");
      expect(textLocal2).toContain("Pet Exemplo");
      expect(textLocal2).toContain("Caio");
      expect(textLocal2).toContain("Clínica Sol");
      expect(textLocal2).not.toMatch(/\[(?:nome do lead|nombre del lead|lead name|seu nome|tu nombre|your name|sua empresa|tu empresa|your company)\]/i);
    }
    expect(defaultScript("es")).toContain("Opening");
    expect(defaultScript("en")).toContain("Opening");
    expect(defaultScript("tr")).toBe(defaultScript("pt-BR"));
  });
});

describe("Outcomes", () => {
  it("Every outcome reaches an existing pipeline stage or closes as lost", () => {
    const slugs = COLD_CALL_STAGES.map((e) => e.slug) as string[];
    for (const r of Object.values(OUTCOMES)) {
      if ("etapa" in r) expect(slugs).toContain(r.etapa);
      else expect(r.perde).toBe(true);
    }
  });
});

describe("How the call ended", () => {
  const end = (end_reason: string | null, served = false, byMe = false) => ({ end_reason, atendida: served, porMim: byMe });

  it("A lead blocking before answering means rejection even with user_ended", () => {
    for (const reason of ["user_ended", "declined", "rejected", "busy", "do_not_disturb"]) {
      expect(callEnding(end(reason))).toBe("recusada");
    }
  });

  it("Hanging up locally before an answer is not rejection", () => {
    expect(callEnding(end("user_ended", false, true))).toBe("encerrada");
  });

  it("After answering, either side hanging up simply ends the call", () => {
    expect(callEnding(end("user_ended", true))).toBe("encerrada");
  });

  it("Ringing to completion means no answer; an unknown reason is not rejection", () => {
    expect(callEnding(end("timeout"))).toBe("sem_resposta");
    expect(callEnding(end("failed"))).toBe("encerrada");
    expect(callEnding(end(null))).toBe("encerrada");
  });
});

describe("Call routing", () => {
  const connected = { configured: true, paired: true };

  it("A paired voice channel and saved contact call through CRM", () => {
    expect(callPath(connected, "contato")).toBe("crm");
  });

  it("An unreturned status does not become a dialer", () => {
    expect(callPath(undefined, "contato")).toBe("indefinido");
    expect(callPath(null, "contato")).toBe("indefinido");
  });

  it("Without a paired channel or contact, opens the dialer", () => {
    expect(callPath({ configured: true, paired: false }, "contato")).toBe("discador");
    expect(callPath({ configured: false, paired: false }, "contato")).toBe("discador");
    expect(callPath(connected, null)).toBe("discador");
  });
});

describe("People opting out of contact do not receive calls", () => {
  const connectedLocal = { configured: true, paired: true };
  const withoutVoice = { configured: false, paired: false };

  it("All three states produce reasons; an ordinary contact produces none", () => {
    expect(doNotCallReason({ is_blocked: true })).toBe("bloqueado");
    expect(doNotCallReason({ is_personal: true })).toBe("pessoal");
    expect(doNotCallReason({ is_anonymized: true })).toBe("anonimizado");
    expect(doNotCallReason({ is_blocked: false, is_personal: false, is_anonymized: false })).toBeNull();
    expect(doNotCallReason(null)).toBeNull();
  });

  for (const reasonLocal of ["bloqueado", "pessoal", "anonimizado"] as const) {
    it(`${reasonLocal}: neither through voice channel nor device dialer, including unknown status`, () => {
      expect(callPath(connectedLocal, "contato", reasonLocal)).toBe("nao-ligar");
      expect(callPath(withoutVoice, "contato", reasonLocal)).toBe("nao-ligar");
      expect(callPath(undefined, "contato", reasonLocal)).toBe("nao-ligar");
    });
  }

  it("Without a reason, both paths behave as before", () => {
    expect(callPath(connectedLocal, "contato", null)).toBe("crm");
    expect(callPath(withoutVoice, "contato", null)).toBe("discador");
  });
});

describe("Call outcomes only for contacts eligible to receive calls", () => {
  it("All three states reject; ordinary contacts accept", () => {
    expect(acceptsCallOutcome("bloqueado")).toBe(false);
    expect(acceptsCallOutcome("pessoal")).toBe(false);
    expect(acceptsCallOutcome("anonimizado")).toBe(false);
    expect(acceptsCallOutcome(null)).toBe(true);
    expect(acceptsCallOutcome(undefined)).toBe(true);
  });
});

describe("Include cold-call reasons", () => {
  it("A pipeline without a list gains the three terminal-outcome reasons", () => {
    expect(withColdCallLossReasons({ cold_call: { ativo: true } })).toEqual({
      cold_call: { ativo: true },
      lost_reasons: ["Not interested", "Wrong number", "Removed from the queue"],
    });
  });

  it("Adds only missing reasons and reads labels in both formats", () => {
    expect(withColdCallLossReasons({ lost_reasons: ["Price", { label: "Wrong number" }] })).toEqual({
      lost_reasons: ["Price", { label: "Wrong number" }, "Not interested", "Removed from the queue"],
    });
  });

  it("Nothing to do returns null", () => {
    expect(withColdCallLossReasons({ lost_reasons: [...COLD_CALL_LOSS_REASONS] })).toBeNull();
  });
});
