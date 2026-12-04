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

describe("quoting a DELETED message does not return the text", () => {
  it("shows the warning in place of the content", () => {
    render(
      <MessageBubble
        message={msg({ id: "m2", direction: "outbound", body: "claro, já resolvo" })}
        citada={msg({ revoked_at: "2026-08-21T12:05:00.000Z" })}
      />,
    );
    expect(screen.queryByText(/segredo que o cliente apagou/)).toBeNull();

    expect(screen.getAllByText("This message was deleted")).toHaveLength(1);
  });

  it("CONTROL: the aforementioned alive continues to appear", () => {


    render(
      <MessageBubble
        message={msg({ id: "m2", direction: "outbound", body: "claro, já resolvo" })}
        citada={msg()}
      />,
    );
    expect(screen.getByText("o segredo que o cliente apagou")).toBeInTheDocument();
    expect(screen.queryByText("This message was deleted")).toBeNull();
  });

  it("the answer itself remains readable — the thread disappears, the answer does not", () => {
    render(
      <MessageBubble
        message={msg({ id: "m2", direction: "outbound", body: "claro, já resolvo" })}
        citada={msg({ revoked_at: "2026-08-21T12:05:00.000Z" })}
      />,
    );
    expect(screen.getByText("claro, já resolvo")).toBeInTheDocument();
  });
});

function visibleInPhone(classes: string): boolean {
  const belowDoMd = classes
    .split(/\s+/)
    .flatMap((c) => (c.startsWith("max-md:") ? [c.slice("max-md:".length)] : c.includes(":") ? [] : [c]));
  return belowDoMd.includes("flex") && !belowDoMd.includes("hidden") && !belowDoMd.includes("invisible");
}

describe("on cell phones there is always exactly ONE column on the screen", () => {
  it.each([
    ["sem conversa escolhida", false],
    ["com conversa escolhida", true],
  ])("%s", (name, hasSelection) => {
    const { lista: list, conversa: conversation } = colunasDoCelular(hasSelection);
    const inScreen = [visibleInPhone(list), visibleInPhone(conversation)].filter(Boolean);
    expect(inScreen, "as duas escondidas é a tela branca; as duas visíveis é o empilhado").toHaveLength(1);
  });

  it("chosen the conversation, the one who appears is SHE", () => {


    const { lista: list, conversa: conversation } = colunasDoCelular(true);
    expect(visibleInPhone(conversation)).toBe(true);
    expect(visibleInPhone(list)).toBe(false);
  });

  it("on the desktop, the two coexist — the rule is only for cell phones", () => {
    for (const hasSelection of [false, true]) {
      const { lista: list, conversa: conversation } = colunasDoCelular(hasSelection);
      for (const c of [list, conversation]) {
        expect(c.split(/\s+/).includes("hidden") ? c : `${c} md:flex`).toContain("md:flex");


        const withoutPrefix = c.split(/\s+/).filter((x) => !x.includes(":"));
        expect(withoutPrefix).not.toContain("fixed");
        expect(withoutPrefix).not.toContain("invisible");
      }
    }
  });

  it("Once you choose the conversation, it becomes a full screen layer above the bars and below the tracks", () => {
    const { conversa: conversation } = colunasDoCelular(true);
    const classes = conversation.split(/\s+/);
    expect(classes).toContain("max-md:fixed");
    expect(classes).toContain("max-md:inset-x-0");
    expect(classes).toContain("max-md:z-[45]");
    expect(conversation).toContain("max-md:top-[max(var(--vv-topo,0px),var(--faixas-de-cima,0px))]");
    expect(conversation).toMatch(/max-md:h-\[calc\(var\(--vv-topo,0px\)\+var\(--vv-altura,100dvh\)-/);
    expect(classes).toContain("max-md:pb-[env(safe-area-inset-bottom)]");

    expect(classes).toContain("max-md:data-[teclado-aberto]:pb-0");
  });
});
