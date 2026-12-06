import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notifications/vapid", () => ({ isVapidReady: () => true }));
vi.mock("@/lib/auth/server", () => ({ requireAuth: vi.fn().mockResolvedValue({}) }));
vi.mock("@/app/app/settings/notifications/_client", () => ({ NotificationPrefsClient: () => null }));
vi.mock("@/app/app/settings/notifications/_tarefas", () => ({ TaskReminderPrefs: () => null }));
vi.mock("@/app/app/settings/notifications/_sons", () => ({ SonsDosAvisos: () => null }));
vi.mock("@/app/app/settings/notifications/_tela-bloqueada", () => ({ ConteudoNaTelaBloqueada: () => null }));

import NotificationsPage from "@/app/app/settings/notifications/page";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("tela de Notificações com o par presente", () => {
  it("em contexto seguro com PushManager: diz que funciona com a aba fechada", async () => {
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("PushManager", function PushManager() {});
    render(await NotificationsPage());
    expect(screen.getByTestId("push-status-pronto")).toHaveTextContent("In-app (toast) and Push (Chrome) already work for every category, including with the tab closed.");
    expect(screen.queryByTestId("push-status-sem-https")).toBeNull();
  });

  it("em http://IP (contexto inseguro): não promete a aba fechada e diz que falta https", async () => {
    vi.stubGlobal("isSecureContext", false);
    render(await NotificationsPage());
    expect(screen.queryByTestId("push-status-pronto")).toBeNull();
    expect(screen.getByTestId("push-status-sem-https")).toHaveTextContent(/This address does not use a secure connection \(https\), and without it no browser delivers notifications with the site closed\./);
  });
});
