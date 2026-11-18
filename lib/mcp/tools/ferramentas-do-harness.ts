/**
 * As capacidades do catálogo que o MOTOR do agente nunca monta num turno.
 *
 * Elas existem no catálogo — e continuam existindo, porque são contrato de wire
 * para quem integra por fora — mas quem as executa no atendimento automático é o
 * harness, não uma ferramenta do modelo:
 *
 *  - enviar é SEMPRE a tool `send_message` do engine, atrás da cadeia
 *    runBeforeSend (anti-ban, opt-out, disclosure — CLAUDE.md princípio 2);
 *  - escalar é SEMPRE a `request_human_handoff` do engine, com silêncio durável
 *    e cancelamento de follow-ups.
 *
 * Por que esta lista mora AQUI, e não dentro do engine: ela é DADO, não lógica
 * de motor. Enquanto viveu só em `lib/agent-engine/edge/crm/mcp-tools.ts`, a tela
 * não tinha como saber — e oferecia as duas como checkbox marcável no pacote
 * "Atender e responder". O dono marcava, salvava, via o agente publicado com a
 * capacidade ligada, e o engine a descartava: o único sinal era uma linha de
 * `log.warn` no log do worker, que ninguém abre. Capacidade marcada na tela e
 * descartada no turno é o modo de falha que este repo inteiro combate.
 *
 * Agora os dois lados leem esta lista: o engine (`BLOCKED_TOOL_IDS`) descarta, e
 * a tela (via `catalogo-servido.ts`) mostra sem deixar marcar, com o motivo
 * escrito. Uma segunda lista com um id digitado errado passaria no typecheck —
 * a mesma armadilha que `BUMP_DO_IMPACTO` já documentou no versionamento.
 *
 * CLIENT-SAFE: zero import de zod, supabase ou next/headers. A tela importa daqui.
 */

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

/**
 * Os ids, para quem só precisa recusar.
 *
 * `ReadonlySet` de propósito: o engine faz `has()` por turno, e um array aqui
 * seria uma varredura por tool montada, todo turno, para sempre.
 */
export const IDS_DO_HARNESS: ReadonlySet<string> = new Set(
  FERRAMENTAS_DO_HARNESS.map((f) => f.id),
);

/** O motivo que a tela mostra, ou `null` quando a capacidade é oferecível. */
export function motivoDoHarness(id: string): string | null {
  return FERRAMENTAS_DO_HARNESS.find((f) => f.id === id)?.motivo ?? null;
}

/**
 * Capacidades do catálogo que a ferramenta NATIVA do agente já cobre no
 * atendimento — duas ferramentas para a mesma coisa no mesmo turno são peso
 * (o esquema de cada uma vai inteiro em todo passo) e uma escolha a mais para o
 * modelo errar.
 *
 * A do catálogo só sai do turno quando a nativa ESTÁ nele (`buildMcpTurnTools`,
 * opção `nativasDoTurno`). Sem a nativa — agente sem material de consulta, retorno
 * automático desligado, nativa entregue ao Operador —, a do catálogo continua.
 * `nota` é o texto que a tela mostra no lugar de "nunca usada, considere desligar"
 * (`uso-de-capacidades.ts`), e NÃO promete que desligar é neutro: desligar a do
 * retorno tira da nativa a escolha do negócio e a frase de compromisso
 * (`defDoRetornoNativo`), e desligar a última do catálogo arma a projeção do
 * contexto (`turnoProjeta`). A frase é chave de i18n: mudou aqui, mude as 4 traduções.
 *
 * NÃO é a mesma relação de `EQUIVALENTE_NO_OPERADOR` (entrega-de-capacidade.ts):
 * lá, `update_lead_state` × `crm_update_lead` é troca de dono, não duplicata (a do
 * catálogo faz muito mais), e `search_knowledge` não tem equivalente no Operador.
 * A coerência entre as duas é vigiada por
 * tests/unit/duplicata-nativa-some-do-turno-mcp.test.ts.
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
