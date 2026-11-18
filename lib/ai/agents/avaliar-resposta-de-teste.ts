/**
 * O que o botão "Testar" consegue dizer sobre uma resposta — e o que ele NÃO
 * consegue.
 *
 * Esta checagem suplementar é pura e inspeciona apenas vocabulário interno no
 * texto — a preparação de mídia NÃO acontece aqui: quem executa a prévia
 * (`preview.ts`) resolve o produto e prepara as fotos pelo caminho do envio real
 * e passa o desfecho adiante (#2490). Com mídia pendente, `passou` é `false`,
 * por mais limpo que o texto esteja.
 *
 * A rota de teste usa o motor de prévia, que executa verificações próprias
 * com contexto simulado e pode fazer chamadas ao modelo; consultar seu trace
 * separadamente. Nem um resultado textual limpo nem a prévia liberam envio real.
 */
import { detectarVazamentoInterno } from "@/lib/agent-engine/guardrails/vazamento-interno";
import type { MidiaPreparada } from "@/lib/agent-engine/agent/fotos-do-produto";

/** O que a checagem de texto encontrou na resposta de teste. */
export interface AvaliacaoDaRespostaDeTeste {
  /**
   * `true` quando HAVIA texto e ele passaria pelo gate de vocabulário interno,
   * E a mídia que a resposta usaria foi preparada (ou não havia `produto_codigo`).
   * Sem texto é `false` — ver `avaliado`; com mídia pendente é `false` também
   * (#2490): texto limpo com foto por preparar não é caso aprovado.
   */
  passou: boolean;
  /**
   * `false` quando não havia resposta para avaliar (teste bloqueado, nenhum
   * candidato). Separa "não passou porque vazou termo" de "não havia o que ler".
   */
  avaliado: boolean;
  /**
   * Categorias de vazamento detectadas (rótulos nossos, nunca o trecho). O termo
   * em si é parte da resposta e pode conter dado do contato — vai para a tela de
   * quem configura, não para log.
   */
  categorias: string[];
  /** Os termos, para a tela mostrar a quem está configurando o agente. */
  termos: string[];
  /**
   * A mídia que a resposta USARIA — produto resolvido, fotos cadastradas,
   * preparadas e anexos previstos, apurados pela MESMA preparação do envio real
   * (#2490). Registro com `falha` deixa `passou` em `false`.
   */
  midia: ReadonlyArray<MidiaPreparada>;
  /**
   * Os gates NÃO reavaliados por esta camada textual, não pelo motor de prévia.
   */
  naoAvaliados: ReadonlyArray<{ gate: string; porque: string }>;
}

/**
 * Gates que esta checagem textual não reavalia. O motor de prévia pode executar
 * alguns deles com dados simulados; isso não equivale a liberar envio real.
 */
const NAO_AVALIAVEIS_SEM_TURNO: ReadonlyArray<{ gate: string; porque: string }> = [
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

/**
 * Avalia o texto que o agente produziria. Puro: não toca em banco, não escreve
 * trace nem gasta modelo por si só. A rota de teste chama o motor de prévia,
 * que pode gravar dados e fazer chamadas ao modelo antes desta função.
 */
export function avaliarRespostaDeTeste(
  texto: string | undefined,
  midia: ReadonlyArray<MidiaPreparada> = [],
): AvaliacaoDaRespostaDeTeste {
  // Sem texto não há o que avaliar, e afirmar "passou" seria o mesmo erro de
  // silêncio-que-parece-aprovação que este módulo existe para corrigir.
  const corpo = texto ?? "";
  const avaliado = corpo.trim() !== "";
  const achado = detectarVazamentoInterno(corpo);
  // #2490: texto limpo NÃO é aprovação quando a foto que a resposta promete
  // não passou pela mesma preparação do envio real — aí o teste é VERMELHO.
  const midiaPendente = midia.some((m) => m.falha !== undefined);
  return {
    passou: avaliado && !achado.achou && !midiaPendente,
    avaliado,
    categorias: [...achado.categorias],
    termos: [...achado.termos],
    midia: [...midia],
    naoAvaliados: NAO_AVALIAVEIS_SEM_TURNO,
  };
}
