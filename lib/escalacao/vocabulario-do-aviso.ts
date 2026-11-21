/** O VOCABULÁRIO DA ENTREGA DO AVISO DE CASO (migration 0292). */

/** Os quatro estados de uma entrega. `pendente` é o único não-terminal. */
export const STATUS_DA_ENTREGA_DE_AVISO = [
  "pendente",
  "enviado",
  "falhou",
  "cancelado",
] as const;
export type StatusDaEntregaDeAviso = (typeof STATUS_DA_ENTREGA_DE_AVISO)[number];

/** POR QUE a entrega não chegou — um conjunto fechado, cada valor com um dono. */
export const ERROS_DA_ENTREGA_DE_AVISO = [
  "canal_desconectado",
  "canal_arquivado",
  "canal_nao_aceita_aviso_livre",
  /** O operador PAUSOU a conexão escolhida para os avisos (`metadata.disabled`, migration 0545). */
  "canal_desativado",
  "transporte_ausente",
  "destino_invalido",
  /**
   * O número de destino voltou a ser de uma conexão ATIVA da própria
   * organização.
   */
  "destino_da_propria_organizacao",
  "teto_diario_do_numero",
  "sem_endereco_publico",
  "titular_anonimizado",
  "expirou",
  "falha_no_envio",
  "indeterminado",
] as const;
export type ErroDaEntregaDeAviso = (typeof ERROS_DA_ENTREGA_DE_AVISO)[number];

/** A frase de gente por código de erro — o que a Central mostra. */
export const FRASE_DO_ERRO_DO_AVISO = {
  canal_desconectado: "The WhatsApp connection chosen for alerts is down.",
  canal_arquivado: "The WhatsApp connection chosen for alerts was removed.",
  canal_nao_aceita_aviso_livre:
    "The chosen connection only sends approved messages, and the alert has no approved one-variable template chosen for it.",
  canal_desativado:
    "The connection chosen for alerts is paused. Resume it in the Connections Center for alerts to go out again.",
  transporte_ausente: "This installation's WhatsApp service isn't configured.",
  destino_invalido: "The alert number wasn't accepted by WhatsApp.",
  // Sem o número na frase: a configuração é de `admin`, mas a Central é lida
  // por qualquer membro, e o telefone do plantão não é assunto de todos.
  destino_da_propria_organizacao:
    "The number chosen for alerts became the number of an active connection on your account — the alert wasn't sent.",
  teto_diario_do_numero:
    "The number that sends alerts reached the daily limit of the warm-up period.",
  sem_endereco_publico:
    "This installation doesn't have a public address yet — the alert wouldn't have a link to open.",
  titular_anonimizado: "This conversation's client asked to be forgotten.",
  expirou: "The alert went more than 24 hours without being able to go out and was closed.",
  falha_no_envio: "WhatsApp rejected sending the alert.",
  indeterminado: "The alert didn't go out and the cause couldn't be identified.",
} as const satisfies Record<ErroDaEntregaDeAviso, string>;
