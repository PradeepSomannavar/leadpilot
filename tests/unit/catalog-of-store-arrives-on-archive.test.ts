import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");


function filesTs(dir: string): string[] {
  const achados: string[] = [];
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) achados.push(...filesTs(path));
    else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) achados.push(path);
  }
  return achados;
}

describe("the store catalog arrives in the collection", () => {
  it("⭐ the product webhook emits the event that the indexer listens for", () => {
    const webhook = read("app/api/v1/webhooks/nuvemshop/[event]/route.ts");
    const handler = read("workers/rag-indexer.handler.ts");

    expect(webhook).toContain('"nuvemshop.product_synced"');

    expect(handler).toContain("nuvemshop.product_synced");
  });

  it("⭐ the product payload takes `product_id`, which is the field that the worker reads", () => {
    const webhook = read("app/api/v1/webhooks/nuvemshop/[event]/route.ts");
    const worker = read("workers/rag-indexer.ts");

    expect(webhook).toContain("product_id: String(");
    expect(worker).toContain('row.payload["product_id"]');
  });

  it("⭐ the warning audit does not put the external id in the uuid column", () => {


    const webhook = read("app/api/v1/webhooks/nuvemshop/[event]/route.ts");
    expect(webhook).not.toContain("resourceId: externalId");
    expect(webhook).toContain("external_id: externalId");
  });

  it("⭐ the indexer searches the store for a status that the table accepts", () => {
    const worker = read("workers/rag-indexer.ts");
    expect(worker).toContain('.eq("status", "healthy")');


    expect(worker).not.toContain('.eq("status", "active")');
  });

  it("⭐ the connection triggers the initial load, and the worker knows how to receive it", () => {
    const callback = read("app/api/v1/integrations/nuvemshop/callback/route.ts");
    const worker = read("workers/rag-indexer.ts");

    expect(callback).toContain("catalogo_inteiro: true");
    expect(worker).toContain('row.payload["catalogo_inteiro"]');

    expect(worker).toContain("listarCatalogoDaLoja");
  });

  it("CONTROL — the listing is paged and has a ceiling", () => {


    const worker = read("workers/rag-indexer.ts");
    expect(worker).toMatch(/per_page=200&page=\$\{pagina\}/);
    expect(worker).toMatch(/pagina <= TETO_DE_PAGINAS/);
  });

  it("CONTROL — event without product and without the load mark continues to be refused", () => {


    const worker = read("workers/rag-indexer.ts");
    expect(worker).toContain('return { fonte: null, motivo: "evento_sem_product_id" }');
  });

  it("⭐ the credential is deciphered with the argument that the function has", () => {
    const worker = read("workers/rag-indexer.ts");
    expect(worker).toContain('rpc("fn_decrypt_oauth", {');
    expect(worker).toContain("ciphertext: cifrado");


    expect(worker).not.toContain("p_integration_id:");

    expect(worker).toContain("oauth_access_token_encrypted");
  });

  it("⭐ no `rpc(... as never)` NEW in workers/ — this is what hid the compiler bug", () => {
    const pattern = /rpc\(\s*"[^"]+"\s*as never/g;
    const count = filesTs("workers").map(
      (f) => [f, (read(f).match(pattern) ?? []).length] as const,
    );

    expect(count.find(([f]) => f === "workers/rag-indexer.ts")?.[1]).toBe(0);

    const total = count.reduce((sum, [, n]) => sum + n, 0);
    const where = count.filter(([, n]) => n > 0).map(([f, n]) => `${f}:${n}`);
    expect(total, `herdados: ${where.join(", ")}`).toBeLessThanOrEqual(11);
  });

  it("⭐ `fn_decrypt_oauth` is always called with `ciphertext`", () => {

    const call = /rpc\(\s*"fn_decrypt_oauth"[\s\S]{0,200}/g;
    const excerpts = [...filesTs("workers"), ...filesTs("lib")].flatMap((f) =>
      (read(f).match(call) ?? []).map((t) => [f, t] as const),
    );

    expect(excerpts.length).toBeGreaterThan(0);
    for (const [file, excerpt] of excerpts) {
      expect(excerpt, `${file}: argumento errado em fn_decrypt_oauth`).toContain("ciphertext");
    }
  });

  it("⭐ the indexed catalog is ALWAYS the entire store — there is no path for just one product", () => {
    const worker = read("workers/rag-indexer.ts");



    const signature = worker.match(/async function pedacosDeCatalogo\(([^)]*)\)/);
    expect(signature?.[1]?.trim()).toBe("fonte: FonteRow");


    const all = worker.split(/\r?\n/);
    const opens = all.findIndex((l) => l.startsWith("async function pedacosDeCatalogo"));
    const closes = all.findIndex((l, i) => i > opens && l === "}");
    const body = all.slice(opens, closes).join(" ");
    expect(body).toContain("const produtos = await listarCatalogoDaLoja(fonte.organization_id);");


    expect(worker).not.toContain("buscarProdutoNaLoja");
    expect(worker).not.toMatch(/`\/products\/\$\{/);
  });

  it("⭐ incomplete listing FAILS instead of publishing half-completed catalog", () => {
    const worker = read("workers/rag-indexer.ts");
    expect(worker).toContain("incomplete catalog: page ${pagina} failed (");
    expect(worker).toContain("catalog larger than this load's cap:");
    expect(worker).not.toMatch(/console\.warn\([^)]*página do catálogo falhou[\s\S]{0,200}break;/);
  });

  it("CONTROL — the ceiling is low on purpose, because of the 10-minute reaper", () => {
    const worker = read("workers/rag-indexer.ts");
    expect(worker).toContain("const TETO_DE_PAGINAS = 10;");


    expect(worker).not.toMatch(/pagina <= 50/);
  });
});
