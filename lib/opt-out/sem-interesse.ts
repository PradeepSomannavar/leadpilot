
import { ehPedidoDeOptOut, normalizarTexto } from "@/lib/opt-out/deteccao";


const SENTENCES_OF_WITHOUT_INTEREST: readonly RegExp[] = [

  /\bnao\s+(?:tenho|temos)\s+(?:mais\s+)?(?:nenhum\s+)?interesse\b/u,

  /\bnao\s+(?:tem|teria)\s+(?:mais\s+)?(?:nenhum\s+)?interesse\b/u,

  /\bnao\s+(?:me|nos)\s+interessa\b/u,

  /\bnao\s+(?:estou|to|tou|estamos|sou)\s+(?:mais\s+)?interessad[oa]s?\b/u,

  /\b(?:estou|to|tou|estamos)\s+sem\s+interesse\b/u,
  /^\W*sem\s+interesse\b/u,

  /\bno\s+(?:tengo|tenemos)\s+(?:mas\s+)?(?:ningun\s+)?interes\b/u,
  /\bno\s+(?:me|nos)\s+interesa\b/u,
  /\bno\s+(?:estoy|estamos)\s+interesad[oa]s?\b/u,
];


const BEFORE_THAT_UNDOES = new RegExp(
  "(?:" +
  [

    String.raw`\b(?:se|caso|si)\s+(?:eu\s+|yo\s+|a\s+gente\s+)?`,

    String.raw`\b(?:nao\s+e|no\s+es)\s+que\s+(?:eu\s+|yo\s+)?`,

    String.raw`\b(?:quem\s+(?:te\s+|lhe\s+)?(?:disse|falou)|(?:nao|nunca)\s+(?:disse|falei|falou)|acha|acham|achou|pensa|pensam|pensou|quien\s+dijo|(?:no|nunca)\s+dije)\s+que\s+(?:eu\s+|yo\s+|a\s+gente\s+|nos\s+)?`,
  ]
    .map((p) => `(?:${p})`)
    .join("|") +
    ")$",
  "u",
);


const CONDITION_IN_CLAUSE =
  /\b(?:se|caso|si)\s+(?:for|forem|fosse|tiver|tivesse|custar|der|precisar|eu|a\s+gente|nao|es|fuera)\b[^.!?\n]*$/u;


const TIME_OF_REFUSAL =
  /^\s*(?:mais\s+)?(?:no\s+momento|neste\s+momento|nesse\s+momento|por\s+enquanto|por\s+ora|agora|hoje|ainda|en\s+este\s+momento|por\s+ahora|ahora)\b/u;


const COMPLEMENT =
  /^\s*(?:em|no|na|nos|nas|num|numa|nesse|nessa|neste|nesta|nesses|nessas|nisso|nisto|o|a|os|as|de|do|da|dos|das|desse|dessa|disso|disto|pelo|pela|por|pra|para|en|el|la|los|las|lo|ese|esa|eso|esto|esta|este|se|caso|si)\b/u;


const COMPLEMENT_OF_OFFER = new RegExp(
  "^\\s*(?:" +
    [
      String.raw`(?:em\s+)?(?:nisso|nisto|disso|disto|nada|nenhum[a]?)\b`,
      String.raw`(?:no|na|nos|nas|do|da|dos|das|pelo|pela)\s+(?:(?:seu|sua|seus|suas|teu|tua|vosso)\s+)?(?:servicos?|produtos?|propostas?|ofertas?|trabalhos?|assunto|contato)\b`,
      String.raw`(?:nesse|nessa|neste|nesta|desse|dessa|deste|desta)\s+(?:servico|produto|proposta|oferta|assunto|tipo\s+de\s+servico)\b`,
      String.raw`em\s+(?:contratar|conhecer|saber\s+mais|receber|ouvir|falar|conversar|participar)\b`,
      String.raw`en\s+(?:eso|esto|nada)\b`,
      String.raw`(?:eso|esto)\b`,
    ].join("|") +
    ")",
  "u",
);


const SIGNAL_OF_INTEREST = new RegExp(
  String.raw`\b(?:` +
    [
      "quero|queria|gostaria|prefiro|preferia|quiero|quisiera|prefiero",
      String.raw`me\s+(?:manda|mande|passa|passe|envia|envie|fala|diz)`,
      String.raw`quanto|quantos|cuanto|qual\s+(?:o|a|e|seria|sao)|cual`,
      "precos?|valor|valores|orcamento|precio|presupuesto",
      String.raw`claro\s+que|tem\s+(?:outr[oa]s?|algum[a]?)|vou\s+(?:querer|pagar|levar|fechar|contratar|pegar|ficar)`,
    ].join("|") +
    String.raw`)\b`,
  "u",
);


const NEGATION_OF_WANT = /\b(?:nao|no)\s+(?:quero|queria|gostaria|quiero|quisiera)\b/gu;


const QUESTION_OF_ORIGIN =
  /\b(?:quem\s+(?:te\s+|lhe\s+|vos\s+)?(?:passou|deu|indicou|forneceu)|de\s+onde|como\s+(?:voce|vc|voces|vcs)\s+(?:conseguiu|conseguiram|pegou|pegaram|achou|tem|teve)|onde\s+(?:voce|vc|voces|vcs)\s+(?:conseguiu|pegou|achou)|quien\s+te\s+(?:dio|paso)|de\s+donde)\b[^?]*\b(?:numero|contato|telefone|whats(?:app)?|zap)\b/u;


const CONTRAST = /\b(?:mas|porem|so\s+que|contudo|entretanto|pero|sino)\b/u;

const CONTRAST_OF_THANKS =
  /\b(?:mas|porem|pero)\s+(?:muito\s+|muchas\s+)?(?:obrigad[oa]s?|valeu|agradeco|grat[oa]|gracias|brigad[oa])\b/u;


export function ehFraseDeSemInteresse(text: string | null | undefined): boolean {
  if (!text) return false;
  const normalized = normalizarTexto(text).replace(/\s+/gu, " ").trim();
  if (!normalized) return false;



  if (SIGNAL_OF_INTEREST.test(normalized.replace(NEGATION_OF_WANT, " "))) return false;

  for (const defaultValue of SENTENCES_OF_WITHOUT_INTEREST) {
    const found = defaultValue.exec(normalized);
    if (!found) continue;
    const before = normalized.slice(0, found.index);
    if (BEFORE_THAT_UNDOES.test(before) || CONDITION_IN_CLAUSE.test(before)) continue;

    const after = normalized.slice(found.index + found[0].length);
    if (CONTRAST.test(after) && !CONTRAST_OF_THANKS.test(after)) continue;


    if (after.includes("?") && !QUESTION_OF_ORIGIN.test(after)) continue;



    const withoutTime = after.replace(TIME_OF_REFUSAL, "");
    if (COMPLEMENT.test(withoutTime) && !COMPLEMENT_OF_OFFER.test(withoutTime)) continue;
    return true;
  }
  return false;
}


const MARKER_OF_POSTPONEMENT = new RegExp(
  String.raw`\b(?:` +
    [
      String.raw`por\s+(?:enquanto|ora|agora|ahora)`,
      String.raw`(?:no|neste|nesse|de|en\s+este)\s+momento`,
      String.raw`(?:mes|semana|ano)\s+que\s+(?:vem|viene)`,
      String.raw`(?:proximo|proxima)\s+(?:mes|semana|ano)`,
      String.raw`mais\s+(?:pra|para)\s+frente|mais\s+adiante|mais\s+tarde|mas\s+adelante|mas\s+tarde`,
      String.raw`(?:talvez|quem\s+sabe|tal\s+vez|quizas?)\s+(?:depois|despues|mais\s+tarde|no\s+futuro|futuramente)`,
      String.raw`futuramente|no\s+futuro|outra\s+hora|outro\s+momento|otro\s+momento`,
      String.raw`interess(?:e|a|ad[oa]s?)\s+agora|interes\s+ahora|agora\s+nao|ahora\s+no`,
    ].join("|") +
    String.raw`)\b`,
  "u",
);

/** O "não" que fecha a porta para o futuro também: "nem agora nem nunca". */
const REFUSAL_FINAL =
  /\b(?:nunca|jamais|jamas|nem\s+agora|nem\s+depois|ni\s+ahora|de\s+jeito\s+nenhum|em\s+hipotese\s+alguma)\b/u;


const NOT_OF_NOW = /\b(?:agora|ahora|por\s+enquanto|no\s+momento|neste\s+momento)\s+(?:nao|no)\b/u;

export type RespostaDeSemInteresse = "recusa" | "adiamento";

/**
 * Recusa, adiamento, ou nada. Pedido de saída (`ehPedidoDeOptOut`) nunca é adiamento:
 * "não tenho interesse, agora me tira da lista" é o PARAR, que tem regra própria.
 */
export function classificarSemInteresse(text: string | null | undefined): RespostaDeSemInteresse | null {
  if (!text) return null;
  const normalized = normalizarTexto(text).replace(/\s+/gu, " ").trim();
  const canBePostponement = !REFUSAL_FINAL.test(normalized) && !ehPedidoDeOptOut(text);
  if (ehFraseDeSemInteresse(text))
    return canBePostponement && MARKER_OF_POSTPONEMENT.test(normalized) ? "adiamento" : "recusa";


  if (!canBePostponement || !NOT_OF_NOW.test(normalized)) return null;
  return MARKER_OF_POSTPONEMENT.test(normalized.replace(NOT_OF_NOW, " ")) ? "adiamento" : null;
}
