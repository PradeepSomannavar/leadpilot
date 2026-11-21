import { describe, it, expect } from "vitest";

import { isPublicPath } from "@/lib/auth/public-paths";

describe("isPublicPath", () => {
  it("libera o heartbeat do agente do host (bearer, sem cookie)", () => {
    expect(isPublicPath("/api/v1/system/agent")).toBe(true);
  });

  it("libera o tick do relógio Hobby (bearer, sem cookie)", () => {
    expect(isPublicPath("/api/v1/system/relogio/tick")).toBe(true);
    expect(isPublicPath("/api/v1/system/relogio")).toBe(false);
    expect(isPublicPath("/api/v1/system/relogio/tick/extra")).toBe(false);
  });

  it("a âncora `$` impede que um sub-path passe de carona", () => {
    expect(isPublicPath("/api/v1/system/agent/qualquer")).toBe(false);
  });

  it("não libera a rota de pedido de atualização (exige sessão do dono)", () => {
    expect(isPublicPath("/api/v1/system/update")).toBe(false);
  });

  it("não libera a rota de estado da versão (exige sessão)", () => {
    expect(isPublicPath("/api/v1/system/version")).toBe(false);
  });

  it("libera os documentos legais — o aceite acontece antes de existir conta", () => {
    expect(isPublicPath("/legal/terms")).toBe(true);
    expect(isPublicPath("/legal/privacy")).toBe(true);
  });

  it("e só esses dois: /legal não é um portão aberto", () => {
    // Entrada larga aqui é furo de auth em toda a aplicação, não só nesta tela.
    expect(isPublicPath("/legal")).toBe(false);
    expect(isPublicPath("/legal/terms/interno")).toBe(false);
    expect(isPublicPath("/legal/qualquer-outra")).toBe(false);
  });

  it("libera PATCH /api/v1/leads/[id] (bearer, forma de UUID)", () => {
    expect(isPublicPath("/api/v1/leads/11111111-1111-4111-8111-111111111111")).toBe(true);
  });

  it("mas NÃO os irmãos literais de /api/v1/leads/, que não têm Bearer", () => {
    expect(isPublicPath("/api/v1/leads/bulk")).toBe(false);
    expect(isPublicPath("/api/v1/leads/at-risk")).toBe(false);
    expect(isPublicPath("/api/v1/leads/import")).toBe(false);
    expect(isPublicPath("/api/v1/leads/proposals")).toBe(false);
    expect(isPublicPath("/api/v1/leads/reactivations")).toBe(false);
  });

  it("nem um sub-path do lead (clone, move, lose, win, …) passa de carona", () => {
    expect(isPublicPath("/api/v1/leads/11111111-1111-4111-8111-111111111111/clone")).toBe(false);
  });

  it("libera só o avatar do contato (bearer, forma de UUID, âncora $)", () => {
    const contato = "11111111-1111-4111-8111-111111111111";
    expect(isPublicPath(`/api/v1/contacts/${contato}/avatar`)).toBe(true);
    expect(isPublicPath(`/api/v1/contacts/${contato}/avatar/extra`)).toBe(false);
    expect(isPublicPath("/api/v1/contacts/qualquer-id/avatar")).toBe(false);
    expect(isPublicPath(`/api/v1/contacts/${contato}/person`)).toBe(false);
    expect(isPublicPath("/api/v1/contacts/bulk/avatar")).toBe(false);
  });

  it("libera somente as portas de routers que autenticam sessão ou Bearer no handler", () => {
    const router = "11111111-1111-4111-8111-111111111111";
    expect(isPublicPath("/api/v1/ai/routers")).toBe(true);
    expect(isPublicPath(`/api/v1/ai/routers/${router}`)).toBe(true);
    expect(isPublicPath(`/api/v1/ai/routers/${router}/members`)).toBe(true);
    expect(isPublicPath(`/api/v1/ai/routers/${router}/test`)).toBe(true);
  });

  it("não dá carona a ids inválidos nem a sub-paths futuros de routers", () => {
    const router = "11111111-1111-4111-8111-111111111111";
    expect(isPublicPath("/api/v1/ai/routers/qualquer")).toBe(false);
    expect(isPublicPath(`/api/v1/ai/routers/${router}/members/extra`)).toBe(false);
    expect(isPublicPath(`/api/v1/ai/routers/${router}/test/extra`)).toBe(false);
    expect(isPublicPath(`/api/v1/ai/routers/${router}/publish`)).toBe(false);
  });

  it("libera a ponte da volta do provedor de pagamento, e nenhum sub-path dela", () => {
    expect(isPublicPath("/cobranca/volta")).toBe(true);
    expect(isPublicPath("/cobranca/volta/x")).toBe(false);
    expect(isPublicPath("/cobranca")).toBe(false);
  });

  it("NÃO libera /account-suspended — o proxy precisa renovar a sessão nela", () => {
    expect(isPublicPath("/account-suspended")).toBe(false);
  });

  it("e não libera nenhum sub-path dela de carona", () => {
    expect(isPublicPath("/account-suspended/qualquer")).toBe(false);
  });
});
