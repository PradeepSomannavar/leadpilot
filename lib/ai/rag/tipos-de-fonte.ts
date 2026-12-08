


export type SourceInputMethod =

  | "texto_colado"
  /**
   * A pessoa envia um arquivo OU cola um texto corrido.
   *
   * Os dois caminhos terminam iguais de propósito: o texto colado é guardado
   * como arquivo `.md` e segue a mesma rota de extração. Um segundo destino para
   * "texto que não é pergunta/resposta" seria uma tabela a mais para manter, e a
   * pessoa que cola a política de troca não quer saber a diferença.
   */
  | "arquivo_ou_texto"
  /** Uma rotina do sistema alimenta sozinha; não há o que colar. */
  | "automatico";

export interface SourceType {
  id: string;

  rotulo: string;

  oQueE: string;
  comoSePreenche: SourceInputMethod;

  comoChega?: string;
}

export const SOURCE_TYPES = [
  {
    id: "faq",
    rotulo: "Questions and answers",
    oQueE:
      "The questions that come up again and again, with the answer ready. It's the format the agent cites best, because each answer arrives whole.",
    comoSePreenche: "texto_colado",
  },
  {
    id: "documento",
    rotulo: "Document",
    oQueE:
      "A text from your business — exchange policy, price list, manual, contract. Upload the file (PDF, Markdown, CSV, or text) or paste the content.",
    comoSePreenche: "arquivo_ou_texto",
  },
  {
    id: "conversas",
    rotulo: "Previous conversations",
    oQueE:
      "Resolved conversations that someone marked as reusable, with personal data removed.",
    comoSePreenche: "automatico",
    comoChega:
      "Added automatically: resolved conversations someone marks as reusable by the AI are anonymized and indexed in batches.",
  },
  {
    id: "catalogo",
    rotulo: "Product catalog",
    oQueE: "The products synced from your store, with price, description, and availability.",
    comoSePreenche: "automatico",
    comoChega:
      "Added automatically: products come from syncing with your store, not from content typed here.",
  },
] as const satisfies readonly SourceType[];



export type SourceTypeId = (typeof SOURCE_TYPES)[number]["id"];


export const SOURCE_TYPE_IDS = SOURCE_TYPES.map((t) => t.id) as unknown as readonly [
  SourceTypeId,
  ...SourceTypeId[],
];

export const SOURCE_TYPE_BY_ID: ReadonlyMap<string, SourceType> = new Map(
  SOURCE_TYPES.map((t) => [t.id, t]),
);


export function canonicalizeSourceType(raw: string): SourceTypeId | null {
  const t = raw.trim().toLowerCase();
  switch (t) {
    case "faq":
      return "faq";
    case "documento":
    case "policy":
      return "documento";
    case "conversas":
    case "conversations":
    case "conversation":
      return "conversas";
    case "catalogo":
    case "catalog":
    case "nuvemshop_catalog":
      return "catalogo";
    default:
      return null;
  }
}


export function typeLabel(id: string): string {
  return SOURCE_TYPE_BY_ID.get(id)?.rotulo ?? id;
}


export function acceptsPastedText(id: string): boolean {
  const c = SOURCE_TYPE_BY_ID.get(id)?.comoSePreenche;
  return c === "texto_colado" || c === "arquivo_ou_texto";
}


export function isQuestionAndAnswer(id: string): boolean {
  return SOURCE_TYPE_BY_ID.get(id)?.comoSePreenche === "texto_colado";
}


export function acceptsFile(id: string): boolean {
  return SOURCE_TYPE_BY_ID.get(id)?.comoSePreenche === "arquivo_ou_texto";
}


export function isPopulatedByRoutine(id: string): boolean {
  return SOURCE_TYPE_BY_ID.get(id)?.comoSePreenche === "automatico";
}
