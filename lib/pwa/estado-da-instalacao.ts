
export type EstadoDoApp =
  | "sem-https"
  | "instalado"
  | "iphone-embutido"
  | "android-embutido"
  | "sem-sw"
  | "iphone"
  | "iphone-outro-navegador"
  | "android-botao"
  | "android-menu"
  | "outro";

export interface AmbienteDoAparelho {
  readonly seguro: boolean;
  readonly standalone: boolean;
  readonly swOk: boolean;
  readonly ua: string;
  readonly plataforma: string;
  readonly toques: number;
  /** `navigator.userAgentData.mobile`. */
  readonly celularPelaDica: boolean;
  /** `(pointer: coarse)`. */
  readonly dedo: boolean;
  readonly temPedido: boolean;
}

const EMBEDDED = /\b(Instagram|FBAN|FBAV|Line)\b|\/(FBIOS|FB_IAB)|; wv\)/;
const OTHER_BROWSER_OF_IPHONE = /\b(CriOS|FxiOS|EdgiOS)\//;

export function estadoDoApp(a: AmbienteDoAparelho): EstadoDoApp {
  if (!a.seguro) return "sem-https";
  if (a.standalone) return "instalado";
  const iphone = /iPhone|iPad|iPod/.test(a.ua) || (a.plataforma === "MacIntel" && a.toques > 1);
  const embedded = EMBEDDED.test(a.ua);
  if (iphone && embedded) return "iphone-embutido";
  const android = /Android/.test(a.ua) || a.celularPelaDica || (a.dedo && !iphone);
  if (android && embedded) return "android-embutido";
  if (!a.swOk) return "sem-sw";
  if (iphone) return OTHER_BROWSER_OF_IPHONE.test(a.ua) ? "iphone-outro-navegador" : "iphone";
  if (a.temPedido) return "android-botao";
  if (android) return "android-menu";
  return "outro";
}
