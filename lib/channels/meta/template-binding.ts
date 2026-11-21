/** A trava por hash — a peça que impede o erro voltar DEPOIS de tudo pronto. */

/** Estados possíveis de um bind, do mais grave ao menos. A ORDEM importa (ver abaixo). */
export type BindingState = "missing" | "not_approved" | "stale" | "ok";

export interface TemplateBinding {
  name: string;
  language: string;
  /** Hash do contrato no momento em que o operador configurou os valores. */
  contractHash: string;
  /** Valores por slot, chaveados por `slotKey` (ver build-components.ts). */
  values: Record<string, string>;
}

/** A linha do espelho local correspondente — `null` = não existe mais. */
export interface CurrentTemplate {
  name: string;
  language: string;
  contractHash: string;
  status: string;
}

/**
 * Só `APPROVED` pode ser disparado. `PENDING` também não pode — mandar um template
 * ainda em análise é erro garantido, e tratá-lo como "quase ok" adia a descoberta.
 */
const SENDABLE = "APPROVED";

/** Veredito do bind contra o estado atual do espelho. */
export function bindingState(
  binding: TemplateBinding,
  current: CurrentTemplate | null,
): BindingState {
  // A chave é o PAR (name, language) — `pt_BR` e `pt` são templates distintos na
  // Meta, com corpos e aprovações independentes.
  if (
    !current ||
    current.name !== binding.name ||
    current.language !== binding.language
  ) {
    return "missing";
  }
  if (current.status !== SENDABLE) return "not_approved";
  if (current.contractHash !== binding.contractHash) return "stale";
  return "ok";
}

/** `true` quando o bind pode ser disparado sem intervenção humana. */
export function isSendable(state: BindingState): boolean {
  return state === "ok";
}

/**
 * A mesma regra, para quem NÃO tem um bind — o agente escolhe `name`+`language` no
 * turno, sem contrato pré-configurado, então `bindingState` não se aplica.
 */
export function isStatusSendable(status: string): boolean {
  return status === SENDABLE;
}

/**
 * Frase que o humano lê no inbox/tela. Não é decoração: um item que diz apenas
 * "config inválida" transfere ao operador o trabalho de descobrir o quê — e é …
 */
export function explainBindingState(
  state: BindingState,
  binding: TemplateBinding,
): string {
  const alvo = `${binding.name} (${binding.language})`;
  switch (state) {
    case "missing":
      return `The template ${alvo} no longer exists at Meta. Choose another or recreate it before the next broadcast.`;
    case "not_approved":
      return `The template ${alvo} isn't approved at Meta. Meanwhile, nothing will be sent with it.`;
    case "stale":
      return `The template ${alvo} changed at Meta since it was configured — the parameters need to be reviewed before the next broadcast.`;
    case "ok":
      return `The template ${alvo} is approved and its parameters are up to date.`;
  }
}
