import { describe, expect, it } from "vitest";

import { escolherVersoesDaTela } from "@/lib/ai/agents/versoes-da-tela";

const v = (version_number: number, status: string) => ({
  id: `v${version_number}`,
  version_number,
  status,
});

describe("qual versão o editor do agente abre", () => {
  it("abre o rascunho vigente quando ele é mais novo que a publicada", () => {
    const r = escolherVersoesDaTela([v(7, "published"), v(8, "draft"), v(6, "superseded")]);
    expect(r.draft?.id).toBe("v8");
    expect(r.base?.id).toBe("v8");
    expect(r.draftObsoleto).toBeNull();
  });

  it("IGNORA o rascunho anterior à publicada — foi superado por ela", () => {
    // O caso exato do relato: rascunho v6 (texto padrão) e publicada v7 (a boa).
    const r = escolherVersoesDaTela([v(6, "draft"), v(7, "published"), v(5, "superseded")]);
    expect(r.base?.id, "a tela abriu o rascunho velho por cima da publicada").toBe("v7");
    expect(r.draft, "o rascunho obsoleto não pode ser oferecido para publicar").toBeNull();
    expect(r.draftObsoleto?.id, "e não pode sumir sem explicação").toBe("v6");
  });

  it("abre a publicada quando não há rascunho", () => {
    const r = escolherVersoesDaTela([v(3, "published"), v(2, "superseded")]);
    expect(r.base?.id).toBe("v3");
    expect(r.draft).toBeNull();
  });

  it("agente PAUSADO abre a última versão, não o texto padrão", () => {
    const r = escolherVersoesDaTela([v(5, "superseded"), v(4, "superseded")]);
    expect(r.base?.id, "o prompt sumiria num agente pausado").toBe("v5");
    expect(r.draft).toBeNull();
    expect(r.published).toBeNull();
  });

  it("agente sem versão nenhuma não tem de onde partir — aí o padrão é a verdade", () => {
    const r = escolherVersoesDaTela([]);
    expect(r.base).toBeNull();
    expect(r.draft).toBeNull();
    expect(r.published).toBeNull();
  });

  it("entre dois rascunhos, o mais novo", () => {
    const r = escolherVersoesDaTela([v(9, "draft"), v(10, "draft"), v(8, "published")]);
    expect(r.draft?.id).toBe("v10");
  });
});

describe("quem é a versão publicada: o PONTEIRO, não o rótulo", () => {
  it("ignora o rótulo quando o ponteiro está vazio", () => {
    const r = escolherVersoesDaTela([v(1, "published")], null);
    expect(r.published, "a tela diria 'no ar' um agente que o runtime não atende").toBeNull();
    expect(r.base?.id, "mesmo assim o editor abre a última versão").toBe("v1");
  });

  it("segue o ponteiro mesmo que o rótulo aponte para outra", () => {
    const r = escolherVersoesDaTela([v(2, "superseded"), v(3, "published")], "v2");
    expect(r.published?.id).toBe("v2");
  });

  it("sem o ponteiro informado, mantém o comportamento antigo", () => {
    // Chamador que ainda não passa o argumento não perde a versão publicada.
    const r = escolherVersoesDaTela([v(4, "published")]);
    expect(r.published?.id).toBe("v4");
  });
});
