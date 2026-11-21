import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const BASELINE = readFileSync(join(RAIZ, "supabase", "baseline.sql"), "utf8");
const MIGRACOES = join(RAIZ, "supabase", "migrations");

function ultimaDefinicao(texto: string, nome: string): string {
  let ultimo = "";
  const re = new RegExp(
    `create\\s+or\\s+replace\\s+function\\s+(?:"?public"?\\.)?"?${nome}"?\\s*\\(`,
    "gi",
  );
  for (let m = re.exec(texto); m !== null; m = re.exec(texto)) {
    const abertura = /\$([a-z_]*)\$/i.exec(texto.slice(m.index, m.index + 600));
    if (!abertura) continue;
    const marca = abertura[0];
    const fim = texto.indexOf(marca, m.index + abertura.index + marca.length);
    if (fim === -1) continue;
    ultimo = texto.slice(m.index, fim + marca.length);
  }
  return ultimo;
}

const cadeia = readdirSync(MIGRACOES)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => readFileSync(join(MIGRACOES, f), "utf8"))
  .join("\n");

const portaoNoBaseline = ultimaDefinicao(BASELINE, "fn_lgpd_anonymize_contact");
const portaoNaCadeia = ultimaDefinicao(cadeia, "fn_lgpd_anonymize_contact");
const cascatas = ultimaDefinicao(BASELINE, "fn_lgpd_cascade_redact_contact");
const rota = readFileSync(
  join(RAIZ, "app", "api", "v1", "lgpd", "anonymize", "route.ts"),
  "utf8",
);
const helperDoPedido = readFileSync(join(RAIZ, "lib", "lgpd", "redact-cascade.ts"), "utf8");
const worker = readFileSync(join(RAIZ, "workers", "lgpd-redact-worker.ts"), "utf8");
const dialogo = readFileSync(join(RAIZ, "components", "contacts", "AnonymizeDialog.tsx"), "utf8");

describe("redact unificado: os dois caminhos chamam a MESMA função", () => {
  it("CONTROLE: as sondas acharam os corpos — se não acharem, o verde não vale nada", () => {
    // Um parser que devolve string vazia faria TODA asserção abaixo passar por
    // vacuidade: nada contém nada, e "não contém escrita própria" seria verde.
    expect(portaoNoBaseline.length).toBeGreaterThan(400);
    expect(portaoNaCadeia.length).toBeGreaterThan(400);
    expect(cascatas.length).toBeGreaterThan(2000);
    expect(portaoNoBaseline).toContain("fn_lgpd_anonymize_contact");
  });

  it("o portão do botão CHAMA a cascata canônica — baseline E cadeia de migrations", () => {
    for (const [origem, corpo] of [
      ["baseline", portaoNoBaseline],
      ["cadeia", portaoNaCadeia],
    ] as const) {
      expect(
        corpo,
        `${origem}: o portão não chama fn_lgpd_cascade_redact_contact — os dois caminhos voltam a ter conjuntos diferentes (issue #1504)`,
      ).toContain("public.fn_lgpd_cascade_redact_contact(");
    }
  });

  it("o portão não redige por conta própria — nenhuma escrita de tabela no corpo", () => {
    // `for update` é leitura com trava, não escrita: o que proíbe é `update X set`
    // e `delete from X`, a forma concreta de alguém reacrescentar um passo aqui.
    expect(portaoNoBaseline).not.toMatch(/\bupdate\s+(?:public\.)?"?[a-z_]+"?\s+set\b/i);
    expect(portaoNoBaseline).not.toMatch(/\bdelete\s+from\s+(?:public\.)?"?[a-z_]+/i);
    expect(portaoNaCadeia).not.toMatch(/\bupdate\s+(?:public\.)?"?[a-z_]+"?\s+set\b/i);
    expect(portaoNaCadeia).not.toMatch(/\bdelete\s+from\s+(?:public\.)?"?[a-z_]+/i);
  });

  it("os portões da 0229 continuam: MFA, 42501 e mutex antes do `for update`", () => {
    for (const corpo of [portaoNoBaseline, portaoNaCadeia]) {
      expect(corpo).toContain("fn_session_mfa_proven");
      expect(corpo).toContain("contact_anonymize_forbidden");
      expect(corpo).toContain("errcode='42501'");
      expect(corpo.indexOf("fn_service_lock")).toBeLessThan(corpo.indexOf("for update"));
    }
  });

  it("a rota da tela chama o portão, e o portão é o da cadeia (0414)", () => {
    expect(rota).toContain('"fn_lgpd_anonymize_contact"');
    expect(cadeia).toContain("create or replace function public.fn_lgpd_anonymize_contact(");
    // Número declarado na issue: 0414 (0413 reservado pelo PR #1651).
    expect(readdirSync(MIGRACOES).some((f) => /^2026\d{10}_0414_.*\.sql$/.test(f))).toBe(true);
  });

  it("o pedido formal chama a MESMA cascata — helper e worker", () => {
    expect(helperDoPedido).toContain('"fn_lgpd_cascade_redact_contact"');
    expect(worker).toContain('from "@/lib/lgpd/redact-cascade"');
    expect(worker).toContain("cascadeRedactContact(");
  });

  it("o diálogo promete o rótulo que a cascata grava", () => {
    // A cascata escreve `v_anon_label := 'Cliente Anonimizado #' || …`; com a
    // unificação é esse rótulo que o botão da ficha passa a gravar.
    expect(cascatas).toContain("Cliente Anonimizado #");
    expect(dialogo).toContain("Cliente Anonimizado #N");
    expect(dialogo).not.toContain("Contato Anonimizado #N");
  });
});
