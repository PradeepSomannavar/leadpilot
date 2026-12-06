import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const vapidReady = vi.hoisted(() => vi.fn<() => boolean>());
vi.mock("@/app/app/settings/notifications/_sons", () => ({ SonsDosAvisos: () => null }));

vi.mock("@/app/app/settings/notifications/_tela-bloqueada", () => ({ ConteudoNaTelaBloqueada: () => null }));
vi.mock("@/lib/notifications/vapid", () => ({ isVapidReady: vapidReady }));
vi.mock("@/lib/auth/server", () => ({ requireAuth: vi.fn().mockResolvedValue({}) }));
vi.mock("@/app/app/settings/notifications/_client", () => ({
  NotificationPrefsClient: () => <table />,
}));

async function screenWith(keys: boolean): Promise<string> {
  vapidReady.mockReturnValue(keys);
  const { default: NotificationsPage } = await import(
    "@/app/app/settings/notifications/page"
  );
  return renderToStaticMarkup(await NotificationsPage());
}

describe("Notifications screen — what it says about this installation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("the instrument is alive — positive control before any conclusions", async () => {
    const withoutKeys = await screenWith(false);
    const withKeys = await screenWith(true);

    expect(vapidReady, "a página nem chamou vapidPronto()").toHaveBeenCalled();
    expect(
      withoutKeys === withKeys,
      "a tela renderiza o MESMO HTML nos dois estados — ela parou de perguntar",
    ).toBe(false);
  });

  it("⭐ WITHOUT the VAPID pair: tells the limit, and tells you what to do", async () => {
    const html = await screenWith(false);

    expect(html).toContain("push-status-faltando-chaves");
    expect(html).not.toContain("push-status-pronto");


    expect(html).toMatch(/In this installation, notifications only appear with the site open\./i);

    expect(html).toMatch(/To also receive it with the tab closed, whoever administers the server needs to run the installation update:/);
    expect(html).toContain("<code>bash hostgator-setup-kit/update.sh</code>");
    expect(html).not.toContain("--force");

    expect(html).toContain("npx web-push generate-vapid-keys");
    expect(html).toContain("VAPID_PUBLIC_KEY");
    expect(html).toContain("VAPID_PRIVATE_KEY");
    expect(html).toMatch(/replace a pair that already exists/);
  });

  it("⭐ WITHOUT VAPID pair: DOES NOT claim that Push already works", async () => {
    const html = await screenWith(false);



    expect(
      html,
      "a tela afirma que o Push já funciona numa instalação sem as chaves",
    ).not.toMatch(/already work for every category, including with the tab closed/i);

    if (/aba fechada/i.test(html)) {
      expect(
        html,
        "a tela fala em aba fechada sem dizer que ela depende de configuração",
      ).toMatch(/needs to run the installation update|generate the pair once/i);
    }
  });

  it("⭐ WITH VAPID pair: announces the tab closed, without asking for any configuration", async () => {
    const html = await screenWith(true);

    expect(html).toContain("push-status-pronto");
    expect(html).not.toContain("push-status-faltando-chaves");
    expect(html).toMatch(/with the tab closed/i);



    expect(
      html,
      "a instalação já tem as chaves e a tela ainda manda gerar o par",
    ).not.toContain("npx web-push generate-vapid-keys");
  });
});
