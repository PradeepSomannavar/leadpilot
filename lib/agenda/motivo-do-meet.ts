/** O que a tela diz quando o envio do link do Meet é recusado. */

/** A mensagem do erro, sem o que nao pode sair daqui. */
export function semSegredos(mensagem: string | undefined | null): string | null {
  if (!mensagem) return null;
  return mensagem.replace(/https?:\/\/\S+/g, "[link]").slice(0, 300);
}

/** Como a recusa deve chegar a quem clicou. */
export interface MotivoDoMeet {
  /** Código da resposta da API — vira `error.code` no cliente. */
  readonly codigo: string;
  /** HTTP. **Nunca 5xx para recusa conhecida** — ver `naoRepetir` abaixo. */
  readonly status: number;
  /** Em português; quem chama passa pelo `t()` do idioma de quem lê. */
  readonly texto: string;
  /** `true` quando repetir não adianta — e é isto que acaba com os 20 segundos. */
  readonly naoRepetir: boolean;
}

/** Os motivos que `fn_meet_action` levanta, traduzidos. */
const POR_NOME: Readonly<Record<string, Omit<MotivoDoMeet, "naoRepetir">>> = {
  meet_conversation_stale: {
    codigo: "meet_conversation_stale",
    status: 409,
    // Sem menção a "link": `fn_meet_boundary_current` compara `service_revision`,
    // `current_demanda_id`, `demanda.revision`, `fechada_em` e o status da …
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

/** Quando nem o nome nem o SQLSTATE dizem algo conhecido. */
const DESCONHECIDO: MotivoDoMeet = {
  codigo: "internal_error",
  status: 500,
  texto: "Couldn't log the action. The reason was recorded on the server with the identifier below.",
  naoRepetir: false,
};

/** Traduz o erro do banco na recusa que a tela mostra. */
export function motivoDoMeet(erro: unknown): MotivoDoMeet {
  const e = (erro ?? {}) as { message?: unknown; code?: unknown; details?: unknown };
  const texto = [e.message, e.details].filter((v) => typeof v === "string").join(" ");

  for (const nome of Object.keys(POR_NOME)) {
    // Limites de palavra: sem eles, `meet_stale` casaria dentro de
    // `meet_conversation_stale` conforme a ordem das chaves — e a recusa …
    if (new RegExp(`(^|[^a-z_])${nome}([^a-z_]|$)`).test(texto))
      return { ...POR_NOME[nome]!, naoRepetir: true };
  }

  const code = typeof e.code === "string" ? e.code : "";
  // ⚠️ `PT409` é o código da casa para recusa PERMANENTE, e ele entra AO LADO
  // de `40001`, não no lugar dele.
  if (code === "PT409" || code === "40001" || code === "22023")
    return {
      codigo: "conflict",
      status: 409,
      texto: "The appointment or conversation changed. Refresh and try again.",
      naoRepetir: true,
    };
  // `55P03` = `lock_not_available`: a espera pela trava do atendimento estourou
  // o prazo que a migration 0243 pôs no PAPEL (`lock_timeout`), e não na …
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
  return DESCONHECIDO;
}
