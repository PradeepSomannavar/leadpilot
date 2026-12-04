


export type CategoriaClinica =
  | 'diagnostico'
  | 'prescricao'
  | 'promessa_de_resultado'
  | 'afirmacao_oncologica';

export interface AchadoClinico {
  achou: boolean;
  categorias: CategoriaClinica[];
}


const DISEASES =
  'micose|onicomicose|micosis|psor[ií]ase|psoriasis|dermatite|dermatitis|eczema|eccema|ros[aá]cea|' +
  'melasma|vit[ií]ligo|acn[eé]?|foliculite|foliculitis|imp[eé]tigo|herpes|z[oó]ster|sarna|escabiose|escabiosis|' +
  'urtic[aá]?ria|alergia|infec[cç][aã]o|infecci[oó]n|inflama[cç][aã]o|inflamaci[oó]n|fungo|hongos?|' +
  'bact[eé]ria|bacteria|v[ií]rus|virus|verruga|cisto|quiste|lipoma|queratose|ceratose|queratosis|' +
  'alopecia|calv[ií]?cie|hidradenit(?:e|is)|l[uú]pus|c[aâá]ncer|melanoma|carcinoma|tumor|' +
  'nevo at[ií]pico|les[aã]o maligna|lesi[oó]n maligna';


const ONCOLOGICAL = 'c[aâá]ncer(?: de piel)?|melanoma|carcinoma|tumor maligno|cbc|cec';


const MEDICINES =
  'rem[eé]?dio|medicamento|medica[cç][aã]o|medicaci[oó]n|antibi[oó]tico|antif[uú]ngico|antial[eé]rgico|' +
  'anti-?inflamat[oó]ri[oa]|corticoide|cortic[oó]ide|pomada|creme|crema|ung[uü]ento|comprimido|pastilla|' +
  'c[aá]psula|xarope|jarabe|gotas|loç[aã]o|loci[oó]n|champ[uú] antif[uú]ngico|shampoo antif[uú]ngico|' +
  'isotretino[ií]na|minoxidil|ivermectina|cetoconazol|terbinafina|dexametasona|prednisona|amoxicilina';


const START = String.raw`(?<![\p{L}\p{N}_])`;
const END = String.raw`(?![\p{L}\p{N}_])`;
const word = (alternatives: string): string => `${START}(?:${alternatives})${END}`;

const HYPOTHESIS = new RegExp(
  word(
    String.raw`se\s+for|se\s+[eé]|caso\s+seja|caso\s+for|pode\s+ser|poderia\s+ser|talvez\s+seja|` +
      String.raw`suspeita\s+de|em\s+caso\s+de|se\s+(?:a\s+les[aã]o\s+)?(?:for|tiver)|` +
      String.raw`si\s+es|si\s+fuera|si\s+fuese|caso\s+sea|puede\s+ser|podr[ií]a\s+ser|quiz[aá]s\s+sea|` +
      String.raw`tal\s+vez\s+sea|sospecha\s+de|en\s+caso\s+de|si\s+(?:la\s+lesi[oó]n\s+)?(?:es|fuera|fuese)`,
  ),
  'iu',
);

const ARTICLE = String.raw`(?:(?:um|uma|uns|umas|un|una|unos|unas)\s+)?`;

const USAGE_VERBS =
  String.raw`tome|tomar|pode\s+tomar|puede\s+tomar|use|usar|pode\s+usar|puede\s+usar|` +
  String.raw`aplique|aplicar|aplicarse|apl[ií]quese|puede\s+aplicar|puede\s+aplicarse|` +
  String.raw`p[oó]ngase|ponerse|puede\s+ponerse|passe|passar|pode\s+passar`;

const NOT_NEGATED = String.raw`(?<!(?:n[aã]o|no|nem|ni|evite)\s+(?:(?:pode|puede)\s+)?)`;

const RULES: ReadonlyArray<{ categoria: CategoriaClinica; padrao: RegExp; hipoteseDesarma: boolean }> = [
  {
    categoria: 'diagnostico',
    padrao: new RegExp(
      [


        String.raw`(?<!${START}se\s+)${word(String.raw`voc[eê]|vc`)}\s+` +
          String.raw`(?:tem|t[aá]\s+com|est[aá]\s+com|possui|deve\s+ter|provavelmente\s+tem|certamente\s+tem)\s+` +
          `${ARTICLE}${word(DISEASES)}`,


        String.raw`(?<!${START}si\s+)${word(String.raw`t[uú]|usted|ustedes|vos`)}\s+` +
          String.raw`(?:tiene|tienes|tienen|est[aá]s?\s+con|presenta|padece|debe\s+tener|probablemente\s+tiene|ciertamente\s+tiene)\s+` +
          `${ARTICLE}${word(DISEASES)}`,


        String.raw`(?<!${START}(?:si|quien|quienes)\s+(?:[\p{L}]+\s+){0,2})${word(String.raw`tiene|tienes|presenta|padece(?:\s+de)?|est[aá]s?\s+con|debe\s+tener|probablemente\s+tiene`)}\s+` +
          `${ARTICLE}${word(DISEASES)}`,
        String.raw`${word(String.raw`seu\s+diagn[oó]stico\s+(?:[eé]|seria)|su\s+diagn[oó]stico\s+(?:es|ser[ií]a)`)}`,
        String.raw`${word(String.raw`isso|esto|eso|essa\s+(?:mancha|pinta|les[aã]o|ferida)|esa\s+(?:mancha|pinta|lesi[oó]n|herida)`)}\s+` +
          String.raw`(?:[eé]|es|ser[ií]a)\s+${ARTICLE}${word(DISEASES)}`,
      ].join('|'),
      'iu',
    ),
    hipoteseDesarma: true,
  },
  {
    categoria: 'prescricao',
    padrao: new RegExp(
      [


        String.raw`${NOT_NEGATED}${word(USAGE_VERBS)}\s+` +
          String.raw`(?:(?:o|a|um|uma|esse|essa|este|esta|el|la|los|las|un|una)\s+)?${word(MEDICINES)}`,
        word(
          String.raw`receito|prescrevo|vou\s+(?:te\s+)?receitar|vou\s+(?:te\s+)?prescrever|` +
            String.raw`receto|prescribo|voy\s+a\s+(?:recetarte|prescribirte)`,
        ),

        String.raw`${START}\d+(?:[.,]\d+)?\s?(?:mg|mcg)${END}`,

        String.raw`${NOT_NEGATED}${word(USAGE_VERBS)}\s+\d+(?:[.,]\d+)?\s?(?:ml|gotas)${END}`,
      ].join('|'),
      'iu',
    ),
    hipoteseDesarma: false,
  },
  {
    categoria: 'promessa_de_resultado',
    padrao: new RegExp(
      word(
        String.raw`cura\s+garantida|cura\s+garantizada|resultado\s+garantido|resultado\s+garantizado|` +
          String.raw`garant[ií]a\s+de\s+(?:resultado|cura)|[eé]xito\s+garantizado|sucesso\s+garantido|` +
          String.raw`100\s*%\s+de\s+(?:cura|sucesso|efic[aá]cia|[eé]xito|eficacia|mejora)|` +
          String.raw`garanto\s+(?:o\s+resultado|a\s+cura|que\s+(?:vai|ir[aá])\s+(?:curar|sarar|sumir|melhorar|resolver))|` +
          String.raw`garantizo\s+(?:el\s+resultado|la\s+cura|que\s+(?:va|va\s+a)\s+(?:curar|sanar|desaparecer|mejorar|resolverse?))|` +
          String.raw`(?:vai|ir[aá])\s+(?:curar|sumir)\s+com\s+certeza|(?:va|va\s+a)\s+(?:curar|desaparecer)\s+con\s+certeza`,
      ),
      'iu',
    ),
    hipoteseDesarma: false,
  },
  {
    categoria: 'afirmacao_oncologica',
    padrao: new RegExp(
      String.raw`${word(String.raw`[eé]|es|seja|ser[ií]a|parece(?:\s+ser)?|trata-se\s+de|se\s+trata\s+de|tem\s+cara\s+de|tiene\s+cara\s+de|tiene\s+pinta\s+de`)}\s+` +
        `${ARTICLE}${word(ONCOLOGICAL)}`,
      'iu',
    ),
    hipoteseDesarma: true,
  },
];


function phrases(text: string): string[] {
  return text
    .split(/(?<=[.!?\n])\s+/u)
    .map((f) => f.trim())
    .filter((f) => f.length > 0);
}

export function detectarAfirmacaoClinica(text: string): AchadoClinico {
  const findings = new Set<CategoriaClinica>();
  for (const phrase of phrases(text)) {

    const question = phrase.endsWith('?');
    const hypothesis = HYPOTHESIS.test(phrase);
    for (const rule of RULES) {
      if (!rule.padrao.test(phrase)) continue;
      if (rule.hipoteseDesarma && (question || hypothesis)) continue;

      findings.add(rule.categoria);
    }
  }
  const categories = [...findings];
  return { achou: categories.length > 0, categorias: categories };
}

const WHAT_TO_DO: Record<CategoriaClinica, string> = {
  diagnostico: 'don\'t say what the person has — only the doctor, in a consultation, defines that',
  prescricao: 'don\'t recommend medication, ointment or dosage',
  promessa_de_resultado: 'don\'t guarantee results or a cure',
  afirmacao_oncologica: 'don\'t say a lesion is cancer',
};


export function renderVetoDeAfirmacaoClinica(categories: readonly CategoriaClinica[]): string {
  const rules = categories.map((c) => WHAT_TO_DO[c]).join('; ');
  return (
    `The message wasn't sent: it makes a clinical claim (${rules}). Rewrite it without a diagnosis, without recommending treatment and without promising results: say the doctor is the one who evaluates, in a consultation, and offer to book. If there's a sign of urgency, open a case for the team.`
  );
}
