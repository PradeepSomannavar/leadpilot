/**
 * A CLÁUSULA 9 DO DOCUMENTO DO OPERADOR (#4520) — a prova de que ela deixa de
 * ser uma frase fixa.
 *
 * O defeito medido em `docs/saas/contrato-e-lgpd.md` e em `lib/legal/operador.ts`
 * era o mesmo: "as conversas vão para provedores fora do Brasil", escrita à mão
 * uma vez, igual para toda instalação. Uma instalação cujo único provedor é um
 * endpoint próprio no servidor do próprio operador lia a mesma frase de uma
 * instalação que manda tudo para os Estados Unidos.
 *
 * O que este arquivo prende:
 *   1. a lista sai do REGISTRO de provedores ativos (credencial ativa e validada
 *      + chave de plataforma do `.env`), não de uma constante paralela;
 *   2. cada provedor ativo entra com o que o catálogo sabe dele: o país que ele
 *      DECLARA para processamento (com fonte e data) ou a SEDE registrada — e a
 *      cláusula diz qual dos dois é, porque não são a mesma coisa (#4588);
 *   3. provedor sem sede e sem declaração aparece com a frase própria — nunca sumido;
 *   4. sem nenhum ativo, a cláusula diz que não há transferência por IA;
 *   5. leitura que falhou NÃO vira "não há transferência" — é `null`, e a
 *      cláusula tem frase própria para isso.
 */
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { PROVEDORES, PROVEDORES_DE_DECISAO } from "@/lib/ai/pontos/provedores";
import { PROVEDORES_DE_SERVICO } from "@/lib/ai/pontos/provedores-de-servico";
import {
  clausulaDeTransferenciaInternacional,
  CONSULTA_DOS_PAISES_EM,
  provedoresAtivosDaInstalacao,
} from "@/lib/legal/operador";

/**
 * O dublê mínimo de `ai_provider_credentials` para esta leitura: aplica os DOIS
 * filtros que a consulta usa (`is_active` e `validated_at is not null`), como o
 * PostgREST aplicaria. Um dublê que ignorasse os filtros mediria o dublê — e o
 * caso "credencial inativa não entra" passaria sem que a consulta filtrasse.
 */
function dbDeCredenciais(
  linhas: Array<{ provider: string; is_active?: boolean; validated_at?: string | null }>,
  erro: { message: string } | null = null,
): SupabaseClient {
  let soAtivas = false;
  const consulta = {
    select: () => consulta,
    eq: (coluna: string, valor: unknown) => {
      if (coluna === "is_active") soAtivas = valor === true;
      return consulta;
    },
    not: async (coluna: string, operador: string, valor: unknown) => {
      if (erro) return { data: null, error: erro };
      // A consulta tem de ser a que o produto precisa: sem os dois filtros, a
      // credencial desativada e a que ainda não foi validada entrariam no
      // contrato como se estivessem em uso.
      if (coluna !== "validated_at" || operador !== "is" || valor !== null) {
        throw new Error(`filtro inesperado: not(${coluna}, ${operador}, ${valor})`);
      }
      const ativas = linhas.filter(
        (linha) => (!soAtivas || linha.is_active === true) && (linha.validated_at ?? null) !== null,
      );
      return { data: ativas.map((linha) => ({ provider: linha.provider })), error: null };
    },
  };
  return { from: () => consulta } as unknown as SupabaseClient;
}

describe("clausulaDeTransferenciaInternacional — o texto vem dos provedores ativos", () => {
  it("dois provedores ativos: cita os DOIS países, com a data, e não cita os inativos", () => {
    const texto = clausulaDeTransferenciaInternacional(["anthropic", "google"]);

    // Nenhum dos dois tem país declarado no catálogo: o que a cláusula tem
    // deles é a SEDE registrada, e é assim que ela diz (#4588).
    expect(texto).toContain("Anthropic (headquarters in the United States");
    expect(texto).toContain("Google (headquarters in the United States");
    expect(texto).toContain("headquarters were checked in the catalog on 13/11/2026");
    expect(texto).toContain("ANPD Resolution CD/ANPD No. 19/2024");
    // O que NÃO está ativo não pode aparecer: listar provedor sem credencial
    // assusta sem informar (regra 1 da issue).
    expect(texto).not.toContain("OpenAI");
    expect(texto).not.toContain("DeepSeek");
    expect(texto).not.toContain("Requesty");
  });

  it("nenhum provedor ativo: a cláusula diz que não há transferência por IA", () => {
    const texto = clausulaDeTransferenciaInternacional([]);

    expect(texto).toContain("With the AI turned off, no conversation data is sent to an AI provider.");
    expect(texto).toContain("With the AI turned off, no conversation data is sent to an AI provider.");
    // Não "nada sai do servidor": a chave de Mapas manda coordenadas ao Google
    // sem IA ligada, e a Política de Privacidade declara isso.
    expect(texto).not.toContain("nothing leaves the server");
    expect(texto).not.toContain("processed by:");
  });

  it("provedor que não declara o país aparece — com a frase que manda consultar a política dele", () => {
    const texto = clausulaDeTransferenciaInternacional(["requesty"]);

    expect(texto).toContain("Requesty (doesn't declare the country; see the provider's policy)");
  });

  it("endpoint próprio: aparece como 'no servidor do operador', não como país estrangeiro", () => {
    const texto = clausulaDeTransferenciaInternacional(["custom"]);

    expect(texto).toContain("Custom provider (on the operator's server)");
    expect(texto).not.toContain("United States");
  });

  it("leitura que FALHOU (null) não vira 'não há transferência'", () => {
    const texto = clausulaDeTransferenciaInternacional(null);

    expect(texto).toContain("It wasn't possible to confirm right now, from this installation's database, which AI providers are active; the current list is in AI Agent › Credentials. The CRM and the database are on the operator's server, in Brazil. As the controller, you must state in your policy the transfer mechanism you adopt (ANPD Resolution CD/ANPD No. 19/2024).");
    expect(texto).not.toContain("With the AI turned off");
  });

  it("a ordem é a do catálogo, e id repetido não duplica a linha", () => {
    // `google` vem antes de `deepseek` no catálogo; a ordem de chegada é a
    // inversa de propósito — dois documentos da mesma instalação têm de sair
    // iguais.
    const texto = clausulaDeTransferenciaInternacional(["deepseek", "google", "deepseek"]);

    expect(texto.indexOf("Google (headquarters in the United States")).toBeLessThan(
      texto.indexOf("DeepSeek (China"),
    );
    expect(texto.match(/DeepSeek \(China/g)).toHaveLength(1);
  });

  it("só o Jev ligado: a TypeSafe AI aparece, pelo nome da empresa — nunca 'nada sai do servidor'", () => {
    // O Jev não conversa (não está em `PROVEDORES`), mas recebe cada mensagem do
    // cliente nos Estados Unidos — a Política de Privacidade já declara isso.
    const texto = clausulaDeTransferenciaInternacional(["typesafe"]);

    expect(texto).toContain("TypeSafe AI (headquarters in the United States");
    expect(texto).not.toContain("Jev");
    expect(texto).not.toContain("With the AI turned off");
    expect(texto).not.toContain("nothing leaves the server");
  });

  it("serviço de voz ligado: a ElevenLabs aparece, sem país inventado", () => {
    const texto = clausulaDeTransferenciaInternacional(["anthropic", "elevenlabs"]);

    expect(texto).toContain("Anthropic (headquarters in the United States");
    expect(texto).toContain("ElevenLabs (doesn't declare the country; see the provider's policy)");
  });

  it.each([...PROVEDORES, ...PROVEDORES_DE_DECISAO, ...PROVEDORES_DE_SERVICO])(
    "catraca: $id tem país declarado no catálogo",
    (provedor) => {
      // Sem isto, um provedor novo entraria no produto e sumiria da cláusula em
      // silêncio — o defeito original, agora com outra causa.
      expect(provedor.pais).toBeTruthy();
    },
  );

  it("a data do catálogo é ISO e sai no texto como conferência de SEDE", () => {
    expect(CONSULTA_DOS_PAISES_EM).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(clausulaDeTransferenciaInternacional(["anthropic"])).toContain(
      `The headquarters were checked in the catalog on ${CONSULTA_DOS_PAISES_EM.split("-").reverse().join("/")}.`,
    );
    // Declaração do provedor tem a data DELA — a do catálogo não datam uma
    // afirmação que o provedor não fez (#4588).
    expect(clausulaDeTransferenciaInternacional(["anthropic"])).not.toContain("provider's declaration");
  });
});

describe("provedoresAtivosDaInstalacao — o registro que a cláusula lê", () => {
  it("credencial ativa e validada + chave do .env, na ordem do catálogo", async () => {
    const db = dbDeCredenciais([
      { provider: "deepseek", is_active: true, validated_at: "2026-11-01T10:00:00Z" },
      { provider: "anthropic", is_active: true, validated_at: "2026-11-02T10:00:00Z" },
    ]);

    const ativos = await provedoresAtivosDaInstalacao(db, { OPENAI_API_KEY: "sk-teste" });

    expect(ativos).toEqual(["anthropic", "openai", "deepseek"]);
    // E o texto composto a partir DESSE registro cita os três países.
    const texto = clausulaDeTransferenciaInternacional(ativos);
    expect(texto).toContain("Anthropic (headquarters in the United States");
    expect(texto).toContain("OpenAI (headquarters in the United States");
    expect(texto).toContain("DeepSeek (China — provider's declaration, consulted on 12/11/2026)");
  });

  it("credencial desativada ou ainda não validada NÃO entra na lista", async () => {
    const db = dbDeCredenciais([
      { provider: "google", is_active: false, validated_at: "2026-11-01T10:00:00Z" },
      { provider: "openrouter", is_active: true, validated_at: null },
    ]);

    expect(await provedoresAtivosDaInstalacao(db, {})).toEqual([]);
  });

  it("credencial do Jev e da voz entram na lista, depois dos que conversam", async () => {
    const db = dbDeCredenciais([
      { provider: "elevenlabs", is_active: true, validated_at: "2026-11-01T10:00:00Z" },
      { provider: "typesafe", is_active: true, validated_at: "2026-11-01T10:00:00Z" },
      { provider: "google", is_active: true, validated_at: "2026-11-01T10:00:00Z" },
    ]);

    expect(await provedoresAtivosDaInstalacao(db, {})).toEqual(["google", "typesafe", "elevenlabs"]);
  });

  it("chave vazia no .env é ausente — o contrato do template de instalação", async () => {
    const db = dbDeCredenciais([]);

    expect(
      await provedoresAtivosDaInstalacao(db, { ANTHROPIC_API_KEY: "   ", OPENAI_API_KEY: "" }),
    ).toEqual([]);
  });

  it("leitura do banco falhou: devolve null, não lista vazia", async () => {
    const db = dbDeCredenciais([], { message: "canceling statement due to statement timeout" });

    expect(await provedoresAtivosDaInstalacao(db, {})).toBeNull();
  });
});
