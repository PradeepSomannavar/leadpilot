import { describe, expect, it } from "vitest";

import {
  applyDiagnostic,
  agentAuthorship,
  userAuthorship,
  DIAGNOSTIC_KEYS,
  invalidCnpj,
  emptyDiagnostic,
  writtenByAI,
  tabWrite,
  readDiagnostic,
  canEditDiagnostic,
  newContactSegment,
  diagnosticTexts,
  type DiagnosticTexts,
} from "./diagnostico-do-contato";

const AGENT = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const CNPJ = "11222333000181";
const NOW = new Date("2026-11-14T15:00:00.000Z");

const EMPTY: DiagnosticTexts = {
  segmento: "",
  cnpj: "",
  resumo: "",
  oferta: "",
  observacoes: "",
};

describe("Keys live in custom_fields with agreed names", () => {
  it("Freezes names because the agent tool and first message read the same keys", () => {
    expect(DIAGNOSTIC_KEYS).toEqual({
      segmento: "segmento",
      cnpj: "documento_cnpj",
      resumo: "diag_resumo",
      oferta: "diag_oferta",
      observacoes: "diag_observacoes",
      por: "diag_por",
      em: "diag_em",
    });
  });
});

describe("lerDiagnostico — tolerant reading", () => {
  it("Reads text, authorship and date", () => {
    const read = readDiagnostic({
      segmento: "  Clínica odontológica ",
      documento_cnpj: CNPJ,
      diag_resumo: "Agenda cheia de buracos.",
      diag_oferta: "Lembrete de consulta.",
      diag_observacoes: "Falar com a Bia.",
      diag_por: agentAuthorship(AGENT),
      diag_em: NOW.toISOString(),
    });
    expect(read).toEqual({
      segmento: "Clínica odontológica",
      cnpj: CNPJ,
      resumo: "Agenda cheia de buracos.",
      oferta: "Lembrete de consulta.",
      observacoes: "Falar com a Bia.",
      por: `agente:${AGENT}`,
      em: NOW.toISOString(),
    });
  });

  it("⭐ An invalidly formatted value is omitted without crashing reading", () => {
    const readLocal = readDiagnostic({
      segmento: ["varejo", "atacado"],
      documento_cnpj: "11.222.333/0001-00",
      diag_resumo: 42,
      diag_oferta: "   ",
      diag_observacoes: "Ok.",
      diag_por: "robô",
      diag_em: "ontem",
    });
    expect(readLocal).toEqual({ observacoes: "Ok." });
  });

  it("Accepts missing custom_fields", () => {
    expect(readDiagnostic(null)).toEqual({});
    expect(emptyDiagnostic(readDiagnostic(undefined))).toBe(true);
  });

  it("Masked and alphanumeric CNPJ values are accepted and stored unmasked", () => {
    expect(readDiagnostic({ documento_cnpj: "11.222.333/0001-81" }).cnpj).toBe(CNPJ);
    expect(readDiagnostic({ documento_cnpj: "12.ABC.345/01DE-35" }).cnpj).toBe("12ABC34501DE35");
    expect(diagnosticTexts({ cnpj: CNPJ }).cnpj).toBe("11.222.333/0001-81");
  });

  it("cnpjInvalido: empty is not an error; an incorrect check digit is", () => {
    expect(invalidCnpj("")).toBe(false);
    expect(invalidCnpj("11.222.333/0001-81")).toBe(false);
    expect(invalidCnpj("11.222.333/0001-00")).toBe(true);
    expect(invalidCnpj("CNPJ: 11.222.333/0001-81")).toBe(true);
  });
});

describe("AI authorship badge", () => {
  it("⭐ Only when diag_por belongs to an agent", () => {
    expect(writtenByAI(readDiagnostic({ diag_por: agentAuthorship(AGENT) }))).toBe(true);
    expect(writtenByAI(readDiagnostic({ diag_por: userAuthorship(USER) }))).toBe(false);
    expect(writtenByAI(readDiagnostic({}))).toBe(false);
    expect(writtenByAI(readDiagnostic({ diag_por: "agente:qualquer" }))).toBe(false);
  });
});

describe("aplicarDiagnostico — complete replacement object for PATCH", () => {
  it("⭐ Preserves link_* and organization fields", () => {
    const before = {
      link_instagram: "instagram.com/loja",
      link_bio: "paginadelinks.exemplo.com/loja",
      convenio: "Unimed",
      numero_de_filiais: 3,
    };
    const newLocal = applyDiagnostic(
      before,
      EMPTY,
      { ...EMPTY, segmento: "Padaria", resumo: "Sem cardápio online." },
      userAuthorship(USER),
      NOW,
    );
    expect(newLocal).toEqual({
      ...before,
      segmento: "Padaria",
      diag_resumo: "Sem cardápio online.",
      diag_por: `usuario:${USER}`,
      diag_em: NOW.toISOString(),
    });
  });

  it("⭐ Touches only the CHANGED key; an unreadable same-name organization field remains", () => {
    const beforeLocal = { segmento: ["varejo"], diag_observacoes: "antiga" };
    const initial = diagnosticTexts(readDiagnostic(beforeLocal));
    expect(initial.segmento).toBe("");
    const newLocal2 = applyDiagnostic(
      beforeLocal,
      initial,
      { ...initial, observacoes: "nova" },
      userAuthorship(USER),
      NOW,
    );
    expect(newLocal2).toEqual({ segmento: ["varejo"], diag_observacoes: "nova" });
  });

  it("Empty removes the key; without diagnosis or offer, removes authorship and date too", () => {
    const beforeLocal2 = {
      diag_resumo: "x",
      diag_por: agentAuthorship(AGENT),
      diag_em: NOW.toISOString(),
      link_site: "exemplo.com.br",
    };
    const initialLocal = diagnosticTexts(readDiagnostic(beforeLocal2));
    const newLocal3 = applyDiagnostic(beforeLocal2, initialLocal, { ...initialLocal, resumo: "  " }, userAuthorship(USER));
    expect(newLocal3).toEqual({ link_site: "exemplo.com.br" });
  });

  it("Editing AI text removes its badge; adding only an observation does not", () => {
    const beforeLocal3 = { diag_resumo: "da IA", diag_por: agentAuthorship(AGENT), diag_em: "2026-11-01T10:00:00.000Z" };
    const initialLocal2 = diagnosticTexts(readDiagnostic(beforeLocal3));

    const onlyObservation = applyDiagnostic(beforeLocal3, initialLocal2, { ...initialLocal2, observacoes: "ligar terça" }, userAuthorship(USER), NOW);
    expect(onlyObservation.diag_por).toBe(`agente:${AGENT}`);
    expect(onlyObservation.diag_em).toBe("2026-11-01T10:00:00.000Z");

    const edited = applyDiagnostic(beforeLocal3, initialLocal2, { ...initialLocal2, resumo: "revisado" }, userAuthorship(USER), NOW);
    expect(edited.diag_por).toBe(`usuario:${USER}`);
    expect(writtenByAI(readDiagnostic(edited))).toBe(false);
  });

  it("Valid CNPJ is stored unmasked; invalid CNPJ is not saved", () => {
    const valid = applyDiagnostic({}, EMPTY, { ...EMPTY, cnpj: "11.222.333/0001-81" }, userAuthorship(USER));
    expect(valid).toEqual({ documento_cnpj: CNPJ });
    const invalid = applyDiagnostic(
      { documento_cnpj: CNPJ },
      diagnosticTexts({ cnpj: CNPJ }),
      { ...EMPTY, cnpj: "11.222.333/0001-00" },
      userAuthorship(USER),
    );
    expect(invalid).toEqual({ documento_cnpj: CNPJ });
  });

  it("Nothing changed: returns identical content", () => {
    const beforeLocal4 = { diag_resumo: "x", link_site: "exemplo.com.br" };
    const initialLocal3 = diagnosticTexts(readDiagnostic(beforeLocal4));
    expect(applyDiagnostic(beforeLocal4, initialLocal3, initialLocal3, userAuthorship(USER))).toEqual(beforeLocal4);
  });
});

describe("segmentoDoContatoNovo — prospecting category becomes segment", () => {
  it("Copies the category with trimmed edges", () => {
    expect(newContactSegment(" Dentista ")).toEqual({ segmento: "Dentista" });
  });

  it("Without a category, nothing", () => {
    expect(newContactSegment(null)).toEqual({});
    expect(newContactSegment("   ")).toEqual({});
  });

  it("A long category is truncated at the limit, not discarded", () => {
    expect(newContactSegment("a".repeat(500)).segmento).toHaveLength(120);
  });
});

describe("segmentoDoContatoNovo — the organization's own field takes precedence", () => {
  it("⭐ An organization contact field named `segmento` excludes the Maps category", () => {
    expect(newContactSegment("Dentista", ["convenio", "segmento"])).toEqual({});
  });

  it("Fields with other names change nothing", () => {
    expect(newContactSegment("Dentista", ["convenio", "segmento_antigo"])).toEqual({
      segmento: "Dentista",
    });
  });
});

describe("podeEditarDiagnostico — who edits the tab", () => {
  const live = { is_anonymized: false };
  const common = { support: null };

  it("⭐ Attendants and higher roles can edit", () => {
    expect(canEditDiagnostic(live, common, "agent")).toBe(true);
    expect(canEditDiagnostic(live, common, "manager")).toBe(true);
    expect(canEditDiagnostic(live, common, "admin")).toBe(true);
  });

  it("⭐ Read-only viewers, missing roles and unknown roles cannot edit", () => {
    expect(canEditDiagnostic(live, common, "viewer")).toBe(false);
    expect(canEditDiagnostic(live, common, undefined)).toBe(false);
    expect(canEditDiagnostic(live, common, "dono")).toBe(false);
  });

  it("⭐ An anonymized contact cannot be edited even by administrators", () => {
    expect(canEditDiagnostic({ is_anonymized: true }, common, "admin")).toBe(false);
  });

  it("⭐ Read-only support cannot edit even with an administrator role", () => {
    expect(
      canEditDiagnostic(live, { support: { access_mode: "support_readonly" } }, "admin"),
    ).toBe(false);
  });
});

describe("gravacaoDaAba — changes applied to the REREAD record", () => {
  const initialLocal4 = { ...EMPTY };

  it("⭐ Data saved elsewhere after the initial read survives", () => {
    const reread = {
      link_site: "exemplo.com.br",
      diag_resumo: "Texto da IA.",
      diag_por: agentAuthorship(AGENT),
      convenio: "Unimed",
    };
    const newLocal4 = tabWrite(reread, {
      inicial: initialLocal4,
      editado: { ...initialLocal4, observacoes: "Ligar depois das 14h." },
      linksIniciais: {},
      linksEditados: {},
      autor: userAuthorship(USER),
      agora: NOW,
    });
    expect(newLocal4).toEqual({ ...reread, diag_observacoes: "Ligar depois das 14h." });
  });

  it("⭐ Editing a link does not remove an unreadable existing link_*", () => {
    const rereadLocal = { link_site: 42, convenio: "Unimed" };
    const newLocal5 = tabWrite(rereadLocal, {
      inicial: initialLocal4,
      editado: initialLocal4,
      linksIniciais: {},
      linksEditados: { bio: "paginadelinks.exemplo.com/loja" },
      autor: userAuthorship(USER),
      agora: NOW,
    });
    expect(newLocal5).toEqual({ ...rereadLocal, link_bio: "paginadelinks.exemplo.com/loja" });
  });

  it("For the same key, the current person's write wins", () => {
    const newLocal6 = tabWrite(
      { diag_resumo: "Texto da IA.", diag_por: agentAuthorship(AGENT) },
      {
        inicial: initialLocal4,
        editado: { ...initialLocal4, resumo: "Texto da equipe." },
        linksIniciais: {},
        linksEditados: {},
        autor: userAuthorship(USER),
        agora: NOW,
      },
    );
    expect(newLocal6).toEqual({
      diag_resumo: "Texto da equipe.",
      diag_por: userAuthorship(USER),
      diag_em: NOW.toISOString(),
    });
  });
});
