import { createHash, randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  motivoDoAviso,
  textoDoAviso,
  type MotivoDoAviso,
} from "@/lib/escalacao/aviso-ao-lead";
import type { QuemPodeAssumir } from "@/lib/escalacao/disponibilidade";
import {
  decideSpinning,
  hashNormalized,
  normalizeCopy,
} from "@/lib/agent-engine/spinning/engine";
import { SPINNING_DEFAULTS } from "@/lib/agent-engine/spinning/defaults";


const LEAD = "11111111-1111-4111-8111-111111111111";

const REASONS: MotivoDoAviso[] = [
  "pediu_humano",
  "suspeita_de_opt_out",
  "orcamento_de_ia",
  "outro",
];
const STATES: Array<{ rotulo: string; quem: QuemPodeAssumir | null }> = [
  { rotulo: "leitura falhou", quem: null },
  { rotulo: "instalação fresca", quem: { disponiveis: 0, total: 0 } },
  { rotulo: "fora de expediente", quem: { disponiveis: 0, total: 3 } },
  { rotulo: "com gente livre", quem: { disponiveis: 2, total: 3 } },
];

describe("motiveDoAviso translates what the bank records", () => {
  it("maps the reasons that change the sentence", () => {
    expect(motivoDoAviso("requested_human")).toBe("pediu_humano");
    expect(motivoDoAviso("suspected_optout")).toBe("suspeita_de_opt_out");
    expect(motivoDoAviso("orcamento_de_ia")).toBe("orcamento_de_ia");
  });

  it("OPEN vocabulary falls into 'other', never into error", () => {
    expect(motivoDoAviso("low_sentiment")).toBe("outro");
    expect(motivoDoAviso("legal_mention")).toBe("outro");
    expect(motivoDoAviso("preciso que o financeiro veja isso")).toBe("outro");
    expect(motivoDoAviso("")).toBe("outro");
  });
});

describe("the text respects the REAL state of the team", () => {
  it("installation without anyone configured: registers, does not promise deadline", () => {
    const t = textoDoAviso("pediu_humano", { disponiveis: 0, total: 0 }, LEAD);
    expect(t).toMatch(/recorded|noted|first opportunity/i);
    expect(t).not.toMatch(/wait|stay here/i);
  });

  it("failed reading is treated as 'don't know' — same caution", () => {
    const withoutReading = textoDoAviso("pediu_humano", null, LEAD);
    const withoutTeam = textoDoAviso("pediu_humano", { disponiveis: 0, total: 0 }, LEAD);
    expect(withoutReading).toBe(withoutTeam);
  });

  it("team exists but no one is free: it does not invite us to wait", () => {
    const t = textoDoAviso("pediu_humano", { disponiveis: 0, total: 3 }, LEAD);
    expect(t).toMatch(/nobody is (?:available|free)|no agent available/i);
    expect(t).not.toMatch(/wait|stay here/i);
  });

  it("with free people: invites you to wait in the conversation", () => {
    const t = textoDoAviso("pediu_humano", { disponiveis: 2, total: 3 }, LEAD);
    expect(t).toMatch(/wait|stay here/i);
  });

  it("the three states produce DIFFERENT fasteners", () => {

    const fechos = new Set(
      STATES.filter((e) => e.rotulo !== "leitura falhou").map((e) =>
        textoDoAviso("pediu_humano", e.quem, LEAD),
      ),
    );
    expect(fechos.size).toBe(3);
  });
});

describe("Those who asked to STOP do not receive an offer of assistance", () => {
  it("confirms the stop and does not mention attendants, queues or waiting", () => {
    for (const state of STATES) {
      const t = textoDoAviso("suspeita_de_opt_out", state.quem, LEAD);
      expect(t, state.rotulo).toMatch(/stop(?:ping)?|won't send/i);
      expect(t, state.rotulo).not.toMatch(/Agent/i);
      expect(t, state.rotulo).not.toMatch(/wait|stay here|queue/i);
    }
  });

  it("team status does NOT change opt-out phrase", () => {
    const texts = new Set(STATES.map((e) => textoDoAviso("suspeita_de_opt_out", e.quem, LEAD)));
    expect(texts.size).toBe(1);
  });
});

describe("the warning is deterministic per lead and varied between leads", () => {
  it("same lead, same phrase — every time", () => {
    const a = textoDoAviso("pediu_humano", { disponiveis: 1, total: 1 }, LEAD);
    const b = textoDoAviso("pediu_humano", { disponiveis: 1, total: 1 }, LEAD);
    expect(a).toBe(b);
  });

  it("every reason, in every state, produces at least 3 essays between leads", () => {
    for (const reason of REASONS) {
      for (const state of STATES) {
        const texts = new Set(
          Array.from({ length: 60 }, () => textoDoAviso(reason, state.quem, randomUUID())),
        );
        expect(texts.size, `${reason} / ${state.rotulo}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("none of the lead id appears in the text", () => {
    const id = "abc12345-dead-4beef-8888-000000000001";
    const t = textoDoAviso("outro", null, id);
    expect(t).not.toContain(id);
    expect(t).not.toContain(createHash("sha256").update(id).digest("hex").slice(0, 8));
  });
});

describe("the spinning account — why the gate is disarmed for the warning", () => {
  function vetoedWithGateArmed(reason: MotivoDoAviso, who: QuemPodeAssumir | null, n: number) {
    const window: Array<{ normalizedText: string; normalizedHash: string }> = [];
    let vetoed = 0;
    for (let i = 0; i < n; i++) {
      const body = textoDoAviso(reason, who, `lead-${i}-${LEAD}`);
      if (!decideSpinning({ candidate: body, window: window, knobs: SPINNING_DEFAULTS }).allow) {
        vetoed += 1;
      }
      const norm = normalizeCopy(body);
      window.unshift({ normalizedText: norm, normalizedHash: hashNormalized(norm) });
    }
    return vetoed;
  }

  it("notice is NOT short enough for automatic gate exemption", () => {
    for (const m of REASONS) {
      const t = normalizeCopy(textoDoAviso(m, null, LEAD));
      expect(t.length, m).toBeGreaterThan(SPINNING_DEFAULTS.allowlistMaxLength);
    }
  });

  it("with the gate ARMED, most warnings in a row would die silent", () => {
    for (const m of REASONS) {
      expect(vetoedWithGateArmed(m, null, 20), m).toBeGreaterThan(5);
    }
  });
});

describe("the notice is published in the organization's language", () => {
  const WORDS_IN_PORTUGUESE = /\b(você|seu|sua|equipe|atendente|não|já|ninguém|pedido ficou|aguarde|fica por aqui)\b/i;

  it("organization in Spanish: no word in Portuguese, no reason or state", () => {
    for (const reason of REASONS) {
      for (const state of STATES) {
        for (let i = 0; i < 30; i++) {
          const t = textoDoAviso(reason, state.quem, randomUUID(), "es");
          expect(t, `${reason} / ${state.rotulo}`).not.toMatch(WORDS_IN_PORTUGUESE);
        }
      }
    }
  });

  it("the state of the team changes the closure in Spanish as it does in Portuguese", () => {
    expect(textoDoAviso("outro", { disponiveis: 0, total: 0 }, LEAD, "es")).toMatch(/recorded|noted|first opportunity/i);
    expect(textoDoAviso("outro", { disponiveis: 0, total: 3 }, LEAD, "es")).toMatch(/nobody is (?:available|free)|no one available/i);
    expect(textoDoAviso("outro", { disponiveis: 2, total: 3 }, LEAD, "es")).toMatch(/wait|stay here/i);
  });

  it("whoever asked to stop, in Spanish, does not receive an invitation to wait", () => {
    for (const state of STATES) {
      const t = textoDoAviso("suspeita_de_opt_out", state.quem, LEAD, "es");
      expect(t, state.rotulo).toMatch(/stop(?:ping)?|no more automatic messages/i);
      expect(t, state.rotulo).not.toMatch(/wait|stay here|queue/i);
    }
  });

  it("in Spanish there are also at least 3 essays for reason and state", () => {
    for (const reason of REASONS) {
      for (const state of STATES) {
        const texts = new Set(
          Array.from({ length: 60 }, () => textoDoAviso(reason, state.quem, randomUUID(), "es")),
        );
        expect(texts.size, `${reason} / ${state.rotulo}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("the warning in Spanish also does not fit into the spinning exemption (disarming remains necessary)", () => {
    for (const m of REASONS) {
      const t = normalizeCopy(textoDoAviso(m, null, LEAD, "es"));
      expect(t.length, m).toBeGreaterThan(SPINNING_DEFAULTS.allowlistMaxLength);
    }
  });

  it("Spanish locale with valley region; without locale or language without sentences follows in Portuguese", () => {
    const es = textoDoAviso("pediu_humano", null, LEAD, "es");
    expect(textoDoAviso("pediu_humano", null, LEAD, "es-MX")).toBe(es);
    const pt = textoDoAviso("pediu_humano", null, LEAD);
    expect(textoDoAviso("pediu_humano", null, LEAD, null)).toBe(pt);
    expect(textoDoAviso("pediu_humano", null, LEAD, "pt-BR")).toBe(pt);
    expect(pt).not.toBe(es);
  });
});

describe("the warning does not use a dash (#1881)", () => {
  it("no essay, in Portuguese or Spanish, takes —", () => {
    for (const idioma of ["pt-BR", "es"]) {
      for (const reason of REASONS) {
        for (const state of STATES) {
          for (let i = 0; i < 200; i++) {
            const t = textoDoAviso(reason, state.quem, `lead-${i}`, idioma);
            expect(t, `${idioma} / ${reason} / ${state.rotulo}`).not.toContain("—");
          }
        }
      }
    }
  });
});
