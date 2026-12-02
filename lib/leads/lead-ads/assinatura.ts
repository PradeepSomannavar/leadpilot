
import { createHmac, timingSafeEqual } from "node:crypto";


export const CABECALHO_DA_ASSINATURA_DA_META = "x-hub-signature-256";


export const ATRASO_QUE_CONTA_SEGUNDOS = 300;

export type RecusaDaAssinatura = "segredo_ausente" | "assinatura_ausente" | "assinatura_invalida";


export function assinaturaDaMetaConfere(
  body: string,
  header: string | null,
  secret: string | null,
): RecusaDaAssinatura | null {
  if (secret === null || secret.trim() === "") return "segredo_ausente";
  if (header === null || header.trim() === "") return "assinatura_ausente";

  const raw = header.trim();


  const prefix = "sha256=";
  if (!raw.toLowerCase().startsWith(prefix)) return "assinatura_invalida";
  const received = raw.slice(prefix.length).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(received)) return "assinatura_invalida";

  const expected = createHmac("sha256", secret).update(body, "utf8").digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(received, "utf8");
  // `timingSafeEqual` lança em tamanhos diferentes; o regex acima já garante 64
  // caracteres dos dois lados, mas a guarda fica escrita porque um dia o formato …
  if (a.length !== b.length) return "assinatura_invalida";
  return timingSafeEqual(a, b) ? null : "assinatura_invalida";
}

export interface IdadeDoSinal {

  segundos: number | null;

  atrasada: boolean;
}


export function idadeDoSinal(
  instantOfSignal: number | null,
  now: Date,
  thresholdSeconds: number = ATRASO_QUE_CONTA_SEGUNDOS,
): IdadeDoSinal {
  if (instantOfSignal === null || !Number.isFinite(instantOfSignal) || instantOfSignal <= 0) {
    return { segundos: null, atrasada: false };
  }
  const seconds =
    Math.trunc(now.getTime() / 1000) - Math.trunc(instantOfSignal);
  return { segundos: seconds, atrasada: Math.abs(seconds) > thresholdSeconds };
}
