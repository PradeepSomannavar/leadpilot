
import { detectarVazamentoInterno } from "@/lib/agent-engine/guardrails/vazamento-interno";
import type { MidiaPreparada } from "@/lib/agent-engine/agent/fotos-do-produto";


export interface AvaliacaoDaRespostaDeTeste {

  passou: boolean;

  avaliado: boolean;
  /** Categorias de vazamento detectadas (rótulos nossos, nunca o trecho). */
  categorias: string[];

  termos: string[];

  midia: ReadonlyArray<MidiaPreparada>;

  naoAvaliados: ReadonlyArray<{ gate: string; porque: string }>;
}


const NOT_EVALUABLE_WITHOUT_TURN: ReadonlyArray<{ gate: string; porque: string }> = [
  { gate: "stop", porque: "depends on whether the contact asked to opt out — there's no real contact in the test" },
  { gate: "lgpd", porque: "depends on the legal basis recorded for the contact" },
  { gate: "pacing", porque: "depends on how many messages the number has already sent today and the time of sending" },
  { gate: "messaging_window", porque: "depends on when the contact last talked to you" },
  {
    gate: "teto_de_respostas",
    porque:
      "depends on how many replies this conversation has already received in the window — and the agent test doesn't count as a sent reply",
  },
  { gate: "spinning", porque: "depends on the latest messages sent by this number" },
  { gate: "promise", porque: "depends on the organization's price and terms table" },
  {
    gate: "concessao_sem_lastro",
    porque: "depends on what the customer and the company have already written in the conversation — there's no real conversation in the test",
  },
  { gate: "semantic_promise", porque: "this text check doesn't call a model; the engine preview may call an additional model" },
  {
    gate: "factual_claim",
    porque: "depends on the material the assistant looked up in a real conversation and on Jev being on; this text check doesn't call Jev",
  },
  { gate: "case_promise", porque: "depends on there being an open ticket for this contact" },
  {
    gate: "agenda_stall",
    porque: "depends on the calendar tool having been called this turn — there's no real turn in the test",
  },
  {
    gate: "horario_da_agenda",
    porque:
      "depends on what the calendar tools returned this turn — there's no real turn in the test",
  },
  {
    gate: "registro_sem_efeito",
    porque:
      "depends on the record write having had an effect this turn — there's no real turn in the test",
  },
  { gate: "disclosure", porque: "depends on this being the first message to the contact" },
  {
    gate: "clinical_claim",
    porque:
      "depends on the organization having turned on \"Don't make clinical claims\" in Security; when on, the engine preview applies it",
  },
  {
    gate: "commercial_restriction",
    porque:
      "depends on the organization having turned on \"Leave amounts and negotiation to the team\" in Security; when on, the engine preview applies it",
  },
];


export function avaliarRespostaDeTeste(
  text: string | undefined,
  media: ReadonlyArray<MidiaPreparada> = [],
): AvaliacaoDaRespostaDeTeste {


  const body = text ?? "";
  const evaluated = body.trim() !== "";
  const finding = detectarVazamentoInterno(body);


  const pendingMedia = media.some((m) => m.falha !== undefined);
  return {
    passou: evaluated && !finding.achou && !pendingMedia,
    avaliado: evaluated,
    categorias: [...finding.categorias],
    termos: [...finding.termos],
    midia: [...media],
    naoAvaliados: NOT_EVALUABLE_WITHOUT_TURN,
  };
}
