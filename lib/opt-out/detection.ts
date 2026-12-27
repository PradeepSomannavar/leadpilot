
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "");
}

export const OPT_OUT_WORDS: ReadonlySet<string> = new Set([
  "stop",
  "parar",
  "pare",
  "sair",
  "descadastrar",
  "remover",
  "unsubscribe",
  "baja",
  "bajar",
  "salir",
  "desuscribir",
  "desuscribirme",
]);

const VERBS_OF_COMMUNICATION =
  "mandar|manda|mande|mandem|enviar|envia|envie|enviem|receber|recebe|escrever|escreve|" +
  "chamar|chama|ligar|liga|perturbar|perturba|encher|enche|insistir|insiste|" +
  "recibir|recibe|escribir|escribe|escriban|molestar|molesta|llamar|llama|mandes|envien|" +
  "contactar|contacta|contacte|contacten|contactes|" +
  "contate|contatem|chame|chamem|ligue|liguem|escreva|escrevam|perturbe|perturbem";

const SHAPES_DESCRIPTIVE_AFTER_OF_ME = "recebe|escreve|perturba|enche|insiste|contacta";

const OBJECTS_NOT_COMMUNICATIVE =
  "pedido|pedidos|encomenda|encomendas|pacote|pacotes|entrega|entregas|" +
  "fatura|faturas|boleto|boletos|cobranca|cobrancas|produto|produtos|" +
  "paquete|paquetes|envio|envios|factura|facturas|boleta|boletas|" +
  "cobro|cobros|producto|productos|pauta|pautas|presupuesto|presupuestos";

const BRAKE_OF_OBJECT_PROMOTIONAL =
  "(?!\\s+(?:promocional|promocionais|publicitario|publicitarios|de\\s+(?:propaganda|divulgacao|marketing|publicidade|vendas)))";

const OBJECTS_OF_PURCHASE_RECEIVED =
  "pix|cartao|cartoes|chave|codigo|codigos|comprovante|comprovantes|recibo|recibos|" +
  "nota|notas|material|materiais|apostila|apostilas|certificado|certificados|livro|livros|" +
  "kit|kits|reembolso|estorno|parcela|parcelas";

const DETERMINERS_OF_OBJECT =
  "o|a|os|as|el|los|la|las|meu|minha|meus|minhas|seu|sua|seus|suas|" +
  "mi|mis|tu|tus|esse|essa|esses|essas|ese|esa|esos|esas|nesse|nessa";

const LISTS_OF_SENDING =
  "contatos?|contactos?|transmissao|envios?|mensagens|disparos?|divulgacao|promocoes|" +
  "ofertas|whatsapp|zap|voces|vcs";

const BRAKE_OF_LIST_QUALIFIED = `(?!\\s+de\\s+(?!(?:${LISTS_OF_SENDING})\\b))`;

const PRONOUNS_OF_SUBJECT = "ele|ela|eles|elas|aquele|aquela|aqueles|aquelas";

const DETERMINERS_OF_SUBJECT =
  "o|a|os|as|meu|minha|meus|minhas|seu|sua|seus|suas|esse|essa|esses|essas|" +
  "nesse|nessa|do|da|dos|das|nosso|nossa|nossos|nossas|dele|dela|deles|delas";

const NOT_OPEN_SUBJECT =
  "de|da|do|das|dos|em|no|na|nos|nas|que|para|pra|pro|ate|desde|partir|apartir|" +
  "partindo|com|por|pelo|pela|ao|aos|e|mas|ja|quando|como|se|sem|entao|apos|logo|porque|" +
  "senhor|senhora|sr|sra|deus|amor|querido|querida|moco|moca";

const SUBJECT_EXPLICIT_OF_THIRD_PERSON =
  `(?<=(?:^|[.!?,;:])\\s*(?:` +
  `(?:${PRONOUNS_OF_SUBJECT})\\b\\s*(?:(?!(?:${NOT_OPEN_SUBJECT})\\b)[a-z]+\\s+){0,2}|` +
  `(?:${DETERMINERS_OF_SUBJECT})\\b\\s*(?:(?!(?:${NOT_OPEN_SUBJECT})\\b)[a-z]+\\s+){1,2}` +
  `)nao\\s+me\\s+)`;

const SENTENCES_OF_OPT_OUT: readonly RegExp[] = [
  new RegExp(
    `\\bpar(?:ar|a|e|em)\\s+de\\s+(?:me\\s+)?(?:${VERBS_OF_COMMUNICATION})\\b` +
      `(?!\\s+(?:${DETERMINERS_OF_OBJECT})?\\s*(?:${OBJECTS_NOT_COMMUNICATIVE})\\b)`,
    "u",
  ),
  new RegExp(
    "\\bnao\\s+(?:quero|desejo|gostaria)\\s+(?:de\\s+)?(?:mais\\s+)?receber\\b" +
      "(?!\\s+(?:ligacao|ligacoes|chamada|chamadas|telefonema|telefonemas|telefone)\\b)" +
      `(?!\\s+(?:mais\\s+)?(?:${DETERMINERS_OF_OBJECT})?\\s*(?!envios?\\b)(?:${OBJECTS_NOT_COMMUNICATIVE}|${OBJECTS_OF_PURCHASE_RECEIVED})\\b${BRAKE_OF_OBJECT_PROMOTIONAL})`,
    "u",
  ),
  new RegExp(
    "\\bnao\\s+quero\\s+receber\\s+mais\\b" +
      `(?!\\s+(?:${DETERMINERS_OF_OBJECT})?\\s*(?!envios?\\b)(?:${OBJECTS_NOT_COMMUNICATIVE}|${OBJECTS_OF_PURCHASE_RECEIVED})\\b${BRAKE_OF_OBJECT_PROMOTIONAL})`,
    "u",
  ),
  /\bnao\s+quero\s+mais\s+(?:mensagem|mensagens|contato|nada\s+de\s+voces)\b/u,
  new RegExp(
    `\\bnao\\s+me\\s+(?!(?:${SHAPES_DESCRIPTIVE_AFTER_OF_ME})\\b)` +
      `(?!(?=${SUBJECT_EXPLICIT_OF_THIRD_PERSON})(?:manda|chama|liga|envia)\\s+mais\\b)` +
      `(?:${VERBS_OF_COMMUNICATION})\\s+mais\\b` +
      `(?!\\s+(?:${DETERMINERS_OF_OBJECT})?\\s*(?:${OBJECTS_NOT_COMMUNICATIVE})\\b)`,
    "u",
  ),
  new RegExp(
    `\\b(?:nao\\s+(?:entre|entrem)\\s+(?:mais\\s+)?|nao\\s+(?:volte|voltem)\\s+a\\s+entrar\\s+|` +
      `(?:par|deix)(?:ar|a|e|em)\\s+de\\s+entrar\\s+)em\\s+contato\\b` +
      `(?!\\s+(?:com|pel[oa]|via)\\b|\\s+por\\s+(?!(?:aqui|est[ea]|ess[ea])\\b))`,
    "u",
  ),
  new RegExp(
    "\\bme\\s+(?:tira|tire|tirem|tirar|remove|remova|removam|remover|retira|retire|retirar|" +
      "exclui|exclua|excluir|apaga|apague|apagar)\\s+(?:da|dessa|desta|de\\s+sua|da\\s+sua)\\s+lista\\b" +
      BRAKE_OF_LIST_QUALIFIED,
    "u",
  ),
  new RegExp(`\\bsair\\s+d(?:a|essa|esta)\\s+lista\\b${BRAKE_OF_LIST_QUALIFIED}`, "u"),
  /\bcancelar?\s+(?:a\s+)?(?:minha\s+)?(?:assinatura|subscricao|inscricao)\s+(?:d(?:as|essas|estas)\s+(?:mensagens|notificacoes|promocoes|ofertas|novidades)|d(?:os|esses|estes)\s+(?:avisos|disparos|envios)|d(?:a|essa|esta)\s+newsletter)\b/u,
  new RegExp(
    "\\b(?:tira|tire|tirem|tirar|remove|remova|removam|remover|retira|retire|retirem|retiram|retirar|" +
      "exclui|exclua|excluam|excluir|apaga|apague|apaguem|apagar|elimina|elimine|eliminem|eliminar)" +
      "-(?:me|nos)\\s+(?:d[ao]s?|dessa|desta|de\\s+sua|da\\s+sua)\\s+" +
      `lista\\b${BRAKE_OF_LIST_QUALIFIED}`,
    "u",
  ),
  /\b(?:me\s+)?descadastr\w*\b/u,
  /\bdescadastro\b/u,
  new RegExp(
    `\\bno\\s+(?:quiero|deseo)\\s+(?:mas\\s+)?(?:${VERBS_OF_COMMUNICATION})\\b` +
      "(?!\\s+(?:la|el|los|las|mi|mis)?\\s*(?:factura|facturas|boleta|boletas|presupuesto|" +
      "presupuestos|recibo|recibos|comprobante|comprobantes|llamada|llamadas|contrato|contratos)\\b)",
    "u",
  ),
  /\bno\s+quiero\s+recibir\s+mas\b/u,
  /\bno\s+quiero\s+mas\s+(?:mensajes?|publicidad|promociones|nada\s+de\s+ustedes)\b/u,
  /\b(?:dame|deme|denme|danos)\s+de\s+baja\b/u,
  /\bno\s+quiero\s+que\s+me\s+contact(?:e|en|es)\b/u,
  /\b(?:borrame|borrar|eliminame|elimina|sacame|quitame)\s+de\s+(?:tus\s+|mis\s+|la\s+)?(?:contactos|base\s+de\s+datos)\b/u,
  new RegExp(
    `\\bno\\s+me\\s+(?:escriba|escriban|escribas|mande|manden|mandes|llame|llamen|contacte|contacten|contactes)\\s+mas\\b` +
      `(?!\\s+(?:${DETERMINERS_OF_OBJECT})?\\s*(?:${OBJECTS_NOT_COMMUNICATIVE})\\b)`,
    "u",
  ),
  new RegExp(
    `\\b(?:dej(?:ar|a|e|en)|par(?:ar|a|e|en))\\s+de\\s+` +
      `(?:${VERBS_OF_COMMUNICATION})(?:me|nos|le|les)?\\b` +
      `(?!\\s+(?:${DETERMINERS_OF_OBJECT})?\\s*(?:${OBJECTS_NOT_COMMUNICATIVE})\\b)`,
    "u",
  ),
  /\b(?:dar|darme|doy)\s+de\s+baja\s+(?:la\s+)?(?:suscripcion|lista|publicidad|promociones)\b/u,
  /\bdarme\s+de\s+baja\b/u,
  /\bme\s+desuscrib\w*\b/u,
  /\b(?:sacame|sacar|quitame|quitar|borrame|borrar|elimina|eliminame)\s+de\s+(?:la\s+)?lista\b(?!\s+de\s+(?:espera|precios|invitados))/u,
  /\bsalir\s+de\s+(?:la\s+)?lista\b(?!\s+de\s+(?:espera|precios|invitados))/u,
  /\bcancelar\s+(?:la\s+)?inscripcion\b/u,
  /\bcancelar\s+(?:la\s+|mi\s+)?suscripcion\s+(?:a|de)\s+(?:los|estos|tus|sus)\s+(?:mensajes|promociones|ofertas)\b/u,
];

const SENTENCES_AMBIGUOUS_OF_OPT_OUT: readonly RegExp[] = [
  /\bme\s+deixa?\s+(?:em\s+paz|quieto|quieta)\b/u,
  /\bja\s+(?:disse|falei)\s+que\s+nao\s+(?:quero|tenho\s+interesse)\b/u,
  /\bnao\s+(?:me\s+)?interessa\s+mais\b/u,
  /\bpara\s+com\s+isso\b/u,
  /\bcancelar?\s+(?:a\s+)?(?:minha\s+)?subscric(?:ao|oes)\b/u,
  /\bcancelar?\s+(?:a\s+)?(?:minha\s+)?assinatura\b/u,
  /\bcancelar?\s+(?:a\s+)?inscricao\b/u,
  /\b(?:dejame|dejenme)\s+en\s+paz\b/u,
  /\bya\s+(?:te\s+)?dije\s+que\s+no\s+(?:quiero|me\s+interesa)\b/u,
  /\b(?:ya\s+no\s+me\s+interesa|no\s+me\s+interesa\s+mas)\b/u,
  /\b(?:ya\s+basta|basta\s+ya)\b/u,
  /\bcancelar\s+(?:la\s+|mi\s+)?suscripcion\b/u,
  /\bno\s+me\s+molest(?:e|en|es)\b/u,
];

function isWordIsolated(normalized: string): boolean {
  const onlyLetters = normalized.replace(/[^a-z]/gu, "");
  return OPT_OUT_WORDS.has(onlyLetters);
}


function isSignatureOfAttendant(row: string): boolean {
  if (row === "") return false;
  return /^\*[^*\n]+:\*:?$/u.test(row) || /^\*[^*\n]+\*:$/u.test(row);
}

export function withoutAgentSignature(text: string): string {
  const breakValue = text.indexOf("\n");
  if (breakValue === -1) return text;
  const rest = text.slice(breakValue + 1);
  if (rest.trim() === "") return text;
  return isSignatureOfAttendant(text.slice(0, breakValue).trim()) ? rest : text;
}

function isRequestUnambiguous(text: string): boolean {
  const normalized = normalizeText(text.trim());
  if (normalized === "") return false;
  if (isWordIsolated(normalized)) return true;
  return SENTENCES_OF_OPT_OUT.some((re) => re.test(normalized));
}

function isSignalAmbiguous(text: string): boolean {
  const normalized = normalizeText(text.trim());
  if (normalized === "") return false;
  return SENTENCES_AMBIGUOUS_OF_OPT_OUT.some((re) => re.test(normalized));
}

export function isOptOutRequest(text: string | null | undefined): boolean {
  if (!text) return false;
  return isRequestUnambiguous(text) || isRequestUnambiguous(withoutAgentSignature(text.trim()));
}

export function isLikelyOptOut(text: string | null | undefined): boolean {
  if (!text) return false;
  if (isOptOutRequest(text)) return true;
  return isSignalAmbiguous(text) || isSignalAmbiguous(withoutAgentSignature(text.trim()));
}

const WORDS_OF_OUTPUT_OF_FOOTER: ReadonlySet<string> = new Set(["parar", "pare", "stop", "baja"]);

export function startsWithOptOutWord(text: string | null | undefined): boolean {
  if (!text) return false;
  const normalized = normalizeText(text.trim());
  const first = normalized.match(/[a-z]+/u)?.[0];
  if (first === undefined) return false;
  if (!WORDS_OF_OUTPUT_OF_FOOTER.has(first) || !OPT_OUT_WORDS.has(first)) return false;
  if (/^[^a-z]*[a-z]+\s+de\b/u.test(normalized) || normalized.includes("?")) {
    return isLikelyOptOut(text);
  }
  return true;
}
