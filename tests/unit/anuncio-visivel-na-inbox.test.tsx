import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MessageBubble } from "@/components/inbox/MessageBubble";
import {
  lerAnuncioDaMensagem,
  lerAnuncioDoContato,
  metadataDoAnuncio,
  urlSegura,
  type AtribuicaoDeAnuncio,
} from "@/lib/leads/atribuicao-de-anuncio";
import type { Message } from "@/lib/types/messaging";

const assignment = (over: Partial<AtribuicaoDeAnuncio> = {}): AtribuicaoDeAnuncio => ({
  plataforma: "meta_ads",
  sourceId: "clique-1",
  adId: "120200000000000001",
  titulo: "FRETE GRÁTIS",
  corpo: "Lavadora de alta pressão. Pague na entrega.",
  sourceUrl: "https://fb.me/lavadora",
  miniatura: "https://scontent.example.fbcdn.net/lavadora.jpg",
  bruto: {},
  ...over,
});

describe("Secure url — only https reaches the href/src in the inbox", () => {
  it.each([
    ["https://fb.me/lavadora", "https://fb.me/lavadora"],
    ["http://fb.me/lavadora", null],
    ["javascript:alert(1)", null],
    ["data:text/html,<b>x</b>", null],
    ["não é url", null],
    ["", null],
    [42, null],
  ])("%s → %s", (entry, expected) => {
    expect(urlSegura(entry)).toBe(expected);
  });
});

describe("metadataDoAnuncio — the message stores the link and image, not the click", () => {
  it("title, text, id, link and thumbnail", () => {
    expect(metadataDoAnuncio(assignment())).toEqual({
      anuncio: {
        titulo: "FRETE GRÁTIS",
        texto: "Lavadora de alta pressão. Pague na entrega.",
        ad_id: "120200000000000001",
        url: "https://fb.me/lavadora",
        miniatura: "https://scontent.example.fbcdn.net/lavadora.jpg",
      },
    });
  });

  it("address that is not https is not recorded", () => {
    const { anuncio: ad } = metadataDoAnuncio(assignment({ sourceUrl: "javascript:alert(1)", miniatura: "http://x/y.jpg" }));
    expect(ad).toEqual({
      titulo: "FRETE GRÁTIS",
      texto: "Lavadora de alta pressão. Pague na entrega.",
      ad_id: "120200000000000001",
    });
  });

  it("lerAnuncioDaMensagem returns addresses only if they are https", () => {
    expect(lerAnuncioDaMensagem({ titulo: "T", url: "javascript:x", miniatura: "https://a/b.jpg" })).toEqual({
      titulo: "T",
      texto: null,
      ad_id: null,
      url: null,
      miniatura: "https://a/b.jpg",
    });
  });
});

describe("readAnuncioDoContato — the first touch, as the inbox shows it", () => {
  const carimbado = {
    ad_platform: "meta_ads",
    ad_id: "120200000000000001",
    ad_title: "FRETE GRÁTIS",
    ad_body: "Lavadora de alta pressão.",
    ad_source_url: "https://fb.me/lavadora",
    ad_captured_at: "2026-10-12T13:42:00.000Z",
  };

  it("contact stamped from this version: thumbnail comes from ad_thumbnail_url", () => {
    expect(lerAnuncioDoContato({ ...carimbado, ad_thumbnail_url: "https://cdn.example/nova.jpg" })).toEqual({
      titulo: "FRETE GRÁTIS",
      texto: "Lavadora de alta pressão.",
      ad_id: "120200000000000001",
      url: "https://fb.me/lavadora",
      miniatura: "https://cdn.example/nova.jpg",
      capturado_em: "2026-10-12T13:42:00.000Z",
    });
  });

  it("contact stamped before: the thumbnail comes out of the raw payload, in both forms", () => {
    expect(lerAnuncioDoContato({ ...carimbado, ad_raw: { thumbnail_url: "https://cdn.example/oficial.jpg" } })?.miniatura).toBe(
      "https://cdn.example/oficial.jpg",
    );
    expect(lerAnuncioDoContato({ ...carimbado, ad_raw: { thumbnailUrl: "https://cdn.example/qr.jpg" } })?.miniatura).toBe(
      "https://cdn.example/qr.jpg",
    );
  });

  it("without a platform there is no ad (contact that did not come from a click)", () => {
    expect(lerAnuncioDoContato({ waha_chat_id: "x", notify_name: "y" })).toBeNull();
    expect(lerAnuncioDoContato(null)).toBeNull();
    expect(lerAnuncioDoContato("lixo")).toBeNull();
  });

  it("click from Google (gclid only, no creative): no card — card label is from Meta", () => {


    expect(
      lerAnuncioDoContato({
        ad_platform: "google_ads",
        ad_source_id: "gclid-1",
        ad_id: null,
        ad_title: null,
        ad_body: null,
        ad_source_url: null,
        ad_thumbnail_url: null,
        ad_raw: { token: "ABC123", click_identifiers: { gclid: "gclid-1" } },
        ad_captured_at: "2026-10-12T13:42:00.000Z",
      }),
    ).toBeNull();
  });

  it("dangerous link disappears, the rest stays", () => {
    const a = lerAnuncioDoContato({ ...carimbado, ad_source_url: "javascript:alert(1)" });
    expect(a?.url).toBeNull();
    expect(a?.titulo).toBe("FRETE GRÁTIS");
  });
});

function message(over: Partial<Message> = {}): Message {
  return {
    id: "m1",
    organization_id: "org1",
    conversation_id: "c1",
    channel_session_id: "s1",
    contact_id: "ct1",
    external_id: null,
    type: "text",
    direction: "inbound",
    status: "received",
    ack: null,
    error_code: null,
    error_message: null,
    body: "Qual é o preço?",
    media_url: null,
    media_mime: null,
    media_size_bytes: null,
    media_storage_path: null,
    sent_via: "external_device",
    sent_by_user_id: null,
    sent_at: "2026-10-12T13:42:00.000Z",
    delivered_at: null,
    read_at: null,
    metadata: {},
    created_at: "2026-10-12T13:42:00.000Z",
    updated_at: "2026-10-12T13:42:00.000Z",
    ...over,
  } as Message;
}

describe("click born message bubble shows ad", () => {
  it("title, text, image and link at the top of the bubble, above the customer text", () => {
    render(<MessageBubble message={message({ metadata: metadataDoAnuncio(assignment()) })} />);
    const card = screen.getByTestId("anuncio-card");
    expect(card).toHaveTextContent("FRETE GRÁTIS");
    expect(card).toHaveTextContent("Lavadora de alta pressão. Pague na entrega.");
    expect(screen.getByRole("link", { name: /View ad/ })).toHaveAttribute("href", "https://fb.me/lavadora");
    expect(card.querySelector("img")).toHaveAttribute("src", "https://scontent.example.fbcdn.net/lavadora.jpg");

    const text = screen.getByText("Qual é o preço?");
    expect(card.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("old message (just title and text) shows the card without a link or image", () => {
    render(
      <MessageBubble
        message={message({ metadata: { anuncio: { titulo: "ENTREGA RÁPIDA", texto: "Protetor solar.", ad_id: "1" } } })}
      />,
    );
    expect(screen.getByTestId("anuncio-card")).toHaveTextContent("ENTREGA RÁPIDA");
    expect(screen.queryByRole("link", { name: /View ad/ })).toBeNull();
    expect(screen.getByTestId("anuncio-card").querySelector("img")).toBeNull();
  });

  it("message without ad and message SENT do not show card", () => {
    const { unmount } = render(<MessageBubble message={message()} />);
    expect(screen.queryByTestId("anuncio-card")).toBeNull();
    unmount();
    render(
      <MessageBubble
        message={message({ direction: "outbound", sent_via: "ai", metadata: metadataDoAnuncio(assignment()) })}
      />,
    );
    expect(screen.queryByTestId("anuncio-card")).toBeNull();
  });
});
