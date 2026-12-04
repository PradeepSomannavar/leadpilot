

import type { AlvoDeReencodagem, ImagemDeLogo, MotorDeAjuste } from "./ajuste-de-logo";


const RESIZING_QUALITY: ImageSmoothingQuality = "high";


const JPEG_QUALITY = 0.92;

async function open(file: File): Promise<ImageBitmap> {
  if (typeof createImageBitmap !== "function") {
    throw new Error("createImageBitmap unavailable in this environment");
  }
  return createImageBitmap(file);
}

interface Surface {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
}

function surface(widthLocal: number, heightLocal: number): Surface {
  const canvas = document.createElement("canvas");
  canvas.width = widthLocal;
  canvas.height = heightLocal;
  const ctx = canvas.getContext("2d");


  if (!ctx) throw new Error("getContext(2d) unavailable in this environment");
  return { canvas, ctx };
}

function typeOf(file: File): "image/png" | "image/jpeg" {
  return file.type === "image/jpeg" ? "image/jpeg" : "image/png";
}


async function encode(
  canvas: HTMLCanvasElement,
  type: "image/png" | "image/jpeg",
): Promise<Uint8Array<ArrayBuffer>> {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, type, type === "image/jpeg" ? JPEG_QUALITY : undefined),
  );
  if (!blob) throw new Error(`toBlob didn't return ${type}`);
  return new Uint8Array(await blob.arrayBuffer());
}

export const lonaDoNavegador: MotorDeAjuste = {
  async inspecionar(file: File): Promise<ImagemDeLogo> {
    const bitmap = await open(file);
    try {


      const { width: widthLocal, height: heightLocal } = bitmap;
      const { ctx } = surface(widthLocal, heightLocal);
      ctx.drawImage(bitmap, 0, 0);


      const { data } = ctx.getImageData(0, 0, widthLocal, heightLocal);
      let minX = widthLocal;
      let minY = heightLocal;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < heightLocal; y++) {
        for (let x = 0; x < widthLocal; x++) {
          if (data[(y * widthLocal + x) * 4 + 3] === 0) continue;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }


      const withoutMargin =
        maxX < 0 || (minX === 0 && minY === 0 && maxX === widthLocal - 1 && maxY === heightLocal - 1);
      return {
        largura: widthLocal,
        altura: heightLocal,
        caixa: withoutMargin
          ? null
          : { x: minX, y: minY, largura: maxX - minX + 1, altura: maxY - minY + 1 },
      };
    } finally {
      bitmap.close();
    }
  },

  async reencodar(file: File, target: AlvoDeReencodagem): Promise<Uint8Array<ArrayBuffer>> {
    const bitmap = await open(file);
    try {
      const origin = target.caixa ?? { x: 0, y: 0, largura: bitmap.width, altura: bitmap.height };
      const widthLocal = Math.max(1, Math.round(origin.largura * target.escala));
      const heightLocal = Math.max(1, Math.round(origin.altura * target.escala));
      const { canvas, ctx } = surface(widthLocal, heightLocal);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = RESIZING_QUALITY;


      ctx.drawImage(
        bitmap,
        origin.x,
        origin.y,
        origin.largura,
        origin.altura,
        0,
        0,
        widthLocal,
        heightLocal,
      );
      return await encode(canvas, typeOf(file));
    } finally {
      bitmap.close();
    }
  },
};
