// @vitest-environment node



















import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { afterAll, describe, expect, it } from "vitest";

const root = process.cwd();
const probe = join(root, "scripts", "sonda-pdf-na-imagem.mjs");
const fixture = join(root, "tests", "fixtures", "sample-text.pdf");
const TEXT_OF_FIXTURE = "DeskcommCRM RAG fixture";

const run = promisify(execFile);


async function runProbe(environment: Record<string, string>) {
  try {
    const { stdout, stderr } = await run(process.execPath, [probe], {
      encoding: "utf8",
      env: { ...process.env, ...environment },
    });
    return { codigo: 0, log: `${stdout}${stderr}` };
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string };
    return { codigo: failure.code ?? -1, log: `${failure.stdout ?? ""}${failure.stderr ?? ""}` };
  }
}

const RUNTIME_SINTETICO = `
const fabricas = new Map();
function instalar(itens) {
  let i = 0;
  while (i < itens.length) {
    let fim = i + 1;
    while (fim < itens.length && typeof itens[fim] !== "function") fim++;
    if (fim === itens.length) throw new Error("malformed chunk format, expected a factory function");
    for (let j = i; j < fim; j++) fabricas.set(itens[j], itens[fim]);
    i = fim + 1;
  }
}
module.exports = (sourcePath) => ({
  c: (chunkPath) => instalar(require(chunkPath)),
  m: (id) => {
    const fabrica = fabricas.get(id);
    if (typeof fabrica !== "function") throw new Error("module factory not available for: " + id);
    const modulo = { id, exports: {} };
    fabrica({ F: (caminho) => caminho }, modulo, modulo.exports);
    return modulo;
  },
});
`;


function chunkPdfjsSintetico(text = TEXT_OF_FIXTURE) {
  return `
// A fábrica carrega o worker exatamente como o pdfjs empacotado carrega em Node:
// specifier relativo ao PRÓPRIO chunk. Sem o arquivo, morre antes de ler o PDF.
// O registro começa sem espaço (\`module.exports=[\`), como no chunk gerado no build.
module.exports=[766534,
  (contexto, modulo, exports) => {
    exports.getDocument = () => ({
      promise: (async () => {
        await import("./pdf.worker.mjs");
        return {
          numPages: 1,
          getPage: async () => ({
            getTextContent: async () => ({ items: [{ str: ${JSON.stringify(text)}, hasEOL: false }] }),
          }),
        };
      })(),
    });
  },
];
`;
}


function buildImage(options: { comWorker: boolean; texto?: string }) {
  const rootApp = mkdtempSync(join(tmpdir(), "sonda-pdf-1075-"));
  const chunks = join(rootApp, ".next/server/chunks");
  mkdirSync(chunks, { recursive: true });
  writeFileSync(join(chunks, "[turbopack]_runtime.js"), RUNTIME_SINTETICO);
  writeFileSync(
    join(chunks, "0b5b_pdfjs-dist_legacy_build_pdf_mjs_sintetico._.js"),
    chunkPdfjsSintetico(options.texto),
  );
  if (options.comWorker) {
    writeFileSync(join(chunks, "pdf.worker.mjs"), "export const WorkerMessageHandler = {};\n");
  }
  return rootApp;
}

const images: string[] = [];
function newImage(options: { comWorker: boolean; texto?: string }) {
  const rootApp = buildImage(options);
  images.push(rootApp);
  return rootApp;
}

afterAll(() => {
  for (const rootApp of images) rmSync(rootApp, { recursive: true, force: true });
});

describe("scripts/sonda-pdf-na-imagem.mjs", () => {
  it("gives GREEN when the image extracts the text from the fixture by the packaged module", async () => {
    const rootApp = newImage({ comWorker: true });
    const { codigo: code, log } = await runProbe({
      APP_DIR: rootApp,
      PDF_FIXTURE: fixture,
      PDF_ESPERADO: TEXT_OF_FIXTURE,
    });

    expect(log).toContain("VEREDITO=GREEN");
    expect(code).toBe(0);

    expect(log).toContain(`"textoExtraido": "${TEXT_OF_FIXTURE}"`);
    expect(log).toContain('"idEmpacotado": 766534');
  });

  it("gives RED when the worker is not in the image — the defect in issue #1075", async () => {
    const rootApp = newImage({ comWorker: false });
    const { codigo: code, log } = await runProbe({
      APP_DIR: rootApp,
      PDF_FIXTURE: fixture,
      PDF_ESPERADO: TEXT_OF_FIXTURE,
    });

    expect(code).toBe(1);
    expect(log).toContain("VEREDITO=RED");

    expect(log).toContain("Cannot find module");
    expect(log).toContain("pdf.worker.mjs");
    expect(log).toContain('"etapa": "extrair"');

    expect(log).toContain('"workersEncontrados"');
  });

  it("gives RED when the image extracts other text (PDF that opens, but without the expected text)", async () => {
    const rootApp = newImage({ comWorker: true, texto: "só imagem escaneada" });
    const { codigo: code, log } = await runProbe({
      APP_DIR: rootApp,
      PDF_FIXTURE: fixture,
      PDF_ESPERADO: TEXT_OF_FIXTURE,
    });

    expect(code).toBe(1);
    expect(log).toContain("VEREDITO=RED");
    expect(log).toContain("não bate com o da fixture");
  });

  it("is in the job that uploads the app image, running within the built image", () => {
    const rows = readFileSync(join(root, ".github/workflows/publish-image.yml"), "utf8").split("\n");


    const start = rows.findIndex((row) => row.startsWith("  imagem-do-app-sobe:"));
    expect(start).toBeGreaterThan(-1);
    const end = rows.findIndex(
      (row, i) => i > start && /^  [a-z0-9-]+:$/.test(row),
    );
    const job = rows.slice(start, end === -1 ? undefined : end).join("\n");


    expect(job.indexOf("deskcomm-smoke:pr")).toBeLessThan(job.indexOf("sonda-pdf-na-imagem.mjs"));

    expect(job).toMatch(/deskcomm-smoke:pr node \/sonda-pdf-na-imagem\.mjs/);

    expect(job).toContain("tests/fixtures/sample-text.pdf:/fixture.pdf");
    expect(job).toContain("scripts/sonda-pdf-na-imagem.mjs:/sonda-pdf-na-imagem.mjs");
    expect(job).toContain(`PDF_ESPERADO="${TEXT_OF_FIXTURE}"`);
  });
});
