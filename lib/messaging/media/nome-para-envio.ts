
import {
  CHAVE_DO_NOME_NA_METADATA,
  INVISIVEIS_DO_NOME,
  NOME_DE_ARQUIVO_MAX,
} from "./nome-de-arquivo";


const NAME_OF_CHANNEL = "file";


const EXTENSION_BY_MIME: Record<string, string> = {
  "application/pdf": "pdf",
  "application/zip": "zip",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "text/plain": "txt",
  "text/csv": "csv",
};

function typeOfMime(mime: string | null | undefined): string {
  return (mime ?? "").split(";")[0]!.trim().toLowerCase();
}

/** O nome de reserva: legível e com a extensão que o MIME permite inferir. */
export function nomeDeReserva(mime?: string | null): string {
  const type = typeOfMime(mime);
  const extension = EXTENSION_BY_MIME[type];
  const base = type.startsWith("image/")
    ? "imagem"
    : type.startsWith("video/")
      ? "video"
      : type.startsWith("audio/")
        ? "audio"
        : "documento";
  return extension ? `${base}.${extension}` : base;
}


export function ultimoSegmentoDoCaminho(raw: string): string | null {
  const withoutQuery = raw.split(/[?#]/, 1)[0] ?? "";


  const startOfPath = withoutQuery.indexOf("/", withoutQuery.indexOf("://") + 3);
  const path =
    withoutQuery.includes("://") && startOfPath >= 0
      ? withoutQuery.slice(startOfPath)
      : withoutQuery;
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {

    decoded = path;
  }
  const parts = decoded.split(/[\\/]+/).filter((part) => part.length > 0);
  return parts[parts.length - 1] ?? null;
}


export function temExtensao(name: string): boolean {
  const point = name.lastIndexOf(".");
  if (point <= 0) return false;
  return /^[A-Za-z0-9]{1,10}$/.test(name.slice(point + 1));
}


function truncatePreservingExtension(name: string): string {
  const characters = Array.from(name);
  if (characters.length <= NOME_DE_ARQUIVO_MAX) return name;
  const cutSimple = () => characters.slice(0, NOME_DE_ARQUIVO_MAX).join("").trim();
  if (!temExtensao(name)) return cutSimple();
  const point = name.lastIndexOf(".");
  const extension = name.slice(point);
  const base = Array.from(name.slice(0, point))
    .slice(0, NOME_DE_ARQUIVO_MAX - Array.from(extension).length)
    .join("")
    .trim();
  return base ? `${base}${extension}` : cutSimple();
}

/** Nome seguro para o destinatário, ou `null` quando não sobra nome nenhum. */
export function nomeDeArquivoSeguro(rawLocal: unknown): string | null {
  if (typeof rawLocal !== "string") return null;
  const withoutInvisible = rawLocal.replace(INVISIVEIS_DO_NOME, "").trim();
  if (!withoutInvisible) return null;

  let decodedLocal = withoutInvisible;
  try {
    decodedLocal = decodeURIComponent(withoutInvisible);
  } catch {

    decodedLocal = withoutInvisible;
  }

  const withoutForbidden = decodedLocal


    .replace(/[<>:"|?*]/g, "")
    .trim();


  const parts = withoutForbidden.split(/[\\/]+/).filter((part) => part.length > 0);
  const last = parts[parts.length - 1];
  if (!last) return null;

  const withoutTraversal = last

    .replace(/\.{2,}/g, ".")


    .replace(/^\.+/, "")
    .replace(/\.+$/, "")
    .trim();
  if (!withoutTraversal) return null;

  const truncated = truncatePreservingExtension(withoutTraversal);
  return truncated ? truncated : null;
}

export interface NomeDoDocumentoParaEnvio {

  nomeExplicito?: unknown;

  metadata?: unknown;

  url?: string | null;

  mime?: string | null;
}


export function nomeDoDocumentoParaEnvio(entry: NomeDoDocumentoParaEnvio): string {
  const ofMetadata =
    entry.metadata && typeof entry.metadata === "object" && !Array.isArray(entry.metadata)
      ? (entry.metadata as Record<string, unknown>)[CHAVE_DO_NOME_NA_METADATA]
      : undefined;

  for (const candidate of [entry.nomeExplicito, ofMetadata]) {
    const name = nomeDeArquivoSeguro(candidate);
    if (name && name.toLowerCase() !== NAME_OF_CHANNEL) return name;
  }



  const ofUrl = entry.url
    ? nomeDeArquivoSeguro(ultimoSegmentoDoCaminho(entry.url) ?? "")
    : null;
  if (ofUrl && temExtensao(ofUrl) && ofUrl.toLowerCase() !== NAME_OF_CHANNEL) return ofUrl;

  return nomeDeReserva(entry.mime);
}
