
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MAX_VOICE_BYTES, VOICE_MIME } from "@/lib/messaging/media/voice-constants";

export { MAX_VOICE_BYTES, VOICE_MIME } from "@/lib/messaging/media/voice-constants";



export const TETO_REPRODUCAO_BYTES = 5 * 1024 * 1024;


export const CONVERSOES_SIMULTANEAS = 2;
let conversionsAtCourse = 0;

/** E no máximo esta quantidade por ORGANIZAÇÃO, dentro do teto acima: */
export const CONVERSOES_POR_ORGANIZACAO = 1;
const atCourseByOrganization = new Map<string, number>();


export class ConversorOcupado extends Error {
  constructor() {
    super("conversor_ocupado");
    this.name = "ConversorOcupado";
  }
}


const DEADLINE_FFMPEG_MS = 30_000;

function baseOfMime(mime: string): string {
  return mime.split(";")[0]?.trim().toLowerCase() ?? "";
}

function isWebm(base: string): boolean {
  return base === "audio/webm" || base === "video/webm";
}


export function precisaTranscodificar(mime: string, noteOfVoice = false): boolean {
  const base = baseOfMime(mime);
  if (isWebm(base)) return true;
  if (!noteOfVoice) return false;
  const isAudio = base.startsWith("audio/") || base.startsWith("video/");
  return isAudio && base !== "audio/ogg" && base !== "audio/opus";
}

export interface Transcodificacao {
  buffer: Buffer;
  mime: string;

  convertido: boolean;
}


export const ENTRADA_ACEITA = [
  "-protocol_whitelist", "file",
  "-format_whitelist", "ogg,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2",
] as const;


async function runFfmpeg(args: string[], cwd: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const proc = spawn("ffmpeg", ["-nostdin", "-y", ...args], { cwd });
    const deadline = setTimeout(() => proc.kill("SIGKILL"), DEADLINE_FFMPEG_MS);
    proc.on("close", () => clearTimeout(deadline));
    let error = "";
    proc.stderr?.on("data", (d: Buffer) => {

      error = (error + d.toString()).slice(-500);
    });
    proc.on("error", (err) => reject(new Error(`ffmpeg_spawn_failed: ${err.message}`)));
    proc.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg_exit_${code}: ${error}`)),
    );
  });
}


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

  const execute = deps.run ?? runFfmpeg;
  const dir = await mkdtemp(join(tmpdir(), "voz-"));
  try {
    const entry = join(dir, "in.audio");
    const output = join(dir, "out.ogg");
    await writeFile(entry, input.buffer);


    const codec = isWebm(baseOfMime(input.mime))
      ? ["-c:a", "copy"]
      : ["-c:a", "libopus", "-b:a", "24k", "-ac", "1", "-ar", "48000"];
    await execute([...ENTRADA_ACEITA, "-i", entry, "-vn", ...codec, "-f", "ogg", output], dir);
    const buffer = await readFile(output);
    if (buffer.length === 0) return { buffer: input.buffer, mime: input.mime, convertido: false };
    return { buffer, mime: VOICE_MIME, convertido: true };
  } catch {
    return { buffer: input.buffer, mime: input.mime, convertido: false };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}


export async function paraReproducaoAac(
  buffer: Buffer,
  organizationId: string,
  deps: { run?: typeof runFfmpeg } = {},
): Promise<Buffer> {
  if (buffer.length > TETO_REPRODUCAO_BYTES) throw new Error("audio_grande_demais");
  const fromOrganization = atCourseByOrganization.get(organizationId) ?? 0;
  if (conversionsAtCourse >= CONVERSOES_SIMULTANEAS || fromOrganization >= CONVERSOES_POR_ORGANIZACAO) {
    throw new ConversorOcupado();
  }
  const execute = deps.run ?? runFfmpeg;
  conversionsAtCourse++;
  atCourseByOrganization.set(organizationId, fromOrganization + 1);
  let dir: string | null = null;
  try {
    dir = await mkdtemp(join(tmpdir(), "tocar-"));
    const entry = join(dir, "in.audio");
    const output = join(dir, "out.m4a");
    await writeFile(entry, buffer);
    await execute(
      [...ENTRADA_ACEITA, "-i", entry, "-vn", "-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart", "-f", "mp4", output],
      dir,
    );
    const converted = await readFile(output);
    if (converted.length === 0) throw new Error("ffmpeg_saida_vazia");
    return converted;
  } finally {
    conversionsAtCourse--;
    const remaining = (atCourseByOrganization.get(organizationId) ?? 1) - 1;
    if (remaining > 0) atCourseByOrganization.set(organizationId, remaining);
    else atCourseByOrganization.delete(organizationId);
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
