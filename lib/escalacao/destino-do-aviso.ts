/** O DESTINO DO AVISO DE CASO E DE PROPOSTA — para QUEM vai a mensagem (#3803). */
import {
  resolverDestinoDoAtribuir,
  type CandidatoDoDestino,
  type ContatoDoDestino,
  type ConversaDoDestino,
  type Descarte as DescarteDaCadeia,
  type EloDoDestino,
  type NegocioDoDestino,
} from "@/lib/automation/destino-do-atribuir";

/** As duas formas de destino que a configuração aceita. */
export const MODOS_DO_DESTINO = ["fixo", "responsavel"] as const;
export type ModoDoDestinoDoAviso = (typeof MODOS_DO_DESTINO)[number];

/** A ordem da cadeia do aviso. É constante e não campo de configuração: */
export const CADEIA_DO_AVISO: readonly CandidatoDoDestino[] = [
  "responsavel_da_conversa",
  "responsavel_do_negocio",
  "dono_da_carteira",
];

/** Os elos possíveis, na voz do aviso (inclui o desfecho). */
export type EloDoAviso = CandidatoDoDestino | "numero_da_empresa";

/** Por que um elo foi tentado e não serviu. */
export type MotivoDoDescarteDoAviso = "ausente" | "id_invalido" | "sem_telefone" | "recusado";

export type DescarteDoAviso = { elo: EloDoAviso; motivo: MotivoDoDescarteDoAviso };

export type DestinoDoAviso = {
  /** O número que recebe. `null` só quando a configuração não tem número. */
  telefone: string | null;
  /** Qual elo decidiu. `sem_destino` = nem o número da empresa pôde ser lido. */
  origem: EloDoAviso | "sem_destino";
  /** Quem recebe, quando o destino é uma pessoa da equipe. */
  user_id: string | null;
  /** Os elos tentados antes, com o motivo de cada um. */
  descartes: DescarteDoAviso[];
};

/** A configuração, reduzida ao que a decisão precisa (a linha pode ser antiga). */
export type ConfigDoDestinoDoAviso = Record<string, unknown> | null | undefined;

/** O modo gravado, com `fixo` como resposta para tudo que não é `responsavel`. */
export function modoDoDestinoDoAviso(config: ConfigDoDestinoDoAviso): ModoDoDestinoDoAviso {
  if (!config || typeof config !== "object") return "fixo";
  return config.destino_modo === "responsavel" ? "responsavel" : "fixo";
}

/** Texto não vazio, ou `null` — o banco devolve nulo, `""` e ausente. */
function texto(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim() !== "" ? valor.trim() : null;
}

/** Os ids que a cadeia pode tentar, na ordem, a partir das três linhas. */
export function idsDaCadeiaDoAviso(entrada: {
  conversa?: ConversaDoDestino;
  negocio?: NegocioDoDestino;
  contato?: ContatoDoDestino;
}): string[] {
  const ids: string[] = [];
  const daConversa = entrada.conversa as { assigned_to_user_id?: unknown; assignee_kind?: unknown } | null | undefined;
  const doNegocio = entrada.negocio as { owner_user_id?: unknown; owner_kind?: unknown } | null | undefined;
  const doContato = entrada.contato as { carteira_user_id?: unknown } | null | undefined;
  if (daConversa?.assignee_kind !== "agent") {
    const id = texto(daConversa?.assigned_to_user_id);
    if (id) ids.push(id);
  }
  if (doNegocio?.owner_kind !== "agent") {
    const id = texto(doNegocio?.owner_user_id);
    if (id) ids.push(id);
  }
  const daCarteira = texto(doContato?.carteira_user_id);
  if (daCarteira) ids.push(daCarteira);
  return [...new Set(ids)];
}

/** Os elos cujo id veio da cadeia e não tem telefone utilizável no perfil. */
function semTelefone(ids: readonly string[], whatsapps: WhatsappsDosMembros): Set<string> {
  return new Set(ids.filter((id) => texto(whatsapps.get(id)) === null));
}

/** `user_id` → WhatsApp do perfil do membro (`user_organizations.whatsapp_e164`). */
export type WhatsappsDosMembros = ReadonlyMap<string, string | null | undefined>;

/** O `elo` do descarte da cadeia, na voz do aviso. `null` = elo que não é do aviso. */
function eloDoAviso(elo: EloDoDestino): EloDoAviso | null {
  return elo === "responsavel_da_conversa" || elo === "responsavel_do_negocio" || elo === "dono_da_carteira"
    ? elo
    : null;
}

/**
 * Reescreve `recusado` como `sem_telefone` quando a recusa foi NOSSA, por falta
 * de número no perfil.
 */
function descartesDoAviso(
  descartes: readonly DescarteDaCadeia[],
  vetadosPorTelefone: Set<string>,
  idsPorElo: Map<EloDoAviso, string>,
): DescarteDoAviso[] {
  const saida: DescarteDoAviso[] = [];
  for (const d of descartes) {
    const elo = eloDoAviso(d.elo);
    if (!elo) continue;
    const motivo: MotivoDoDescarteDoAviso =
      d.motivo === "recusado" && vetadosPorTelefone.has(idsPorElo.get(elo) ?? "")
        ? "sem_telefone"
        : d.motivo;
    saida.push({ elo, motivo });
  }
  return saida;
}

/** A RESOLUÇÃO — pura: nada de banco, de relógio, de sessão. */
export function resolverDestinoDoAviso(entrada: {
  config: ConfigDoDestinoDoAviso;
  conversa?: ConversaDoDestino;
  negocio?: NegocioDoDestino;
  contato?: ContatoDoDestino;
  whatsapps: WhatsappsDosMembros;
}): DestinoDoAviso {
  const daConfig = (entrada.config ?? null) as Record<string, unknown> | null;
  const numeroDaEmpresa = texto(daConfig?.telefone_destino);

  // O caminho de sempre. Não olha conversa, negócio nem carteira: quem escolheu
  // número fixo escolheu não depender de quem está com o card.
  if (modoDoDestinoDoAviso(daConfig) === "fixo") {
    return numeroDaEmpresa
      ? { telefone: numeroDaEmpresa, origem: "numero_da_empresa", user_id: null, descartes: [] }
      : { telefone: null, origem: "sem_destino", user_id: null, descartes: [] };
  }

  const ids = idsDaCadeiaDoAviso(entrada);
  const vetados = semTelefone(ids, entrada.whatsapps);
  const idsPorElo = new Map<EloDoAviso, string>();
  const daConversa = entrada.conversa as { assigned_to_user_id?: unknown; assignee_kind?: unknown } | null | undefined;
  const doNegocio = entrada.negocio as { owner_user_id?: unknown; owner_kind?: unknown } | null | undefined;
  const doContato = entrada.contato as { carteira_user_id?: unknown } | null | undefined;
  if (daConversa?.assignee_kind !== "agent" && texto(daConversa?.assigned_to_user_id)) {
    idsPorElo.set("responsavel_da_conversa", texto(daConversa?.assigned_to_user_id)!);
  }
  if (doNegocio?.owner_kind !== "agent" && texto(doNegocio?.owner_user_id)) {
    idsPorElo.set("responsavel_do_negocio", texto(doNegocio?.owner_user_id)!);
  }
  if (texto(doContato?.carteira_user_id)) {
    idsPorElo.set("dono_da_carteira", texto(doContato?.carteira_user_id)!);
  }

  // ⚠️ SEM `fallback` de propósito: o último elo do aviso é um TELEFONE, e o
  // fallback da função de atribuir é uma PESSOA (fixa ou rodízio).
  const cadeia = resolverDestinoDoAtribuir(
    entrada.negocio,
    entrada.contato,
    { modo: "destino", destinos: CADEIA_DO_AVISO },
    [...vetados],
    entrada.conversa,
  );

  const descartes = descartesDoAviso(cadeia.descartes, vetados, idsPorElo);

  if (cadeia.user_id) {
    return {
      telefone: texto(entrada.whatsapps.get(cadeia.user_id)) ?? null,
      origem: cadeia.motivo as EloDoAviso,
      user_id: cadeia.user_id,
      descartes,
    };
  }

  // Ninguém da cadeia serviu: o número da empresa, que é o desfecho de sempre.
  return numeroDaEmpresa
    ? { telefone: numeroDaEmpresa, origem: "numero_da_empresa", user_id: null, descartes }
    : { telefone: null, origem: "sem_destino", user_id: null, descartes };
}
