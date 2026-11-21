/** PDF text extractor for the RAG ingestion pipeline. */

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

import type * as PdfjsDist from "pdfjs-dist";

/** Por que a extração falhou, para quem precisa decidir sem ler a frase. */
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
  /**
   * Teto do heap do processo filho, em MB. Existe para que um PDF grande demais
   * mate o FILHO com `heap limit` — e não o contêiner inteiro.
   */
  heapMb?: number;
  /** Depois disto o filho é morto e a extração falha com `PdfExtractError`. */
  timeoutMs?: number;
}

const PDFJS_LEGACY = "pdfjs-dist/legacy/build/pdf.mjs";
const HEAP_DO_FILHO_MB = 160;
const TEMPO_MAXIMO_MS = 60_000;

/** `processo-a-parte` só sob o `tsx` — é o único lugar onde o custo existe. */
export function estrategiaPadrao(
  execArgv: readonly string[] = process.execArgv,
): EstrategiaDeExtracao {
  return execArgv.some((arg) => /(^|[\\/=])tsx([\\/]|$)/.test(arg))
    ? "processo-a-parte"
    : "em-processo";
}

/**
 * Extrai texto puro de um buffer de PDF usando pdfjs-dist.
 * Lança `PdfExtractError` se o arquivo for ilegível ou não tiver texto algum.
 */
export async function extractPdfText(
  buffer: Buffer,
  opcoes: OpcoesDeExtracao = {},
): Promise<string> {
  const estrategia = opcoes.estrategia ?? estrategiaPadrao();
  if (estrategia === "processo-a-parte") return extrairEmProcessoAParte(buffer, opcoes);
  return extrairEmProcesso(buffer);
}

async function extrairEmProcesso(buffer: Buffer): Promise<string> {
  try {
    const pdfjsLib = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as typeof PdfjsDist;

    // NÃO mexa em GlobalWorkerOptions.workerSrc aqui (issue #102).
    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
    const pdfDocument = await loadingTask.promise;

    const pageTexts: string[] = [];
    for (let pageNum = 1; pageNum <= pdfDocument.numPages; pageNum++) {
      const page = await pdfDocument.getPage(pageNum);
      const content = await page.getTextContent();

      // A quebra de linha vem do `hasEOL` do próprio pdf.js, não de comparar o Y do
      // `transform`.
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
    throw traduzirErro(err);
  }
}

function traduzirErro(err: unknown): PdfExtractError {
  if (err instanceof PdfExtractError) return err;

  // O pdfjs 6 faz `new DOMMatrix()` no topo do módulo e depende do
  // `@napi-rs/canvas` (optionalDependency) para o polyfill.
  const mensagem = err instanceof Error ? err.message : String(err);
  if (/DOMMatrix|@napi-rs\/canvas/.test(mensagem)) {
    return new PdfExtractError(
      "PDF extraction unavailable on this installation: the native binary @napi-rs/canvas, which the PDF reader uses, is missing. It's not the uploaded file — there's nothing to fix in it. Update the installation (`bash update.sh`); if the error continues, tell whoever installed the system, because the binary was left out of the image. Meanwhile, the same content as text (.txt), Markdown (.md) or CSV (.csv) is read normally.",
      err,
    );
  }

  return new PdfExtractError("pdfjs-dist failed to extract text from the PDF", err);
}

/**
 * O que o filho executa. É a MESMA extração de `extrairEmProcesso`, em JS puro,
 * porque o filho é `node` sem `tsx` e não pode importar este arquivo.
 */
const SCRIPT_DO_FILHO = `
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

function urlDoPdfjs(): string {
  // `require.resolve` a partir DESTE arquivo: sob o tsx o worker é CJS e
  // `__filename` existe; o filho recebe a URL pronta e não resolve nada.
  return pathToFileURL(createRequire(__filename).resolve(PDFJS_LEGACY)).href;
}

interface RespostaDoFilho {
  ok: boolean;
  texto?: string;
  erro?: string;
}

interface SaidaDoFilho {
  codigo: number | null;
  sinal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
}

async function extrairEmProcessoAParte(
  buffer: Buffer,
  opcoes: OpcoesDeExtracao,
): Promise<string> {
  const heapMb = opcoes.heapMb ?? HEAP_DO_FILHO_MB;
  const timeoutMs = opcoes.timeoutMs ?? TEMPO_MAXIMO_MS;

  let url: string;
  try {
    url = urlDoPdfjs();
  } catch (err) {
    throw traduzirErro(err);
  }

  // NODE_OPTIONS sai do ambiente do filho: é por ali que um `--import tsx`
  // voltaria para dentro sem ninguém ver.
  const env = { ...process.env };
  delete env.NODE_OPTIONS;

  const saida = await new Promise<SaidaDoFilho>((resolve, reject) => {
    const filho = spawn(
      process.execPath,
      [`--max-old-space-size=${heapMb}`, "--input-type=module", "--eval", SCRIPT_DO_FILHO, url],
      { env, stdio: ["pipe", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    let expirou = false;
    const relogio = setTimeout(() => {
      expirou = true;
      filho.kill("SIGKILL");
    }, timeoutMs);
    filho.stdout.on("data", (c: Buffer) => {
      stdout += c.toString("utf8");
    });
    filho.stderr.on("data", (c: Buffer) => {
      stderr += c.toString("utf8");
    });
    filho.on("error", (err) => {
      clearTimeout(relogio);
      reject(new PdfExtractError(`couldn't open the extraction process: ${err.message}`, err));
    });
    filho.on("close", (codigo, sinal) => {
      clearTimeout(relogio);
      if (expirou) {
        reject(new PdfExtractError(`PDF extraction exceeded ${timeoutMs} ms and was interrupted`));
        return;
      }
      resolve({ codigo, sinal, stdout, stderr });
    });
    // EPIPE se o filho morrer antes de ler tudo: o `close` acima já explica.
    filho.stdin.on("error", () => {});
    filho.stdin.end(buffer);
  });

  const linha = saida.stdout.trim().split("\n").pop() ?? "";
  let resposta: RespostaDoFilho | null = null;
  try {
    resposta = linha ? (JSON.parse(linha) as RespostaDoFilho) : null;
  } catch {
    resposta = null;
  }

  if (!resposta) {
    // Morreu sem responder: heap estourado, sinal, ou um `import` que falhou
    // antes do `try`. O que o filho escreveu no stderr é o diagnóstico.
    const causa = saida.stderr.trim().split("\n").filter(Boolean).slice(-3).join(" | ");
    const como = saida.sinal ? `sinal ${saida.sinal}` : `código ${saida.codigo}`;
    const erro = new Error(
      `the extraction process ended without responding (${como}, heap cap ${heapMb} MB)${(causa ? `: ${causa}` : "")}`,
    );
    // A frase vai INTEIRA para o `last_error` do evento: "sinal SIGSEGV, teto de
    // heap 160 MB" é o que distingue PDF grande demais de PDF corrompido.
    if (/DOMMatrix|@napi-rs\/canvas/.test(causa)) throw traduzirErro(erro);
    throw new PdfExtractError(erro.message, erro);
  }
  if (!resposta.ok) throw traduzirErro(new Error(resposta.erro ?? "erro desconhecido"));

  const texto = resposta.texto ?? "";
  if (texto.length === 0) {
    throw new PdfExtractError("pdfjs-dist extracted no text (possibly image-only PDF)");
  }
  return texto;
}
