import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { AGENT_TOOL_DEFS } from "@/lib/agent-engine/agent/inbound-turn";

const SOURCE = readFileSync(join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");
const bodySend = (() => {
  const i = SOURCE.indexOf("send_message: tool({");
  const j = SOURCE.indexOf("update_lead_state: tool({", i);
  expect(i).toBeGreaterThan(-1);
  expect(j).toBeGreaterThan(i);
  return SOURCE.slice(i, j);
})();

describe("send_message accepts image_url", () => {
  it("the model sees imagem_url as an optional URL field", () => {
    const schema = AGENT_TOOL_DEFS.send_message.inputSchema;
    expect(schema.safeParse({ body: "oi" }).success).toBe(true);
    expect(schema.safeParse({ body: "oi", imagem_url: "https://exemplo.test/x.jpg" }).success).toBe(true);
    expect(schema.safeParse({ body: "oi", imagem_url: "não é url" }).success).toBe(false);
  });

  it("the description says where the URL comes from, what happens to another and prohibits combining it with product_code", () => {
    const description = AGENT_TOOL_DEFS.send_message.inputSchema.shape.imagem_url.description ?? "";
    expect(description).toContain("Image URL (jpg, png, webp) copied from a data result of this turn; any other URL isn't fetched.");
    expect(description).toContain("Image URL (jpg, png, webp) copied from a data result of this turn; any other URL isn't fetched.");
    expect(description).toContain("produto_codigo");
  });
});

describe("validating and saving the photo by URL — before the chain and never in the preview", () => {
  it("refusal of product_code + image_url exists and releases the reservation before returning", () => {
    const i = bodySend.indexOf("imagem_e_produto_juntos");
    expect(i).toBeGreaterThan(-1);
    const block = bodySend.slice(bodySend.indexOf("const temFotoDoCatalogo"), i);
    expect(block).toContain("dupTrava.liberar(body);");
  });

  it("the download and save (downloadImagemSegura) run BEFORE runBeforeSend, and only outside the preview", () => {
    const low = bodySend.indexOf("baixarImagemSegura(url)");
    const chain = bodySend.indexOf("runBeforeSend(beforeSendArgs)");
    expect(low).toBeGreaterThan(-1);
    expect(chain).toBeGreaterThan(-1);
    expect(low).toBeLessThan(chain);
    expect(bodySend.slice(0, low)).toContain("temImagemPorUrl && !preview");
  });

  it("only searches URL that a data tool returned this turn; the other doesn't even reach the network", () => {
    expect(bodySend).toContain("const baixada = procedenciaDeImagens.viu(url)\n              ? await baixarImagemSegura(url)");
    expect(bodySend).toContain("motivo: 'url_fora_dos_resultados'");
  });

  it("the result of the data tools feeds the provenance, with the arguments of the call", () => {
    const envolve = SOURCE.indexOf("for (const nome of FERRAMENTAS_QUE_TRAZEM_IMAGEM)");
    expect(envolve).toBeGreaterThan(SOURCE.indexOf("rawTools[name] = mcpTool;"));
    expect(envolve).toBeLessThan(SOURCE.indexOf("applyPreviewPolicy("));
    expect(SOURCE.slice(envolve, envolve + 600)).toContain("procedenciaDeImagens.registrar(resultado, args[0]);");
    expect(SOURCE).toContain("conferirAfirmacoes,\n            procedenciaDeImagens.viu,");
  });

  it("the photo is saved in the conversation with the shift tenant before leaving", () => {
    const low = bodySend.indexOf("baixarImagemSegura(url)");
    const stores = bodySend.indexOf("guardarImagemNaConversa(createAdminClient(), {");
    expect(stores).toBeGreaterThan(low);
    const call = bodySend.slice(stores, bodySend.indexOf("});", stores));
    expect(call).toContain("tenantId,");
    expect(call).toContain("conversationId: input.conversationId,");
    expect(bodySend).toContain("fotosDoProduto = [{ kind: 'image', storagePath: guardada.storagePath, mime: guardada.mime }];");
  });

  it("the rejected photo does not delete the text: the reason is recorded and the sending continues with text only", () => {
    expect(bodySend).toContain("motivoFotoRecusada = motivo;");
    expect(bodySend).toContain("runLog.warn('imagem_url recusada");
  });

  it("the refusal of two photos in the same message comes before any preparation of the catalog photo", () => {
    expect(bodySend.indexOf("imagem_e_produto_juntos")).toBeLessThan(
      bodySend.indexOf("prepararFotosDoProduto("),
    );
  });
});

describe("delivery — the channel only receives storagePath, from WITHIN the guardrail send", () => {
  it("send and receive only FotoParaEnvio (no media via URL)", () => {
    expect(bodySend).toContain("media?: FotoParaEnvio,");
    expect(bodySend).toContain("...(media ? { media } : {}),");
    expect(bodySend).not.toContain("paraMidiaDoCanal");
  });

  it("the photo comes out of the send (with the body that the chain approved) and obeys remaining()", () => {
    const send = bodySend.slice(bodySend.indexOf("send: (finalBody: string) =>"));
    expect(send).toContain("enviarComFotos(");
    expect(send).toContain("anexoDoMaterial !== null ? [anexoDoMaterial] : fotosDoProduto,");
    expect(send).toContain("restantes: () => maxSendsPerTurn - seq,");
  });

  it("records whether the photo came out (OK_KINDS), not just that it was attempted", () => {
    expect(bodySend).toContain("if (temImagemPorUrl && OK_KINDS.has(resultado.kind)) fotoUrlEnviada = true;");
  });
});

describe("trail — the result of send_message tells whether the photo came out", () => {
  it("success returns photo_sent and, when rejected, photo_refused", () => {
    expect(bodySend).toContain("...(temImagemPorUrl ? { foto_enviada: fotoUrlEnviada } : {}),");
    expect(bodySend).toContain(
      "...(motivoFotoRecusada !== null ? { foto_recusada: motivoFotoRecusada } : {}),",
    );
  });
});
