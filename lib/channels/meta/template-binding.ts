
export type BindingState = "missing" | "not_approved" | "stale" | "ok";

export interface TemplateBinding {
  name: string;
  language: string;
  contractHash: string;
  values: Record<string, string>;
}

export interface CurrentTemplate {
  name: string;
  language: string;
  contractHash: string;
  status: string;
}

const SENDABLE = "APPROVED";

export function bindingState(
  binding: TemplateBinding,
  current: CurrentTemplate | null,
): BindingState {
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

export function isSendable(state: BindingState): boolean {
  return state === "ok";
}

export function isStatusSendable(status: string): boolean {
  return status === SENDABLE;
}

export function explainBindingState(
  state: BindingState,
  binding: TemplateBinding,
): string {
  const target = `${binding.name} (${binding.language})`;
  switch (state) {
    case "missing":
      return `The template ${target} no longer exists at Meta. Choose another or recreate it before the next broadcast.`;
    case "not_approved":
      return `The template ${target} isn't approved at Meta. Meanwhile, nothing will be sent with it.`;
    case "stale":
      return `The template ${target} changed at Meta since it was configured — the parameters need to be reviewed before the next broadcast.`;
    case "ok":
      return `The template ${target} is approved and its parameters are up to date.`;
  }
}
