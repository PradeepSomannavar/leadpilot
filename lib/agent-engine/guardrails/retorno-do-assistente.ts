/**
 * Detector determinístico de PROMESSA DE RETORNO DO PRÓPRIO ASSISTENTE (issue #2916) —
 * o sinal LÉXICO que faltava ao `casePromiseGate`.
 */

/**
 * Normaliza como o `human-promise.ts`: minúsculas + sem diacríticos (NFD). Casa acento e
 * caixa uniformemente.
 */
function normalize(body: string): string {
  return body
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/**
 * Os padrões do vocabulário mínimo. Cada um exige a 1ª pessoa do próprio assistente — é o
 * que separa "VOU retomar" (promessa) de "retomar" num gerúndio de assunto ("Retomando o …
 */
const PATTERNS: readonly RegExp[] = [
  // (1) RETOMAR no FUTURO do indicativo: "retomarei", "retomaremos". A forma já é a promessa.
  /\bretomar(?:ei|emos)\b/,
  // (2) VOLTAR a falar/conversar/contatar: "volto a falar", "volto a te conversar",
  //     "vou voltar a falar", "voltarei a contatar". O verbo de retomada já é futuro.
  /\b(?:volto|voltarei|vou voltar)\b[^.!?\n]{0,25}\b(?:fal|convers|contat|cham|procur|lig|escrev)\w*/,
  // (3) CHAMAR/PROCURAR/LIGAR o cliente em 1ª pessoa: "te chamo", "te procuro", "te ligo".
  /\bte\s+(?:chamo|chamarei|procuro|procurarei|ligo|ligarei)\b/,
  // (4) "chamo você" / "chamo vocês" na mesma 1ª pessoa.
  /\b(?:chamo|chamarei)\b[^.!?\n]{0,12}\b(?:voce|vc|voces)\b/,
  // (5) "a gente se fala" — futuro por construção (o passado seria "a gente se falou").
  /\ba gente se fala\b/,
  // (6) a EQUIPE (ou o time/setor) como sujeito de um verbo de RETOMADA — #3816, o
  // caso novo do #3856:
  /\b(?:nossa|nosso|a|o)\s+(?:equipe|time|setor|pessoal)\b[^.!?\n]{0,20}\b(?:vai|vao|ira|irao)\b[^.!?\n]{0,20}\b(?:te\s+|lhe\s+)?(?:responder|retornar|dar\s+um\s+retorno|entrar\s+em\s+contato|atender)\b/,
];

/**
 * RETOMAR no presente ou em perífrase ("retomo", "retomamos", "vou/vamos/irei retomar") é
 * AMBÍGUO:
 */
const RETOMAR_AMBIGUO = /(?:retom(?:o|amos)|(?:vou|vamos|irei|iremos) retomar)/.source;
const OBJETO_DA_CONVERSA =
  /(?: (?:o|a|nosso|nossa|o nosso|a nossa) (?:contato|conversa|atendimento|assunto|papo)| de onde (?:paramos|parou|parei))?(?: com (?:voce|vc)| contigo)?/
    .source;
// O QUANDO que torna a retomada uma promessa. Dia da semana só com preposição de data ou
// "-feira" ("a segunda via" não é data);
const QUANDO =
  /(?:amanha|depois|mais tarde|daqui (?:a|ha|uns|umas|\d)|em breve|logo mais|assim que|semana que vem|mes que vem|(?:na |no )?proxim[ao] (?:semana|mes|hora|dia|segunda|terca|quarta|quinta|sexta|sabado|domingo)|(?:na|no|ate|para|pra) (?:segunda|terca|quarta|quinta|sexta|sabado|domingo)|(?:segunda|terca|quarta|quinta|sexta)-feira|(?:de|pela|a|na|hoje a) (?:manha|tarde|noite)|(?:no )?(?:fim|final) do dia|outra hora|outro dia|as \d{1,2}(?:h|:\d{2}| ?horas?)\b|\d{1,2} ?h\b|\d{1,2}:\d{2}|em \d+ ?(?:min|minutos?|horas?|dias?)\b)/
    .source;
const RETOMADA_COM_QUANDO = new RegExp(
  // Depois do verbo: "retomamos daqui a duas horas", "vou retomar o contato na segunda".
  // Antes dele, só abrindo a oração ("Combinado, amanhã retomamos"):
  `\\b${RETOMAR_AMBIGUO}${OBJETO_DA_CONVERSA},? ${QUANDO}` +
    `|(?:^|[.!?;:,\\n] *)${QUANDO}(?: ${QUANDO})?,? (?:a gente |nos |eu )?${RETOMAR_AMBIGUO}\\b`,
);

/**
 * True se o corpo é (ou contém) uma promessa do PRÓPRIO assistente de voltar a falar com
 * o cliente — a família medida da issue #2916. Puro, sem LLM, sem I/O. Vazio = false.
 */
export function detectarPromessaDeRetornoDoAssistente(body: string): boolean {
  if (body.trim() === "") return false;
  const text = normalize(body);
  return PATTERNS.some((re) => re.test(text)) || RETOMADA_COM_QUANDO.test(text);
}
