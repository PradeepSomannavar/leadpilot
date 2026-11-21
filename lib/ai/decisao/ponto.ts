/** O SEAM DO PONTO — onde o System One encosta no resto do sistema. */
import { allowlistedFetch, buildAllowlist } from "@/lib/agent-engine/edge/egress";
import { byteaToBuffer, decryptKey } from "@/lib/crypto/aes_gcm";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

import { baseDaApiDoJev, decidir, TETO_PADRAO_MS, type Pergunta, type ResultadoDaDecisao } from "./cliente";
import { lerConfigDoJev, type IdDaTarefa } from "./config";
import { ORIGEM_PADRAO, provedorDaCredencial, type OrigemDoJev } from "./origem";
import { estadoEfetivoDaTarefa, TAREFAS_DO_JEV, type TarefaDoJev } from "./tarefas";

interface EntradaComum {
  organizationId: string;
  estado: string | Record<string, unknown> | ReadonlyArray<unknown>;
  tetoMs?: number;
}

/**
 * A chamada declara de quais TAREFAS são as perguntas dela — é sobre elas que a
 * guarda de `chaveDasTarefas` vale:
 */
export type EntradaDoPonto = EntradaComum &
  (
    | { ponto: string; perguntas: Record<string, Pergunta> }
    | { ponto?: undefined; perguntas: { [tarefa in IdDaTarefa]?: Pergunta } }
  );

export interface DependenciasDoPonto {
  /** Resolve a chave do fornecedor PARA AQUELA organização. `null` = não configurado. */
  buscarChave?: (organizationId: string) => Promise<string | null>;
  /**
   * Como `buscarChave`, mas com a ORIGEM junto (`./origem`). Quem TEM a tarefa em
   * mãos usa esta (`./campo-do-negocio`, `./urgencia`) e recebe base, modelo e …
   */
  buscarDestino?: (organizationId: string) => Promise<DestinoDaChave | null>;
  fetchImpl?: typeof fetch;
  /** Base da API. Default: `baseDaApiDoJev(origem)`. A allowlist deriva dela. */
  baseUrl?: string;
  /** Allowlist de egress. O default é o host da base. */
  hostsPermitidos?: readonly string[];
}

/** A chave do Jev e de onde ele responde com ela — as duas coisas andam juntas. */
export interface DestinoDaChave {
  chave: string;
  origem: OrigemDoJev;
}

/** A chave do Jev DAQUELA organização, e a ORIGEM que a acompanha: */
export async function destinoDasTarefas(
  organizationId: string,
  tarefas: readonly TarefaDoJev[],
): Promise<DestinoDaChave | null> {
  if (tarefas.length === 0) return null;
  try {
    // Admin client passa por cima da RLS: o filtro por organização é
    // PROGRAMÁTICO e obrigatório (CLAUDE.md, anti-pattern 10).
    const admin = createAdminClient();
    const { data: org, error: orgErr } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", organizationId)
      .maybeSingle();
    if (orgErr) throw orgErr;
    const config = lerConfigDoJev(org?.settings);
    if (tarefas.some((t) => estadoEfetivoDaTarefa(config, t) === "desligada")) return null;
    const origem = config.origem;

    const { data, error } = await admin
      .from("ai_provider_credentials")
      .select("api_key_encrypted, api_key_iv, api_key_tag")
      .eq("organization_id", organizationId)
      .eq("provider", provedorDaCredencial(origem))
      .eq("is_active", true)
      .not("validated_at", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    return {
      chave: decryptKey({
        ciphertext: byteaToBuffer(data.api_key_encrypted),
        iv: byteaToBuffer(data.api_key_iv),
        tag: byteaToBuffer(data.api_key_tag),
      }),
      origem,
    };
  } catch (erro) {
    logger.warn("chave do Jev não pôde ser lida; seguindo pelo caminho de sempre", {
      organizationId,
      erro: erro instanceof Error ? erro.name : typeof erro,
    });
    return null;
  }
}

/**
 * Só a CHAVE (`destinoDasTarefas` sem a origem). Para quem não precisa saber de
 * onde o Jev responde — e o caminho de sempre continua sendo o default.
 */
export async function chaveDasTarefas(
  organizationId: string,
  tarefas: readonly TarefaDoJev[],
): Promise<string | null> {
  return (await destinoDasTarefas(organizationId, tarefas))?.chave ?? null;
}

/** A chave para a tarefa daquele ponto — `chaveDasTarefas` com ela só. */
export function chaveDaOrganizacao(organizationId: string, ponto: string): Promise<string | null> {
  return chaveDasTarefas(organizationId, TAREFAS_DO_JEV.filter((t) => t.ponto === ponto));
}

/**
 * As tarefas das perguntas de uma chamada sem ponto — `null` quando alguma
 * pergunta não é de uma tarefa SEM ponto do Jev (a com ponto passa pelo ponto).
 */
function tarefasDasPerguntas(perguntas: Readonly<Record<string, unknown>>): TarefaDoJev[] | null {
  const tarefas: TarefaDoJev[] = [];
  for (const id of Object.keys(perguntas)) {
    const tarefa = TAREFAS_DO_JEV.find((t) => t.id === id && t.ponto === undefined);
    if (!tarefa) return null;
    tarefas.push(tarefa);
  }
  return tarefas;
}

/** A busca da chave que não voltou dentro do teto. */
const CHAVE_ATRASADA = Symbol("chave_atrasada");

/**
 * O teto (`tetoMs`, ou `TETO_PADRAO_MS` do cliente) é UM prazo para a busca da
 * chave e a chamada ao fornecedor juntas. Antes ele cobria só a chamada:
 */
export async function decidirNoPonto(
  entrada: EntradaDoPonto,
  deps: DependenciasDoPonto = {},
): Promise<ResultadoDaDecisao> {
  const perguntas: Record<string, Pergunta> = {};
  for (const [id, pergunta] of Object.entries(entrada.perguntas)) {
    if (pergunta !== undefined) perguntas[id] = pergunta;
  }
  const { ponto } = entrada;
  /**
   * A chave DESTA chamada, com a origem junto (base, modelo e provedor da
   * credencial saem dela).
   */
  const destinoDaChamada = (org: string): Promise<DestinoDaChave | null> => {
    // Com ponto, a tarefa dele E toda pergunta cuja chave é id de uma tarefa do
    // Jev:
    if (ponto !== undefined) {
      return destinoDasTarefas(
        org,
        TAREFAS_DO_JEV.filter((t) => t.ponto === ponto || Object.hasOwn(perguntas, t.id)),
      );
    }
    const tarefas = tarefasDasPerguntas(perguntas);
    return tarefas === null ? Promise.resolve(null) : destinoDasTarefas(org, tarefas);
  };
  // A chave injetada é do caminho de sempre a menos que quem a injetou diga a
  // origem; `buscarDestino` traz as duas coisas e vence.
  const buscarDestino: (org: string) => Promise<DestinoDaChave | null> =
    deps.buscarDestino ??
    (deps.buscarChave
      ? (org) =>
          deps.buscarChave!(org).then((c) =>
            c === null || c.trim() === "" ? null : { chave: c, origem: ORIGEM_PADRAO },
          )
      : destinoDaChamada);
  const teto = entrada.tetoMs ?? TETO_PADRAO_MS;
  const inicio = Date.now();
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<typeof CHAVE_ATRASADA>((resolver) => {
    relogio = setTimeout(() => resolver(CHAVE_ATRASADA), teto);
  });
  // `destinoDasTarefas` nunca rejeita; a injetada, no teste, pode — e rejeitada
  // ela é "sem chave", como uma leitura que falha.
  const destino = await Promise.race([buscarDestino(entrada.organizationId).catch(() => null), prazo]);
  clearTimeout(relogio);
  if (destino === CHAVE_ATRASADA) {
    return { ok: false, motivo: "provedor_indisponivel", exigeAcao: false, defeitoNosso: false, status: null };
  }
  if (destino === null || destino.chave.trim() === "") {
    return { ok: false, motivo: "sem_credencial", exigeAcao: false, defeitoNosso: false, status: null };
  }

  const base = deps.baseUrl ?? baseDaApiDoJev(destino.origem);
  const allowlist = buildAllowlist([...(deps.hostsPermitidos ?? [base])]);
  const fetchContido: typeof fetch = (input, init) =>
    allowlistedFetch(
      typeof input === "string" || input instanceof URL ? input : input.url,
      init,
      { allowlist, fetchImpl: deps.fetchImpl, log: logger },
    );

  return decidir(
    {
      chave: destino.chave,
      estado: entrada.estado,
      perguntas,
      origem: destino.origem,
      // O que sobrou do prazo — o turno espera, no máximo, o teto inteiro.
      tetoMs: Math.max(1, teto - (Date.now() - inicio)),
    },
    { fetchImpl: fetchContido, baseUrl: base },
  );
}
