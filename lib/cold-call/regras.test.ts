import { describe, expect, it } from "vitest";

import {
  aceitaResultadoDaLigacao,
  caminhoDaLigacao,
  comMotivosDoColdCall,
  comoTerminou,
  configDoFunil,
  linhasDoRoteiro,
  motivoParaNaoLigar,
  ordenarFila,
  roteiroPadrao,
  RESULTADOS,
  ETAPAS_DO_COLD_CALL,
  MOTIVOS_DE_PERDA_DO_COLD_CALL,
} from "./regras";

const SCRIPT_DEFAULT = roteiroPadrao("pt-BR");

const lead = (id: string, stage: string, attempts: number, last: string | null, created = "2026-11-01") => ({
  id,
  etapa: stage,
  tentativas: attempts,
  ultima_tentativa_em: last,
  criado_em: created,
});

describe("Sort queue", () => {
  it("Never-attempted leads come first, then the least recently attempted", () => {
    const queue = ordenarFila([
      lead("recente", "nao-atendeu", 1, "2026-11-03"),
      lead("novo", "na-fila", 0, null),
      lead("antigo", "caixa-postal", 1, "2026-11-01"),
    ]);
    expect(queue.map((l) => l.id)).toEqual(["novo", "antigo", "recente"]);
  });

  it("Follow-up and meeting leads leave the queue", () => {
    const queueLocal = ordenarFila([lead("a", "follow-up", 1, null), lead("b", "reuniao-pedida", 1, null)]);
    expect(queueLocal).toEqual([]);
  });
});

describe("Pipeline configuration", () => {
  it("Only the marked pipeline is cold call", () => {
    expect(configDoFunil({ cold_call: { ativo: true, roteiro: "oi" } })).toEqual({ roteiro: "oi" });
    expect(configDoFunil({})).toBeNull();
    expect(configDoFunil(null)).toBeNull();
    expect(configDoFunil({ cold_call: { ativo: false } })).toBeNull();
  });
});

describe("Script lines", () => {
  it("Accepts common ways of writing variables", () => {
    const text = (script: string) =>
      linhasDoRoteiro(script, { negocio: "Pet Exemplo", quemLiga: "Caio" }).map((l) => l.texto);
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
    const texts = linhasDoRoteiro(SCRIPT_DEFAULT, { negocio: "Pet", quemLiga: "Caio", suaEmpresa: "Clínica Sol" }).map((l) => l.texto).join(" ");
    expect(texts).toContain("from Clínica Sol");
    expect(texts).not.toContain("[sua empresa]");
  });

  it("Removes pasted bold and still separates the brand", () => {
    expect(linhasDoRoteiro("- **[Agendou]** Pegar o **e-mail**.", { negocio: "X", quemLiga: "Y" })).toEqual([
      { tipo: "fala", marca: "Agendou", texto: "Pegar o e-mail." },
    ]);
  });

  it("A name containing a dollar sign enters as text", () => {
    expect(linhasDoRoteiro("- [empresa]", { negocio: "R$& Cia", quemLiga: "Y" })[0]).toMatchObject({ texto: "R$& Cia" });
  });

  it("Fills gaps and separates title, brand and speech", () => {
    const rows = linhasDoRoteiro("# Abertura\n- É da [nome do negócio]?\n- [Resposta positiva] Sou o [seu nome].", {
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
    const rowsLocal = linhasDoRoteiro(SCRIPT_DEFAULT, { negocio: "X", quemLiga: "Y" });
    const textLocal = rowsLocal.map((l) => l.texto).join(" ");
    expect(textLocal).not.toMatch(/\[nome do neg|\[seu nome/);
    expect(textLocal).not.toMatch(/link/i);
  });

  it("The default script is neutral across three languages without product pitches, and gaps are filled", () => {
    for (const language of ["pt-BR", "es", "en"]) {
      const scriptLocal = roteiroPadrao(language);
      expect(scriptLocal).not.toMatch(/\bIA\b|\bAI\b|WhatsApp|Google Meet|atendente/i);
      const textLocal2 = linhasDoRoteiro(scriptLocal, { negocio: "Pet Exemplo", quemLiga: "Caio", suaEmpresa: "Clínica Sol" })
        .map((l) => l.texto)
        .join(" ");
      expect(textLocal2).toContain("Pet Exemplo");
      expect(textLocal2).toContain("Caio");
      expect(textLocal2).toContain("Clínica Sol");
      expect(textLocal2).not.toMatch(/\[(?:nome do lead|nombre del lead|lead name|seu nome|tu nombre|your name|sua empresa|tu empresa|your company)\]/i);
    }
    expect(roteiroPadrao("es")).toContain("Opening");
    expect(roteiroPadrao("en")).toContain("Opening");
    expect(roteiroPadrao("tr")).toBe(roteiroPadrao("pt-BR"));
  });
});

describe("Outcomes", () => {
  it("Every outcome reaches an existing pipeline stage or closes as lost", () => {
    const slugs = ETAPAS_DO_COLD_CALL.map((e) => e.slug) as string[];
    for (const r of Object.values(RESULTADOS)) {
      if ("etapa" in r) expect(slugs).toContain(r.etapa);
      else expect(r.perde).toBe(true);
    }
  });
});

describe("How the call ended", () => {
  const end = (end_reason: string | null, served = false, byMe = false) => ({ end_reason, atendida: served, porMim: byMe });

  it("A lead blocking before answering means rejection even with user_ended", () => {
    for (const reason of ["user_ended", "declined", "rejected", "busy", "do_not_disturb"]) {
      expect(comoTerminou(end(reason))).toBe("recusada");
    }
  });

  it("Hanging up locally before an answer is not rejection", () => {
    expect(comoTerminou(end("user_ended", false, true))).toBe("encerrada");
  });

  it("After answering, either side hanging up simply ends the call", () => {
    expect(comoTerminou(end("user_ended", true))).toBe("encerrada");
  });

  it("Ringing to completion means no answer; an unknown reason is not rejection", () => {
    expect(comoTerminou(end("timeout"))).toBe("sem_resposta");
    expect(comoTerminou(end("failed"))).toBe("encerrada");
    expect(comoTerminou(end(null))).toBe("encerrada");
  });
});

describe("Call routing", () => {
  const connected = { configured: true, paired: true };

  it("A paired voice channel and saved contact call through CRM", () => {
    expect(caminhoDaLigacao(connected, "contato")).toBe("crm");
  });

  it("An unreturned status does not become a dialer", () => {
    expect(caminhoDaLigacao(undefined, "contato")).toBe("indefinido");
    expect(caminhoDaLigacao(null, "contato")).toBe("indefinido");
  });

  it("Without a paired channel or contact, opens the dialer", () => {
    expect(caminhoDaLigacao({ configured: true, paired: false }, "contato")).toBe("discador");
    expect(caminhoDaLigacao({ configured: false, paired: false }, "contato")).toBe("discador");
    expect(caminhoDaLigacao(connected, null)).toBe("discador");
  });
});

describe("People opting out of contact do not receive calls", () => {
  const connectedLocal = { configured: true, paired: true };
  const withoutVoice = { configured: false, paired: false };

  it("All three states produce reasons; an ordinary contact produces none", () => {
    expect(motivoParaNaoLigar({ is_blocked: true })).toBe("bloqueado");
    expect(motivoParaNaoLigar({ is_personal: true })).toBe("pessoal");
    expect(motivoParaNaoLigar({ is_anonymized: true })).toBe("anonimizado");
    expect(motivoParaNaoLigar({ is_blocked: false, is_personal: false, is_anonymized: false })).toBeNull();
    expect(motivoParaNaoLigar(null)).toBeNull();
  });

  for (const reasonLocal of ["bloqueado", "pessoal", "anonimizado"] as const) {
    it(`${reasonLocal}: neither through voice channel nor device dialer, including unknown status`, () => {
      expect(caminhoDaLigacao(connectedLocal, "contato", reasonLocal)).toBe("nao-ligar");
      expect(caminhoDaLigacao(withoutVoice, "contato", reasonLocal)).toBe("nao-ligar");
      expect(caminhoDaLigacao(undefined, "contato", reasonLocal)).toBe("nao-ligar");
    });
  }

  it("Without a reason, both paths behave as before", () => {
    expect(caminhoDaLigacao(connectedLocal, "contato", null)).toBe("crm");
    expect(caminhoDaLigacao(withoutVoice, "contato", null)).toBe("discador");
  });
});

describe("Call outcomes only for contacts eligible to receive calls", () => {
  it("All three states reject; ordinary contacts accept", () => {
    expect(aceitaResultadoDaLigacao("bloqueado")).toBe(false);
    expect(aceitaResultadoDaLigacao("pessoal")).toBe(false);
    expect(aceitaResultadoDaLigacao("anonimizado")).toBe(false);
    expect(aceitaResultadoDaLigacao(null)).toBe(true);
    expect(aceitaResultadoDaLigacao(undefined)).toBe(true);
  });
});

describe("Include cold-call reasons", () => {
  it("A pipeline without a list gains the three terminal-outcome reasons", () => {
    expect(comMotivosDoColdCall({ cold_call: { ativo: true } })).toEqual({
      cold_call: { ativo: true },
      lost_reasons: ["Not interested", "Wrong number", "Removed from the queue"],
    });
  });

  it("Adds only missing reasons and reads labels in both formats", () => {
    expect(comMotivosDoColdCall({ lost_reasons: ["Price", { label: "Wrong number" }] })).toEqual({
      lost_reasons: ["Price", { label: "Wrong number" }, "Not interested", "Removed from the queue"],
    });
  });

  it("Nothing to do returns null", () => {
    expect(comMotivosDoColdCall({ lost_reasons: [...MOTIVOS_DE_PERDA_DO_COLD_CALL] })).toBeNull();
  });
});
