


const TARGET_WORDS = [
  "equipe",
  "time",
  "setor",
  "responsavel",
  "responsaveis",
  "pessoal",
  "especialista",
  "especialistas",
  "atendente",
  "atendentes",
  "gerente",
  "supervisor",
  "departamento",
] as const;
const TARGET_WORD_SET = new Set<string>(TARGET_WORDS);
const TARGET = `(?:${TARGET_WORDS.join("|")})`;


const gap = (n: number): string => `[^.!?\\n]{0,${n}}?`;


function buildActionPatterns(target: string): RegExp[] {
  return [

    new RegExp(`\\b(?:encaminh|repass|transfer|acion|escal|direcion|pass|cham)\\w*${gap(20)}\\b${target}\\b`),


    new RegExp(
      `\\b(?:encaminh|repass|transfer|acion|escal|direcion|pass|cham)\\w*${gap(30)}` +
        `\\b(?:pra|para|pro|com)\\b${gap(8)}\\b(?:eles|elas)\\b${gap(25)}` +
        `\\b(?:resolv|retorn|respond|liber|analis|verific|cuid|assum|atend|aprov|confirm|contat|ajud)\\w*`,
    ),


    new RegExp(`\\b(?:verific|fal|confer|confirm|consult|alinh|valid|chec)\\w*${gap(15)}\\bcom\\b${gap(15)}\\b${target}\\b`),

    new RegExp(`\\b(?:ped|solicit)\\w*${gap(12)}\\b(?:pra|para|pro|ao|aos|a|as|com)\\b${gap(10)}\\b${target}\\b`),

    new RegExp(
      `\\bquem\\b${gap(15)}\\b(?:resolv|cuid|respond|decid|aprov|liber|atend)\\w*${gap(20)}` +
        `(?:\\b(?:nosso|nossa|nossos|nossas|o|a|os|as)\\b\\s*)?${target}\\b`,
    ),


    new RegExp(
      `\\b(?:est[aá]|ficou|fica|segue)\\b${gap(10)}\\bem\\b\\s+an[aá]lise\\b${gap(20)}` +
        `\\b(?:com|pela|pelo|do|da|na|no)\\b${gap(10)}\\b${target}\\b`,
    ),

    new RegExp(
      `(?:^|[.!?\\n]\\s*)(?:(?:pronto|ok|certo|feito|perfeito)\\s*[,!]?\\s*)?(?:(?:eu\\s+)?(?:ja\\s+)?` +
        `(?:encaminhei|repassei|transferi|acionei|escalei)|(?:ja\\s+)?(?:encaminhad|repassad|transferid|acionad|escalad)[oa])` +
        `(?:\\s+(?:aqui|agora|internamente))?\\s*(?:[.!]|$)`,
    ),


    new RegExp(
      `\\b${target}\\b${gap(20)}\\b(?:vai|vao|vamos|vou|ira|irao|pode|podem)\\b${gap(12)}` +
        `(?:\\b(?:te|lhe|se|nos)\\b\\s*)?` +
        `(?:atender|atende|atendem|atendam|assumir|assume|assumem|assumam|` +
        `entrar em contato|entra em contato|entram em contato|contatar|contata|contatam)`,
    ),
  ];
}


function buildReturnPatterns(target: string): RegExp[] {
  return [


    new RegExp(
      `\\b${target}\\b${gap(20)}\\b(?:vai|vao|ira|irao|pode|podem|poderao)\\b${gap(10)}` +
        `(?:\\b(?:te|lhe|se|nos)\\b\\s*)?(?:resolv|retorn|respond|liber|analis|verific|cuid|assum|atend|entr|aprov|confirm|contat|ajud)\\w*`,
    ),

    new RegExp(
      `\\b(?:assim que|assim q|quando|depois que|logo que|apos)\\b${gap(12)}` +
        `\\b(?:liber|aprov|autoriz|respond|retorn|verific|analis|resolv|confirm)(?:ar|er)em\\b`,
    ),
  ];
}


function buildPatterns(target: string): RegExp[] {
  return [...buildActionPatterns(target), ...buildReturnPatterns(target)];
}


const PATTERNS: readonly RegExp[] = buildPatterns(TARGET);
const ACTION_PATTERNS: readonly RegExp[] = buildActionPatterns(TARGET);


function normalize(body: string): string {
  return body
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}


function escapeRegex(word: string): string {
  return word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}


const CONTENT_FREE_ACKNOWLEDGMENTS = new Set([
  "entendi",
  "entendido",
  "certo",
  "claro",
  "ok",
  "combinado",
  "anotado",
  "perfeito",
  "beleza",
  "tudo bem",
  "tudo certo",
  "sem problema",
  "sem problemas",
]);

function isContentFreeAcknowledgment(phrase: string): boolean {
  const parts = phrase.split(",").map((p) => p.replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim());
  return parts.every((p) => CONTENT_FREE_ACKNOWLEDGMENTS.has(p));
}

function onlyRequestsConsent(text: string): boolean {
  const all = text.split(/(?<=[.!?\n])/).map((f) => f.trim()).filter(Boolean);
  const phrases = all.length > 1 && isContentFreeAcknowledgment(all[0] ?? "") ? all.slice(1) : all;
  return phrases.length > 0 && phrases.every((f) =>
    f.endsWith("?") &&
    /^(?:(?:voce|vc)\s+)?(?:quer|gostaria|prefere|deseja|autoriza|posso|podemos)\b/.test(f) &&
    /\b(?:encaminh|transfer|pass|fal|consult|verific|cham)\w*/.test(f) &&
    !/\b(?:ja|vou|vamos|vai|vao|ira|irao|transferi|encaminhei|registrei|acabei)\b/.test(f) &&
    !/\b(?:hoje|amanha|agora|logo|ate|minutos?|horas?|semana|dias?|\d+\s*h|\d{1,2}:\d{2})\b/.test(f) &&
    !/\b(?:te|lhe)\s+(?:lig|retorn|respond|contat|procur|cham|d[ae])\w*|\bretorn\w*|\bentr\w*\s+em\s+contato/.test(f));
}


export function detectHumanPromise(body: string, extraHumanNames?: readonly string[]): boolean {
  return evaluateFamilies(body, extraHumanNames, buildPatterns, PATTERNS);
}


function tenantTarget(extraHumanNames?: readonly string[]): string | null {
  if (extraHumanNames === undefined || extraHumanNames.length === 0) return null;
  const names = Array.from(
    new Set(
      extraHumanNames
        .map((w) => normalize(w).trim())
        .filter((w) => /^[a-z]{3,}$/.test(w) && !TARGET_WORD_SET.has(w)),
    ),
  );
  if (names.length === 0) return null;
  return `(?:${TARGET_WORDS.join("|")}|${names.map(escapeRegex).join("|")})`;
}

function evaluateFamilies(
  body: string,
  extraHumanNames: readonly string[] | undefined,
  family: (target: string) => RegExp[],
  compiled: readonly RegExp[],
): boolean {
  if (body.trim() === "") return false;
  const text = normalize(body);
  if (onlyRequestsConsent(text)) return false;
  const target = tenantTarget(extraHumanNames);
  return (target === null ? compiled : family(target)).some((re) => re.test(text));
}


export function detectHumanHandoffPromise(
  body: string,
  extraHumanNames?: readonly string[],
): boolean {
  return evaluateFamilies(body, extraHumanNames, buildActionPatterns, ACTION_PATTERNS);
}
