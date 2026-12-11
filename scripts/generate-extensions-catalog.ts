
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

import { checkCompatibility, parseManifest, type CatalogEntry } from "../lib/extensions/manifest";

const ROOT = join(__dirname, "..");
const PACKAGES = join(ROOT, "extensions", "packages");
const DESTINATION = join(ROOT, "extensions", "catalog.json");


const ORIGIN = process.env.EXTENSOES_ORIGEM ?? "https://extensoes.deskcomm.com.br";

function filesOfPackage(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((input) => {
    const path = join(dir, input.name);
    if (input.isDirectory()) return filesOfPackage(path);
    return input.name.endsWith(".json") ? [path] : [];
  });
}

interface Extra {
  publisher_label?: string;
  homepage?: string;
  repository?: string;
  tags?: string[];
  published_at?: string;
}


const STORE: Record<string, Extra> = JSON.parse(
  readFileSync(join(ROOT, "extensions", "store.json"), "utf8"),
) as Record<string, Extra>;

async function main() {
  const check = process.argv.includes("--conferir");
  const entries: CatalogEntry[] = [];

  for (const pathLocal of filesOfPackage(PACKAGES).sort()) {
    const bytes = readFileSync(pathLocal);
    const manifest = parseManifest(new Uint8Array(bytes));
    const compat = checkCompatibility(manifest);
    if (!compat.compatible) {
      throw new Error(
        `${relative(ROOT, pathLocal)}: incompatível com este host (${compat.reason}). ` +
          `Um pacote que o host recusa não pode entrar no catálogo.`,
      );
    }
    const key = `${manifest.publisher}/${manifest.name}`;
    const extra = STORE[key];
    if (!extra) throw new Error(`${key}: sem metadado de loja em extensions/store.json`);

    entries.push({
      publisher: manifest.publisher,
      name: manifest.name,
      version: manifest.version,
      license: manifest.license,
      host_api: manifest.host_api,
      display: manifest.display,
      permissions: manifest.permissions,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      byte_length: statSync(pathLocal).size,
      ...extra,
    });
  }

  if (entries.length === 0) throw new Error("nenhum pacote em extensions/packages/");



  const body = { format_version: 1 as const, origin: ORIGIN, entries };
  const previous = (() => {
    try {
      return JSON.parse(readFileSync(DESTINATION, "utf8")) as { revision: number; entries: unknown[] };
    } catch {
      return null;
    }
  })();
  const changed =
    previous === null || JSON.stringify(previous.entries) !== JSON.stringify(body.entries);
  const revision = previous === null ? 1 : changed ? previous.revision + 1 : previous.revision;

  const catalog = JSON.stringify({ ...body, revision }, null, 2) + "\n";

  if (check) {
    const current = readFileSync(DESTINATION, "utf8");
    if (current !== catalog) {
      throw new Error(
        "extensions/catalog.json está fora de dia com os pacotes. " +
          "Rode: pnpm tsx scripts/generate-extensions-catalog.ts",
      );
    }
    console.log(`catálogo em dia: ${entries.length} pacote(s), revisão ${revision}`);
    return;
  }

  writeFileSync(DESTINATION, catalog);
  console.log(`catálogo gerado: ${entries.length} pacote(s), revisão ${revision}, origem ${ORIGIN}`);
}

void main().catch((errorLocal: unknown) => {
  console.error(errorLocal instanceof Error ? errorLocal.message : errorLocal);
  process.exit(1);
});
