/**
 * Detector determinístico de SINAL DE URGÊNCIA/SEGURANÇA na mensagem do lead — usado
 * SÓ para decidir prioridade de alerta humano quando o turno é adiado por cap de …
 */

const URGENCY_PATTERN = new RegExp(
  '\\b(urgente|urgencia|emergencia|socorro|risco de vida|perigo|perigoso|' +
    'urgent|urgency|emergency|life[- ]threatening|danger|dangerous)\\b|' +
    '\\b(need help now|send help|immediate help)\\b|' +
    '\\b(caught|catching|got)\\s+fire\\b|\\bfire\\b|\\bsmoke\\b|\\bburning smell\\b|' +
    '\\b(smell|smells|smelling)\\s+(something\\s+)?burning\\b|' +
    '\\bsparks?\\b|\\belectric shock\\b|\\bgas leak\\b|' +
    '\\b(can\\s*not|cannot|can\\x27t|unable to)\\s+breathe\\b|\\bfainted\\b|\\bunconscious\\b|\\bbleeding\\b|' +
    '\\b(brakes?\\s+(do not|don\\x27t|does not|doesn\\x27t)\\s+work|no brakes)\\b|' +
    '\\b(overheating|overheating badly|getting dangerously hot)\\b|' +
    '\\bpeg(ou|ando)\\s+fogo\\b|\\bincendio\\b|\\bfuma[cç]a\\b|\\bcheiro de queimado\\b|' +
    '\\bfa[íi]sca\\b|\\bchoque\\s+el[eé]trico\\b|\\bvazamento de g[aá]s\\b|' +
    '\\bn[aã]o\\s+(consigo|consegue|est[aá])\\s+respirando?\\b|\\bdesmaiou\\b|\\bsangrando\\b|' +
    '\\bsem\\s+freio\\b|\\bfreio\\s+n[aã]o\\s+(funciona|pega|segura)\\b|\\baquecendo\\s+muito\\b|' +
    '\\baquecimento\\s+anormal\\b',
  'i',
);

/** Normaliza minúsculas + sem diacríticos, mesma disciplina de `human-promise.ts`. */
function normalize(body: string): string {
  return body
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/**
 * True se o texto do lead bate um sinal de urgência/segurança. Vazio/whitespace =
 * false.
 */
export function detectUrgencySignal(body: string): boolean {
  if (body.trim() === '') return false;
  return URGENCY_PATTERN.test(normalize(body));
}
