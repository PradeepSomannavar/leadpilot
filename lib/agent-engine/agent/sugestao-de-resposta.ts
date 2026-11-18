/**
 * As duas regras que a tela de sugestão de resposta erra quando ficam soltas.
 *
 * Vivem aqui, fora da rota e fora do componente, porque as duas são decisões
 * puras — entra um valor, sai um valor — e porque as duas já falharam em
 * produção sem que nenhum teste pudesse alcançá-las de onde estavam.
 */

/** Os estados que uma sugestão pode ter, iguais aos de `ai_reply_drafts`. */
export type StatusDaSugestao =
  | "generating"
  | "pending"
  | "approved"
  | "sending"
  | "sent"
  | "dismissed"
  | "stale"
  | "failed";

/**
 * Uma sugestão nestes estados não tem mais nada a oferecer a quem atende.
 *
 * ## O defeito, medido em produção em 2026-09-12
 *
 * O painel pedia as cinco últimas sugestões da conversa (`order by created_at
 * desc limit 5`), mostrava a primeira e **não olhava o estado dela**. Rejeitar
 * não fecha nada: a sugestão rejeitada continua sendo a mais recente, então o
 * painel seguia exibindo o texto morto — com a caixa de edição desabilitada,
 * sem botão de aprovar, sem botão de fechar (não existe nenhum no componente).
 *
 * E o caso que travou de vez: quem rejeita costuma pedir outra em seguida. Se
 * essa geração falha, nada substitui a rejeitada, e a tela fica presa naquele
 * texto indefinidamente. Foi exatamente o que aconteceu.
 *
 * `sent` entra na lista porque o texto enviado já aparece na conversa, logo
 * acima — repeti-lo numa caixa desabilitada é dizer duas vezes a mesma coisa.
 *
 * `failed` NÃO entra, de propósito: ela ainda diz o que conferir, e essa frase
 * é a única pista que sobra para quem não sabe por que a sugestão não veio.
 */
const SEM_NADA_A_OFERECER: ReadonlySet<string> = new Set<StatusDaSugestao>([
  "dismissed",
  "stale",
  "sent",
]);

/**
 * Qual sugestão o painel mostra — ou nenhuma, e aí ele volta ao estado neutro
 * (o título genérico e o botão "Sugerir resposta").
 *
 * Olha **só a mais recente**, de propósito. A alternativa — procurar na lista a
 * primeira que ainda sirva — ressuscitaria uma sugestão antiga logo depois de a
 * atual ser rejeitada, e quem atende veria um texto que já tinha sumido voltar
 * sozinho à tela. Entre mostrar demais e mostrar de menos, aqui o erro barato é
 * mostrar de menos: o botão de gerar outra está sempre ali.
 */
export function sugestaoParaMostrar<T extends { status: string }>(
  sugestoes: readonly T[] | undefined,
): T | undefined {
  const maisRecente = sugestoes?.[0];
  if (!maisRecente) return undefined;
  return SEM_NADA_A_OFERECER.has(maisRecente.status) ? undefined : maisRecente;
}

/** O que a tela diz quando a geração falha, e com que código. */
export interface MotivoDaFalha {
  readonly codigo: string;
  /** Em português; quem chama passa pelo `t()` para o idioma de quem lê. */
  readonly texto: string;
  /**
   * `true` quando a causa é conhecida e acionável — quem lê sabe o que fazer.
   * `false` quando caímos no genérico, e aí só o registro no servidor ajuda.
   */
  readonly acionavel: boolean;
  /**
   * Só nos vetos de ENVIO: a causa numa frase curta, sem instrução e sem ponto
   * final. O painel a usa quando a sugestão pendente veio depois de uma versão
   * barrada (doc de decisão 234), e ali `texto` mentiria — ele manda "gerar de
   * novo" e diz "nada foi enviado" sobre uma sugestão que está sendo oferecida.
   * Ausente nos códigos que não barram versão nenhuma: as paradas da geração
   * (`no_candidate`, truncamento, teto) e `unknown_preview_tool`, que a prévia
   * grava sem recusar envio algum.
   */
  readonly causa?: string;
}

/**
 * Traduz a exceção de `generateReplyDraft` na frase que quem atende lê.
 *
 * ## O defeito que isto conserta
 *
 * A rota fazia `} catch {` — **sem nome**. A causa era descartada ali mesmo, e
 * três situações sem nada em comum viravam a mesma frase: "Não foi possível
 * gerar a sugestão. Confira a publicação e a configuração do agente."
 *
 * Pior: a tela mostra o identificador da requisição junto, o que faz a mensagem
 * parecer rastreável. Não era — nada tinha sido registrado, em lugar nenhum,
 * então o identificador não levava a nada. Um número que promete e não entrega
 * é pior que nenhum número: manda a pessoa procurar onde não há o que achar.
 *
 * Medido: o dono da instalação levou o erro para o suporte com o identificador
 * em mãos, e não havia como descobrir a causa nem lendo o código — só sabotando
 * cada caminho para ver qual produzia aquela frase.
 *
 * As duas causas nomeadas são as que `generateReplyDraft` lança de propósito;
 * o resto (falha do provedor de IA, tempo esgotado, rede, erro de SQL) cai no
 * genérico — e aí a frase deixa de fingir que sabe, e diz que o motivo ficou
 * registrado.
 */
export function motivoDaFalha(erro: unknown): MotivoDaFalha {
  const marca = erro instanceof Error ? erro.message : String(erro ?? "");
  if (marca === "reply_no_agent")
    return {
      codigo: "reply_no_agent",
      texto:
        "No published agent handles this channel. Publish a version of the agent in AI › Agents.",
      acionavel: true,
    };
  if (marca === "reply_context_unavailable")
    return {
      codigo: "reply_context_unavailable",
      texto:
        "Can't suggest a reply in this conversation: the contact opted out of messages, was anonymized, or the history couldn't be read.",
      acionavel: true,
    };
  return {
    codigo: "reply_unavailable",
    texto:
      "Couldn't generate the suggestion. The reason was logged on the server with the identifier below.",
    acionavel: false,
  };
}

/**
 * O que a tela diz quando um VETO da prévia barrou a sugestão (issue #2975).
 *
 * O rascunho assistido guarda só o CÓDIGO do primeiro impedimento
 * (`ai_reply_drafts.error_code`, gravado por `reply-drafts.ts` a partir de
 * `result.impediments[0].code`); a frase que o veto carregava morre no servidor.
 * Sem esta tradução, o painel de revisão mostrava a MESMA frase genérica para
 * todos os vetos — de "o contato está descadastrado" a "a janela de 24h
 * fechou" —, e quem atende não tinha como saber o caso nem o que fazer.
 *
 * Os códigos são contrato do motor (`guardrails/before-send.ts`, promessa,
 * afirmação de fato, mídia da prévia). A substância dos textos é a mesma de
 * `lib/inbox/retention-copy.ts`, que traduz os vetos do envio AUTÔNOMO; o
 * formato aqui é outro porque a superfície é outra: lá é um aviso de retenção
 * com título e os knobs do número; aqui é UM rascunho que falhou.
 *
 * `null` para código ausente ou desconhecido — quem chama mantém o texto
 * genérico, que continua verdadeiro.
 */
export function motivoDoVeto(codigo: string | null | undefined): MotivoDaFalha | null {
  switch (codigo) {
    case "contato_bloqueado":
      return {
        codigo,
        causa: "the contact asked not to receive messages (opt-out)",
        acionavel: false,
        texto:
          "The contact asked not to receive messages (opt-out): automatic sending is blocked. Nothing to send.",
      };
    case "atendimento_com_humano":
      // #3310: NÃO é opt-out. A conversa foi passada para a equipe (ou alguém a
      // pausou à mão) e o contato não pediu para sair — dizer "descadastrado"
      // aqui faz quem atende abandonar um cliente vivo. `acionavel: true`
      // porque há o que fazer, e o texto diz o quê.
      return {
        codigo,
        causa: "the conversation was with the team, with automatic replies paused",
        acionavel: true,
        texto:
          "A conversa está com a equipe: o atendimento automático está pausado. Use “Devolver ao automático” para a IA voltar a responder.",
      };
    case "lgpd_anonymized":
      return {
        codigo,
        causa: "the contact has been anonymized (LGPD)",
        acionavel: false,
        texto: "This contact has been anonymized (LGPD) — sending messages to them is forbidden.",
      };
    case "lgpd_missing_legal_basis":
      return {
        codigo,
        causa: "no legal basis (LGPD) was recorded for the first contact with this lead",
        acionavel: true,
        texto:
          "There is no registered legal basis (LGPD) for the first contact with this lead. The team must regularize the record before reaching out.",
      };
    case "promise_out_of_table":
      return {
        codigo,
        causa: "it promised a price or condition outside the approved table",
        acionavel: true,
        texto:
          "The reply promised a price or condition outside the approved table. Adjust the promises table or regenerate without the promise.",
      };
    case "promise_semantic":
      return {
        codigo,
        causa: "it contained a promise the system did not record",
        acionavel: true,
        texto:
          "The reply contained a promise the system did not record (e.g., a callback). Schedule the follow-up or regenerate without promising.",
      };
    case "case_promise_without_case":
    // #2916 — o mesmo efeito para quem opera; o código separado serve ao trace e ao fail-safe.
    case "followup_promise_without_followup":
      return {
        codigo,
        causa: "it promised to get back to the customer without scheduling the follow-up in the CRM",
        acionavel: true,
        texto:
          "The reply promised to get back to the customer but left no scheduled follow-up in the CRM. Schedule it or regenerate without the promise.",
      };
    case "internal_vocabulary_leak":
      return {
        codigo,
        causa: "it used an internal term that must not reach the customer",
        acionavel: true,
        texto:
          "The reply used an internal term that must not reach the customer. Regenerate — if it repeats, adjust the agent's text.",
      };
    case "clinical_claim":
      return {
        codigo,
        causa: "it made a clinical claim, and the clinical claims layer is on",
        acionavel: true,
        texto:
          "The reply made a clinical claim, and the clinical-claims layer is enabled for this organization. Regenerate without that passage.",
      };
    case "agenda_stall_sem_ferramenta":
      return {
        codigo,
        causa: "it depended on a time slot, and the agent has no scheduling tool enabled",
        acionavel: true,
        texto:
          "The reply would depend on a time slot, but the agent has no scheduling tool enabled. Enable it on the agent or regenerate without a time.",
      };
    case "registro_afirmado_sem_efeito":
      return {
        codigo,
        causa: "said the customer's interest was recorded, but nothing was saved in this turn",
        acionavel: true,
        texto:
          "A resposta dizia que o interesse do cliente foi registrado, mas a ferramenta de registro não gravou nada neste turno. Nada foi enviado — ligue a criação de negócio no agente ou gere de novo com o registro de fato.",
      };
    case "disclosure_required":
      return {
        codigo,
        causa: "it did not introduce itself as a virtual assistant in the first message to a new contact",
        acionavel: true,
        texto:
          "The first message to a new contact must introduce itself as a virtual assistant. Adjust the disclosure template and regenerate.",
      };
    case "messaging_window_closed":
      return {
        codigo,
        causa: "the 24-hour window with this contact was closed",
        acionavel: true,
        texto:
          "The 24-hour window with this contact has closed: the channel rejects free text. Reply with an approved template or wait for the contact to write again.",
      };
    case "factual_claim_contradicted":
      return {
        codigo,
        causa: "it stated a fact that the reference material CONTRADICTS",
        acionavel: true,
        texto:
          "The reply stated a fact that the reference material CONTRADICTS. Nothing was sent — check the knowledge base and regenerate.",
      };
    case "factual_claim_unsupported":
      return {
        codigo,
        causa: "it stated a fact not supported by the reference material",
        acionavel: true,
        texto:
          "The reply stated a fact with no support in the reference material. Nothing was sent — check the knowledge base and regenerate.",
      };
    case "produto_nao_encontrado":
      return {
        codigo,
        causa: "it was going to show a product that was not found in the catalog",
        acionavel: true,
        texto:
          "The reply was going to show a product that was not found in the catalog. Check the product and regenerate.",
      };
    case "unknown_preview_tool":
      return {
        codigo,
        acionavel: true,
        texto:
          "The suggestion tried to use an action the preview does not recognize. Regenerate; if it repeats, review the tools enabled on the agent.",
      };
    case "generation_failed":
      return {
        codigo,
        acionavel: true,
        texto:
          "Suggestion generation failed, or the conversation context could not be assembled. Try again; if it repeats, the reason was logged on the server.",
      };
    case "max_steps_exhausted":
      return {
        codigo,
        acionavel: true,
        texto:
          "The agent used up the configured step cap on lookups and finished without proposing a reply. Nothing was sent. Generate it again; if it repeats, raise \"Actions per conversation\" on the agent or reduce what it needs to look up before replying.",
      };
    case "output_truncated":
      return {
        codigo,
        acionavel: true,
        texto:
          "Generating the suggestion was cut off at the reply length limit and stopped before proposing anything. Nothing was sent to the customer. Generate it again; if it repeats, reduce what the agent needs to write at once or raise the provider's output token cap.",
      };
    case "no_candidate":
      // A prévia terminou sem nenhum send_message aceito e SEM causa de parada
      // (#3093): truncamento, teto de passos e texto solto (este, depois da
      // correção do turno mudo) ganharam código próprio. O que sobra é a
      // DECISÃO — a saudação automática do WhatsApp Business de quem foi
      // abordado (o caso do #3092), ou o agente que só propôs uma ação e não
      // escreveu. Decisão não é defeito: o texto não culpa a configuração e
      // oferece gerar de novo caso a pessoa esperasse uma resposta.
      return {
        codigo,
        acionavel: true,
        texto:
          "The agent decided not to reply: it finished without proposing a reply and without any obstacle along the way. If you expected one, generate it again; otherwise, there's nothing to send.",
      };
    default:
      return null;
  }
}

/**
 * Os códigos que `motivoDoVeto` conhece — exportado para o teste varrer TODOS
 * (um case novo sem par no teste deixa de ser silencioso) e para quem quiser
 * medir cobertura.
 */
export const CODIGOS_DE_VETO_CONHECIDOS: readonly string[] = [
  "contato_bloqueado",
  "atendimento_com_humano",
  "lgpd_anonymized",
  "lgpd_missing_legal_basis",
  "promise_out_of_table",
  "promise_semantic",
  "case_promise_without_case",
  "followup_promise_without_followup",
  "internal_vocabulary_leak",
  "clinical_claim",
  "agenda_stall_sem_ferramenta",
  "registro_afirmado_sem_efeito",
  "disclosure_required",
  "messaging_window_closed",
  "factual_claim_contradicted",
  "factual_claim_unsupported",
  "produto_nao_encontrado",
  "unknown_preview_tool",
  "generation_failed",
  // #3093 — a parada da geração deixou de se chamar `no_candidate`: estes dois
  // são o truncamento (`finish_reason = 'length'`) e o teto de `max_steps`.
  "output_truncated",
  "max_steps_exhausted",
  "no_candidate",
];

/**
 * O rascunho tem algo a OFERECER a quem atende?
 *
 * Decide o estado do `ai_reply_drafts` no fim da prévia (`reply-drafts.ts`), e
 * o defeito que isto conserta é o caso 2 da issue #3093: o rascunho ia para
 * `failed` sempre que o corpo ficava vazio — inclusive quando o agente tinha
 * proposto uma ação e só não escreveu (registrar a proposta, passar para a
 * equipe, etiquetar). O painel então dizia "Não foi possível concluir a
 * sugestão" para um desfecho que deu certo, e a proposta registrada aparecia
 * como falha da geração.
 *
 * `failed` continua sendo o desfecho certo quando NÃO há nada: nem resposta, nem
 * proposta. Aí a frase da tela é a única pista de que a geração não entregou.
 *
 * A regra é a MESMA que o SQL usa (`reply-drafts.ts` passa este booleano como o
 * parâmetro do `case`), para não haver duas versões dela em dois lugares.
 *
 * A proposta sozinha só conta quando o desfecho é a DECISÃO (`no_candidate`, ou
 * nenhum impedimento). Um veto (opt-out, LGPD, janela de 24h), o truncamento ou
 * o teto de passos seguidos de proposta continuam `failed`: o painel só mostra o
 * motivo (`motivoDoVeto`) em `failed`, e em `pending` quem atende veria a lista
 * de propostas sem saber por que não há resposta — o #2975 de volta.
 */
export function temOfertaAoAtendente(
  body: string,
  propostas: readonly unknown[] | null | undefined,
  codigoDoImpedimento: string | null | undefined,
): boolean {
  return (
    body.trim() !== "" ||
    ((propostas?.length ?? 0) > 0 &&
      (codigoDoImpedimento == null || codigoDoImpedimento === "no_candidate"))
  );
}
