import { describe, expect, it } from "vitest";

import {
  baseLegalValida,
  classificarAudiencia,
  contarExclusoes,
  motivoParaExcluir,
  normalizarEmail,
  recusouMarketing,
  statusDaSaida,
  type CandidatoDaAudiencia,
} from "./elegibilidade";

function candidate(over: Partial<CandidatoDaAudiencia> = {}): CandidatoDaAudiencia {
  return {
    contactId: over.contactId ?? "c1",
    nome: "nome" in over ? (over.nome ?? null) : "Ana Souza",
    telefone: "telefone" in over ? (over.telefone ?? null) : "+5511900000001",


    email: "email" in over ? (over.email ?? null) : null,
    bloqueado: over.bloqueado ?? false,
    anonimizado: over.anonimizado ?? false,
    pessoal: over.pessoal ?? false,
    recusouMarketing: over.recusouMarketing ?? false,
  };
}

const RENDER_OK = (c: CandidatoDaAudiencia) => ({ texto: `Oi ${c.nome}`, faltando: [] as string[] });


function ctx(over: Partial<Parameters<typeof classificarAudiencia>[1]> = {}) {
  return {
    excluidosAMao: new Set<string>(),
    jaEmCampanha: new Set<string>(),
    suprimidos: new Set<string>(),
    hashDoEndereco: (e: string) => `h:${e}`,
    renderizar: RENDER_OK,
    ...over,
  };
}

describe("per-person vetoes", () => {
  it("opt-out is the first veto even without a phone", () => {


    expect(motivoParaExcluir(candidate({ bloqueado: true, telefone: null }))).toBe("opt_out");
  });

  it("personal contacts have a distinct veto after opt-out (spec 21)", () => {
    expect(motivoParaExcluir(candidate({ pessoal: true }))).toBe("contato_pessoal");

    expect(motivoParaExcluir(candidate({ pessoal: true, bloqueado: true }))).toBe("opt_out");
  });

  it("personal-contact exit status is `personal`, never `opted_out` (D7)", () => {
    expect(statusDaSaida("contato_pessoal")).toBe("personal");
    expect(statusDaSaida("opt_out")).toBe("opted_out");
    expect(statusDaSaida("sem_telefone")).toBe("skipped");
  });

  it("anonymization and marketing refusal veto sending", () => {
    expect(motivoParaExcluir(candidate({ anonimizado: true }))).toBe("anonimizado");
    expect(motivoParaExcluir(candidate({ recusouMarketing: true }))).toBe("recusou_marketing");
  });

  it("absent, empty or non-E.164 phones never result in sending", () => {
    expect(motivoParaExcluir(candidate({ telefone: null }))).toBe("sem_telefone");
    expect(motivoParaExcluir(candidate({ telefone: "   " }))).toBe("sem_telefone");
    expect(motivoParaExcluir(candidate({ telefone: "48 99999-0000" }))).toBe("telefone_invalido");
    expect(motivoParaExcluir(candidate({ telefone: "5548999990000" }))).toBe("telefone_invalido");
  });

  it("complete contact passes", () => {
    expect(motivoParaExcluir(candidate())).toBeNull();
  });

  it("marketing refusal counts only when RECORDED", () => {
    expect(recusouMarketing(null)).toBe(false);
    expect(recusouMarketing({ marketing: { granted_at: null } })).toBe(false);
    expect(recusouMarketing({ marketing: { declined_at: "2026-01-01T00:00:00Z" } })).toBe(true);
    expect(recusouMarketing("texto")).toBe(false);
  });
});

describe("legal basis", () => {
  it("legitimate interest WITHOUT an LIA reference is invalid", () => {
    expect(baseLegalValida({ baseLegal: "legitimate_interest", liaRef: null })).toBe(false);
    expect(baseLegalValida({ baseLegal: "legitimate_interest", liaRef: "  " })).toBe(false);
    expect(baseLegalValida({ baseLegal: "legitimate_interest", liaRef: "LIA-2026-01" })).toBe(true);
  });

  it("consent is valid; everything else is not", () => {
    expect(baseLegalValida({ baseLegal: "consent", liaRef: null })).toBe(true);
    expect(baseLegalValida({ baseLegal: "porque_sim", liaRef: "x" })).toBe(false);
  });
});

describe("list classification", () => {
  it("two records with the SAME phone: the second is a duplicate", () => {
    const rows = classificarAudiencia(
      [
        candidate({ contactId: "a", telefone: "+5548999990000" }),
        candidate({ contactId: "b", telefone: "+5548999990000" }),
      ],
      ctx(),
    );
    expect(rows.map((l) => l.motivo)).toEqual([null, "duplicado"]);
  });

  it("live-campaign recipients are excluded: three variants do not reach one person", () => {
    const rows = classificarAudiencia([candidate({ contactId: "a" })], ctx({ jaEmCampanha: new Set(["a"]) }));
    expect(rows[0]!.motivo).toBe("ja_em_campanha");
  });

  it("manual inclusion cannot bypass opt-out: per-person veto precedes existing-campaign checks", () => {
    const rows = classificarAudiencia(
      [candidate({ contactId: "a", bloqueado: true })],
      ctx({ jaEmCampanha: new Set(["a"]) }),
    );
    expect(rows[0]!.motivo).toBe("opt_out");
  });

  it("manual exclusion takes precedence as an explicit operator decision", () => {
    const rows = classificarAudiencia([candidate({ contactId: "a" })], ctx({ excluidosAMao: new Set(["a"]) }));
    expect(rows[0]!.motivo).toBe("excluido_manualmente");
  });

  it("missing variable values exclude recipients rather than sending incomplete text", () => {
    const rows = classificarAudiencia(
      [candidate({ contactId: "a", nome: null })],
      ctx({ renderizar: () => ({ texto: "Olá {{nome}}", faltando: ["nome"] }) }),
    );
    expect(rows[0]!.motivo).toBe("variavel_ausente");
    expect(rows[0]!.corpo).toBeNull();
  });

  it("excluded contacts do NOT claim the address: later contacts sharing the number can receive", () => {

    const rows = classificarAudiencia(
      [
        candidate({ contactId: "a", telefone: "+5548999990000", bloqueado: true }),
        candidate({ contactId: "b", telefone: "+5548999990000" }),
      ],
      ctx(),
    );
    expect(rows.map((l) => l.motivo)).toEqual(["opt_out", null]);
  });

  it("eligible recipients have ready-to-send bodies", () => {
    const rows = classificarAudiencia([candidate({ nome: "Ana" })], ctx());
    expect(rows[0]).toMatchObject({ elegivel: true, motivo: null, corpo: "Oi Ana" });
  });

  it("operation suppression-list members are excluded, but this is not opt-out", () => {


    const rows = classificarAudiencia(
      [candidate({ contactId: "a", telefone: "+5548999990000" })],
      ctx({ suprimidos: new Set(["h:+5548999990000"]) }),
    );
    expect(rows[0]!.motivo).toBe("suprimido");
  });

  it("counts preview exclusion reasons", () => {
    const rows = classificarAudiencia(
      [
        candidate({ contactId: "a", bloqueado: true }),
        candidate({ contactId: "b", bloqueado: true }),
        candidate({ contactId: "c", telefone: null }),
        candidate({ contactId: "d" }),
      ],
      ctx(),
    );
    expect(contarExclusoes(rows)).toEqual({ opt_out: 2, sem_telefone: 1 });
  });
});

describe("email-channel audience", () => {
  it("no email returns `sem_email` even with a phone", () => {
    expect(motivoParaExcluir(candidate({ email: null, telefone: "+5511900000001" }), "email")).toBe(
      "sem_email",
    );
    expect(motivoParaExcluir(candidate({ email: "   " }), "email")).toBe("sem_email");
  });

  it("malformed email addresses have a dedicated reason", () => {
    expect(motivoParaExcluir(candidate({ email: "ana.empresa.test" }), "email")).toBe(
      "email_invalido",
    );
    expect(motivoParaExcluir(candidate({ email: "ana@empresa" }), "email")).toBe("email_invalido");
    expect(motivoParaExcluir(candidate({ email: " Ana@Empresa.test " }), "email")).toBeNull();
  });

  it("contacts without phones CAN receive email and vice versa", () => {
    const withoutPhone = candidate({ telefone: null, email: "ana@empresa.test" });
    expect(motivoParaExcluir(withoutPhone, "email")).toBeNull();
    expect(motivoParaExcluir(withoutPhone, "whatsapp")).toBe("sem_telefone");
    const withoutEmail = candidate({ telefone: "+5511900000001", email: null });
    expect(motivoParaExcluir(withoutEmail, "whatsapp")).toBeNull();
    expect(motivoParaExcluir(withoutEmail, "email")).toBe("sem_email");
  });

  it("counts only email-capable recipients and REPORTS exclusions", () => {
    const rows = classificarAudiencia(
      [
        candidate({ contactId: "c1", email: "ana@empresa.test", telefone: null }),
        candidate({ contactId: "c2", email: "bruno@empresa.test" }),
        candidate({ contactId: "c3", email: null }),
        candidate({ contactId: "c4", email: "   " }),
      ],
      ctx({ canal: "email" }),
    );
    const eligible = rows.filter((l) => l.elegivel);
    expect(eligible.map((l) => normalizarEmail(l.candidato.email))).toEqual([
      "ana@empresa.test",
      "bruno@empresa.test",
    ]);
    expect(rows.length - eligible.length).toBe(2);
    expect(contarExclusoes(rows)).toEqual({ sem_email: 2 });
  });

  it("two records sharing email receive once: uniqueness follows the channel", () => {
    const rows = classificarAudiencia(
      [
        candidate({ contactId: "c1", email: "Ana@Empresa.test" }),
        candidate({ contactId: "c2", email: "ana@empresa.test " }),
      ],
      ctx({ canal: "email" }),
    );
    expect(rows.filter((l) => l.elegivel)).toHaveLength(1);
    expect(contarExclusoes(rows)).toEqual({ duplicado: 1 });
  });

  it("WhatsApp still counts by phone without regression", () => {
    const rows = classificarAudiencia(
      [
        candidate({ contactId: "c1", telefone: "+5511900000001", email: null }),
        candidate({ contactId: "c2", telefone: null, email: "bruno@empresa.test" }),
      ],
      ctx(),
    );
    expect(rows.filter((l) => l.elegivel)).toHaveLength(1);
    expect(contarExclusoes(rows)).toEqual({ sem_telefone: 1 });
  });
});
