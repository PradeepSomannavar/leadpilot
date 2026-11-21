import { describe, expect, it, vi } from "vitest";

import { despareaVoz } from "@/lib/voice/desparear";
import type { WacallsClient } from "@/lib/wacalls/client";
import {
  chamadaDeVozLigada,
  estadoDaVoz,
  instalacaoOfereceVoz,
} from "@/lib/voice/opt-in";

describe("chamadaDeVozLigada — capacidade E consentimento, nunca um ou outro", () => {
  it("sem escolha da organização, fica DESLIGADA mesmo com o serviço de pé", () => {
    expect(chamadaDeVozLigada(null, true)).toBe(false);
  });

  it("a organização não liga o que a instalação não oferece", () => {
    // A outra direção: consentimento gravado não fabrica um serviço. Sem isto,
    // a tela mostraria "ligada" e o pareamento devolveria 503.
    expect(chamadaDeVozLigada(true, false)).toBe(false);
  });

  it("ligada exige as DUAS pontas", () => {
    expect(chamadaDeVozLigada(true, true)).toBe(true);
  });

  it("desligar explicitamente não se confunde com nunca ter escolhido", () => {
    expect(estadoDaVoz(false, true).motivo).toBe("organizacao_nao_ligou");
    expect(estadoDaVoz(null, true).motivo).toBe("organizacao_nao_ligou");
    expect(estadoDaVoz(true, false).motivo).toBe("instalacao_nao_oferece");
    expect(estadoDaVoz(true, true).motivo).toBe("ligada");
  });

  it("a instalação sem serviço vence a leitura do motivo", () => {
    expect(estadoDaVoz(null, false).motivo).toBe("instalacao_nao_oferece");
  });

  it("`.env` sem a chave, vazio ou só com espaço não oferece a feature", () => {
    expect(instalacaoOfereceVoz(undefined)).toBe(false);
    expect(instalacaoOfereceVoz("")).toBe(false);
    expect(instalacaoOfereceVoz("   ")).toBe(false);
    expect(instalacaoOfereceVoz("http://wacalls:8080")).toBe(true);
  });
});

/** Um Supabase de mentira que registra o que foi escrito na linha do canal. */
function supabaseFalso(linha: { id: string; wacalls_session_id: string | null } | null) {
  const escritas: Array<Record<string, unknown>> = [];
  const cadeia = {
    select: () => cadeia,
    eq: () => cadeia,
    is: () => cadeia,
    maybeSingle: async () => ({ data: linha, error: null }),
    update: (patch: Record<string, unknown>) => {
      escritas.push(patch);
      return { eq: () => ({ eq: async () => ({ error: null }) }) };
    },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { db: { from: () => cadeia } as any, escritas };
}

/** Cliente de mentira que registra a SEQUÊNCIA — é a ordem que se está provando. */
function wacallsFalso(falhaEm?: "logout" | "delete", erro = "wacalls_502: caiu") {
  const passos: string[] = [];
  const cliente = {
    logoutSession: async () => {
      passos.push("logout");
      if (falhaEm === "logout") throw new Error(erro);
    },
    deleteSession: async () => {
      passos.push("delete");
      if (falhaEm === "delete") throw new Error(erro);
    },
  } as unknown as WacallsClient;
  return { passos, cliente };
}

describe("despareaVoz — desligar não é esconder", () => {
  it("chama logout ANTES de delete, e só então arquiva a linha", async () => {
    const { db, escritas } = supabaseFalso({ id: "cs-1", wacalls_session_id: "wa-1" });
    const { cliente, passos } = wacallsFalso();

    const r = await despareaVoz(db, cliente, "org-1");

    // Presença antes de ordem: `indexOf` de algo que não foi chamado é -1, e
    // `-1 < 0` passaria alegremente num par que nunca aconteceu.
    expect(passos, "o logout não foi chamado").toContain("logout");
    expect(passos, "o delete não foi chamado").toContain("delete");
    expect(passos.indexOf("logout")).toBeLessThan(passos.indexOf("delete"));

    expect(r.desapareado).toBe(true);
    expect(escritas).toHaveLength(1);
    expect(escritas[0]).toMatchObject({ status: "STOPPED", wacalls_session_id: null });
    expect(escritas[0]!.archived_at).toBeTruthy();
  });

  it("se o serviço falhar, a linha NÃO é arquivada", async () => {
    const { db, escritas } = supabaseFalso({ id: "cs-1", wacalls_session_id: "wa-1" });
    const { cliente } = wacallsFalso("logout");

    await expect(despareaVoz(db, cliente, "org-1")).rejects.toThrow();
    expect(escritas, "arquivou a linha mesmo com o aparelho vinculado").toEqual([]);
  });

  it("a falha no DELETE também segura o banco", async () => {
    // O irmão do caso acima. Cobrir só o primeiro passo daria a sensação de
    // classe fechada com metade do caminho aberto.
    const { db, escritas } = supabaseFalso({ id: "cs-1", wacalls_session_id: "wa-1" });
    const { cliente } = wacallsFalso("delete");

    await expect(despareaVoz(db, cliente, "org-1")).rejects.toThrow();
    expect(escritas).toEqual([]);
  });

  it("sessão que o serviço de voz já não conhece (404) desparea e arquiva — não prende a organização", async () => {
    const { db, escritas } = supabaseFalso({ id: "cs-1", wacalls_session_id: "wa-1" });
    const { cliente, passos } = wacallsFalso("logout", 'wacalls_404: {"error":"no session wa-1"}');

    const r = await despareaVoz(db, cliente, "org-1");

    expect(r.desapareado).toBe(true);
    expect(passos).toEqual(["logout", "delete"]);
    expect(escritas[0]).toMatchObject({ status: "STOPPED", wacalls_session_id: null });
  });

  it("controle: só o 404 é tolerado — 409, 401 ou 500 continuam segurando o banco", async () => {
    for (const erro of ["wacalls_409: conflito", "wacalls_401: credencial", "wacalls_500: boom"]) {
      const { db, escritas } = supabaseFalso({ id: "cs-1", wacalls_session_id: "wa-1" });
      const { cliente } = wacallsFalso("delete", erro);
      await expect(despareaVoz(db, cliente, "org-1"), erro).rejects.toThrow();
      expect(escritas, erro).toEqual([]);
    }
  });

  it("desparear o que nunca foi pareado é sucesso, não erro", async () => {
    const { db, escritas } = supabaseFalso(null);
    const { cliente, passos } = wacallsFalso();

    const r = await despareaVoz(db, cliente, "org-1");

    expect(r).toEqual({ desapareado: false, channelSessionId: null });
    expect(passos, "falou com o serviço sem ter o que desparear").toEqual([]);
    expect(escritas).toEqual([]);
  });
});

describe("o cliente do WaCalls fala com o upstream autenticado", () => {
  it("manda Authorization: Bearer em toda chamada", async () => {
    // Sem isto o serviço responde 401 em tudo: o upstream autenticado não tem
    // modo aberto, e um processo server-to-server não tem o cookie de login.
    const fetchFalso = vi.fn(
      async (_url: string, _init?: RequestInit) => new Response("{}", { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchFalso);

    const { WacallsClient } = await import("@/lib/wacalls/client");
    await new WacallsClient("http://wacalls:8080", "tok-123").listSessions().catch(() => {});

    expect(fetchFalso).toHaveBeenCalled();
    const init = fetchFalso.mock.calls[0]![1]!;
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok-123");
    vi.unstubAllGlobals();
  });

  it("lê o histórico do envelope `calls`, não do `rows` do build sem autenticação", async () => {
    const fetchFalso = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(JSON.stringify({ calls: [{ callId: "c1" }], nextCursor: "abc" }), {
          status: 200,
        }),
    );
    vi.stubGlobal("fetch", fetchFalso);

    const { WacallsClient } = await import("@/lib/wacalls/client");
    const out = await new WacallsClient("http://wacalls:8080", "tok").history("s1");

    expect(out.calls).toHaveLength(1);
    expect(out.nextCursor).toBe("abc");
    vi.unstubAllGlobals();
  });
});
