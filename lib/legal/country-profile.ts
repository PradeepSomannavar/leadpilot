
import type { SupabaseClient } from "@supabase/supabase-js";

import { HOLIDAYS_BR_ISO } from "@/lib/lgpd/holidays-br";
import { HOLIDAYS_PT_ISO } from "@/lib/lgpd/holidays-pt";


export type CountryCode = string;


export interface CountryPiiPattern {

  tipo: string;

  marcador: string;

  fonte: string;

  naoCobre: string;
}

export interface DataSubjectDocument {

  rotulo: string;

  exemplo: string;

  regra: string;

  mensagemInvalido: string;

  confereDigito: boolean;

  apelidosDoCabecalho: readonly string[];

  valida(value: string): boolean;

  normaliza(value: string): string;
}


export interface CountryCompany {

  rotuloNomeLegal: string;

  rotuloNumero: string;
}

export interface CitedLaw {

  nome: string;

  numero: string;

  artigo: string;

  revisada: boolean;

  revisadaPorIa?: true;

  rotuloNoDocumento?: string;
}


export interface CountryRoles {

  controlador: string;

  encarregado: string;
}


export interface SupervisoryAuthority {

  nome: string;

  site: string;
}

export interface BusinessDayCalendar {

  feriados: readonly string[];

  rotulo: string;
}

export interface CountryProfile {

  codigo: CountryCode;

  nome: string;
  documento: DataSubjectDocument;

  empresa: CountryCompany;

  telefoneExemplo: string;

  idioma: string;

  fusoDoSugerido: string;

  lei: CitedLaw | null;

  papel: CountryRoles;

  autoridadeDeSupervisao?: SupervisoryAuthority;
  calendario: BusinessDayCalendar;

  padroesDePii: readonly CountryPiiPattern[];
}


export const DEFAULT_COUNTRY: CountryCode = "BR";


export function isValidCpf(raw: string): boolean {
  const s = raw.replace(/\D/g, "");
  if (!/^\d{11}$/.test(s) || /^(\d)\1{10}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += parseInt(s[i]!, 10) * (10 - i);
  let d1 = (sum * 10) % 11;
  if (d1 === 10) d1 = 0;
  if (d1 !== parseInt(s[9]!, 10)) return false;
  sum = 0;
  for (let i = 0; i < 10; i++) sum += parseInt(s[i]!, 10) * (11 - i);
  let d2 = (sum * 10) % 11;
  if (d2 === 10) d2 = 0;
  return d2 === parseInt(s[10]!, 10);
}


export function isValidNif(raw: string): boolean {
  const s = raw.replace(/\D/g, "");
  if (!/^\d{9}$/.test(s) || /^(\d)\1{8}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += parseInt(s[i]!, 10) * (9 - i);
  const rest = sum % 11;
  const digit = rest < 2 ? 0 : 11 - rest;
  return digit === parseInt(s[8]!, 10);
}

const DOCUMENT_BR: DataSubjectDocument = {
  rotulo: "CPF",
  exemplo: "000.000.000-00",
  regra: "check digit (Receita Federal mod-11)",
  mensagemInvalido: "invalid CPF",
  confereDigito: true,
  apelidosDoCabecalho: ["cpf"],
  valida: isValidCpf,
  normaliza: (value) => value.replace(/\D/g, ""),
};

const PROFILE_BR: CountryProfile = {
  codigo: "BR",
  nome: "Brasil",
  documento: DOCUMENT_BR,

  empresa: {
    rotuloNomeLegal: "Legal name",
    rotuloNumero: "CNPJ",
  },
  telefoneExemplo: "+5511999998888",
  idioma: "pt-BR",
  fusoDoSugerido: "America/Sao_Paulo",
  lei: {
    nome: "LGPD",
    numero: "Lei nº 13.709/2018",
    artigo: "Art. 18, II",
    revisada: true,


    rotuloNoDocumento: "Direito exercido",
  },


  papel: {
    controlador: "Controlador",
    encarregado: "Encarregado (DPO)",
  },
  calendario: {
    feriados: HOLIDAYS_BR_ISO,
    rotulo: "feriados nacionais brasileiros",
  },
  padroesDePii: [
    {
      tipo: "cpf",
      marcador: "[CPF]",
      fonte: "\\b\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}\\b",
      naoCobre:
        "document from another country (the Angolan ID `003862011LA042` doesn't have this form) or CPF without the 11 digits",
    },
    {
      tipo: "cep",
      marcador: "[CEP]",
      fonte: "\\b\\d{5}-?\\d{3}\\b",
      naoCobre: "postal code with a letter (Canada, United Kingdom) and a standalone CEP with fewer than 8 digits",
    },
  ],
};

const DOCUMENT_PT: DataSubjectDocument = {
  rotulo: "NIF",
  exemplo: "123 456 789",
  regra: "check digit (Tax Authority mod-11)",
  mensagemInvalido: "invalid NIF",
  confereDigito: true,
  apelidosDoCabecalho: ["nif", "contribuinte"],
  valida: isValidNif,
  normaliza: (value) => value.replace(/\D/g, ""),
};

const PROFILE_PT: CountryProfile = {
  codigo: "PT",
  nome: "Portugal",
  documento: DOCUMENT_PT,


  empresa: {
    rotuloNomeLegal: "Corporate name",
    rotuloNumero: "NIPC",
  },
  telefoneExemplo: "+351912345678",
  idioma: "pt-PT",
  fusoDoSugerido: "Europe/Lisbon",
  lei: {
    nome: "RGPD",
    numero: "Regulation (EU) 2016/679",
    artigo: "art. 15.º",


    revisada: true,
    revisadaPorIa: true,
    rotuloNoDocumento: "Direito exercido",
  },


  papel: {
    controlador: "Controller",
    encarregado: "Data protection officer",
  },


  autoridadeDeSupervisao: {
    nome: "National Data Protection Commission (CNPD)",
    site: "https://www.cnpd.pt",
  },
  calendario: {
    feriados: HOLIDAYS_PT_ISO,
    rotulo: "feriados nacionais portugueses",
  },
  padroesDePii: [
    {


      tipo: "telefonePT",
      marcador: "[TELEFONE]",
      fonte: "\\+351[\\s.-]?\\d{3}[\\s.-]?\\d{3}[\\s.-]?\\d{3}",
      naoCobre:
        "9-digit mobile number without `+351` — it's indistinguishable from a NIF and both are PII; what separates them is the prefix",
    },
    {
      tipo: "iban",
      marcador: "[IBAN]",
      fonte: "\\bPT\\d{2}(?:\\s?\\d{4}){5}\\s?\\d\\b",
      naoCobre: "IBAN from another country and IBAN stuck to a letter without the `PT` prefix",
    },
    {
      tipo: "nif",
      marcador: "[NIF]",


      fonte: "\\b(?:PT\\s?)?\\d{3}[ .]?\\d{3}[ .]?\\d{3}(?![.\\s-]\\d{2}\\b)\\b",
      naoCobre:
        "NIF stuck to a letter without the `PT` prefix (e.g.: `nif123456789`) and NIF with fewer than 9 digits",
    },
    {
      tipo: "codigoPostal",
      marcador: "[CODIGO_POSTAL]",
      fonte: "\\b\\d{4}[-\\s]\\d{3}\\b",
      naoCobre:
        "postal code without a separator (7 digits) and foreign code (the Brazilian CEP uses a dot and 8 digits)",
    },
  ],
};


export const COUNTRY_PROFILES: Record<CountryCode, CountryProfile> = {
  BR: PROFILE_BR,
  PT: PROFILE_PT,
};


export function countryProfile(code: CountryCode | null | undefined): CountryProfile {
  const key = (code ?? "").trim().toUpperCase();
  if (key === "") return COUNTRY_PROFILES[DEFAULT_COUNTRY]!;
  return COUNTRY_PROFILES[key] ?? COUNTRY_PROFILES[DEFAULT_COUNTRY]!;
}


export function offeredCountries(): CountryProfile[] {
  return Object.values(COUNTRY_PROFILES)
    .filter((p) => p.lei?.revisada === true)
    .sort((a, b) => a.nome.localeCompare(b.nome));
}


export function lawCitation(profile: CountryProfile): string | null {
  const law = profile.lei;
  if (!law || !law.revisada) return null;
  return `${law.nome} ${law.artigo} (${law.numero})`;
}


export async function organizationProfile(
  supabase: SupabaseClient,
  orgId: string,
): Promise<CountryProfile> {
  const { data, error } = await supabase
    .from("organizations")
    .select("country")
    .eq("id", orgId)
    .maybeSingle();

  const declared = (data as { country?: string | null } | null)?.country ?? null;
  const profile = countryProfile(declared);

  const key = (declared ?? "").trim().toUpperCase();
  if (key !== "" && !COUNTRY_PROFILES[key]) {
    const reason = `country ${key} has no reviewed profile; ${profile.codigo} applies`;
    console.error("[perfil-do-pais] caiu no padrão", { orgId, motivo: reason });
    void import("@sentry/nextjs")
      .then((Sentry) => {
        Sentry.captureMessage(`[perfil-do-pais] ${reason}`, {
          level: "warning",
          tags: { subsystem: "legal" },
          extra: { organization_id: orgId },
        });
      })
      .catch(() => {
        /* sem Sentry configurado: o console.error acima é o que resta */
      });
  } else if (error) {
    console.error("[perfil-do-pais] caiu no padrão", { orgId, motivo: error.message });
  }

  return profile;
}
