

import { TAMANHO_MAXIMO_DO_LOGO } from "./logo";


export interface Caixa {
  readonly x: number;
  readonly y: number;
  readonly largura: number;
  readonly altura: number;
}

export interface ImagemDeLogo {
  readonly largura: number;
  readonly altura: number;

  readonly caixa: Caixa | null;
}


export interface AlvoDeReencodagem {
  readonly caixa: Caixa | null;
  readonly escala: number;
}


export interface MotorDeAjuste {
  inspecionar(file: File): Promise<ImagemDeLogo>;

  reencodar(file: File, target: AlvoDeReencodagem): Promise<Uint8Array<ArrayBuffer>>;
}

export interface AjusteDeLogo {

  readonly arquivo: File;

  readonly ajustado: boolean;

  readonly recusar: boolean;
}


export const LARGURA_MAXIMA_DO_LOGO = 800;


export const LARGURA_MINIMA_DO_LOGO = 512;


const WIDTH_LADDER = [LARGURA_MAXIMA_DO_LOGO, 640, LARGURA_MINIMA_DO_LOGO];


export async function ajustarLogo(
  file: File,
  engine: MotorDeAjuste,
  limit: number = TAMANHO_MAXIMO_DO_LOGO,
): Promise<AjusteDeLogo> {


  if (file.size <= limit) return { arquivo: file, ajustado: false, recusar: false };

  let image: ImagemDeLogo;
  try {
    image = await engine.inspecionar(file);
  } catch {


    return { arquivo: file, ajustado: false, recusar: false };
  }

  const usableWidth = image.caixa?.largura ?? image.largura;
  const targets: AlvoDeReencodagem[] = [{ caixa: image.caixa, escala: 1 }];
  for (const width of WIDTH_LADDER) {
    if (width >= usableWidth) continue;
    targets.push({ caixa: image.caixa, escala: width / usableWidth });
  }

  let measuredAnyBytes = false;
  for (const target of targets) {
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = await engine.reencodar(file, target);
    } catch {
      continue;
    }
    measuredAnyBytes = true;
    if (bytes.length > limit) continue;
    return {
      arquivo: new File([bytes], file.name, { type: file.type || "image/png" }),
      ajustado: true,
      recusar: false,
    };
  }



  return { arquivo: file, ajustado: false, recusar: measuredAnyBytes };
}
