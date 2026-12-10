// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as Sentry from "@sentry/nextjs";

import { anonymize, detectResidualPii, piiPatterns } from "@/lib/ai/anonymize";
import type { CountryProfile } from "@/lib/legal/country-profile";
import {
  lawCitation,
  isValidCpf,
  DEFAULT_COUNTRY,
  offeredCountries,
  organizationProfile,
  countryProfile,
  COUNTRY_PROFILES,
} from "@/lib/legal/country-profile";

vi.mock("@sentry/nextjs", () => ({ captureMessage: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";

const XISTAO: CountryProfile = {
  codigo: "XI",
  nome: "Xistão",

  empresa: { rotuloNomeLegal: "Razão do Xistão", rotuloNumero: "Registro do Xistão" },

  papel: { controlador: "Controlador do Xistão", encarregado: "Encarregado do Xistão" },
  documento: {
    rotulo: "Bilhete",
    exemplo: "123456789XI000",
    regra: "forma — 9 dígitos, 2 letras e 3 dígitos; não confere dígito verificador",
    mensagemInvalido: "Bilhete inválido",
    confereDigito: false,
    apelidosDoCabecalho: ["bilhete"],
    valida: (value) => /^\d{9}[A-Z]{2}\d{3}$/.test(value),
    normaliza: (value) => value.toUpperCase().replace(/[^0-9A-Z]/g, ""),
  },
  telefoneExemplo: "+999000000000",
  idioma: "xi-XI",
  fusoDoSugerido: "UTC",
  lei: { nome: "Lei do Xistão", numero: "Lei nº 1/2020", artigo: "Art. 5º", revisada: false },
  calendario: { feriados: [], rotulo: "feriados do Xistão" },
  padroesDePii: [
    {
      tipo: "bilhete",
      marcador: "[BILHETE]",
      fonte: "\\b\\d{9}[A-Z]{2}\\d{3}\\b",
      naoCobre: "bilhete com hífen e documento emitido antes de 2010",
    },
  ],
};

const REVISADOLANDIA: CountryProfile = {
  codigo: "RV",
  nome: "Revisadolândia",

  empresa: { rotuloNomeLegal: "Razão de Revisadolândia", rotuloNumero: "Registro de Revisadolândia" },

  papel: { controlador: "Controlador de Revisadolândia", encarregado: "Encarregado de Revisadolândia" },
  documento: {
    rotulo: "Document",
    exemplo: "000000000",
    regra: "forma",
    mensagemInvalido: "Documento inválido",
    confereDigito: false,
    apelidosDoCabecalho: ["documento"],
    valida: (value) => /^\d{9}$/.test(value),
    normaliza: (value) => value.replace(/\D/g, ""),
  },
  telefoneExemplo: "+999000000000",
  idioma: "rv-RV",
  fusoDoSugerido: "UTC",
  lei: { nome: "Lei de Revisadolândia", numero: "Lei nº 2/2021", artigo: "Art. 9º", revisada: true },
  calendario: { feriados: [], rotulo: "feriados de Revisadolândia" },
  padroesDePii: [],
};


function databaseThatResponde(answer: { data?: unknown; error?: unknown }) {
  return {
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn(async () => answer),
    })),
  } as never;
}

beforeEach(() => {
  COUNTRY_PROFILES.XI = XISTAO;
  COUNTRY_PROFILES.RV = REVISADOLANDIA;
});

afterEach(() => {
  delete COUNTRY_PROFILES.XI;
  delete COUNTRY_PROFILES.RV;
  vi.restoreAllMocks();
});

describe("the country of the organization, with Brazil as the default", () => {
  it("Null, empty or missing column is the Brazil of those who have already installed", () => {
    expect(DEFAULT_COUNTRY).toBe("BR");
    expect(countryProfile(null).codigo).toBe("BR");
    expect(countryProfile(undefined).codigo).toBe("BR");
    expect(countryProfile("").codigo).toBe("BR");
  });

  it("code in lowercase or with space around it is the same country", () => {
    expect(countryProfile(" br ").codigo).toBe("BR");
    expect(countryProfile("xi").nome).toBe("Xistão");
  });

  it("known country returns HIS profile, not the default", () => {
    expect(countryProfile("XI").documento.rotulo).toBe("Bilhete");
  });

  it("unknown country degrades to Brazil — never to an empty profile", () => {
    const perfil = countryProfile("ZZ");
    expect(perfil.codigo).toBe("BR");
    expect(perfil.documento.valida("529.982.247-25")).toBe(true);
  });
});

describe("the rule for a country to enter (issue #1033)", () => {
  it("country with NON-revised citation is not offered to the operator", () => {
    expect(offeredCountries().some((p) => p.codigo === "XI")).toBe(false);
  });

  it("country with the revised citation enters the list that the selector shows", () => {
    expect(offeredCountries().map((p) => p.codigo)).toContain("RV");
  });

  it("profile without revised law does not cite any law — not even the Brazilian one", () => {
    expect(lawCitation(XISTAO)).toBeNull();
    expect(lawCitation({ ...XISTAO, lei: null })).toBeNull();
  });

  it("Brazil cites the LGPD with the article on the right of access", () => {
    const citation = lawCitation(countryProfile("BR"));
    expect(citation).toContain("LGPD");
    expect(citation).toContain("13.709");
    expect(citation).toContain("18");
  });
});

describe("the holder's document is that of the country", () => {
  it("Brazil continues to check the check digit (without regression)", () => {
    expect(isValidCpf("529.982.247-25")).toBe(true);
    expect(isValidCpf("52998224725")).toBe(true);
    expect(isValidCpf("52998224724")).toBe(false);
    expect(isValidCpf("111.111.111-11")).toBe(false);
  });

  it("country without public checksum validates FORM and says so in the message", () => {
    expect(XISTAO.documento.confereDigito).toBe(false);
    expect(XISTAO.documento.valida("123456789XI000")).toBe(true);
    expect(XISTAO.documento.valida("123456789")).toBe(false);
    expect(XISTAO.documento.regra).toContain("não confere dígito verificador");
  });

  it("the normalization is that of the country (the recorded value is not decided by the spreadsheet)", () => {
    expect(XISTAO.documento.normaliza("123.456.789-xi-000")).toBe("123456789XI000");
    expect(countryProfile("BR").documento.normaliza("529.982.247-25")).toBe("52998224725");
  });
});

describe("profileOfOrganization — reading and degradation with a trace", () => {
  it("reads the country declared in the organization line", async () => {
    const perfil = await organizationProfile(databaseThatResponde({ data: { country: "XI" }, error: null }), ORG);
    expect(perfil.codigo).toBe("XI");
  });

  it("organization without a country is Brazil, without fanfare", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const perfil = await organizationProfile(databaseThatResponde({ data: { country: null }, error: null }), ORG);
    expect(perfil.codigo).toBe("BR");
    expect(error).not.toHaveBeenCalled();
  });

  it("reading that fails falls in Brazil and leaves a trace — never removes the registration", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const perfil = await organizationProfile(
      databaseThatResponde({ data: null, error: { message: "RLS negou a leitura" } }),
      ORG,
    );
    expect(perfil.codigo).toBe("BR");
    expect(error).toHaveBeenCalledWith(
      "[perfil-do-pais] caiu no padrão",
      expect.objectContaining({ orgId: ORG, motivo: "RLS negou a leitura" }),
    );
  });

  it("known country but without revised profile falls into Brazil and notifies Sentry", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const perfil = await organizationProfile(databaseThatResponde({ data: { country: "ZZ" }, error: null }), ORG);
    expect(perfil.codigo).toBe("BR");
    await vi.waitFor(() => {
      expect(Sentry.captureMessage).toHaveBeenCalledWith(
        expect.stringContaining("[perfil-do-pais]"),
        expect.objectContaining({ level: "warning" }),
      );
    });
  });
});

describe("the anonymizer follows the country (the RAG seam)", () => {
  it("without a declared profile, Brazilian standards apply", () => {
    expect(piiPatterns().map((p) => p.tipo)).toEqual(["cpf", "cep", "email", "phone"]);
    expect(anonymize("CPF 529.982.247-25").anonymized).toContain("[CPF]");
  });

  it("the country's document comes in BEFORE the universal ones", () => {
    expect(piiPatterns([XISTAO]).map((p) => p.tipo)).toEqual(["bilhete", "email", "phone"]);
  });

  it("the country's standard writes HIS document — what previously passed in its entirety", () => {
    const { anonymized, hits } = anonymize("segue o bilhete 123456789XI000", piiPatterns([XISTAO]));
    expect(anonymized).toContain("[BILHETE]");
    expect(anonymized).not.toContain("123456789XI000");
    expect(hits).toContainEqual({ type: "bilhete", original: "123456789XI000", replacement: "[BILHETE]" });
  });

  it("universals follow any country", () => {
    const { anonymized } = anonymize("fala com ana@example.com", piiPatterns([XISTAO]));
    expect(anonymized).toContain("[EMAIL]");
  });

  it("the leak guard looks at the SAME list that anonymized", () => {
    const patterns = piiPatterns([XISTAO]);
    expect(detectResidualPii("ainda tem 123456789XI000 aqui", patterns)).toBe("bilhete");
    expect(detectResidualPii("nem documento, nem e-mail", patterns)).toBeNull();
    expect(detectResidualPii("CPF 52998224725", piiPatterns())).toBe("cpf");
  });
});
