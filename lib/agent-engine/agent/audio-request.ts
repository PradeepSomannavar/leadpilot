


export type ChannelRequest = "audio" | "texto" | "nenhum";


function normalizeLocal(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\bvc\b/g, "voce")
    // "pra" vira "para" para uma grafia só ("da pra" ⇒ "da para").
    .replace(/\bpra\b/g, "para")
    .replace(/\s+/g, " ")
    .trim();
}


const CUT_OF_CLAUSE = /\s*(?:[.!?;:,]|\bbut\b|\bhowever\b|\bmas\b|\bporem\b|\bso que\b|\bcontudo\b|\bentretanto\b)\s*/;

function inOracoes(textLocal: string): string[] {
  return textLocal
    .split(CUT_OF_CLAUSE)
    .map((part) => part.trim())
    .filter((partLocal) => partLocal !== "");
}


const OBJECT_OF_AUDIO =
  /\b(?:audio|audios|voice|voice note|voice notes|voice message|voice messages|spoken reply|spoken message|speech|recording|recordings|listen|hear|audiozinh[oa]s?|nota de voz|notas de voz|mensagem de voz|mensagens de voz|resposta falada|mensagem falada|falad[oa]s?|falando|voz|gravacao|gravacoes|em audio|por audio|ouvir|escutar)\b/;


const VERB_OF_REQUEST =
  /\b(?:reply|respond|answer|send|record|speak|talk|explain|prefer|want|would like|can you|could you|please|better|use|in voice|by voice|via voice|in audio|by audio|manda|mandas|mande|mandem|mandar|envia|envie|enviar|grava|grave|gravar|fala|fale|falar|responde|responda|responder|explica|explique|explicar|prefiro|preferia|quero|queria|gostaria|pode|podem|poderia|consegue|conseguem|conseguiria|tem como|seria possivel|e possivel|melhor|da para)\b/;


const SCOPE_OF_DEAL =
  /\b(?:na sua clinica|no seu consultorio|no consultorio|na clinica|no seu atendimento|no atendimento|na empresa|na loja|no site|no seu negocio|de voces|que voces|voces (?:gravam|fazem|usam|vendem)|nos seus (?:atendimentos|servicos|consultas)|nas consultas|nas ligacoes|marcar (?:uma )?(?:consulta|reavaliacao|retorno)|agendar (?:uma )?(?:consulta|reavaliacao|retorno)|resultado d[oa] exame|resultado de exame)\b/;


const CUSTOMER_AND_WHO_SENDS =
  /\b(?:vou|vamos|irei|pretendo|deixa eu|posso)\b[^,]{0,24}\b(?:mandar|mando|enviar|envio|gravar|gravo)\b/;


const AUDIO_OF_CUSTOMER = /\b(?:meu|minha|meus|minhas)\s+(?:audio|audios|audiozinh[oa]s?|nota de voz|mensagem de voz|gravacao|gravacoes)\b/;


const OTHER_SUBJECT =
  /^(?:ele|ela|eles|elas|o cliente|a cliente|o contato|a pessoa|o paciente|a paciente|meu|minha)\b/;


const REJECTION_OF_AUDIO = /\b(?:no|dont|don't|do not|without|not|nao|sem)\b[^,]{0,18}\b(?:audio|audios|voice|voice note|voice message|nota de voz|mensagem de voz)\b/;


const NOT_HEARS =
  /\b(?:cant|can't|cannot|unable to|nao (?:consigo|posso|estou conseguindo|estou podendo)|impossivel|nao da)\b[^,]{0,18}\b(?:listen|hear|ouvir|escutar)\b/;


const REQUEST_OF_TEXT =
  /\b(?:prefer|want|would like|please|can you|could you|send|reply|respond|better|write|type|prefiro|preferia|quero|queria|gostaria|pode|poderia|consegue|conseguiria|manda|mande|envia|envie|responde|responda|melhor|seria melhor|da para|tem como|favor)\b[^,]{0,32}\b(?:text|texts|written|writing|in writing|in text|by text|via text|texto|textos|escrit[oa]s?|escrever|escrevendo|por escrito|em texto|por texto)\b/;


const IMPERATIVE_OF_TEXT = /^(?:(?:and|just|only|please|e|so|por favor)\s+)?(?:write|type|text me|escreve|escreva|escrevam|digita|digite|digitam)\b/;


const MENTION_TO_TEXT = /\b(?:in writing|in text|by text|via text|written message|text only|por escrito|em texto|por texto|mensagem escrita)\b/;


const NOT_READS =
  /\b(?:cant|can't|cannot|unable to|hard to|nao (?:consigo|sei|posso|estou conseguindo)|dificuldade (?:para|de)|impossivel|sem condicoes de|nao da para)\b[^,]{0,18}\b(?:read|reading|see|ler|lendo|enxergar|acompanhar (?:o texto|as mensagens))\b/;


const VISION_LIMITED =
  /\b(?:i am blind|im blind|i'm blind|low vision|visually impaired|sou cego|sou cega|tenho baixa visao|baixa visao|deficiencia visual|nao enxergo|sou analfabet[oa]|somos analfabet[oa]s|analfabet[oa] funcional)\b/;


const ARTICLE_AND_WORD =
  /^(?:o|a|os|as|um|uma|esse|essa|este|esta|aquele|aquela|meu|minha|seu|sua|teu|tua)\s+([a-z0-9]+)/;


const WORDS_OF_MIDDLE = new Set([
  "texto",
  "textos",
  "mensagem",
  "mensagens",
  "conversa",
  "conversas",
  "audio",
  "audios",
  "voz",
  "celular",
  "telefone",
  "tela",
  "aparelho",
  "letra",
  "letras",
  "fonte",
  "tamanho",
  "whatsapp",
  "aqui",
  "isso",
  "isto",
  "nada",
  "tudo",
  "coisa",
  "coisas",
  "que",
  "direito",
  "bem",
  "nada",
]);


function requestsAudio(clause: string): boolean {
  if (!OBJECT_OF_AUDIO.test(clause)) return false;
  if (!VERB_OF_REQUEST.test(clause)) return false;
  if (SCOPE_OF_DEAL.test(clause)) return false;
  if (OTHER_SUBJECT.test(clause)) return false;
  if (CUSTOMER_AND_WHO_SENDS.test(clause)) return false;
  if (AUDIO_OF_CUSTOMER.test(clause)) return false;
  return true;
}


function notifiesThatNotReads(clauseLocal: string): boolean {
  const found = NOT_READS.exec(clauseLocal) ?? VISION_LIMITED.exec(clauseLocal);
  if (found === null) return false;
  const after = clauseLocal.slice(found.index + found[0].length).trim();
  if (after === "") return true;
  const object = ARTICLE_AND_WORD.exec(after);
  if (object !== null && !WORDS_OF_MIDDLE.has(object[1] ?? "")) return false;
  return true;
}


function readClause(clauseLocal2: string): ChannelRequest {

  if (REJECTION_OF_AUDIO.test(clauseLocal2) || NOT_HEARS.test(clauseLocal2)) return "texto";
  if (requestsAudio(clauseLocal2)) return "audio";
  if (REQUEST_OF_TEXT.test(clauseLocal2) || MENTION_TO_TEXT.test(clauseLocal2) || IMPERATIVE_OF_TEXT.test(clauseLocal2)) {
    return "texto";
  }
  return "nenhum";
}


export interface HistoryMessage {
  direction: "inbound" | "outbound";
  body: string | null;
}


export const REQUEST_WINDOW = 20;


export function customerTextsInHistory(
  messages: readonly HistoryMessage[],
  current?: string | null,
  limit: number = REQUEST_WINDOW,
): string[] {
  const texts: string[] = [];
  for (let i = messages.length - 1; i >= 0 && texts.length < limit; i -= 1) {
    const m = messages[i];
    if (m === undefined || m.direction !== "inbound") continue;
    const bodyLocal = typeof m.body === "string" ? m.body.trim() : "";
    if (bodyLocal !== "") texts.unshift(bodyLocal);
  }
  const now = typeof current === "string" ? current.trim() : "";
  if (now !== "" && texts[texts.length - 1] !== now) texts.push(now);
  return texts;
}


export function readAudioRequest(
  input: string | null | undefined | readonly (string | null | undefined)[],
): ChannelRequest {
  const textsLocal = typeof input === "string" || input === null || input === undefined ? [input] : input;

  let lastSelection: ChannelRequest = "nenhum";
  for (const textLocal2 of textsLocal) {
    if (typeof textLocal2 !== "string" || textLocal2.trim() === "") continue;
    for (const clauseLocal3 of inOracoes(normalizeLocal(textLocal2))) {
      const read = readClause(clauseLocal3);


      if (read !== "nenhum") lastSelection = read;
      // "não consigo ler" é a mesma escolha, dita pelo outro lado: vale no ponto
      // em que aparece, e um "prefiro texto" posterior também a derruba.
      else if (notifiesThatNotReads(clauseLocal3)) lastSelection = "audio";
    }
  }
  return lastSelection;
}

