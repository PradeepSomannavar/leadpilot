/** Nota de voz gravada no browser → o formato que o WhatsApp aceita. */
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MAX_VOICE_BYTES, VOICE_MIME } from "@/lib/messaging/media/voice-constants";

export { MAX_VOICE_BYTES, VOICE_MIME } from "@/lib/messaging/media/voice-constants";

/** O que o WhatsApp aceita como nota de voz. */
/**
 * Teto da conversão para TOCAR (F2): é CPU da VPS a cada toque, e 5MB de opus
 * já são ~25 min de voz.
 */
export const TETO_REPRODUCAO_BYTES = 5 * 1024 * 1024;

/**
 * Quantas conversões para TOCAR rodam ao mesmo tempo neste processo. O teto
 * por minuto da rota não basta:
 */
export const CONVERSOES_SIMULTANEAS = 2;
let conversoesEmCurso = 0;

/** E no máximo esta quantidade por ORGANIZAÇÃO, dentro do teto acima: */
export const CONVERSOES_POR_ORGANIZACAO = 1;
const emCursoPorOrganizacao = new Map<string, number>();

/** Conversor cheio: é espera, não defeito. A rota responde 503 com `Retry-After`. */
export class ConversorOcupado extends Error {
  constructor() {
    super("conversor_ocupado");
    this.name = "ConversorOcupado";
  }
}

/** Prazo de qualquer ffmpeg daqui: sem ele, um arquivo patológico prende o processo. */
const PRAZO_FFMPEG_MS = 30_000;

function baseDoMime(mime: string): string {
  return mime.split(";")[0]?.trim().toLowerCase() ?? "";
}

function ehWebm(base: string): boolean {
  return base === "audio/webm" || base === "video/webm";
}

/** Precisa converter? */
export function precisaTranscodificar(mime: string, notaDeVoz = false): boolean {
  const base = baseDoMime(mime);
  if (ehWebm(base)) return true;
  if (!notaDeVoz) return false;
  const ehAudio = base.startsWith("audio/") || base.startsWith("video/");
  return ehAudio && base !== "audio/ogg" && base !== "audio/opus";
}

export interface Transcodificacao {
  buffer: Buffer;
  mime: string;
  /** `false` = devolvido intacto, porque não precisava (ou não deu). */
  convertido: boolean;
}

/**
 * Só os contêineres de áudio que este módulo recebe, lidos só do arquivo local:
 * o ffmpeg não adivinha o formato de entrada por conta própria.
 */
export const ENTRADA_ACEITA = [
  "-protocol_whitelist", "file",
  "-format_whitelist", "ogg,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2",
] as const;

/** Roda ffmpeg; rejeita se sair diferente de zero. Injetável para teste. */
async function runFfmpeg(args: string[], cwd: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const proc = spawn("ffmpeg", ["-nostdin", "-y", ...args], { cwd });
    const prazo = setTimeout(() => proc.kill("SIGKILL"), PRAZO_FFMPEG_MS);
    proc.on("close", () => clearTimeout(prazo));
    let erro = "";
    proc.stderr?.on("data", (d: Buffer) => {
      // Só o fim interessa: ffmpeg escreve muito e o erro vem por último.
      erro = (erro + d.toString()).slice(-500);
    });
    proc.on("error", (err) => reject(new Error(`ffmpeg_spawn_failed: ${err.message}`)));
    proc.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg_exit_${code}: ${erro}`)),
    );
  });
}

/**
 * Nota de voz → Ogg/Opus: o webm só troca de container; o resto marcado como
 * nota de voz (o AAC do iPhone) é reencodado em opus.
 */
export async function transcodificarNotaDeVoz(
  input: { buffer: Buffer; mime: string; notaDeVoz?: boolean },
  deps: { run?: typeof runFfmpeg } = {},
): Promise<Transcodificacao> {
  if (!precisaTranscodificar(input.mime, input.notaDeVoz)) {
    return { buffer: input.buffer, mime: input.mime, convertido: false };
  }
  if (input.buffer.length > MAX_VOICE_BYTES) {
    return { buffer: input.buffer, mime: input.mime, convertido: false };
  }

  const executar = deps.run ?? runFfmpeg;
  const dir = await mkdtemp(join(tmpdir(), "voz-"));
  try {
    const entrada = join(dir, "in.audio");
    const saida = join(dir, "out.ogg");
    await writeFile(entrada, input.buffer);
    // webm: `-c:a copy` — o codec já é opus dos dois lados, reencodar custaria
    // tempo e qualidade para chegar ao mesmo lugar.
    const codec = ehWebm(baseDoMime(input.mime))
      ? ["-c:a", "copy"]
      : ["-c:a", "libopus", "-b:a", "24k", "-ac", "1", "-ar", "48000"];
    await executar([...ENTRADA_ACEITA, "-i", entrada, "-vn", ...codec, "-f", "ogg", saida], dir);
    const buffer = await readFile(saida);
    if (buffer.length === 0) return { buffer: input.buffer, mime: input.mime, convertido: false };
    return { buffer, mime: VOICE_MIME, convertido: true };
  } catch {
    return { buffer: input.buffer, mime: input.mime, convertido: false };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Áudio que o aparelho não toca (ogg/opus no Safari do iPhone antes do 18.4)
 * → AAC em MP4, que todo navegador toca. F2 da ADR-0006.
 */
export async function paraReproducaoAac(
  buffer: Buffer,
  organizationId: string,
  deps: { run?: typeof runFfmpeg } = {},
): Promise<Buffer> {
  if (buffer.length > TETO_REPRODUCAO_BYTES) throw new Error("audio_grande_demais");
  const daOrganizacao = emCursoPorOrganizacao.get(organizationId) ?? 0;
  if (conversoesEmCurso >= CONVERSOES_SIMULTANEAS || daOrganizacao >= CONVERSOES_POR_ORGANIZACAO) {
    throw new ConversorOcupado();
  }
  const executar = deps.run ?? runFfmpeg;
  conversoesEmCurso++;
  emCursoPorOrganizacao.set(organizationId, daOrganizacao + 1);
  let dir: string | null = null;
  try {
    dir = await mkdtemp(join(tmpdir(), "tocar-"));
    const entrada = join(dir, "in.audio");
    const saida = join(dir, "out.m4a");
    await writeFile(entrada, buffer);
    await executar(
      [...ENTRADA_ACEITA, "-i", entrada, "-vn", "-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart", "-f", "mp4", saida],
      dir,
    );
    const convertido = await readFile(saida);
    if (convertido.length === 0) throw new Error("ffmpeg_saida_vazia");
    return convertido;
  } finally {
    conversoesEmCurso--;
    const restantes = (emCursoPorOrganizacao.get(organizationId) ?? 1) - 1;
    if (restantes > 0) emCursoPorOrganizacao.set(organizationId, restantes);
    else emCursoPorOrganizacao.delete(organizationId);
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
