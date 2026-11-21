/** O vocabulário da timeline — fonte ÚNICA, escrita e leitura. */
export type ActivityType =
  // Spec 17: o lead nasceu da primeira mensagem. Sem esta linha na timeline, o
  // card aparece no kanban sem que ninguém saiba de onde veio — e "apareceu …
  | "lead_created"
  | "stage_changed"
  /** Um humano desfez ou redirecionou o que a IA tinha movido (spec 17 passo 5). */
  | "agent_move_corrected"
  | "note"
  | "ai_turn"
  | "send_vetoed"
  | "handoff_triggered"
  | "handoff_resolved"
  | "next_action_approved"
  | "next_action_dismissed"
  | "lead_edited"
  | "lead_cooled"
  | "lead_reactivated"
  /**
   * O NEGÓCIO PERDIDO VOLTOU A ABERTO (#4076) — a mensagem do contato chegou
   * dentro da janela de `settings.reabrir_perdido_dias` e o MESMO card voltou
   * para a etapa de onde saiu, com descrição, campos e motivo intactos.
   *
   * Não é `lead_created`: nada nasceu, e um evento de criação por reabertura
   * inflaria a contagem de cards do funil — justamente o número que a issue
   * relata estar sujo. Também não é `lead_reactivated` (risco de silêncio,
   * "voltou a ter movimento"): aqui o negócio estava PERDIDO e mudou de
   * `status`, e quem lê a timeline precisa saber que foi a mensagem do cliente
   * — e não uma pessoa arrastando o card — que o trouxe de volta.
   */
  | "lead_reopened"
  | "reactivation_accepted"
  | "reactivation_dismissed"
  | "reactivation_expired"
  | "followup_scheduled"
  // DECISÃO 22 — a agenda na timeline do lead. `appointment_completed` e
  // `appointment_no_show` são o PAR que a DECISÃO 17 exige: sem os dois,
  // "aconteceu" e "faltou" não chegam à timeline, e o Radar não distingue lead
  // atendido de lead que sumiu. A lista-espelho vive em `lib/agenda/tipos.ts`
  // (`ATIVIDADES_DA_AGENDA`), e o compilador amarra as duas lá.
  | "appointment_scheduled"
  | "appointment_rescheduled"
  | "appointment_cancelled"
  | "appointment_completed"
  | "appointment_no_show"
  | "followup_cancelled"
  /**
   * As quatro formas de INTERVIR num follow-up em andamento, sem matá-lo.
   * Antes delas, a única saída era cancelar — e quem lesse a timeline via o
   * fluxo sumir sem saber se alguém desistiu ou se ele terminou.
   */
  | "followup_paused"
  | "followup_resumed"
  | "followup_snoozed"
  | "followup_step_skipped"
  | "demand_closed"
  | "promise_unowned"
  /**
   * O respondente disse NÃO no formulário de captação (ex.: Respondi). A
   * recusa é sinal, não ausência de sinal — sem linha na timeline, "por que
   * ninguém mandou WhatsApp pra este lead" fica sem resposta visível, e é
   * justamente esse silêncio que a automação de 1º toque precisa respeitar.
   */
  | "consent_declined"
  /**
   * Classificação inicial (ver `lib/leads/classificacao-inicial.ts`) bateu um
   * dos 3 motivos exatos de desqualificação. Igual a `consent_declined`: o
   * "não" é sinal — sem esta linha, um lead que some do funil comercial de
   * primeiro toque parece esquecido, não desqualificado por regra.
   */
  | "lead_disqualified"
  /**
   * Classificação inicial pediu olho humano antes de classificar. São TRÊS
   * motivos possíveis — conflito de identidade (o nome do envio diverge do já
   * gravado no contato casado por telefone/e-mail), sinal de spam, ou
   * contradição entre o que a empresa diz investir hoje e o que diz ser
   * viável. Qual deles foi vai no `reason` da atividade; o rótulo não nomeia
   * um só, porque nomear um dos três seria descrever errado os outros dois.
   * Sem linha, ninguém sabe que o lead está parado esperando alguém decidir.
   */
  | "lead_needs_review"
  /**
   * A TROCA DE COMANDO ENTRE PESSOAS. A ida e a volta IA↔humano já estavam aqui
   * (`handoff_triggered`/`handoff_resolved`); assumir, transferir e liberar não
   * geravam linha nenhuma — grep nas três rotas devolvia zero. O efeito era uma
   * timeline em que o cliente saía do automático, alguém resolvia, e a conversa
   * reaparecia com outro dono sem nada explicando a passagem.
   *
   * Não vieram como tabela nova de propósito: a auditoria de atribuição
   * (`conversation_assignment_events`) existe, é append-only e serve ao
   * roteamento — mas uma SEGUNDA linha do tempo ao lado desta, no mesmo painel,
   * seria dois lugares contando a mesma história.
   */
  | "conversation_claimed"
  | "conversation_transferred"
  | "conversation_released"
  | "conversation_ai_paused"
  /**
   * Chamada de voz WhatsApp (WaCalls, spec 18) encerrada — gravada na timeline
   * junto com mensagens/notas. Emitida pela ponte de eventos do worker
   * (`lib/wacalls/events-bridge.ts`) ao receber `call-ended`, via
   * `emitAgentActivityForContact` (mesmo roteador contato→lead que o resto do
   * sistema usa, `sourceModule: 'voice_calls'`).
   */
  | "voice_call"
  /**
   * Chamada de voz que TOCOU e ninguém atendeu.
   *
   * Tipo próprio, e não um campo dentro de `voice_call`, porque quem decide o
   * que fazer com esta linha é um TRIGGER que só enxerga `new.type`:
   * `fn_update_last_activity_at` (migration 0079) carimba `last_activity_at`
   * pela lista positiva de tipos. Uma ligação atendida quebra o silêncio do
   * negócio; um telefone que tocou sem resposta é constatação de silêncio, e
   * carimbar ali esfriaria o Radar de Risco por um contato com quem ninguém
   * falou. Os dois desfechos precisam ser distinguíveis lá dentro.
   */
  | "voice_call_missed"
  /**
   * Ligação FEITA pelo CRM que ninguém atendeu. Não é "perdida": quem discou
   * sabe que ninguém pegou, e o rótulo da linha do tempo sai do TIPO — gravar
   * `voice_call_missed` aqui escrevia "Chamada de voz perdida" no negócio de
   * quem acabou de ligar. Fora da lista positiva de `fn_update_last_activity_at`
   * pelo mesmo motivo de `voice_call_missed`: ninguém falou com ninguém.
   */
  | "voice_call_unanswered"
  /**
   * O AVISO DE PAGAMENTO do cliente final (#3509). O provedor confirmou o
   * pagamento do link que foi colado nesta conversa.
   *
   * Tipo próprio, e não `note`: quem lê a timeline precisa distinguir "alguém
   * escreveu que pagou" de "o provedor confirmou que pagou" — a diferença é
   * exatamente a que faz o negócio andar sozinho. Nasce UMA vez por pagamento
   * (o compare-and-set de `lib/pagamentos/confirmar.ts` é quem garante).
   */
  | "payment_confirmed"
  /**
   * A TAREFA COMBINADA, na linha do tempo do negócio (migration 0210).
   *
   * "Ligar de volta na terça" só existe por causa de um negócio. Sem estas duas
   * linhas, quem abre o card vê a conversa parar e não sabe que há um retorno
   * marcado — e "por que ninguém falou com este cliente?" fica sem resposta
   * visível, que é o modo de morte que `consent_declined` já documenta aqui.
   *
   * São DUAS e não uma pelo mesmo motivo de `appointment_completed`/
   * `appointment_no_show`: "foi combinado" e "foi feito" são fatos diferentes, e
   * só o par permite distinguir o que ainda está pendurado do que já fechou.
   */
  | "task_created"
  | "task_completed"
  /**
   * O PLANO de tarefas (#1752) aplicado ao negócio — a sequência reutilizável
   * (`organizations.settings.task_plans`) que virou N tarefas de uma vez.
   *
   * A linha é DUAS coisas: o "foi aplicado" que quem abre o card lê, e a MARCA
   * de idempotência que `lib/tarefas/plano.ts` consulta antes de criar — sem
   * coluna `plan_id` em `crm_tasks` (migration), esta é a única identidade
   * exata de "este plano já rodou aqui" que o banco guarda.
   */
  | "task_plan_applied"
  /**
   * DOIS CADASTROS DA MESMA PESSOA VIRARAM UM. Emitido por
   * `fn_mesclar_contatos` (migration 0215) em cada negócio que o contato
   * vencedor passou a ter — inclusive nos que ELE não tinha e herdou do
   * perdedor, que é justamente onde a linha explica por que o negócio mudou de
   * dono sem ninguém o ter movido.
   *
   * ⚠️ O emissor é SQL, e é a única linha deste vocabulário que o compilador
   * não amarra ao escritor: a função grava o literal `'contacts_merged'`. Se
   * alguém renomear a constante daqui, renomeie no corpo da função também — a
   * coluna `crm_lead_activities.type` é de vocabulário ABERTO (sem CHECK, por
   * doutrina de migrations), então o banco aceitaria a divergência calado e a
   * timeline cairia no fallback.
   */
  | "contacts_merged"
  /**
   * O negócio nasceu da TROCA DE FUNIL (`POST /api/v1/leads/[id]/clone`).
   *
   * ⚠️ Não é `lead_created`: aquele diz "Entrou no funil" pela primeira
   * mensagem de um canal, e este negócio não entrou por canal nenhum — ele veio de outro funil, e é isso que
   * quem abre o card no destino precisa ler. O outro lado da troca é a
   * `demand_closed` da origem, com a razão "Levado para o funil X".
   */
  | "moved_from_pipeline"
  | "proposal_drafted"
  | "proposal_sent"
  | "proposal_accepted"
  | "proposal_declined"
  | "proposal_expired"
  | "proposal_value_changed"
  /**
   * N2 — o envio tentou agendar o follow-up automático e NÃO conseguiu por um
   * motivo que não é "já existe retorno" (esse tem atividade própria, a do
   * retorno que já serve). Sem esta linha, "a proposta foi enviada e nenhum
   * retorno veio" seria indistinguível de "o retorno está a caminho" — e é
   * justamente no silêncio que a demanda morre. O PORQUÊ vai no `reason`.
   */
  | "proposal_followup_skipped"
  /**
   * O CONTATO VIROU PESSOAL / DEIXOU DE SER PESSOAL (spec 21).
   *
   * Tipos próprios, e não `note`, porque quem decide o que some da vista é um
   * FILTRO que só enxerga `new.type`: sem tipo próprio, marcar não teria como
   * pendurar a prova na timeline do negócio — e sem negócio aberto não há linha
   * possível (`lead_id` é NOT NULL), só auditoria (D6).
   */
  | "contact_marked_personal"
  | "contact_unmarked_personal"
  /**
   * O TELEFONE ENTROU SOZINHO NA FICHA (#2593).
   *
   * A exceção da spec 17 §4b — o dado ouvido é proposto, não gravado — só vale
   * para o telefone de um cadastro SEM número, e só com a opção da organização
   * ligada (`organizations.settings.crm.telefone_de_ficha_vazia`). Sem esta
   * linha, o número apareceria no cadastro e o ÚNICO registro seria a auditoria
   * (`contact.field_auto_applied`), que não tem tela: quem opera lê a timeline,
   * e "isso entrou sozinho" é exatamente o que ele precisa saber para não
   * achar que alguém digitou.
   *
   * Emitida por `registrarTelefoneAplicadoNaTimeline` — junto e não dentro do
   * UPDATE do telefone, porque a linha é rastro: falhar nela não pode desfazer
   * a escrita que ela descreve.
   */
  | "contact_field_auto_applied"
  /**
   * O DOCUMENTO ENTROU NO CARD (#3316) — o anexo (PDF, imagem) registrado em
   * `crm_lead_attachments` pela rota de anexos do negócio.
   *
   * Sem esta linha, o documento apareceria no card e sumiria da linha do tempo:
   * quem abre o negócio dias depois não vê QUANDO o voucher chegou, nem que era
   * aquele arquivo que sustentava a proposta de campo lida por IA. É a memória
   * do porquê daquela fila de revisão.
   *
   * O payload NÃO leva o conteúdo nem o texto do documento: chave do campo,
   * nome do arquivo, tipo. A leitura da IA não entra no vocabulário porque a
   * própria fila é a memória dela, com trecho e decisão por proposta.
   */
  | "document_attached"
  | "cold_call_result";

export const ACTIVITY_LABELS: Record<ActivityType, string> = {
  cold_call_result: "Cold call",
  lead_created: "Entered the pipeline",
  stage_changed: "Changed stage",
  agent_move_corrected: "Correction of what the assistant had done",
  note: "Note",
  ai_turn: "AI support",
  send_vetoed: "Send blocked",
  handoff_triggered: "Passed to a human",
  // A IDA existia e a VOLTA não: a linha do tempo mostrava o cliente saindo para
  // uma pessoa e nunca voltando, como se o atendimento tivesse parado ali.
  handoff_resolved: "Returned to automatic support",
  // A RECUSA é sinal, não ausência de sinal: "o humano viu e disse não" é o que
  // impede o agente de repropor o mesmo.
  next_action_approved: "Next action approved",
  next_action_dismissed: "Next action discarded",
  // Editar campo era INVISÍVEL na timeline: a IA deixava rastro e o humano não.
  lead_edited: "Deal data changed",
  // O NEGÓCIO ESFRIANDO É ACONTECIMENTO, não telemetria: é o sistema dizendo
  // "ninguém falou com esta pessoa dentro do prazo deste estágio".
  lead_cooled: "Deal went cold",
  lead_reactivated: "Deal moved forward again",
  // #4076: "perdido", e não "encerrado" — o gatilho também reabre ganho, mas
  // ESTA linha só existe para o caminho da mensagem, que trata perda.
  lead_reopened: "Lost deal reopened",
  // As três decisões sobre a proposta de reativação. VENCER é uma delas:
  reactivation_accepted: "Re-engagement approved",
  reactivation_dismissed: "Re-engagement discarded",
  reactivation_expired: "Re-engagement suggestion expired without a decision",
  // O RETORNO É O ANTI-MORTE (invariante 4): marcar e desmarcar são os dois
  // acontecimentos que decidem se a demanda continua viva.
  followup_scheduled: "Follow-up scheduled",
  // ⚠️ "Agendamento", não "Consulta". O produto é MULTI-NICHO por design:
  // imobiliária faz visita, agência faz call, obra faz vistoria.
  appointment_scheduled: "Appointment booked",
  appointment_rescheduled: "Appointment rescheduled",
  appointment_cancelled: "Appointment canceled",
  appointment_completed: "Appointment completed",
  appointment_no_show: "Didn't show up",
  followup_cancelled: "Follow-up canceled",
  // PAUSAR NÃO É CANCELAR, e a diferença importa para quem pega o atendimento
  // depois:
  followup_paused: "Follow-up paused",
  followup_resumed: "Follow-up resumed",
  followup_snoozed: "Follow-up postponed",
  followup_step_skipped: "Follow-up step skipped",
  // PROMESSA SEM RESPONSÁVEL. Entra na timeline pelo mesmo critério do
  // `diffCheckpoint`: só o que muda o que alguém faria a seguir.
  promise_unowned: "Promise with no owner",
  // ENCERRAR É O OUTRO LADO do invariante 4: uma demanda aberta precisa de
  // próximo passo OU de desfecho registrado.
  demand_closed: "Case closed",
  consent_declined: "Contact consent declined in the form",
  lead_disqualified: "Disqualified in initial screening",
  lead_needs_review: "Awaiting human review",
  // Rótulos com OBJETO, nunca verbo nu: "Liberou" sozinho não diz o quê, e numa
  // clínica "liberar" é o que se faz com um exame.
  conversation_claimed: "Took over the conversation",
  conversation_transferred: "Transferred the conversation",
  conversation_released: "Released the conversation",
  // "automático" e não "IA": a palavra do estado já é contrato em quatro
  // arquivos e o controle NEGATIVO de `handoff-por-orcamento.test.ts` usa …
  conversation_ai_paused: "Paused automation",
  voice_call: "Voice call",
  voice_call_missed: "Missed voice call",
  voice_call_unanswered: "Unanswered voice call",
  payment_confirmed: "Payment confirmed by the provider's notice",
  task_created: "Tarefa combinada",
  task_completed: "Task completed",
  task_plan_applied: "Task plan applied",
  // Rótulo com OBJETO e sem jargão de banco: "Mesclado" sozinho é palavra de
  // engenheiro.
  contacts_merged: "Duplicate contacts merged",
  moved_from_pipeline: "Came from another pipeline",
  proposal_drafted: "Proposal draft created",
  proposal_sent: "Sent proposal",
  proposal_accepted: "Proposal accepted",
  proposal_declined: "Proposal declined",
  proposal_expired: "Proposal expired without a decision",
  proposal_value_changed: "Deal value updated by the proposal",
  proposal_followup_skipped: "Automatic follow-up not scheduled",
  // Rótulos com o veredito, nunca o mecanismo: quem lê a timeline quer saber
  // que o contato saiu da operação (ou voltou), não o nome da coluna.
  contact_marked_personal: "Marked as personal",
  contact_unmarked_personal: "Unmarked as personal",
  // Rótulo que diz DUAS coisas de uma vez: que entrou sozinho (e não por
  // digitação de alguém) e de onde veio.
  contact_field_auto_applied: "Phone number given by the client applied automatically",
  // Rótulo com objeto, como o resto ("Documento anexado", não "Anexou"): o que
  // quem lê a timeline do negócio precisa saber é que um documento entrou;
  document_attached: "Document attached to the deal",
};

/** Quando o tipo é legado/desconhecido, a linha ainda é honesta — sem jargão. */
export const ACTIVITY_LABEL_FALLBACK = "Activity logged";

/**
 * Rótulo para exibir. Aceita `string` porque o banco tem histórico anterior a
 * este vocabulário — o que não se pode é ESCREVER fora dele.
 */
export function activityLabel(type: string): string {
  return ACTIVITY_LABELS[type as ActivityType] ?? ACTIVITY_LABEL_FALLBACK;
}

/** Como o marcador do ator é desenhado (BRIEFING §5: forma, nunca cor). */
export type ActivityActorShape = "filled" | "ring" | "dashed";

/**
 * TRÊS desenhos, os mesmos do card: preenchido = gente, anel = agente,
 * tracejado = nem um nem outro.
 */
export function actorShape(actorKind: string | null): ActivityActorShape {
  if (actorKind === "user" || actorKind === "contact") return "filled";
  if (actorKind === "ai") return "ring";
  return "dashed";
}

/** QUEM agiu, com nome quando se sabe o nome. */
export function actorName(
  actorKind: string | null,
  nomes: { agente?: string | null; usuario?: string | null } = {},
  t: (texto: string) => string = (texto) => texto,
): string {
  if (actorKind === "ai" && nomes.agente) return nomes.agente;
  if ((actorKind === "user" || actorKind === "contact") && nomes.usuario) return nomes.usuario;
  return t(actorLabel(actorKind));
}

/** Quem agiu, em uma palavra — vai ao lado do rótulo na linha. */
export function actorLabel(actorKind: string | null): string {
  switch (actorKind) {
    case "user":
      return "You/team";
    case "ai":
      return "Agent";
    case "contact":
      return "Client";
    case "rule":
      return "Automation";
    case "system":
      return "System";
    default:
      return "Author not recorded";
  }
}

/** Como os campos do lead se chamam para quem lê — nunca o nome da coluna. */
const NOME_DO_CAMPO: Record<string, string> = {
  title: "the title",
  description: "the description",
  value_cents: "o valor",
  recurring_value_cents: "o valor recorrente",
  recurring_period: "a periodicidade",
  recurring_months: "the duration",
  currency: "a moeda",
  owner_user_id: "the person responsible",
  owner_agent_id: "the responsible agent",
  expected_close_date: "the expected close date",
  tags: "as tags",
  custom_fields: "the custom fields",
  lost_reason: "the loss reason",
  contact_id: "o contato",
};

/** "o título e o valor" — a lista de campos alterados, legível. */
export function listaLegivel(campos: string[]): string {
  const nomes = campos.map((c) => NOME_DO_CAMPO[c] ?? c);
  if (nomes.length === 0) return "nada";
  if (nomes.length === 1) return nomes[0]!;
  return `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]!}`;
}
