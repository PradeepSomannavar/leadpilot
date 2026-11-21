/**
 * Ajustar o logo NO NAVEGADOR — recortar a margem transparente e, se ainda não
 * couber, reduzir a largura — antes de deixar o teto de 512 KB decidir.
 */

import { TAMANHO_MAXIMO_DO_LOGO } from "./logo";

/** Um retângulo em pixels, já dentro da imagem. */
export interface Caixa {
  readonly x: number;
  readonly y: number;
  readonly largura: number;
  readonly altura: number;
}

export interface ImagemDeLogo {
  readonly largura: number;
  readonly altura: number;
  /**
   * O menor retângulo com algum pixel de alfa > 0 — as bordas 100%
   * transparentes que sobraram em volta do logo.
   */
  readonly caixa: Caixa | null;
}

/** O que o motor deve produzir: recortar na `caixa` e escalar por `escala` (1 = tamanho nativo). */
export interface AlvoDeReencodagem {
  readonly caixa: Caixa | null;
  readonly escala: number;
}

/**
 * Quem DE FATO lê e regrava pixels — o `<canvas>` no navegador, o PNG do teste
 * na suíte. As duas funções podem falhar;
 */
export interface MotorDeAjuste {
  inspecionar(arquivo: File): Promise<ImagemDeLogo>;
  /**
   * `Uint8Array<ArrayBuffer>` e não `Uint8Array`: os bytes vão direto para um
   * `File` (`BlobPart`), e desde o TS 5.7 o `Uint8Array` genérico é …
   */
  reencodar(arquivo: File, alvo: AlvoDeReencodagem): Promise<Uint8Array<ArrayBuffer>>;
}

export interface AjusteDeLogo {
  /** O arquivo a subir no `FormData`. É o ORIGINAL quando `recusar` é verdadeiro. */
  readonly arquivo: File;
  /** Passou pelo canvas — é um arquivo reencodado, não o que a pessoa escolheu. */
  readonly ajustado: boolean;
  /** Não coube no teto nem depois do ajuste: NÃO subir, e dizer a frase da recusa. */
  readonly recusar: boolean;
}

/**
 * A largura máxima que a reduce segue: a própria issue aponta ~800 px como o
 * suficiente para os dois lugares onde o logo aparece (barra lateral e cartão …
 */
export const LARGURA_MAXIMA_DO_LOGO = 800;

/**
 * O PISO: abaixo desta largura o logo do cartão de login (400 px CSS, com DPR 2)
 * já sairia borrado.
 */
export const LARGURA_MINIMA_DO_LOGO = 512;

/**
 * A escada de larguras, em ordem: 800 → 640 → 512 (razão 0.8, terminando no
 * piso). Fixa, e não calculada a partir do tamanho medido, de propósito:
 */
const ESCADA_DE_LARGURAS = [LARGURA_MAXIMA_DO_LOGO, 640, LARGURA_MINIMA_DO_LOGO];

/** O logo pronto para enviar — ou a recusa antes de subir. */
export async function ajustarLogo(
  arquivo: File,
  motor: MotorDeAjuste,
  limite: number = TAMANHO_MAXIMO_DO_LOGO,
): Promise<AjusteDeLogo> {
  // O caminho comum: logo dentro do teto não é tocado. "Não piorar o que já
  // está bom" é byte idêntico, não um reencode que troca nitidez por nada.
  if (arquivo.size <= limite) return { arquivo, ajustado: false, recusar: false };

  let imagem: ImagemDeLogo;
  try {
    imagem = await motor.inspecionar(arquivo);
  } catch {
    // Sem decodificador no ambiente (ou arquivo que o navegador não abre): o
    // original vai ao servidor e a recusa é a de sempre.
    return { arquivo, ajustado: false, recusar: false };
  }

  const larguraUtil = imagem.caixa?.largura ?? imagem.largura;
  const alvos: AlvoDeReencodagem[] = [{ caixa: imagem.caixa, escala: 1 }];
  for (const largura of ESCADA_DE_LARGURAS) {
    if (largura >= larguraUtil) continue; // reduzir para algo maior ou igual não é reduzir
    alvos.push({ caixa: imagem.caixa, escala: largura / larguraUtil });
  }

  let mediuAlgumBytes = false;
  for (const alvo of alvos) {
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = await motor.reencodar(arquivo, alvo);
    } catch {
      continue; // esta tentativa não deu; a próxima pode dar
    }
    mediuAlgumBytes = true;
    if (bytes.length > limite) continue;
    return {
      arquivo: new File([bytes], arquivo.name, { type: arquivo.type || "image/png" }),
      ajustado: true,
      recusar: false,
    };
  }

  // Ou não houve tentativa nenhuma que produzisse bytes (motor quebrado → deixa
  // o servidor decidir), ou todas passaram do teto até o piso (cabeçalho capenga …
  return { arquivo, ajustado: false, recusar: mediuAlgumBytes };
}
