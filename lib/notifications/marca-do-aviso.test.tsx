import { type ReactElement, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("./emit", () => ({ emitNotification: vi.fn() }));

import { toast } from "sonner";

import { entregarAviso } from "./deliver";
import { MarcaDoCanal, aderecosDoAviso } from "./marca-do-aviso";

const CHANNEL_WITHOUT_ICON = "var(--color-text-muted)";

function optionsOfLastToast(): {
  icon?: ReactElement;
  style?: { borderLeft?: string };
  description?: string;
  action?: { label: string };
} {
  const call = vi.mocked(toast).mock.calls.at(-1);
  if (!call) throw new Error("nenhum toast foi entregue");
  return call[1] as unknown as ReturnType<typeof optionsOfLastToast>;
}

function noticeOfMessage(channel?: string): void {
  entregarAviso({
    category: "message",
    kind: "message_inbound",
    title: "Maria Souza",
    body: "oi",
    tag: "conv-1",
    href: "/app/inbox?id=conv-1",
    ...(channel === undefined ? {} : { canal: channel }),
  });
}

describe("entregarAviso with channel", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("sem servidor no teste"))));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  it("WhatsApp: faixa verde and ícone of the rede in the toast", () => {
    noticeOfMessage("whatsapp");

    const options = optionsOfLastToast();
    expect(options.style?.borderLeft).toBe("3px solid var(--color-canal-whatsapp)");
    expect(options.icon, "o aviso não carrega marca nenhuma").toBeDefined();

    expect(renderToStaticMarkup(options.icon as ReactElement)).toContain("Channel: WhatsApp");
  });

  it("Telegram: faixa azul and name of the rede in texto", () => {
    noticeOfMessage("telegram");

    const options = optionsOfLastToast();
    expect(options.style?.borderLeft).toBe("3px solid var(--color-canal-telegram)");
    expect(renderToStaticMarkup(options.icon as ReactElement)).toContain("Channel: Telegram");
  });

  it("channel unknown nãthe quebra the aviso: faixa neutra and none logo inventado", () => {
    expect(() => noticeOfMessage("orkut")).not.toThrow();

    const options = optionsOfLastToast();
    expect(options.style?.borderLeft).toBe(`3px solid ${CHANNEL_WITHOUT_ICON}`);
    const html = renderToStaticMarkup(options.icon as ReactElement);
    expect(html).not.toContain("<svg");
    expect(html).toContain("Channel");

    expect(options.action?.label).toBe("Open conversation");
  });

  it("aviso without channel declarado leaves idêntico to the of before (lead, mençãthe, exportaçãthe)", () => {
    entregarAviso({
      category: "lead_assigned",
      kind: "lead_assigned",
      title: "Lead atribuído",
      body: "Carlos",
    });

    const options = optionsOfLastToast();
    expect(options.icon).toBeUndefined();
    expect(options.style).toBeUndefined();
  });
});

describe("aderecosDoAviso", () => {
  it("é `null` without channel — quem nãthe declara nãthe ganha marca", () => {
    expect(aderecosDoAviso(undefined)).toBeNull();
    expect(aderecosDoAviso(null)).toBeNull();
  });

  it("with channel, returns ícone and faixa of the token of the rede", () => {
    expect(aderecosDoAviso("whatsapp")).toEqual({
      icon: createElement(MarcaDoCanal, { canal: "whatsapp" }),
      style: { borderLeft: "3px solid var(--color-canal-whatsapp)" },
    });
  });
});

describe("MarcaDoCanal", () => {
  it("the name of the channel vai in TEXTO escondido, and the ícone stays fora of the árvore acessível", () => {
    const html = renderToStaticMarkup(createElement(MarcaDoCanal, { canal: "instagram" }));
    expect(html).toContain("Channel: Instagram");
    expect(html).toMatch(/sr-only[^>]*>Channel: Instagram</);
    expect(html).toContain('aria-hidden="true"');
  });
});
