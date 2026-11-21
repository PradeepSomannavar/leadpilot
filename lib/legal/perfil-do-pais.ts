/**
 * O PERFIL DO PAÍS DA ORGANIZAÇÃO — o documento do titular, a lei citada, o
 * calendário do prazo e os padrões de dado pessoal que o anonimizador redige.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { HOLIDAYS_BR_ISO } from "@/lib/lgpd/holidays-br";
import { HOLIDAYS_PT_ISO } from "@/lib/lgpd/holidays-pt";

/** ISO-3166 alpha-2, em maiúsculas. `null`/vazio na coluna significa Brasil. */
export type CodigoDePais = string;

/**
 * Um padrão de dado pessoal que ESTE país redige antes de a conversa ir para o
 * modelo de IA.
 */
export interface PadraoDePiiDoPais {
  /** Rótulo do tipo, o mesmo que aparece no marcador: `[CPF]`, `[BI]`. */
  tipo: string;
  /** Marcador que substitui o dado no texto anonimizado, com colchetes. */
  marcador: string;
  /** A regex, em texto, sem as flags. Cada consumidor cria a instância. */
  fonte: string;
  /**
   * O que este padrão **não** cobre. A issue #1033 exige a declaração: um
   * padrão largo demais redige número de pedido e cria ruído no RAG;
   */
  naoCobre: string;
}

export interface DocumentoDoTitular {
  /** O rótulo da tela: "CPF", "Documento". */
  rotulo: string;
  /** Exemplo mostrado no formulário e nas mensagens. */
  exemplo: string;
  /** O que a validação GARANTE. Vai para a mensagem de erro. */
  regra: string;
  /**
   * A mensagem de erro pronta, por país. É texto de produto, e não remendo de
   * `regra`:
   */
  mensagemInvalido: string;
  /** `true` quando o validador confere dígito verificador, e não só a forma. */
  confereDigito: boolean;
  /**
   * Cabeçalhos de planilha que apontam para este documento, JÁ normalizados
   * como `normalizaHeader` de `lib/contacts/csv.ts` os entrega (sem acento, em …
   */
  apelidosDoCabecalho: readonly string[];
  /** Valida o valor como o usuário digitou. */
  valida(valor: string): boolean;
  /** Como o valor é GRAVADO (a planilha não decide o formato do banco). */
  normaliza(valor: string): string;
}

/**
 * Os rótulos da tela da ORGANIZAÇÃO — o nome legal da empresa e o número que a
 * identifica (`legal_name` e `cnpj` no schema de Configurações).
 */
export interface EmpresaDoPais {
  /** O rótulo da tela do nome legal: "Razão social", "Denominação social". */
  rotuloNomeLegal: string;
  /** O rótulo da tela do número da empresa: "CNPJ", "NIPC". */
  rotuloNumero: string;
}

export interface LeiCitada {
  /** Sigla pela qual a lei é conhecida: "LGPD", "GDPR". */
  nome: string;
  /** Número e data, como se cita em documento: "Lei nº 13.709/2018". */
  numero: string;
  /** O dispositivo do direito de acesso: "Art. 18, II". */
  artigo: string;
  /**
   * Revisão jurídica local feita por quem pode revisar. Enquanto for `false`,
   * o documento não cita esta lei (ver cabeçalho).
   */
  revisada: boolean;
  /**
   * A revisão foi feita por IA, sem advogado local. A tela de Configurações
   * declara isso a quem responde pelo documento (ver o cabeçalho).
   */
  revisadaPorIa?: true;
  /** Como o documento de acesso rotula a citação. */
  rotuloNoDocumento?: string;
}

/**
 * Os papéis legais como o PAÍS os chama — o rótulo do rodapé do relatório e do
 * documento de acesso.
 */
export interface PapeisDoPais {
  /** O responsável pelos dados: "Controlador" (BR), "Responsável pelo tratamento" (PT). */
  controlador: string;
  /** O contato do titular: "Encarregado (DPO)" (BR), "Encarregado da proteção de dados" (PT). */
  encarregado: string;
}

/** A autoridade de supervisão do país — a alínea f) do art. 15.º, n.º 1. */
export interface AutoridadeDeSupervisao {
  /** Como a autoridade é conhecida, já com a sigla: "Comissão Nacional de Proteção de Dados (CNPD)". */
  nome: string;
  /** Onde o titular reclama. Site oficial, não buscado em runtime. */
  site: string;
}

export interface CalendarioDeDiasUteis {
  /** Datas `YYYY-MM-DD` dos feriados nacionais, no formato de `holidays-br.ts`. */
  feriados: readonly string[];
  /** Como o calendário se apresenta ao operador: "feriados nacionais brasileiros". */
  rotulo: string;
}

export interface PerfilDoPais {
  /** ISO-3166 alpha-2, maiúsculas. */
  codigo: CodigoDePais;
  /** Nome do país como o operador o lê. */
  nome: string;
  documento: DocumentoDoTitular;
  /** Os rótulos da tela da ORGANIZAÇÃO — nome legal e número da empresa. */
  empresa: EmpresaDoPais;
  /** Um telefone DESTE país em E.164, para o exemplo dos formulários. */
  telefoneExemplo: string;
  /** A LÍNGUA dos destinatários deste país, em BCP-47 (`pt-BR`, `pt-PT`). */
  idioma: string;
  /** O FUSO SUGERIDO ao escolher este país no seletor (issue #2347, item 4). */
  fusoDoSugerido: string;
  /** `null` quando o país ainda não tem lei revisada para citar. */
  lei: LeiCitada | null;
  /** Os papéis do documento, no vocabulário do país (issue #2344). */
  papel: PapeisDoPais;
  /** A autoridade a quem o titular reclama (art. 15.º, n.º 1, al. f)). */
  autoridadeDeSupervisao?: AutoridadeDeSupervisao;
  calendario: CalendarioDeDiasUteis;
  /** Padrões PRÓPRIOS do país; e-mail/telefone são universais e moram fora. */
  padroesDePii: readonly PadraoDePiiDoPais[];
}

/** Brasil é o país de quem já instalou: `null` na coluna vale este perfil. */
export const PAIS_PADRAO: CodigoDePais = "BR";

/**
 * O mod-11 da Receita Federal — a regra brasileira, e a única do repositório
 * que confere dígito verificador. Mora aqui porque é o PERFIL que valida;
 */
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

/**
 * O mod-11 do NIF português — o dígito de controlo da Autoridade Tributária,
 * algoritmo público (não é checksum inventado; respeita a régua do #928).
 */
export function isValidNif(raw: string): boolean {
  const s = raw.replace(/\D/g, "");
  if (!/^\d{9}$/.test(s) || /^(\d)\1{8}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += parseInt(s[i]!, 10) * (9 - i);
  const resto = sum % 11;
  const digito = resto < 2 ? 0 : 11 - resto;
  return digito === parseInt(s[8]!, 10);
}

const DOCUMENTO_BR: DocumentoDoTitular = {
  rotulo: "CPF",
  exemplo: "000.000.000-00",
  regra: "check digit (Receita Federal mod-11)",
  mensagemInvalido: "invalid CPF",
  confereDigito: true,
  apelidosDoCabecalho: ["cpf"],
  valida: isValidCpf,
  normaliza: (valor) => valor.replace(/\D/g, ""),
};

const PERFIL_BR: PerfilDoPais = {
  codigo: "BR",
  nome: "Brasil",
  documento: DOCUMENTO_BR,
  // O par que a tela da organização mostra no Brasil (issue #1946, item 4).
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
    // O art. 18 da LGPD é um DIREITO do titular (o art. 18, II, o de acesso),
    // e não uma base legal — esta fica nos arts. 7 e 11.
    rotuloNoDocumento: "Direito exercido",
  },
  // Os papéis como a LGPD os chama — e o padrão do produto: quem renderiza
  // sem perfil usa estes (issue #2344).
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

const DOCUMENTO_PT: DocumentoDoTitular = {
  rotulo: "NIF",
  exemplo: "123 456 789",
  regra: "check digit (Tax Authority mod-11)",
  mensagemInvalido: "invalid NIF",
  confereDigito: true,
  apelidosDoCabecalho: ["nif", "contribuinte"],
  valida: isValidNif,
  normaliza: (valor) => valor.replace(/\D/g, ""),
};

const PERFIL_PT: PerfilDoPais = {
  codigo: "PT",
  nome: "Portugal",
  documento: DOCUMENTO_PT,
  // Como Portugal chama o mesmo par (issue #1946, item 4): `Denominação social`
  // é a designação legal da firma, e `NIPC` o Número de Identificação de …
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
    // Revisada por IA em 2026-10-05, por delegação do dono (doc 88) — não é
    // parecer jurídico. Registro completo no cabeçalho deste arquivo.
    revisada: true,
    revisadaPorIa: true,
    rotuloNoDocumento: "Direito exercido",
  },
  // Os papéis como o RGPD em pt-PT os chama: "responsável pelo tratamento"
  // (art. 4.º, n.º 7) e "encarregado da proteção de dados" (art.
  papel: {
    controlador: "Controller",
    encarregado: "Data protection officer",
  },
  // Alínea f) do art. 15.º, n.º 1: a autoridade portuguesa. Conferida em
  // 2026-10-05 na fonte primária (site oficial da CNPD) junto com o resto da …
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
      // ANTES do NIF: `+351 912 345 678` tem três blocos que o padrão de NIF
      // também casaria (o miolo `912 345 678`), e o telefone é o dono do número.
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
      // O lookahead deixa o CPF separado (`123.456.789-09`) para o padrão
      // brasileiro:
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

/** O registro de países conhecidos. */
export const PERFIS_DO_PAIS: Record<CodigoDePais, PerfilDoPais> = {
  BR: PERFIL_BR,
  PT: PERFIL_PT,
};

/** O perfil de um código; vazio ou desconhecido degrada para o Brasil. */
export function perfilDoPais(codigo: CodigoDePais | null | undefined): PerfilDoPais {
  const chave = (codigo ?? "").trim().toUpperCase();
  if (chave === "") return PERFIS_DO_PAIS[PAIS_PADRAO]!;
  return PERFIS_DO_PAIS[chave] ?? PERFIS_DO_PAIS[PAIS_PADRAO]!;
}

/** O que o seletor de Configurações › Empresa oferece. */
export function paisesOferecidos(): PerfilDoPais[] {
  return Object.values(PERFIS_DO_PAIS)
    .filter((p) => p.lei?.revisada === true)
    .sort((a, b) => a.nome.localeCompare(b.nome));
}

/** A citação pronta para o documento, ou `null` quando não há lei revisada. */
export function citacaoDaLei(perfil: PerfilDoPais): string | null {
  const lei = perfil.lei;
  if (!lei || !lei.revisada) return null;
  return `${lei.nome} ${lei.artigo} (${lei.numero})`;
}

/** O perfil do país da ORGANIZAÇÃO. */
export async function perfilDaOrganizacao(
  supabase: SupabaseClient,
  orgId: string,
): Promise<PerfilDoPais> {
  const { data, error } = await supabase
    .from("organizations")
    .select("country")
    .eq("id", orgId)
    .maybeSingle();

  const declarado = (data as { country?: string | null } | null)?.country ?? null;
  const perfil = perfilDoPais(declarado);

  const chave = (declarado ?? "").trim().toUpperCase();
  if (chave !== "" && !PERFIS_DO_PAIS[chave]) {
    const motivo = `country ${chave} has no reviewed profile; ${perfil.codigo} applies`;
    console.error("[perfil-do-pais] caiu no padrão", { orgId, motivo });
    void import("@sentry/nextjs")
      .then((Sentry) => {
        Sentry.captureMessage(`[perfil-do-pais] ${motivo}`, {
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

  return perfil;
}
