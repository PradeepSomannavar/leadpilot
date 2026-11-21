import { render, screen } from "@testing-library/react";
import { format, subDays } from "date-fns";
import { describe, expect, it } from "vitest";

import { ConversationListItem } from "@/components/inbox/ConversationListItem";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";

const agora = new Date();
/** Espera medida — é ela que a Fila usa para ordenar e para numerar (#990). */
const espera = subDays(agora, 9).toISOString();
/** A última mensagem do cliente, MAIS NOVA que a espera — a régua antiga. */
const ultimaDoCliente = subDays(agora, 1).toISOString();
/** Última mensagem de qualquer lado — o que a linha mostrava. */
const atividade = subDays(agora, 12).toISOString();
/** Criação da conversa — o fallback, e o relógio mais antigo dos três. */
const criacao = subDays(agora, 300).toISOString();

const horaDaEspera = format(new Date(espera), "dd/MM");
const horaDaUltimaDoCliente = format(new Date(ultimaDoCliente), "dd/MM");
const horaDaAtividade = format(new Date(atividade), "dd/MM");
const horaDaCriacao = format(new Date(criacao), "dd/MM");

const base = {
  id: "c1",
  organization_id: "org",
  contact_id: "ct1",
  channel_session_id: "s1",
  channel: "whatsapp",
  status: "open",
  last_message_at: atividade,
  last_inbound_at: ultimaDoCliente,
  awaiting_since: espera,
  last_message_preview: "olá",
  unread_count_for_assignee: 0,
  created_at: criacao,
  contacts: { id: "ct1", display_name: "Client", name: null, phone_number: "+595999", tags: [], is_blocked: false, is_anonymized: false },
} as unknown as ConversationWithContact;

/** `queuePosition` dado = a linha está na Fila (é o mesmo sinal que o badge usa). */
const pintar = (conv: ConversationWithContact, queuePosition?: number) =>
  render(
    <ConversationListItem
      conversation={conv}
      isSelected={false}
      onSelect={() => {}}
      queuePosition={queuePosition}
      mostrarCanal={false}
    />,
  );

const cantoDaFila = () => screen.getByTitle("How long the client has been waiting for a reply");

describe("na Fila, o relógio da linha é o relógio da ordem", () => {
  it("⭐ a hora do canto é a da ESPERA — a mensagem mais antiga sem resposta", () => {
    pintar(base, 3);
    expect(cantoDaFila()).toHaveTextContent(horaDaEspera);
  });

  it("⭐ não é a ÚLTIMA mensagem do cliente, nem a da atividade, nem a criação", () => {
    // É a troca que a #990 descreve, na linha: quem insiste faz a própria espera
    // "recomeçar" e a pílula volta para "há 1 min" enquanto a posição afunda.
    pintar(base, 3);
    expect(screen.queryByText(horaDaUltimaDoCliente)).not.toBeInTheDocument();
    expect(screen.queryByText(horaDaAtividade)).not.toBeInTheDocument();
    expect(screen.queryByText(horaDaCriacao)).not.toBeInTheDocument();
  });

  it("⭐ sem mensagem do cliente, cai no MESMO fallback da pílula de espera", () => {
    pintar(
      { ...base, awaiting_since: null, last_inbound_at: null } as unknown as ConversationWithContact,
      1,
    );
    expect(cantoDaFila()).toHaveTextContent(horaDaCriacao);
  });

  it("o rótulo diz o que o número é — o mesmo canto significa outra coisa na Fila", () => {
    pintar(base, 3);
    expect(cantoDaFila()).toBeInTheDocument();
  });
});

describe("fora da Fila, nada muda", () => {
  it("CONTROLE: sem posição na fila, a hora segue sendo a da atividade recente", () => {
    pintar(base);
    expect(screen.getByText(horaDaAtividade)).toBeInTheDocument();
    expect(screen.queryByText(horaDaEspera)).not.toBeInTheDocument();
  });

  it("o rótulo só aparece onde a leitura muda", () => {
    pintar(base);
    expect(screen.queryByTitle("Client's last message")).not.toBeInTheDocument();
  });
});
