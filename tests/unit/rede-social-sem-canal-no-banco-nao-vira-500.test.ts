import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { CANAIS_DE_CONVERSA, ehCanalDeConversa } from "@/lib/channels/canais-de-conversa";
import { SOCIAL_NETWORKS } from "@/lib/channels/social/catalog";

const RAIZ = path.resolve(__dirname, "../..");

function semComentarios(fonte: string): string {
  return fonte
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((linha) => !linha.trim().startsWith("//"))
    .join("\n");
}

describe("o vocabulário do canal é derivado, não copiado", () => {
  it("toda rede com `inbox: true` está em CANAIS_DE_CONVERSA", () => {
    for (const rede of SOCIAL_NETWORKS.filter((r) => r.inbox)) {
      expect(
        (CANAIS_DE_CONVERSA as readonly string[]).includes(rede.id),
        `${rede.id} tem inbox no catálogo e não é canal de conversa`,
      ).toBe(true);
    }
  });

  const HOMONIMO_DO_BOT_NATIVO = new Set(["telegram"]);

  it("nenhuma rede SEM inbox entrou na lista", () => {
    for (const rede of SOCIAL_NETWORKS.filter((r) => !r.inbox && !HOMONIMO_DO_BOT_NATIVO.has(r.id))) {
      expect(
        (CANAIS_DE_CONVERSA as readonly string[]).includes(rede.id),
        `${rede.id} não tem inbox e mesmo assim é canal de conversa`,
      ).toBe(false);
    }
  });

  it("`whatsapp` está lá — é o membro que não vem do catálogo social", () => {
    expect(CANAIS_DE_CONVERSA).toContain("whatsapp");
  });

  it("a lista é DERIVADA do catálogo, não escrita à mão", () => {
    // Uma lista literal aqui seria a TERCEIRA a manter em sincronia, que é o
    // defeito que este módulo existe para matar — uma camada acima.
    const fonte = fs.readFileSync(path.join(RAIZ, "lib/channels/canais-de-conversa.ts"), "utf8");
    expect(semComentarios(fonte)).toMatch(/SOCIAL_NETWORKS\.filter\(/);
    expect(
      /"instagram"|"facebook"/.test(semComentarios(fonte)),
      "a lista voltou a transcrever os nomes das redes em vez de derivá-los",
    ).toBe(false);
  });
});

describe("a ingestão recusa rede que o banco não conhece", () => {
  const ingest = fs.readFileSync(path.join(RAIZ, "lib/channels/zernio/ingest.ts"), "utf8");

  it("os DOIS pontos que gravam o canal passam pela guarda", () => {
    const gravacoes = ingest.match(/\.update\(\{ channel: input\.socialMessage\.platform \}\)/g) ?? [];
    const guardas = ingest.match(/!ehCanalDeConversa\(input\.socialMessage\.platform\)/g) ?? [];
    expect(gravacoes.length).toBeGreaterThan(0);
    expect(guardas.length).toBe(gravacoes.length);
  });

  it("a recusa DEIXA RASTRO, com o nome da rede e o que falta", () => {
    // Recusar em silêncio trocaria o 500 eterno por uma conversa que nunca
    // aparece e ninguém sabe por quê — o mesmo desfecho, sem o sintoma.
    expect(ingest).toMatch(/logger\.error\("zernio: rede sem canal correspondente no banco/);
    expect(ingest).toMatch(/platform: input\.socialMessage\.platform/);
    expect(ingest).toMatch(/falta o valor no CHECK de conversations\.channel/);
  });
});

describe("a função de guarda", () => {
  it("aceita o que o banco aceita e recusa o resto", () => {
    expect(ehCanalDeConversa("whatsapp")).toBe(true);
    expect(ehCanalDeConversa("instagram")).toBe(true);
    // Uma rede que existe no catálogo mas NÃO tem inbox.
    expect(ehCanalDeConversa("linkedin")).toBe(false);
    expect(ehCanalDeConversa("rede-que-nao-existe")).toBe(false);
    expect(ehCanalDeConversa(null)).toBe(false);
    expect(ehCanalDeConversa(undefined)).toBe(false);
  });
});
