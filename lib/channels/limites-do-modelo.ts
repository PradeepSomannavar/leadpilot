/** OS LIMITES DO MODELO DE MENSAGEM, medidos ANTES do envio (#3635). */

/** Os limites da plataforma, por campo do modelo. */
export const LIMITES_DO_MODELO = {
  /** Corpo da mensagem. */
  corpo: 1024,
  /** Cabeçalho de TEXTO (o de mídia não tem texto). */
  cabecalhoTexto: 60,
  rodape: 60,
  /** Rótulo de um botão — vale para resposta rápida, link e telefone. */
  textoDoBotao: 25,
  urlDoBotao: 2000,
  /** Teto de botões do MODELO. É o da plataforma (10), e não o da tela: */
  botoes: 10,
  /** Imagem do cabeçalho, em bytes (5 MB). */
  imagemDoCabecalho: 5 * 1024 * 1024,
} as const;

/** Os campos que a régua mede. `exemploDaVariavel` não é tamanho: é exigência. */
export type CampoDoModelo = keyof typeof LIMITES_DO_MODELO | "exemploDaVariavel";

/**
 * Um problema do modelo. Sempre no formato `{ campo, atual, limite, excesso }`,
 * e a lista vazia significa "pode enviar".
 */
export interface ProblemaDoModelo {
  campo: CampoDoModelo;
  /** O que o modelo tem hoje, na unidade do campo (caracteres, bytes, itens). */
  atual: number;
  limite: number;
  /** `atual - limite`, sempre positivo. */
  excesso: number;
  /** Índice 1-based do botão, quando o problema é de UM botão. */
  botao?: number;
  /** Número da variável `{{n}}`, quando o problema é de UMA variável. */
  variavel?: number;
}

/** O que se mede: o texto que vai ser enviado à plataforma. */
export interface ModeloParaMedir {
  corpo?: string | null;
  cabecalhoTexto?: string | null;
  /** Só quando o tamanho do arquivo é conhecido (o upload já sabe). */
  cabecalhoImagemBytes?: number | null;
  rodape?: string | null;
  botoes?: ReadonlyArray<{ texto?: string | null; url?: string | null }> | null;
  /** As amostras na ordem de `{{1}}`… (`example.body_text[0]`). */
  exemplos?: ReadonlyArray<string | null | undefined> | null;
}

const tamanho = (texto: string | null | undefined): number => (texto ?? "").length;

/** Os números de variável que o corpo usa, DISTINTOS e em ordem crescente. */
export function numerosDoCorpo(texto: string | null | undefined): number[] {
  const achados = [...(texto ?? "").matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
  return [...new Set(achados)].sort((a, b) => a - b);
}

/** Os números de variável que estão SEM exemplo. */
export function variaveisSemExemplo(
  corpo: string | null | undefined,
  exemplos: ReadonlyArray<string | null | undefined> | null | undefined,
): number[] {
  const numeros = numerosDoCorpo(corpo);
  if (numeros.length === 0) return [];
  const maior = numeros[numeros.length - 1]!;
  const faltando: number[] = [];
  for (let n = 1; n <= maior; n += 1) {
    const amostra = exemplos?.[n - 1];
    if (typeof amostra !== "string" || amostra.trim() === "") faltando.push(n);
  }
  return faltando;
}

/** TUDO o que a plataforma recusaria — ou lista vazia. */
export function problemasDoModelo(modelo: ModeloParaMedir): ProblemaDoModelo[] {
  const problemas: ProblemaDoModelo[] = [];

  const medir = (campo: keyof typeof LIMITES_DO_MODELO, atual: number) => {
    const limite = LIMITES_DO_MODELO[campo];
    if (atual > limite) problemas.push({ campo, atual, limite, excesso: atual - limite });
  };

  medir("corpo", tamanho(modelo.corpo));
  medir("cabecalhoTexto", tamanho(modelo.cabecalhoTexto));
  if (typeof modelo.cabecalhoImagemBytes === "number") {
    medir("imagemDoCabecalho", modelo.cabecalhoImagemBytes);
  }
  medir("rodape", tamanho(modelo.rodape));

  const botoes = modelo.botoes ?? [];
  botoes.forEach((botao, i) => {
    const indice = i + 1;
    const limiteDoTexto = LIMITES_DO_MODELO.textoDoBotao;
    const texto = tamanho(botao.texto);
    if (texto > limiteDoTexto) {
      problemas.push({
        campo: "textoDoBotao",
        atual: texto,
        limite: limiteDoTexto,
        excesso: texto - limiteDoTexto,
        botao: indice,
      });
    }
    const url = botao.url;
    if (typeof url === "string") {
      const limiteDaUrl = LIMITES_DO_MODELO.urlDoBotao;
      if (url.length > limiteDaUrl) {
        problemas.push({
          campo: "urlDoBotao",
          atual: url.length,
          limite: limiteDaUrl,
          excesso: url.length - limiteDaUrl,
          botao: indice,
        });
      }
    }
  });
  medir("botoes", botoes.length);

  // Por último a exigência de amostra: ela não é tamanho, mas também barra o
  // envio — e é a que mais reprovava, porque o formulário nem pedia o exemplo.
  for (const variavel of variaveisSemExemplo(modelo.corpo, modelo.exemplos)) {
    problemas.push({ campo: "exemploDaVariavel", atual: 0, limite: 1, excesso: 1, variavel });
  }

  return problemas;
}

/** A frase que vai para a tela, no idioma de quem está lendo. */
const MENSAGENS: Record<CampoDoModelo, string> = {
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

/** A mensagem do problema, traduzida pelo tradutor recebido. */
export function textoDoProblema(
  problema: ProblemaDoModelo,
  traduzir: (texto: string) => string,
): string {
  return traduzir(MENSAGENS[problema.campo])
    .replace("{atual}", String(problema.atual))
    .replace("{limite}", String(problema.limite))
    .replace("{botao}", String(problema.botao ?? 0))
    .replace("{variavel}", String(problema.variavel ?? 0));
}
