import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const vapidPronto = vi.hoisted(() => vi.fn<() => boolean>());
vi.mock("@/app/app/settings/notifications/_sons", () => ({ SonsDosAvisos: () => null }));
// A seção da tela bloqueada lê a organização no servidor; tem teste próprio.
vi.mock("@/app/app/settings/notifications/_tela-bloqueada", () => ({ ConteudoNaTelaBloqueada: () => null }));
vi.mock("@/lib/notifications/vapid", () => ({ vapidPronto }));
vi.mock("@/lib/auth/server", () => ({ requireAuth: vi.fn().mockResolvedValue({}) }));
vi.mock("@/app/app/settings/notifications/_client", () => ({
  NotificationPrefsClient: () => <table />,
}));

async function telaCom(chaves: boolean): Promise<string> {
  vapidPronto.mockReturnValue(chaves);
  const { default: NotificationsPage } = await import(
    "@/app/app/settings/notifications/page"
  );
  return renderToStaticMarkup(await NotificationsPage());
}

describe("tela de Notificações — o que ela afirma sobre esta instalação", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("o instrumento está vivo — controle positivo antes de qualquer conclusão", async () => {
    const semChaves = await telaCom(false);
    const comChaves = await telaCom(true);

    expect(vapidPronto, "a página nem chamou vapidPronto()").toHaveBeenCalled();
    expect(
      semChaves === comChaves,
      "a tela renderiza o MESMO HTML nos dois estados — ela parou de perguntar",
    ).toBe(false);
  });

  it("⭐ SEM o par VAPID: diz o limite, e diz o que fazer", async () => {
    const html = await telaCom(false);

    expect(html).toContain("push-status-faltando-chaves");
    expect(html).not.toContain("push-status-pronto");

    // O limite, em português de gente — não «VAPID ausente».
    expect(html).toMatch(/In this installation, notifications only appear with the site open\./i);

    expect(html).toMatch(/To also receive it with the tab closed, whoever administers the server needs to run the installation update:/);
    expect(html).toContain("<code>bash hostgator-setup-kit/update.sh</code>");
    expect(html).not.toContain("--force");
    // Fora do kit, o comando de sempre — e o aviso de não trocar um par existente.
    expect(html).toContain("npx web-push generate-vapid-keys");
    expect(html).toContain("VAPID_PUBLIC_KEY");
    expect(html).toContain("VAPID_PRIVATE_KEY");
    expect(html).toMatch(/replace a pair that already exists/);
  });

  it("⭐ SEM o par VAPID: NÃO afirma que o Push já funciona", async () => {
    const html = await telaCom(false);

    // Esta é a afirmação literal que existia antes e era falsa neste estado:
    // «In-app (toast) e Push (Chrome) já funcionam para as cinco categorias».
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

  it("⭐ COM o par VAPID: anuncia a aba fechada, sem pedir configuração nenhuma", async () => {
    const html = await telaCom(true);

    expect(html).toContain("push-status-pronto");
    expect(html).not.toContain("push-status-faltando-chaves");
    expect(html).toMatch(/with the tab closed/i);

    // Capacidade que já está de pé não pode continuar pedindo que o operador
    // rode um comando: seria mandá-lo mexer no `.env` de produção à toa.
    expect(
      html,
      "a instalação já tem as chaves e a tela ainda manda gerar o par",
    ).not.toContain("npx web-push generate-vapid-keys");
  });
});
