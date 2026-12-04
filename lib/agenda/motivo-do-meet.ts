
export function semSegredos(message: string | undefined | null): string | null {
  if (!message) return null;
  return message.replace(/https?:\/\/\S+/g, "[link]").slice(0, 300);
}

export interface MotivoDoMeet {
  readonly codigo: string;
  readonly status: number;
  readonly texto: string;
  readonly naoRepetir: boolean;
}

const BY_NAME: Readonly<Record<string, Omit<MotivoDoMeet, "naoRepetir">>> = {
  meet_conversation_stale: {
    codigo: "meet_conversation_stale",
    status: 409,
    texto:
      "The support handling this conversation changed. Choose the current conversation and authorize sending again.",
  },
  meet_ocupado: {
    codigo: "meet_ocupado",
    status: 409,
    texto:
      "This client is being helped right now. Wait a few seconds and try again.",
  },
  meet_stale: {
    codigo: "meet_stale",
    status: 409,
    texto: "This appointment changed while the screen was open. Refresh the page and try again.",
  },
  google_conflict_requires_choice: {
    codigo: "google_conflict_requires_choice",
    status: 409,
    texto: "Google and the CRM disagree about this appointment. Resolve the difference before sending the link.",
  },
  meet_conversation_unavailable: {
    codigo: "meet_conversation_unavailable",
    status: 403,
    texto:
      "This conversation can't receive the link: it belongs to another contact, it's a group, or you don't have access to it.",
  },
  meet_mfa_required: {
    codigo: "mfa_required",
    status: 403,
    texto: "Confirm two-step verification in this session to send the link.",
  },
  meet_forbidden: {
    codigo: "forbidden",
    status: 403,
    texto: "Only whoever is responsible for the appointment can send its link.",
  },
  meet_action_invalid: {
    codigo: "validation_failed",
    status: 422,
    texto: "Unknown action for the Meet link.",
  },
};

const UNKNOWN: MotivoDoMeet = {
  codigo: "internal_error",
  status: 500,
  texto: "Couldn't log the action. The reason was recorded on the server with the identifier below.",
  naoRepetir: false,
};

export function motivoDoMeet(error: unknown): MotivoDoMeet {
  const e = (error ?? {}) as { message?: unknown; code?: unknown; details?: unknown };
  const text = [e.message, e.details].filter((v) => typeof v === "string").join(" ");

  for (const name of Object.keys(BY_NAME)) {
    if (new RegExp(`(^|[^a-z_])${name}([^a-z_]|$)`).test(text))
      return { ...BY_NAME[name]!, naoRepetir: true };
  }

  const code = typeof e.code === "string" ? e.code : "";
  if (code === "PT409" || code === "40001" || code === "22023")
    return {
      codigo: "conflict",
      status: 409,
      texto: "The appointment or conversation changed. Refresh and try again.",
      naoRepetir: true,
    };
  if (code === "55P03")
    return {
      codigo: "meet_ocupado",
      status: 409,
      texto:
        "This conversation is busy right now. Wait a few seconds and try again.",
      naoRepetir: true,
    };
  if (code === "42501")
    return {
      codigo: "forbidden",
      status: 403,
      texto: "This action requires the person responsible for the appointment and an available conversation.",
      naoRepetir: true,
    };
  return UNKNOWN;
}
