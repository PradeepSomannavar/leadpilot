/** Gera `extensoes/catalogo.json` a partir dos pacotes em `extensoes/pacotes/`. */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

import { checkCompatibility, parseManifest, type CatalogEntry } from "../lib/extensions/manifest";

const RAIZ = join(__dirname, "..");
const PACOTES = join(RAIZ, "extensoes", "pacotes");
const DESTINO = join(RAIZ, "extensoes", "catalogo.json");

/** A origem de onde o host baixa os bytes. */
const ORIGEM = process.env.EXTENSOES_ORIGEM ?? "https://extensoes.deskcomm.com.br";

function arquivosDePacote(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entrada) => {
    const caminho = join(dir, entrada.name);
    if (entrada.isDirectory()) return arquivosDePacote(caminho);
    return entrada.name.endsWith(".json") ? [caminho] : [];
  });
}

interface Extra {
  publisher_label?: string;
  homepage?: string;
  repository?: string;
  tags?: string[];
  published_at?: string;
}

/** Metadado de LOJA: mora aqui, no artefato revisado, e nunca dentro do pacote (ADR-0003, D3). */
const LOJA: Record<string, Extra> = JSON.parse(
  readFileSync(join(RAIZ, "extensoes", "loja.json"), "utf8"),
) as Record<string, Extra>;

async function main() {
  const conferir = process.argv.includes("--conferir");
  const entries: CatalogEntry[] = [];

  for (const caminho of arquivosDePacote(PACOTES).sort()) {
    const bytes = readFileSync(caminho);
    const manifest = parseManifest(new Uint8Array(bytes));
    const compat = checkCompatibility(manifest);
    if (!compat.compatible) {
      throw new Error(
        `${relative(RAIZ, caminho)}: incompatível com este host (${compat.reason}). ` +
          `Um pacote que o host recusa não pode entrar no catálogo.`,
      );
    }
    const chave = `${manifest.publisher}/${manifest.name}`;
    const extra = LOJA[chave];
    if (!extra) throw new Error(`${chave}: sem metadado de loja em extensoes/loja.json`);

    entries.push({
      publisher: manifest.publisher,
      name: manifest.name,
      version: manifest.version,
      license: manifest.license,
      host_api: manifest.host_api,
      display: manifest.display,
      permissions: manifest.permissions,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      byte_length: statSync(caminho).size,
      ...extra,
    });
  }

  if (entries.length === 0) throw new Error("nenhum pacote em extensoes/pacotes/");

  // A revisão é monotônica por origem: o host recusa revisão menor, e recusa a MESMA revisão
  // com conteúdo diferente. Deriva do conteúdo para não depender de alguém lembrar de subir.
  const corpo = { format_version: 1 as const, origin: ORIGEM, entries };
  const anterior = (() => {
    try {
      return JSON.parse(readFileSync(DESTINO, "utf8")) as { revision: number; entries: unknown[] };
    } catch {
      return null;
    }
  })();
  const mudou =
    anterior === null || JSON.stringify(anterior.entries) !== JSON.stringify(corpo.entries);
  const revision = anterior === null ? 1 : mudou ? anterior.revision + 1 : anterior.revision;

  const catalogo = JSON.stringify({ ...corpo, revision }, null, 2) + "\n";

  if (conferir) {
    const atual = readFileSync(DESTINO, "utf8");
    if (atual !== catalogo) {
      throw new Error(
        "extensoes/catalogo.json está fora de dia com os pacotes. " +
          "Rode: pnpm tsx scripts/gerar-catalogo-de-extensoes.ts",
      );
    }
    console.log(`catálogo em dia: ${entries.length} pacote(s), revisão ${revision}`);
    return;
  }

  writeFileSync(DESTINO, catalogo);
  console.log(`catálogo gerado: ${entries.length} pacote(s), revisão ${revision}, origem ${ORIGEM}`);
}

void main().catch((erro: unknown) => {
  console.error(erro instanceof Error ? erro.message : erro);
  process.exit(1);
});
