import { beforeEach, describe, expect, it, vi } from "vitest";

const banco = vi.hoisted(() => ({
  linha: null as Record<string, unknown> | null,
  leituras: 0,
  portao: null as { liberar: () => void; esperar: Promise<void> } | null,
  erro: null as { code: string; message: string } | null,
  render: null as { linhaGuardada: Record<string, unknown> | null; respondido: boolean } | null,
}));

/** O `maybeSingle` do dublê. `sinal` = o que `.abortSignal()` pôs na requisição. */
async function lerDoBanco(sinal: AbortSignal | undefined) {
  const render = banco.render;
  if (render && !sinal && render.respondido) {
    // Deduplicado: nenhuma ida ao banco, e a linha é a de quando o render leu.
    return { data: render.linhaGuardada, error: null };
  }
  banco.leituras += 1;
  const capturada = banco.linha;
  if (banco.portao) await banco.portao.esperar;
  if (banco.erro) return { data: null, error: banco.erro };
  if (render && !sinal) {
    render.respondido = true;
    render.linhaGuardada = capturada;
  }
  return { data: capturada, error: null };
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => lerDoBanco(undefined),
          abortSignal: (sinal: AbortSignal) => ({ maybeSingle: () => lerDoBanco(sinal) }),
        }),
      }),
    }),
  }),
}));

const SEM_LOGO = {
  app_name: "Revenda XPTO",
  logo_url: null,
  logo_path: null,
  accent_hex: null,
  show_powered_by: true,
  seeded_from_env: false,
  fallback_at: null,
  fallback_reason: null,
};

const CAMINHO_SUBIDO = "platform/6f1c2a90-7d3e-4a11-9b8c-0d2e4f6a8b10.png";
const COM_LOGO = { ...SEM_LOGO, logo_path: CAMINHO_SUBIDO };

/** Uma instância NOVA do módulo — o que o bundler cria para cada runtime. */
async function instancia() {
  vi.resetModules();
  return import("@/lib/branding/instalacao");
}

describe("o memo da marca da instalação atravessa instâncias do módulo", () => {
  beforeEach(async () => {
    banco.linha = SEM_LOGO;
    banco.leituras = 0;
    (await instancia()).invalidarMarcaDaInstalacao();
  });

  it("a invalidação feita pela instância da ROTA alcança a instância da TELA", async () => {
    const tela = await instancia();
    const rota = await instancia();
    expect(
      tela,
      "controle: sem duas instâncias distintas este teste não reproduz nada",
    ).not.toBe(rota);

    // 1. A tela renderizou uma vez — o memo guardou a linha SEM logo.
    expect((await tela.marcaDaInstalacao())?.logo_path).toBeNull();

    // 2. A rota gravou o arquivo e invalidou, que é o que ela faz hoje
    //    (`app/api/v1/marca/logo/route.ts`, dentro de `gravarCaminho`).
    banco.linha = COM_LOGO;
    rota.invalidarMarcaDaInstalacao();

    // 3. O render seguinte (o `router.refresh()` do campo de logo) TEM de ver o
    //    arquivo. É esta linha que fica vermelha com o memo preso ao módulo.
    expect((await tela.marcaDaInstalacao())?.logo_path).toBe(CAMINHO_SUBIDO);
  });

  it("e no sentido inverso — quem grava pela tela é visto por quem monta o e-mail", async () => {
    const tela = await instancia();
    const rota = await instancia();

    expect((await rota.marcaDaInstalacao())?.logo_path).toBeNull();
    banco.linha = COM_LOGO;
    tela.invalidarMarcaDaInstalacao();
    expect((await rota.marcaDaInstalacao())?.logo_path).toBe(CAMINHO_SUBIDO);
  });

  it("duas instâncias, UMA ida ao banco — o memo é do processo também na leitura", async () => {
    const tela = await instancia();
    const rota = await instancia();
    await tela.marcaDaInstalacao();
    await rota.marcaDaInstalacao();
    expect(banco.leituras, "cada instância manteve o próprio cache").toBe(1);
  });

  it("CONTROLE: sem invalidação o memo continua servindo a linha velha", async () => {
    // Sem este caso, os três acima passariam verdes com o cache simplesmente
    // REMOVIDO — e aí a tela pagaria uma consulta por render sem ninguém notar.
    const tela = await instancia();
    expect((await tela.marcaDaInstalacao())?.logo_path).toBeNull();
    banco.linha = COM_LOGO;
    expect((await tela.marcaDaInstalacao())?.logo_path).toBeNull();
    expect(banco.leituras, "o memo deixou de ser memo").toBe(1);
  });
});

describe("uma escrita DURANTE a leitura não pode ser desfeita pela leitura", () => {
  beforeEach(async () => {
    banco.linha = SEM_LOGO;
    banco.leituras = 0;
    banco.portao = null;
    (await instancia()).invalidarMarcaDaInstalacao();
  });

  it("a leitura que começou antes da escrita NÃO reinstala o valor velho", async () => {
    const tela = await instancia();
    const rota = await instancia();

    // 1. A tela começa a ler e fica presa no portão, ainda vendo SEM_LOGO.
    let liberar!: () => void;
    banco.portao = { liberar: () => {}, esperar: new Promise<void>((r) => (liberar = r)) };
    const emVoo = tela.marcaDaInstalacao();

    // 2. A rota grava o logo e invalida — exatamente o que o upload faz.
    banco.linha = COM_LOGO;
    rota.invalidarMarcaDaInstalacao();

    // 3. A leitura presa volta AGORA, com o valor de antes da escrita.
    liberar();
    const velha = await emVoo;
    expect(velha?.logo_path, "controle: a leitura em voo tem mesmo de voltar velha").toBeNull();

    banco.portao = null;
    const leiturasAntes = banco.leituras;
    const depois = await tela.marcaDaInstalacao();
    expect(
      banco.leituras,
      "a leitura seguinte tem de ir ao banco — o memo não pode ter sido reinstalado",
    ).toBeGreaterThan(leiturasAntes);
    expect(depois?.logo_path, "a tela precisa enxergar o logo recém-subido").toBe(CAMINHO_SUBIDO);
  });

  it("sem escrita no meio, a leitura memoiza normalmente — o conserto não desligou o memo", () => {
    // Controle NEGATIVO do caso acima: se o conserto tivesse desarmado o memo em
    // geral, este caso viraria "vai ao banco toda vez" e ninguém notaria a perda.
    return (async () => {
      const tela = await instancia();
      const primeira = banco.leituras;
      await tela.marcaDaInstalacao();
      const depoisDaPrimeira = banco.leituras;
      await tela.marcaDaInstalacao();
      expect(banco.leituras, "a segunda leitura tem de vir do memo").toBe(depoisDaPrimeira);
      expect(depoisDaPrimeira, "a primeira tem de ter ido ao banco").toBeGreaterThan(primeira);
    })();
  });
});

describe("a leitura que FALHOU depois da escrita não vira fato memoizado", () => {
  beforeEach(async () => {
    banco.linha = COM_LOGO;
    banco.leituras = 0;
    banco.portao = null;
    banco.erro = null;
    (await instancia()).invalidarMarcaDaInstalacao();
  });

  it("o render seguinte PERGUNTA ao banco de novo, e enxerga o logo subido", async () => {
    const tela = await instancia();
    const rota = await instancia();

    // 1. O upload terminou: 200 e invalidação, na ordem real da rota
    //    (`gravarCaminho` grava e SÓ DEPOIS invalida).
    rota.invalidarMarcaDaInstalacao();

    // 2. E é DEPOIS dela que a leitura do render falha — um pooler sem
    //    resposta, no exato instante em que a tela vai desenhar a barra.
    banco.erro = { code: "503", message: "pooler sem resposta" };
    expect(await tela.marcaDaInstalacao(), "na falha vale o `.env` deste render").toBeNull();
    expect(banco.leituras, "controle: a leitura falhando foi ao banco uma vez").toBe(1);

    banco.erro = null;
    const linha = await tela.marcaDaInstalacao();
    expect(
      banco.leituras,
      "a falha não pode ser servida do memo como se fosse leitura",
    ).toBe(2);
    expect(linha?.logo_path, "o logo recém-subido tem de aparecer no render seguinte").toBe(
      CAMINHO_SUBIDO,
    );
  });

  it("CONTROLE: leitura bem-sucedida continua sendo memoizada", async () => {
    // Sem este caso, o conserto passaria verde com o memo simplesmente DESLIGADO
    // — e aí toda tela pagaria uma consulta por render sem ninguém notar.
    const tela = await instancia();
    expect((await tela.marcaDaInstalacao())?.logo_path).toBe(CAMINHO_SUBIDO);
    await tela.marcaDaInstalacao();
    expect(banco.leituras, "uma ida ao banco por TTL continua sendo o contrato").toBe(1);
  });
});

describe("a deduplicação de fetch do render não ressuscita a linha pré-escrita", () => {
  beforeEach(async () => {
    banco.linha = SEM_LOGO;
    banco.leituras = 0;
    banco.portao = null;
    banco.erro = null;
    banco.render = null;
    (await instancia()).invalidarMarcaDaInstalacao();
  });

  it("a chamada do MESMO render feita depois da invalidação lê o banco de verdade", async () => {
    const tela = await instancia();
    const rota = await instancia();

    // 1. Um prefetch RSC começa com o memo vencido: a primeira chamada vai ao banco.
    banco.render = { linhaGuardada: null, respondido: false };
    expect((await tela.marcaDaInstalacao())?.logo_path).toBeNull();

    // 2. No meio desse render, o upload grava e invalida.
    banco.linha = COM_LOGO;
    rota.invalidarMarcaDaInstalacao();

    // 3. O mesmo render chama de novo (o layout seguinte da árvore).
    await tela.marcaDaInstalacao();
    banco.render = null;

    // 4. O render seguinte — o GET de `/app/inbox` — tem de ver o logo. É esta
    //    asserção que fica vermelha quando a leitura não sai do dedupe.
    expect(
      (await tela.marcaDaInstalacao())?.logo_path,
      "o memo guardou a resposta deduplicada de ANTES do upload",
    ).toBe(CAMINHO_SUBIDO);
  });

  it("CONTROLE: o dublê deduplica de verdade quem não leva sinal", async () => {
    // Sem este caso, o de cima passaria verde com um dublê que nunca deduplica —
    // e não estaria medindo nada.
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const consulta = () =>
      createAdminClient().from("platform_branding").select("*").eq("id", 1).maybeSingle();
    banco.render = { linhaGuardada: null, respondido: false };
    expect((await consulta()).data?.logo_path).toBeNull();
    banco.linha = COM_LOGO;
    expect(
      (await consulta()).data?.logo_path,
      "sem sinal, o render recebe a resposta guardada",
    ).toBeNull();
  });
});
