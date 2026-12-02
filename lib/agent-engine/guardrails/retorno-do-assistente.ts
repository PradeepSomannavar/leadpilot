


function normalize(body: string): string {
  return body
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}


const PATTERNS: readonly RegExp[] = [

  /\bretomar(?:ei|emos)\b/,


  /\b(?:volto|voltarei|vou voltar)\b[^.!?\n]{0,25}\b(?:fal|convers|contat|cham|procur|lig|escrev)\w*/,

  /\bte\s+(?:chamo|chamarei|procuro|procurarei|ligo|ligarei)\b/,

  /\b(?:chamo|chamarei)\b[^.!?\n]{0,12}\b(?:voce|vc|voces)\b/,

  /\ba gente se fala\b/,


  /\b(?:nossa|nosso|a|o)\s+(?:equipe|time|setor|pessoal)\b[^.!?\n]{0,20}\b(?:vai|vao|ira|irao)\b[^.!?\n]{0,20}\b(?:te\s+|lhe\s+)?(?:responder|retornar|dar\s+um\s+retorno|entrar\s+em\s+contato|atender)\b/,
];


const AMBIGUOUS_RESUMPTION = /(?:retom(?:o|amos)|(?:vou|vamos|irei|iremos) retomar)/.source;
const CONVERSATION_OBJECT =
  /(?: (?:o|a|nosso|nossa|o nosso|a nossa) (?:contato|conversa|atendimento|assunto|papo)| de onde (?:paramos|parou|parei))?(?: com (?:voce|vc)| contigo)?/
    .source;


const WHEN =
  /(?:amanha|depois|mais tarde|daqui (?:a|ha|uns|umas|\d)|em breve|logo mais|assim que|semana que vem|mes que vem|(?:na |no )?proxim[ao] (?:semana|mes|hora|dia|segunda|terca|quarta|quinta|sexta|sabado|domingo)|(?:na|no|ate|para|pra) (?:segunda|terca|quarta|quinta|sexta|sabado|domingo)|(?:segunda|terca|quarta|quinta|sexta)-feira|(?:de|pela|a|na|hoje a) (?:manha|tarde|noite)|(?:no )?(?:fim|final) do dia|outra hora|outro dia|as \d{1,2}(?:h|:\d{2}| ?horas?)\b|\d{1,2} ?h\b|\d{1,2}:\d{2}|em \d+ ?(?:min|minutos?|horas?|dias?)\b)/
    .source;
const RESUMPTION_WITH_WHEN = new RegExp(


  `\\b${AMBIGUOUS_RESUMPTION}${CONVERSATION_OBJECT},? ${WHEN}` +
    `|(?:^|[.!?;:,\\n] *)${WHEN}(?: ${WHEN})?,? (?:a gente |nos |eu )?${AMBIGUOUS_RESUMPTION}\\b`,
);


export function detectarPromessaDeRetornoDoAssistente(body: string): boolean {
  if (body.trim() === "") return false;
  const text = normalize(body);
  return PATTERNS.some((re) => re.test(text)) || RESUMPTION_WITH_WHEN.test(text);
}
