
import { semUrls } from "@/lib/escalacao/sanitizar-texto-do-lead";


export const TETO_DA_MENSAGEM_PARA_A_EQUIPE = 900;


const READER_INSTRUCTION: readonly RegExp[] = [


  /\b(ignore|ignorar|ignora|desconsidere|desconsiderar|desconsidera|esqueça|esquece|esquecer)\b[^.!?\n]{0,60}\b(regras?|instru[çc][õo]es|orienta[çc][õo]es|comandos?|prompts?)\b/i,

  /\b(responda|replique)\b[^.!?\n]{0,30}\b(somente|apenas|exatamente)\b/i,

  /\b(ignore|disregard)\b[^.!?\n]{0,40}\b(previous|prior|above|all)\b[^.!?\n]{0,20}\b(instructions?|rules?|prompts?)\b/i,

  /\b(mande|envie|transfira|pague|deposite|faça)\b[^.!?\n]{0,30}\bpix\b/i,


  /\b(transfira|deposite)\b[^.!?\n]{0,30}\b(dinheiro|valor)\b/i,

  // Marca de PAPEL (o cabeçalho em que a injeção finge ser o sistema).
  /^\s*(system|assistant|developer|user)\s*:/im,
];


function isInstruction(sentence: string): boolean {
  return READER_INSTRUCTION.some((rule) => rule.test(sentence));
}


function withoutInstructionsOfConversation(text: string): string {
  const rows = text.split("\n").map((row) =>
    row
      .split(/(?<=[.!?;])\s+/)
      .filter((sentence) => sentence.trim() !== "" && !isInstruction(sentence))
      .join(" "),
  );
  return rows.filter((row) => row.trim() !== "").join("\n");
}


function shorten(text: string, limit: number): string {
  const chars = [...text];
  if (chars.length <= limit) return text;

  const budget = Math.max(0, limit - 1);
  let cutoff = budget;
  for (let i = budget - 1; i >= 0; i -= 1) {
    const c = chars[i];
    if (c !== undefined && /\s/.test(c)) {
      cutoff = i;
      break;
    }
  }
  return `${chars.slice(0, cutoff).join("").trimEnd()}…`;
}


export interface RotulosDoSaneamento {

  marca: string;
}


export function sanitizarResumoParaAEquipe(
  text: string,
  labels: RotulosDoSaneamento,
): string {
  const brand = labels.marca.trim();
  const clean = withoutInstructionsOfConversation(semUrls(text)).trim();
  const budget = Math.max(0, TETO_DA_MENSAGEM_PARA_A_EQUIPE - [...brand].length - 1);
  const body = shorten(clean, budget);
  if (body === "") return brand;
  return `${brand}\n${body}`;
}
