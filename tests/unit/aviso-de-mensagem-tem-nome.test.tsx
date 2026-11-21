import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { toastFalso, fromDoBrowser, fetchFalso } = vi.hoisted(() => ({
  toastFalso: vi.fn(),
  fromDoBrowser: vi.fn(),
  fetchFalso: vi.fn(),
}));

/** O canal é de fora: aqui só interessa a função que ele entrega o payload. */
const canal = vi.hoisted(() => ({ onChange: null as ((p: unknown) => void) | null }));

vi.mock("sonner", () => ({ toast: toastFalso }));
vi.mock("@/lib/notifications/emit", () => ({ emitNotification: vi.fn() }));
vi.mock("@/lib/notifications/push_client", () => ({ syncPushSubscription: vi.fn() }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useActiveOrg: () => ({ orgId: "org-1" }) }));
vi.mock("@/hooks/notifications/OpenConversationContext", () => ({
  getOpenConversationId: () => null,
}));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: (opts: { onChange: (p: unknown) => void }) => {
    canal.onChange = opts.onChange;
    return { status: "subscribed", ultimaEntrega: { current: null } };
  },
}));
vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    from: (tabela: string) => {
      fromDoBrowser(tabela);
      const vazio = { data: null, error: null };
      const consulta = {
        select: () => consulta,
        eq: () => consulta,
        maybeSingle: async () => vazio,
        single: async () => vazio,
        then: (resolver: (v: unknown) => unknown) => Promise.resolve(vazio).then(resolver),
      };
      return consulta;
    },
  }),
  prepareRealtimeAuthentication: vi.fn(),
}));

import { useInboundMessageAlerts } from "@/hooks/notifications/useInboundMessageAlerts";

type RespostaFalsa = {
  ok: boolean;
  status: number;
  url: string;
  json: () => Promise<unknown>;
};

function resposta(ok: boolean, corpo?: unknown, url = "https://app.teste/api"): RespostaFalsa {
  return { ok, status: ok ? 200 : 403, url, json: async () => corpo };
}

/** Payload como o Supabase Realtime entrega: `new` é a linha de `messages`. */
function mensagem(campos: Record<string, unknown> = {}) {
  return {
    new: {
      id: "msg-1",
      direction: "inbound",
      conversation_id: "conv-1",
      contact_id: "ct-1",
      type: "text",
      body: "  oi, tudo bem?  ",
      ...campos,
    },
  };
}

/** Renderiza o hook, entrega o payload do realtime e devolve a chamada do toast. */
async function avisa(payload: unknown) {
  renderHook(() => useInboundMessageAlerts());
  await waitFor(() => expect(canal.onChange).not.toBeNull());
  canal.onChange!(payload);
  await waitFor(() => expect(toastFalso).toHaveBeenCalled());
  return toastFalso.mock.calls.at(-1)! as [
    string,
    {
      description?: string;
      action?: { label: string; onClick: () => void };
      style?: { borderLeft?: string };
    },
  ];
}

beforeEach(() => {
  vi.clearAllMocks();
  canal.onChange = null;
  vi.stubGlobal("fetch", fetchFalso);
});

describe("aviso de mensagem nova — quem mandou", () => {
  it("a marca do canal vem do veredito da rota, sem um pedido a mais à conversa", async () => {
    fetchFalso.mockImplementation(async (url: string) => {
      if (url.includes("/aviso-de-mensagem")) {
        return resposta(true, { data: { avisar: true, conteudo: "nome", canal: "instagram" } });
      }
      if (url.includes("/avatar")) return resposta(false);
      return resposta(true, { data: { display_name: "Maria Souza" } });
    });

    const [, opcoes] = await avisa(mensagem());

    expect(opcoes.style?.borderLeft).toBe("3px solid var(--color-canal-instagram)");
    expect(fetchFalso).not.toHaveBeenCalledWith("/api/v1/conversations/conv-1", expect.anything());
  });

  it("veredito fora do ar: o aviso sai mesmo assim, com a marca neutra", async () => {
    fetchFalso.mockImplementation(async (url: string) => {
      if (url.includes("/aviso-de-mensagem") || url.includes("/avatar")) return resposta(false);
      return resposta(true, { data: { display_name: "Maria Souza" } });
    });

    const [, opcoes] = await avisa(mensagem());

    expect(opcoes.style?.borderLeft).toBe("3px solid var(--color-text-muted)");
  });

  it("mostra o nome que a ROTA autenticada devolveu, e não o literal de sempre", async () => {
    fetchFalso.mockImplementation(async (url: string) => {
      if (url.includes("/avatar")) return resposta(false);
      return resposta(true, { data: { name: null, display_name: "Maria Souza" } });
    });

    const [titulo, opcoes] = await avisa(mensagem());

    expect(titulo).toBe("Maria Souza");
    expect(opcoes.description).toBe("oi, tudo bem?");
    expect(opcoes.action?.label).toBe("Open conversation");
    // A leitura do contato foi pela rota, COM a sessão — é isto que a RLS do
    // browser não tinha como enxergar.
    expect(fetchFalso).toHaveBeenCalledWith("/api/v1/contacts/ct-1", { credentials: "include" });
  });

  it("não consulta o client anônimo do browser — foi ele que zerou em silêncio", async () => {
    fetchFalso.mockImplementation(async (url: string) =>
      url.includes("/avatar")
        ? resposta(false)
        : resposta(true, { data: { display_name: "Maria Souza" } }),
    );

    await avisa(mensagem());

    expect(fromDoBrowser).not.toHaveBeenCalled();
  });

  it("busca o contato da CONVERSA pela rota quando o payload não traz contact_id", async () => {
    fetchFalso.mockImplementation(async (url: string) => {
      if (url === "/api/v1/conversations/conv-1") {
        return resposta(true, { data: { contact_id: "ct-2" } });
      }
      if (url === "/api/v1/contacts/ct-2") return resposta(true, { data: { name: "Joana Ribeiro" } });
      return resposta(false);
    });

    const [titulo] = await avisa(mensagem({ contact_id: undefined }));

    expect(titulo).toBe("Joana Ribeiro");
    expect(fetchFalso).toHaveBeenCalledWith("/api/v1/conversations/conv-1", {
      credentials: "include",
    });
    expect(fromDoBrowser).not.toHaveBeenCalled();
  });

  it("com a rota recusando (403), o aviso sai com o texto de sempre — não estoura", async () => {
    fetchFalso.mockImplementation(async () =>
      resposta(false, { error: { code: "forbidden", message: "Sem acesso." } }),
    );

    const [titulo, opcoes] = await avisa(mensagem());

    expect(titulo).toBe("New message");
    expect(opcoes.description).toBe("oi, tudo bem?");
  });

  it("contato sem nome apresentável cai no texto de sempre, em vez de inventar nome", async () => {
    fetchFalso.mockImplementation(async (url: string) =>
      url.includes("/avatar")
        ? resposta(false)
        : resposta(true, { data: { name: null, display_name: null } }),
    );

    const [titulo] = await avisa(mensagem());

    expect(titulo).toBe("New message");
  });
});
