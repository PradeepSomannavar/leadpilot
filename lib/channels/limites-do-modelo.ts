
export const LIMITES_DO_MODELO = {
  corpo: 1024,
  cabecalhoTexto: 60,
  rodape: 60,
  textoDoBotao: 25,
  urlDoBotao: 2000,
  botoes: 10,
  imagemDoCabecalho: 5 * 1024 * 1024,
} as const;

export type CampoDoModelo = keyof typeof LIMITES_DO_MODELO | "exemploDaVariavel";

export interface ProblemaDoModelo {
  campo: CampoDoModelo;
  atual: number;
  limite: number;
  excesso: number;
  botao?: number;
  variavel?: number;
}

export interface ModeloParaMedir {
  corpo?: string | null;
  cabecalhoTexto?: string | null;
  cabecalhoImagemBytes?: number | null;
  rodape?: string | null;
  botoes?: ReadonlyArray<{ texto?: string | null; url?: string | null }> | null;
  exemplos?: ReadonlyArray<string | null | undefined> | null;
}

const size = (text: string | null | undefined): number => (text ?? "").length;

export function numerosDoCorpo(textLocal: string | null | undefined): number[] {
  const matches = [...(textLocal ?? "").matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
  return [...new Set(matches)].sort((a, b) => a - b);
}

export function variaveisSemExemplo(
  body: string | null | undefined,
  examples: ReadonlyArray<string | null | undefined> | null | undefined,
): number[] {
  const numbers = numerosDoCorpo(body);
  if (numbers.length === 0) return [];
  const largest = numbers[numbers.length - 1]!;
  const missing: number[] = [];
  for (let n = 1; n <= largest; n += 1) {
    const sample = examples?.[n - 1];
    if (typeof sample !== "string" || sample.trim() === "") missing.push(n);
  }
  return missing;
}

export function problemasDoModelo(template: ModeloParaMedir): ProblemaDoModelo[] {
  const problems: ProblemaDoModelo[] = [];

  const measure = (field: keyof typeof LIMITES_DO_MODELO, current: number) => {
    const limit = LIMITES_DO_MODELO[field];
    if (current > limit) problems.push({ campo: field, atual: current, limite: limit, excesso: current - limit });
  };

  measure("corpo", size(template.corpo));
  measure("cabecalhoTexto", size(template.cabecalhoTexto));
  if (typeof template.cabecalhoImagemBytes === "number") {
    measure("imagemDoCabecalho", template.cabecalhoImagemBytes);
  }
  measure("rodape", size(template.rodape));

  const buttons = template.botoes ?? [];
  buttons.forEach((button, i) => {
    const index = i + 1;
    const limitOfText = LIMITES_DO_MODELO.textoDoBotao;
    const textLocal2 = size(button.texto);
    if (textLocal2 > limitOfText) {
      problems.push({
        campo: "textoDoBotao",
        atual: textLocal2,
        limite: limitOfText,
        excesso: textLocal2 - limitOfText,
        botao: index,
      });
    }
    const url = button.url;
    if (typeof url === "string") {
      const limitOfUrl = LIMITES_DO_MODELO.urlDoBotao;
      if (url.length > limitOfUrl) {
        problems.push({
          campo: "urlDoBotao",
          atual: url.length,
          limite: limitOfUrl,
          excesso: url.length - limitOfUrl,
          botao: index,
        });
      }
    }
  });
  measure("botoes", buttons.length);

  for (const variable of variaveisSemExemplo(template.corpo, template.exemplos)) {
    problems.push({ campo: "exemploDaVariavel", atual: 0, limite: 1, excesso: 1, variavel: variable });
  }

  return problems;
}

const MESSAGES: Record<CampoDoModelo, string> = {
  corpo: "The template body has {atual} characters and Meta's limit is {limite}.",
  cabecalhoTexto: "The text header has {atual} characters and Meta's limit is {limite}.",
  imagemDoCabecalho: "The header image exceeds Meta's 5 MB limit.",
  rodape: "The footer has {atual} characters and Meta's limit is {limite}.",
  textoDoBotao: "The text of button {botao} has {atual} characters and Meta's limit is {limite}.",
  urlDoBotao: "The address of button {botao} has {atual} characters and Meta's limit is {limite}.",
  botoes: "The template has {atual} buttons and Meta's limit is {limite}.",
  exemploDaVariavel:
    "Body variable {variavel} has no example. Meta's review requires a sample value for each variable.",
};

export function textoDoProblema(
  problem: ProblemaDoModelo,
  translate: (textLocal3: string) => string,
): string {
  return translate(MESSAGES[problem.campo])
    .replace("{atual}", String(problem.atual))
    .replace("{limite}", String(problem.limite))
    .replace("{botao}", String(problem.botao ?? 0))
    .replace("{variavel}", String(problem.variavel ?? 0));
}
