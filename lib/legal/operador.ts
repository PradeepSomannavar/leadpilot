/** Quem é o responsável legal por ESTA instalação. */
import { env } from "@/lib/env";
import { valorDaInstalacao } from "@/lib/instalacao/config";
import { marcaDaSaida } from "@/lib/branding/saida";
import { loadAuthUser, orgAtivaSemPortao } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  NOME_DO_PAIS,
  PROVEDORES_COM_CHAVE,
  type PaisDaSede,
  type PaisDoProvedor,
} from "@/lib/ai/pontos/provedores";
import { PROVEDORES_DE_SERVICO } from "@/lib/ai/pontos/provedores-de-servico";
import { lerAmbiente, type FonteDeAmbiente } from "@/lib/instalacao/ambiente";

export interface Operador {
  /** Nome do sistema nesta instalação (respeita marca própria). */
  sistema: string;
  /** Nome comercial da organização, quando dá para saber quem está lendo. */
  nome: string | null;
  /** Razão social. */
  razaoSocial: string | null;
  cnpj: string | null;
  /** Contato do encarregado de dados (LGPD). */
  dpoEmail: string | null;
  /** ISO-3166 alpha-2 da organização ativa, ou `null` (Brasil, o padrão). */
  pais: string | null;
  /** Política própria do operador, já checada — nunca o valor cru do banco. */
  politicaPropria: string | null;
  /**
   * `false` quando a página foi aberta sem sessão. O texto continua íntegro:
   * só troca a razão social por "o operador desta instalação".
   */
  resolvido: boolean;
}

/** A guarda de saída da URL de política do operador. */
export function urlDePoliticaSegura(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const texto = valor.trim();
  if (texto === "") return null;
  try {
    const url = new URL(texto);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return texto;
  } catch {
    // Não é URL absoluta. Um caminho relativo aqui apontaria para dentro do
    // próprio CRM, o que não é uma política de privacidade publicada.
    return null;
  }
}

/** O nome do sistema NESTA instalação — pelo resolvedor que LÊ O BANCO. */
const sistemaDaInstalacao = async (): Promise<string> => (await marcaDaSaida(null)).nome;

/**
 * Virou `async` porque o contato do encarregado passou a vir do banco (migration
 * 0341), com o arquivo de instalação como piso.
 */
const SEM_SESSAO = async (): Promise<Operador> => ({
  sistema: await sistemaDaInstalacao(),
  nome: null,
  razaoSocial: null,
  cnpj: null,
  dpoEmail: (await valorDaInstalacao("LGPD_DPO_EMAIL")).valor?.trim() || null,
  politicaPropria: null,
  resolvido: false,
  // Sem sessão não há organização para ler: vale o Brasil, o mesmo "vazio" da
  // coluna `organizations.country`.
  pais: null,
});

/**
 * Lê os dados do operador com o client de SESSÃO, nunca com o service role: a
 * policy `orgs_select` já restringe a leitura às organizações do usuário.
 */
export async function resolverOperador(): Promise<Operador> {
  const user = await loadAuthUser();
  if (!user) return await SEM_SESSAO();

  const activeOrg = await orgAtivaSemPortao(user);
  if (!activeOrg) return await SEM_SESSAO();

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organizations")
    .select("display_name, legal_name, cnpj, dpo_email, privacy_policy_url, country")
    .eq("id", activeOrg.orgId)
    .maybeSingle();

  // Falha de leitura não pode apagar o documento da tela: o texto do produto
  // vale para todo mundo, e o que se perde é só a personalização.
  if (error || !data) return { ...(await SEM_SESSAO()), sistema: await sistemaDaInstalacao() };

  const org = data as {
    display_name: string | null;
    legal_name: string | null;
    cnpj: string | null;
    dpo_email: string | null;
    privacy_policy_url: string | null;
    country: string | null;
  };

  return {
    sistema: await sistemaDaInstalacao(),
    nome: org.display_name?.trim() || null,
    razaoSocial: org.legal_name?.trim() || null,
    cnpj: org.cnpj?.trim() || null,
    // Mesmo fallback que o resto do produto já usa para o encarregado.
    dpoEmail:
      org.dpo_email?.trim() ||
      (await valorDaInstalacao("LGPD_DPO_EMAIL")).valor?.trim() ||
      null,
    politicaPropria: urlDePoliticaSegura(org.privacy_policy_url),
    resolvido: true,
    pais: org.country?.trim() || null,
  };
}

/** Como o documento se refere ao operador quando não dá para saber quem é. */
export function nomeDoOperador(op: Operador): string {
  return op.razaoSocial ?? op.nome ?? "the operator of this installation";
}

// A cláusula 9 do documento do operador dizia "as conversas vão para provedores
// fora do Brasil" — uma frase escrita à mão, uma vez, para todo mundo.

/** Quando as SEDES do catálogo foram conferidas pela última vez. */
export const CONSULTA_DOS_PAISES_EM = "2026-11-13";

/** Todo provedor com chave que recebe dado da conversa, e não só quem conversa. */
const CATALOGO_DA_CLAUSULA: readonly {
  id: string;
  rotulo: string;
  pais: PaisDoProvedor;
  sede: PaisDaSede | null;
  paisDeclarado: PaisDaSede | null;
  fonteDoPais: { url: string; consultadoEm: string } | null;
}[] = [...PROVEDORES_COM_CHAVE, ...PROVEDORES_DE_SERVICO];
const PROVEDOR_DA_CLAUSULA_POR_ID = new Map(CATALOGO_DA_CLAUSULA.map((p) => [p.id, p]));

/**
 * Onde o rótulo da tela não nomeia a EMPRESA que recebe o dado. O contrato
 * nomeia quem trata, como a Política de Privacidade faz ("a TypeSafe AI");
 */
const NOME_NO_CONTRATO: Readonly<Record<string, string>> = { typesafe: "TypeSafe AI" };

/** `"Anthropic (Claude)"` → `"Anthropic"`: o parêntese do rótulo é da tela. */
function nomeCurtoDoProvedor(id: string, rotulo: string): string {
  if (NOME_NO_CONTRATO[id]) return NOME_NO_CONTRATO[id];
  const corte = rotulo.indexOf(" (");
  return corte > 0 ? rotulo.slice(0, corte) : rotulo;
}

/**
 * A sede, com a preposição que o português pede: "sede nos Estados Unidos",
 * "sede na China".
 */
const SEDE_POR_EXTENSO: Record<PaisDaSede, string> = {
  US: "in the United States",
  CN: "na China",
  UE: "in the European Union",
};

/**
 * O que a linha da SEDE diz sobre a região de processamento — só o que o
 * catálogo registra no comentário de cada provedor (`lib/ai/pontos/provedores.ts`). …
 */
const REGIAO_NA_LINHA_DA_SEDE: Readonly<Record<string, string>> = {
  openai: "declares data residency per project, and the region depends on the operator's account",
  google: "doesn't declare the processing region",
  openrouter: "the processing region varies with each call, depending on the model",
};
const SEM_REGISTRO_DA_REGIAO = "there's no declaration of the processing region recorded in the system";

/** Como uma linha da lista nomeia o provedor e o destino do dado. */
function linhaDoProvedor(id: string): string | null {
  const provedor = PROVEDOR_DA_CLAUSULA_POR_ID.get(id);
  if (!provedor) return null;
  const nome = nomeCurtoDoProvedor(provedor.id, provedor.rotulo);

  // A ordem é a da força da afirmação: a declaração do provedor (com a data
  // dela), depois a sede registrada por nós, e só então o que não se sabe. …
  if (provedor.paisDeclarado !== null) {
    const pais = NOME_DO_PAIS[provedor.paisDeclarado];
    const fonte = provedor.fonteDoPais;
    return fonte
      ? `${nome} (${pais} — provider's declaration, consulted on ${dataDaConsulta(fonte.consultadoEm)})`
      : `${nome} (${pais} — provider's declaration)`;
  }
  if (provedor.sede !== null) {
    return (
      `${nome} (headquarters ${SEDE_POR_EXTENSO[provedor.sede]} — of whoever receives the content; ${REGIAO_NA_LINHA_DA_SEDE[provedor.id] ?? SEM_REGISTRO_DA_REGIAO}, see the provider's policy)`
    );
  }
  if (provedor.pais === "operador") {
    return `${nome} (on the operator's server)`;
  }
  return `${nome} (doesn't declare the country; see the provider's policy)`;
}

/** A cláusula 9, composta a partir dos provedores ATIVOS. */
export function clausulaDeTransferenciaInternacional(
  idsAtivos: readonly string[] | null,
): string {
  if (idsAtivos === null) {
    return (
      "It wasn't possible to confirm right now, from this installation's database, which AI providers are active; the current list is in AI Agent › Credentials. The CRM and the database are on the operator's server, in Brazil. As the controller, you must state in your policy the transfer mechanism you adopt (ANPD Resolution CD/ANPD No. 19/2024)."
    );
  }

  const ativos = new Set(idsAtivos);
  const daClausula = CATALOGO_DA_CLAUSULA.filter((p) => ativos.has(p.id));
  const linhas = daClausula
    .map((p) => linhaDoProvedor(p.id))
    .filter((linha): linha is string => linha !== null);

  if (linhas.length === 0) {
    return (
      // "provedor de inteligência artificial", e não "nada sai do servidor":
      "With the AI turned off, no conversation data is sent to an AI provider. The CRM and the database are on the operator's server, in Brazil. If the AI is turned on, this clause will list the providers used and their countries."
    );
  }

  // A data da conferência do CATÁLOGO só interessa quando alguma linha fala de
  // sede;
  const temSede = daClausula.some((p) => p.paisDeclarado === null && p.sede !== null);

  return (
    // "conteúdo", e não "texto": o serviço de voz recebe o áudio do cliente.
    `With the AI turned on, the content of conversations is processed by: ${linhas.join(", ")}. The date accompanies the line of the provider that declared the processing country; where the line says headquarters, the country is that of the company receiving the content and the processing region should be checked in the provider's policy. ${(temSede ? `The headquarters were checked in the catalog on ${dataDaConsulta(CONSULTA_DOS_PAISES_EM)}. ` : "")}The CRM and the database are on the operator's server, in Brazil. As the controller, you must state in your policy the transfer mechanism you adopt (ANPD Resolution CD/ANPD No. 19/2024).`
  );
}

/** `2026-11-13` → `13/11/2026`, o formato que o contrato em português usa. */
function dataDaConsulta(iso: string): string {
  const [ano, mes, dia] = iso.split("-");
  return `${dia}/${mes}/${ano}`;
}

/** Quais provedores de IA estão ATIVOS nesta instalação — a fonte da cláusula 9. */
export async function provedoresAtivosDaInstalacao(
  db: SupabaseClient,
  ambiente: FonteDeAmbiente = process.env,
): Promise<string[] | null> {
  const { data, error } = await db
    .from("ai_provider_credentials")
    .select("provider")
    .eq("is_active", true)
    .not("validated_at", "is", null);
  if (error) return null;

  const ativos = new Set<string>(
    ((data ?? []) as { provider: string }[]).map((linha) => linha.provider),
  );
  for (const [id, temChave] of Object.entries(lerAmbiente(ambiente).chavesDeProvedor)) {
    if (temChave) ativos.add(id);
  }

  // A ordem do catálogo, e só quem o catálogo conhece: uma linha órfã no banco
  // (provedor removido do produto) não pode virar parágrafo de contrato.
  return CATALOGO_DA_CLAUSULA.map((p) => p.id).filter((id) => ativos.has(id));
}
