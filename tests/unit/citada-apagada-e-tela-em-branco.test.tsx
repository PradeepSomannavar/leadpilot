import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { colunasDoCelular } from "@/components/inbox/InboxLayout";
import { MessageBubble } from "@/components/inbox/MessageBubble";
import type { Message } from "@/lib/types/messaging";

function msg(over: Partial<Message> = {}): Message {
  return {
    id: "m1",
    organization_id: "o1",
    conversation_id: "c1",
    channel_session_id: "s1",
    contact_id: "ct1",
    external_id: null,
    type: "text",
    direction: "inbound",
    status: "delivered",
    ack: null,
    error_code: null,
    error_message: null,
    body: "o segredo que o cliente apagou",
    media_url: null,
    media_mime: null,
    media_size_bytes: null,
    media_storage_path: null,
    sent_via: null,
    sent_by_user_id: null,
    sent_at: "2026-08-21T12:00:00.000Z",
    delivered_at: null,
    read_at: null,
    metadata: null,
    edited_at: null,
    revoked_at: null,
    reply_to_message_id: null,
    created_at: "2026-08-21T12:00:00.000Z",
    ...over,
  } as Message;
}

describe("a citação de uma mensagem APAGADA não devolve o texto", () => {
  it("mostra o aviso no lugar do conteúdo", () => {
    render(
      <MessageBubble
        message={msg({ id: "m2", direction: "outbound", body: "claro, já resolvo" })}
        citada={msg({ revoked_at: "2026-08-21T12:05:00.000Z" })}
      />,
    );
    expect(screen.queryByText(/segredo que o cliente apagou/)).toBeNull();
    // Duas ocorrências seria a bolha principal também apagada; aqui só a citada.
    expect(screen.getAllByText("This message was deleted")).toHaveLength(1);
  });

  it("CONTROLE: a citada viva continua aparecendo", () => {
    // Sem este caso, apagar o texto de TODA citação passaria no teste acima e
    // mataria a feature inteira — o gate ficaria verde pelo motivo errado.
    render(
      <MessageBubble
        message={msg({ id: "m2", direction: "outbound", body: "claro, já resolvo" })}
        citada={msg()}
      />,
    );
    expect(screen.getByText("o segredo que o cliente apagou")).toBeInTheDocument();
    expect(screen.queryByText("This message was deleted")).toBeNull();
  });

  it("a resposta em si continua legível — o fio some, a resposta não", () => {
    render(
      <MessageBubble
        message={msg({ id: "m2", direction: "outbound", body: "claro, já resolvo" })}
        citada={msg({ revoked_at: "2026-08-21T12:05:00.000Z" })}
      />,
    );
    expect(screen.getByText("claro, já resolvo")).toBeInTheDocument();
  });
});

function visivelNoCelular(classes: string): boolean {
  const abaixoDoMd = classes
    .split(/\s+/)
    .flatMap((c) => (c.startsWith("max-md:") ? [c.slice("max-md:".length)] : c.includes(":") ? [] : [c]));
  return abaixoDoMd.includes("flex") && !abaixoDoMd.includes("hidden") && !abaixoDoMd.includes("invisible");
}

describe("no celular sempre há exatamente UMA coluna na tela", () => {
  it.each([
    ["sem conversa escolhida", false],
    ["com conversa escolhida", true],
  ])("%s", (_nome, temSelecao) => {
    const { lista, conversa } = colunasDoCelular(temSelecao);
    const naTela = [visivelNoCelular(lista), visivelNoCelular(conversa)].filter(Boolean);
    expect(naTela, "as duas escondidas é a tela branca; as duas visíveis é o empilhado").toHaveLength(1);
  });

  it("escolhida a conversa, quem aparece é ELA", () => {
    // Sem este caso, inverter as duas passaria no invariante acima — o gate
    // ficaria verde com a lista aberta em cima de uma conversa aberta.
    const { lista, conversa } = colunasDoCelular(true);
    expect(visivelNoCelular(conversa)).toBe(true);
    expect(visivelNoCelular(lista)).toBe(false);
  });

  it("no desktop as duas convivem — a regra é só do celular", () => {
    for (const temSelecao of [false, true]) {
      const { lista, conversa } = colunasDoCelular(temSelecao);
      for (const c of [lista, conversa]) {
        expect(c.split(/\s+/).includes("hidden") ? c : `${c} md:flex`).toContain("md:flex");
        // Camada e invisibilidade valem SÓ abaixo do `md`: sem prefixo, o
        // computador ganharia uma conversa por cima da lista.
        const semPrefixo = c.split(/\s+/).filter((x) => !x.includes(":"));
        expect(semPrefixo).not.toContain("fixed");
        expect(semPrefixo).not.toContain("invisible");
      }
    }
  });

  it("escolhida a conversa, ela vira camada de tela cheia acima das barras e abaixo das faixas", () => {
    const { conversa } = colunasDoCelular(true);
    const classes = conversa.split(/\s+/);
    expect(classes).toContain("max-md:fixed");
    expect(classes).toContain("max-md:inset-x-0");
    expect(classes).toContain("max-md:z-[45]");
    expect(conversa).toContain("max-md:top-[max(var(--vv-topo,0px),var(--faixas-de-cima,0px))]");
    expect(conversa).toMatch(/max-md:h-\[calc\(var\(--vv-topo,0px\)\+var\(--vv-altura,100dvh\)-/);
    expect(classes).toContain("max-md:pb-[env(safe-area-inset-bottom)]");
    // Com o teclado aberto o indicador de home não está na tela.
    expect(classes).toContain("max-md:data-[teclado-aberto]:pb-0");
  });
});
