

import { MAX_LOGO_SIZE } from "./logo";


export interface Box {
  readonly x: number;
  readonly y: number;
  readonly largura: number;
  readonly altura: number;
}

export interface LogoImage {
  readonly largura: number;
  readonly altura: number;

  readonly caixa: Box | null;
}


export interface ReencodeTarget {
  readonly caixa: Box | null;
  readonly escala: number;
}


export interface AdjustmentEngine {
  inspecionar(file: File): Promise<LogoImage>;

  reencodar(file: File, target: ReencodeTarget): Promise<Uint8Array<ArrayBuffer>>;
}

export interface LogoAdjustment {

  readonly arquivo: File;

  readonly ajustado: boolean;

  readonly recusar: boolean;
}


export const MAX_LOGO_WIDTH = 800;


export const MIN_LOGO_WIDTH = 512;


const WIDTH_LADDER = [MAX_LOGO_WIDTH, 640, MIN_LOGO_WIDTH];


export async function adjustLogo(
  file: File,
  engine: AdjustmentEngine,
  limit: number = MAX_LOGO_SIZE,
): Promise<LogoAdjustment> {


  if (file.size <= limit) return { arquivo: file, ajustado: false, recusar: false };

  let image: LogoImage;
  try {
    image = await engine.inspecionar(file);
  } catch {


    return { arquivo: file, ajustado: false, recusar: false };
  }

  const usableWidth = image.caixa?.largura ?? image.largura;
  const targets: ReencodeTarget[] = [{ caixa: image.caixa, escala: 1 }];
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
