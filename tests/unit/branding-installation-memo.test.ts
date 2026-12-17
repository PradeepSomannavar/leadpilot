import { beforeEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({
  linha: null as Record<string, unknown> | null,
  leituras: 0,
  portao: null as { liberar: () => void; esperar: Promise<void> } | null,
  erro: null as { code: string; message: string } | null,
  render: null as { linhaGuardada: Record<string, unknown> | null; respondido: boolean } | null,
}));


async function readOfDatabase(sign: AbortSignal | undefined) {
  const render = database.render;
  if (render && !sign && render.respondido) {

    return { data: render.linhaGuardada, error: null };
  }
  database.leituras += 1;
  const capturada = database.linha;
  if (database.portao) await database.portao.esperar;
  if (database.erro) return { data: null, error: database.erro };
  if (render && !sign) {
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
          maybeSingle: () => readOfDatabase(undefined),
          abortSignal: (sign: AbortSignal) => ({ maybeSingle: () => readOfDatabase(sign) }),
        }),
      }),
    }),
  }),
}));

const WITHOUT_LOGO = {
  app_name: "Revenda XPTO",
  logo_url: null,
  logo_path: null,
  accent_hex: null,
  show_powered_by: true,
  seeded_from_env: false,
  fallback_at: null,
  fallback_reason: null,
};

const PATH_SUBIDO = "platform/6f1c2a90-7d3e-4a11-9b8c-0d2e4f6a8b10.png";
const WITH_LOGO = { ...WITHOUT_LOGO, logo_path: PATH_SUBIDO };


async function instancia() {
  vi.resetModules();
  return import("@/lib/branding/installation");
}

describe("Installation tag memo crosses module instances", () => {
  beforeEach(async () => {
    database.linha = WITHOUT_LOGO;
    database.leituras = 0;
    (await instancia()).invalidateInstallationBranding();
  });

  it("the invalidation made by the ROUTE instance reaches the SCREEN instance", async () => {
    const screen = await instancia();
    const route = await instancia();
    expect(
      screen,
      "controle: sem duas instâncias distintas este teste não reproduz nada",
    ).not.toBe(route);


    expect((await screen.installationBranding())?.logo_path).toBeNull();



    database.linha = WITH_LOGO;
    route.invalidateInstallationBranding();



    expect((await screen.installationBranding())?.logo_path).toBe(PATH_SUBIDO);
  });

  it("and in the opposite direction — whoever records the screen is seen by whoever creates the email", async () => {
    const screen = await instancia();
    const route = await instancia();

    expect((await route.installationBranding())?.logo_path).toBeNull();
    database.linha = WITH_LOGO;
    screen.invalidateInstallationBranding();
    expect((await route.installationBranding())?.logo_path).toBe(PATH_SUBIDO);
  });

  it("two instances, ONE trip to the bank — the memo is also from the process in reading", async () => {
    const screen = await instancia();
    const route = await instancia();
    await screen.installationBranding();
    await route.installationBranding();
    expect(database.leituras, "cada instância manteve o próprio cache").toBe(1);
  });

  it("CONTROL: without invalidation, the memo continues serving the old line", async () => {


    const screen = await instancia();
    expect((await screen.installationBranding())?.logo_path).toBeNull();
    database.linha = WITH_LOGO;
    expect((await screen.installationBranding())?.logo_path).toBeNull();
    expect(database.leituras, "o memo deixou de ser memo").toBe(1);
  });
});

describe("Writing DURING reading cannot be undone by reading", () => {
  beforeEach(async () => {
    database.linha = WITHOUT_LOGO;
    database.leituras = 0;
    database.portao = null;
    (await instancia()).invalidateInstallationBranding();
  });

  it("reading that started before writing DOES NOT reinstall the old value", async () => {
    const screen = await instancia();
    const route = await instancia();


    let release!: () => void;
    database.portao = { liberar: () => {}, esperar: new Promise<void>((r) => (release = r)) };
    const inVoo = screen.installationBranding();


    database.linha = WITH_LOGO;
    route.invalidateInstallationBranding();


    release();
    const old = await inVoo;
    expect(old?.logo_path, "controle: a leitura em voo tem mesmo de voltar velha").toBeNull();

    database.portao = null;
    const readingsBefore = database.leituras;
    const after = await screen.installationBranding();
    expect(
      database.leituras,
      "a leitura seguinte tem de ir ao banco — o memo não pode ter sido reinstalado",
    ).toBeGreaterThan(readingsBefore);
    expect(after?.logo_path, "a tela precisa enxergar o logo recém-subido").toBe(PATH_SUBIDO);
  });

  it("without writing in the middle, reading memoizes normally — the repair did not turn off the memo", () => {


    return (async () => {
      const screen = await instancia();
      const first = database.leituras;
      await screen.installationBranding();
      const afterOfFirst = database.leituras;
      await screen.installationBranding();
      expect(database.leituras, "a segunda leitura tem de vir do memo").toBe(afterOfFirst);
      expect(afterOfFirst, "a primeira tem de ter ido ao banco").toBeGreaterThan(first);
    })();
  });
});

describe("the reading that FAILED after writing does not become a memorized fact", () => {
  beforeEach(async () => {
    database.linha = WITH_LOGO;
    database.leituras = 0;
    database.portao = null;
    database.erro = null;
    (await instancia()).invalidateInstallationBranding();
  });

  it("the next render ASKS the bank again, and sees the logo raised", async () => {
    const screen = await instancia();
    const route = await instancia();



    route.invalidateInstallationBranding();



    database.erro = { code: "503", message: "pooler sem resposta" };
    expect(await screen.installationBranding(), "na falha vale o `.env` deste render").toBeNull();
    expect(database.leituras, "controle: a leitura falhando foi ao banco uma vez").toBe(1);

    database.erro = null;
    const row = await screen.installationBranding();
    expect(
      database.leituras,
      "a falha não pode ser servida do memo como se fosse leitura",
    ).toBe(2);
    expect(row?.logo_path, "o logo recém-subido tem de aparecer no render seguinte").toBe(
      PATH_SUBIDO,
    );
  });

  it("CONTROL: Successful reading continues to be memorized", async () => {


    const screen = await instancia();
    expect((await screen.installationBranding())?.logo_path).toBe(PATH_SUBIDO);
    await screen.installationBranding();
    expect(database.leituras, "uma ida ao banco por TTL continua sendo o contrato").toBe(1);
  });
});

describe("render fetch deduplication does not resurrect the pre-written line", () => {
  beforeEach(async () => {
    database.linha = WITHOUT_LOGO;
    database.leituras = 0;
    database.portao = null;
    database.erro = null;
    database.render = null;
    (await instancia()).invalidateInstallationBranding();
  });

  it("the SAME render call made after invalidation actually reads the database", async () => {
    const screen = await instancia();
    const route = await instancia();


    database.render = { linhaGuardada: null, respondido: false };
    expect((await screen.installationBranding())?.logo_path).toBeNull();


    database.linha = WITH_LOGO;
    route.invalidateInstallationBranding();


    await screen.installationBranding();
    database.render = null;



    expect(
      (await screen.installationBranding())?.logo_path,
      "o memo guardou a resposta deduplicada de ANTES do upload",
    ).toBe(PATH_SUBIDO);
  });

  it("CONTROL: the stuntman actually deduplicates those who don’t have a signal", async () => {


    const { createAdminClient } = await import("@/lib/supabase/admin");
    const query = () =>
      createAdminClient().from("platform_branding").select("*").eq("id", 1).maybeSingle();
    database.render = { linhaGuardada: null, respondido: false };
    expect((await query()).data?.logo_path).toBeNull();
    database.linha = WITH_LOGO;
    expect(
      (await query()).data?.logo_path,
      "sem sinal, o render recebe a resposta guardada",
    ).toBeNull();
  });
});
