/** As capacidades do catálogo que o MOTOR do agente nunca monta num turno. */

export interface FerramentaDoHarness {
  /** `name` da capacidade em `lib/mcp/tools/catalogo/`. */
  id: string;
  /** Por que o modelo não pode ter uma tool para isso — texto que vai à TELA. */
  motivo: string;
}

export const FERRAMENTAS_DO_HARNESS: ReadonlyArray<FerramentaDoHarness> = [
  {
    id: 'crm_send_whatsapp_message',
    motivo:
      'The agent already sends on its own, through the system\'s safe path — with opt-out and the anti-ban rule applied. There\'s nothing to turn on here.',
  },
  {
    id: 'crm_send_material',
    motivo:
      'The agent already sends company material through the native `send_message` (argument `material_id`), with the turn\'s resend brakes. Turning this tool on in support would give the model a second sending door to choose wrongly.',
  },
  {
    id: 'crm_request_human_handoff',
    motivo:
      'The agent already hands the conversation to a person through the system\'s safe path, which silences automation immediately. There\'s nothing to turn on here.',
  },
];

/** Os ids, para quem só precisa recusar. */
export const IDS_DO_HARNESS: ReadonlySet<string> = new Set(
  FERRAMENTAS_DO_HARNESS.map((f) => f.id),
);

/** O motivo que a tela mostra, ou `null` quando a capacidade é oferecível. */
export function motivoDoHarness(id: string): string | null {
  return FERRAMENTAS_DO_HARNESS.find((f) => f.id === id)?.motivo ?? null;
}

/**
 * Capacidades do catálogo que a ferramenta NATIVA do agente já cobre no
 * atendimento — duas ferramentas para a mesma coisa no mesmo turno são peso …
 */
export const COBERTA_PELA_NATIVA: Readonly<Record<string, { nativa: string; nota: string }>> = {
  crm_search_knowledge: {
    nativa: 'search_knowledge',
    nota:
      'In support conversations, when the agent has published reference material, the search is done by the agent\'s built-in tool, and that usage isn\'t included in this count: here, "never used" doesn\'t mean the agent never searched the knowledge base. Without published material, this is the one that does the search.',
  },
  crm_schedule_followup: {
    nativa: 'schedule_followup',
    nota:
      'In support conversations, when automatic follow-up is on, the follow-up is scheduled by the agent\'s built-in tool, and that usage isn\'t included in this count: here, "never used" doesn\'t mean the agent never scheduled a follow-up. Keeping this one on is what lets the built-in tool choose which of the customer\'s deals the follow-up is recorded on, and remind the agent that a follow-up is not a booked appointment.',
  },
};
