/**
 * O DESTINO DINÂMICO da ação `assign_owner` (#3804) — QUEM recebe, quando a
 * pessoa não está escrita na regra.
 */

/** Os destinos que a regra pode pedir, na ordem em que são tentados. */
export type CandidatoDoDestino =
  | "responsavel_da_conversa"
  | "responsavel_do_negocio"
  | "dono_da_carteira";

/** Qual elo decidiu (ou por que ninguém recebeu). Vai para a Atividade. */
export type MotivoDoDestino =
  | CandidatoDoDestino
  | "fixo"
  | "fallback_fixo"
  | "rodizio"
  | "fallback_rodizio"
  | "sem_destino";

/** Por que um elo foi descartado. `recusado` = quem chama vetou o vínculo. */
export type MotivoDoDescarte = "ausente" | "id_invalido" | "recusado";

export type EloDoDestino = CandidatoDoDestino | "pessoa_fixa" | "fallback_fixo";

/** Um elo tentado e não usado — a trilha que a Atividade mostra. */
export type Descarte = { elo: EloDoDestino; motivo: MotivoDoDescarte };

export type DestinoResolvido = {
  /** `null` só quando quem escolhe é o banco (rodízio) ou quando ninguém recebe. */
  user_id: string | null;
  motivo: MotivoDoDestino;
  descartes: Descarte[];
};

/** A linha do negócio como `buildContext` a entrega (só o que importa aqui). */
export type NegocioDoDestino = { owner_user_id?: unknown; owner_kind?: unknown } | null | undefined;
/** A linha do contato como `buildContext` a entrega. */
export type ContatoDoDestino = { carteira_user_id?: unknown } | null | undefined;
/** A linha da conversa — o que o aviso do #3803 entrega a mais. */
export type ConversaDoDestino =
  | { assigned_to_user_id?: unknown; assignee_kind?: unknown }
  | null
  | undefined;
/** A configuração da ação, como veio do banco (pode ser de outra versão). */
export type ConfigDoDestino = Record<string, unknown> | null | undefined;

/** A forma de um id de usuário — o mesmo `gen_random_uuid()` que as tabelas usam. */
const ID_DE_USUARIO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CANDIDATOS: readonly string[] = [
  "responsavel_da_conversa",
  "responsavel_do_negocio",
  "dono_da_carteira",
];

/** Texto não vazio, ou `null` — o banco devolve nulo, "", ausente e número. */
function texto(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim() !== "" ? valor.trim() : null;
}

/** Um objeto de verdade (não array, não null) ou `null`. */
function registro(valor: unknown): Record<string, unknown> | null {
  return valor !== null && typeof valor === "object" && !Array.isArray(valor)
    ? (valor as Record<string, unknown>)
    : null;
}

/** O dono do card que disparou a regra. */
function responsavelDoNegocio(negocio: NegocioDoDestino): unknown {
  const linha = registro(negocio);
  if (!linha) return null;
  return texto(linha.owner_kind) === "agent" ? null : linha.owner_user_id;
}

/** O atendente que está com a conversa agora (#3803). */
function responsavelDaConversa(conversa: ConversaDoDestino): unknown {
  const linha = registro(conversa);
  if (!linha) return null;
  return texto(linha.assignee_kind) === "agent" ? null : linha.assigned_to_user_id;
}

/** O atendente dono da carteira do contato. */
function donoDaCarteira(contato: ContatoDoDestino): unknown {
  return registro(contato)?.carteira_user_id ?? null;
}

/** A resolução do destino — pura, sem banco, sem relógio (contrato no topo). */
export function resolverDestinoDoAtribuir(
  negocio: NegocioDoDestino,
  contato: ContatoDoDestino,
  config: ConfigDoDestino,
  recusados: readonly string[] = [],
  /**
   * A conversa que disparou o aviso (#3803). Opcional e no FIM da lista de
   * propósito:
   */
  conversa: ConversaDoDestino = null,
): DestinoResolvido {
  const descartes: Descarte[] = [];
  const recusado = new Set(recusados);
  const daConfig = registro(config);

  /**
   * Lê o id do elo e decide se ele serve. `null` = não serve, e o motivo do
   * descarte já ficou registrado; quem chama segue para o próximo elo.
   */
  const aceitar = (elo: EloDoDestino, valor: unknown): string | null => {
    // Vazio é AUSENTE (o card não tem dono); qualquer outra coisa que não seja
    // id é DADO TORTO (`id_invalido`) — a diferença importa para quem lê a …
    const vazio = valor === null || valor === undefined || (typeof valor === "string" && valor.trim() === "");
    if (vazio) {
      descartes.push({ elo, motivo: "ausente" });
      return null;
    }
    const id = texto(valor);
    if (id === null || !ID_DE_USUARIO.test(id)) {
      descartes.push({ elo, motivo: "id_invalido" });
      return null;
    }
    if (recusado.has(id)) {
      descartes.push({ elo, motivo: "recusado" });
      return null;
    }
    return id;
  };

  const modo = texto(daConfig?.modo) ?? "fixo";

  // A pessoa de sempre. Sem `modo` é o payload de quem instalou antes do #2041.
  if (modo === "fixo") {
    const id = aceitar("pessoa_fixa", daConfig?.user_id);
    return id
      ? { user_id: id, motivo: "fixo", descartes }
      : { user_id: null, motivo: "sem_destino", descartes };
  }

  // O rodízio de sempre: a pessoa é escolhida pela função do banco, na hora.
  if (modo === "rodizio") return { user_id: null, motivo: "rodizio", descartes };

  if (modo === "destino") {
    const pedidos = Array.isArray(daConfig?.destinos) ? daConfig!.destinos : [];
    for (const pedido of pedidos) {
      // Destino que esta versão não conhece é ignorado, não estoura: a cadeia é
      // dado gravado, e uma lista com lixo não pode derrubar a automação.
      if (typeof pedido !== "string" || !CANDIDATOS.includes(pedido)) continue;
      const elo = pedido as CandidatoDoDestino;
      const valor =
        elo === "responsavel_da_conversa"
          ? responsavelDaConversa(conversa)
          : elo === "responsavel_do_negocio"
            ? responsavelDoNegocio(negocio)
            : donoDaCarteira(contato);
      const id = aceitar(elo, valor);
      if (id) return { user_id: id, motivo: elo, descartes };
    }

    const fallback = registro(daConfig?.fallback);
    const modoDoFallback = texto(fallback?.modo);
    if (modoDoFallback === "rodizio") return { user_id: null, motivo: "fallback_rodizio", descartes };
    if (modoDoFallback === "fixo") {
      const id = aceitar("fallback_fixo", fallback?.user_id);
      if (id) return { user_id: id, motivo: "fallback_fixo", descartes };
    }
    return { user_id: null, motivo: "sem_destino", descartes };
  }

  // Configuração de outra versão (ou torta): não explode e não inventa destino.
  return { user_id: null, motivo: "sem_destino", descartes };
}
