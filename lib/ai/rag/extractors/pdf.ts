/** PDF text extractor for the RAG ingestion pipeline. */

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

import type * as PdfjsDist from "pdfjs-dist";


export type MotivoDaFalhaDePdf = "sem_texto" | "falha";

export class PdfExtractError extends Error {
  constructor(
    message: string,
    public readonly cause?: unknown,
    public readonly motivo: MotivoDaFalhaDePdf = "falha",
  ) {
    super(message);
    this.name = "PdfExtractError";
  }
}

export type EstrategiaDeExtracao = "em-processo" | "processo-a-parte";

export interface OpcoesDeExtracao {
  estrategia?: EstrategiaDeExtracao;

  heapMb?: number;

  timeoutMs?: number;
}

const PDFJS_LEGACY = "pdfjs-dist/legacy/build/pdf.mjs";
const CHILD_HEAP_MB = 160;
const MAX_DURATION_MS = 60_000;


export function estrategiaPadrao(
  execArgv: readonly string[] = process.execArgv,
): EstrategiaDeExtracao {
  return execArgv.some((arg) => /(^|[\\/=])tsx([\\/]|$)/.test(arg))
    ? "processo-a-parte"
    : "em-processo";
}


export async function extractPdfText(
  buffer: Buffer,
  options: OpcoesDeExtracao = {},
): Promise<string> {
  const strategy = options.estrategia ?? estrategiaPadrao();
  if (strategy === "processo-a-parte") return extractInSeparateProcess(buffer, options);
  return extractInProcess(buffer);
}

async function extractInProcess(buffer: Buffer): Promise<string> {
  try {
    const pdfjsLib = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as typeof PdfjsDist;


    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
    const pdfDocument = await loadingTask.promise;

    const pageTexts: string[] = [];
    for (let pageNum = 1; pageNum <= pdfDocument.numPages; pageNum++) {
      const page = await pdfDocument.getPage(pageNum);
      const content = await page.getTextContent();



      const pageText = content.items
        .map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : ""))
        .join("")
        .trim();
      if (pageText.length > 0) pageTexts.push(pageText);
    }

    const combined = pageTexts.join("\n\n").trim();
    if (combined.length === 0) {
      throw new PdfExtractError("pdfjs-dist extracted no text (possibly image-only PDF)", undefined, "sem_texto");
    }
    return combined;
  } catch (err) {
    throw translateError(err);
  }
}

function translateError(err: unknown): PdfExtractError {
  if (err instanceof PdfExtractError) return err;



  const message = err instanceof Error ? err.message : String(err);
  if (/DOMMatrix|@napi-rs\/canvas/.test(message)) {
    return new PdfExtractError(
      "PDF extraction unavailable on this installation: the native binary @napi-rs/canvas, which the PDF reader uses, is missing. It's not the uploaded file — there's nothing to fix in it. Update the installation (`bash update.sh`); if the error continues, tell whoever installed the system, because the binary was left out of the image. Meanwhile, the same content as text (.txt), Markdown (.md) or CSV (.csv) is read normally.",
      err,
    );
  }

  return new PdfExtractError("pdfjs-dist failed to extract text from the PDF", err);
}


const CHILD_SCRIPT = `
import { readFileSync } from "node:fs";
const responder = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
try {
  const pdfjs = await import(process.argv[1]);
  const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(0)) }).promise;
  const paginas = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const conteudo = await (await doc.getPage(n)).getTextContent();
    const texto = conteudo.items
      .map((item) => ("str" in item ? item.str + (item.hasEOL ? "\\n" : "") : ""))
      .join("")
      .trim();
    if (texto.length > 0) paginas.push(texto);
  }
  responder({ ok: true, texto: paginas.join("\\n\\n").trim() });
} catch (e) {
  responder({ ok: false, erro: String((e && e.message) || e) });
}
`;

function pdfjsUrl(): string {


  return pathToFileURL(createRequire(__filename).resolve(PDFJS_LEGACY)).href;
}

interface ChildResponse {
  ok: boolean;
  texto?: string;
  erro?: string;
}

interface ChildOutput {
  codigo: number | null;
  sinal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
}

async function extractInSeparateProcess(
  buffer: Buffer,
  options: OpcoesDeExtracao,
): Promise<string> {
  const heapMb = options.heapMb ?? CHILD_HEAP_MB;
  const timeoutMs = options.timeoutMs ?? MAX_DURATION_MS;

  let url: string;
  try {
    url = pdfjsUrl();
  } catch (err) {
    throw translateError(err);
  }



  const env = { ...process.env };
  delete env.NODE_OPTIONS;

  const output = await new Promise<ChildOutput>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [`--max-old-space-size=${heapMb}`, "--input-type=module", "--eval", CHILD_SCRIPT, url],
      { env, stdio: ["pipe", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    let expired = false;
    const clock = setTimeout(() => {
      expired = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout.on("data", (c: Buffer) => {
      stdout += c.toString("utf8");
    });
    child.stderr.on("data", (c: Buffer) => {
      stderr += c.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(clock);
      reject(new PdfExtractError(`couldn't open the extraction process: ${err.message}`, err));
    });
    child.on("close", (code, signal) => {
      clearTimeout(clock);
      if (expired) {
        reject(new PdfExtractError(`PDF extraction exceeded ${timeoutMs} ms and was interrupted`));
        return;
      }
      resolve({ codigo: code, sinal: signal, stdout, stderr });
    });

    child.stdin.on("error", () => {});
    child.stdin.end(buffer);
  });

  const row = output.stdout.trim().split("\n").pop() ?? "";
  let response: ChildResponse | null = null;
  try {
    response = row ? (JSON.parse(row) as ChildResponse) : null;
  } catch {
    response = null;
  }

  if (!response) {


    const cause = output.stderr.trim().split("\n").filter(Boolean).slice(-3).join(" | ");
    const asValue = output.sinal ? `sinal ${output.sinal}` : `código ${output.codigo}`;
    const error = new Error(
      `the extraction process ended without responding (${asValue}, heap cap ${heapMb} MB)${(cause ? `: ${cause}` : "")}`,
    );


    if (/DOMMatrix|@napi-rs\/canvas/.test(cause)) throw translateError(error);
    throw new PdfExtractError(error.message, error);
  }
  if (!response.ok) throw translateError(new Error(response.erro ?? "erro desconhecido"));

  const text = response.texto ?? "";
  if (text.length === 0) {
    throw new PdfExtractError("pdfjs-dist extracted no text (possibly image-only PDF)");
  }
  return text;
}
