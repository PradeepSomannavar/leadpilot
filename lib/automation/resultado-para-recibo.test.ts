// @vitest-environment node
import { describe, expect, it } from "vitest";
import { falhaDeExecucaoParaRecibo, resultadoParaRecibo } from "./resultado-para-recibo";
import type { ActionResultDetail } from "./types";

const PERSONAL = "Joana Sintética pessoa.sintetica@example.test +5511999990000";

describe("technical automation receipts do not retain provider messages", () => {
  it.each(["error", "erro", "reason", "error_code", "code"])(
    "protects detail.%s without losing delivery metadata",
    (field) => {
      const original: ActionResultDetail = {
        type: "call_webhook",
        status: "failed",
        detail: {
          [field]: PERSONAL,
          delivery_id: "entrega-sintetica",
          attempt: 2,
          attempts: 3,
          response_status: 503,
        },
      };
      const safe = resultadoParaRecibo(original);
      expect(JSON.stringify(safe)).not.toContain(PERSONAL);
      expect(safe.detail).toMatchObject({
        delivery_id: "entrega-sintetica",
        attempt: 2,
        attempts: 3,
        response_status: 503,
        error_code: "internal_error",
      });
      expect(original.detail?.[field]).toBe(PERSONAL);
    },
  );

  it("protects top-level error and nested detail.error objects", () => {
    const safe = resultadoParaRecibo({
      type: "send_email",
      status: "failed",
      error: PERSONAL,
      detail: {
        error: { body: PERSONAL, token: "segredo-sintetico" },
        destinatario: "contato",
        via: "smtp",
      },
    });
    expect(safe).toEqual({
      type: "send_email",
      status: "failed",
      error: "internal_error",
      detail: {
        error: "internal_error",
        error_code: "internal_error",
        destinatario: "contato",
        via: "smtp",
      },
    });
  });

  it("token/PII-like codes do not become trusted merely by format", () => {
    for (const value of [
      "cpf_12345678901",
      "JOANA",
      "5511999990000",
      "pessoa_sintetica_example_test",
    ]) {
      expect(
        resultadoParaRecibo({ type: "send_email", status: "failed", error: value }).error,
      ).toBe("internal_error");
    }
  });

  it("once-only guard, postponement and delivery identity remain unchanged", () => {
    const examples: ActionResultDetail[] = [
      { type: "call_webhook", status: "skipped", error: "uma_vez_por_contato" },
      {
        type: "send_whatsapp_message",
        status: "postponed",
        detail: {
          reason: "fora_da_janela_de_envio",
          retry_at: "2026-10-26T22:00:00Z",
          message_id: "mensagem-sintetica",
        },
      },
      {
        type: "call_webhook",
        status: "failed",
        error: "http_503",
        detail: { delivery_id: "entrega-sintetica", attempt: 2, response_status: 503 },
      },
    ];
    for (const example of examples) expect(resultadoParaRecibo(example)).toEqual(example);
  });

  it("set_lead_date_field reason reaches the receipt with its own code", () => {
    const skipped: ActionResultDetail = {
      type: "set_lead_date_field",
      status: "skipped",
      detail: { reason: "sem_negocio_aberto" },
    };
    expect(resultadoParaRecibo(skipped).detail?.reason).toBe("sem_negocio_aberto");
  });

  it("thrown failures preserve known code and class without reading the message", () => {
    const error = Object.assign(new TypeError(PERSONAL), { code: "ECONNREFUSED" });
    expect(falhaDeExecucaoParaRecibo("call_webhook", error)).toEqual({
      type: "call_webhook",
      status: "failed",
      error: "ECONNREFUSED",
      detail: { error_code: "ECONNREFUSED", error_type: "TypeError" },
    });
  });

  it("arbitrary names/codes and primitive values also stay outside the receipt", () => {
    const error = Object.assign(new Error(PERSONAL), { name: PERSONAL, code: PERSONAL });
    for (const entry of [error, PERSONAL, { message: PERSONAL, code: PERSONAL }, null]) {
      const safe = falhaDeExecucaoParaRecibo("send_email", entry);
      expect(safe.error).toBe("internal_error");
      expect(JSON.stringify(safe)).not.toContain(PERSONAL);
    }
  });
  it("known causes remain readable in Activity and MCP without private text", () => {
    const safe = resultadoParaRecibo({
      type: "notify_team",
      status: "failed",
      detail: { reason: "whatsapp_falhou", error: PERSONAL },
    });
    expect(safe.error).toBe("whatsapp_falhou");
    expect(safe.detail).toMatchObject({
      reason: "whatsapp_falhou",
      error_code: "whatsapp_falhou",
    });
    expect(JSON.stringify(safe)).not.toContain(PERSONAL);
  });
  it("numeric codes gain no technical precedence; known string codes do", () => {
    const entry = (code: unknown): ActionResultDetail => ({ type: "send_email", status: "failed",
      detail: { error_code: code, reason: "http_503", error: PERSONAL } });
    const numeric = resultadoParaRecibo(entry(131026));
    expect(numeric.error).toBe("http_503");
    expect(numeric.detail?.error_code).toBe("http_503");
    const text = resultadoParaRecibo(entry("131026"));
    expect(text.error).toBe("131026");
    expect(text.detail?.error_code).toBe("131026");
  });

  it("sanitizing again leaves an already-protected receipt unchanged", () => {
    const safe = resultadoParaRecibo({
      type: "send_email",
      status: "failed",
      error: PERSONAL,
      detail: { error: PERSONAL, delivery_id: "entrega-sintetica", attempt: 2 },
    });
    expect(resultadoParaRecibo(safe)).toEqual(safe);
  });

  it.each(["carteira_nao_passou", "conversas_nao_passaram"])(
    "partial assign_owner handoff (%s) records the code, not the database message",
    (code) => {
      const safe = resultadoParaRecibo({
        type: "assign_owner",
        status: "failed",
        error: code,
        detail: { user_id: "dono-sintetico", carteira: "falhou", erro: `conversa x: ${PERSONAL}` },
      });

      expect(safe.error).toBe(code);
      expect(safe.detail).toMatchObject({ user_id: "dono-sintetico", carteira: "falhou", erro: code });
      expect(JSON.stringify(safe)).not.toContain(PERSONAL);
    },
  );

  it("lost-reason rejection reaches Activity with its own code", () => {
    const safe = resultadoParaRecibo({
      type: "create_or_move_lead",
      status: "failed",
      error: "lost_reason_required",
    });
    expect(safe.error).toBe("lost_reason_required");
  });

  it.each(["lost_reason_invalid", "required_fields_missing", "stage_pipeline_mismatch"])(
    "other deal-path business rejections also survive (%s)",
    (code) => {
      expect(resultadoParaRecibo({ type: "create_or_move_lead", status: "failed", error: code }).error).toBe(
        code,
      );
    },
  );

  it("free text remains internal_error: the allowlist was not relaxed (#4297)", () => {
    for (const value of [
      "Escolha o “Motivo da perda” nesta ação: a etapa de destino fecha o negócio como perdido.",
      "cliente_joana_11999990000",
      "motivo_da_perda_do_cliente",
      PERSONAL,
    ]) {
      expect(resultadoParaRecibo({ type: "create_or_move_lead", status: "failed", error: value }).error).toBe(
        "internal_error",
      );
    }
  });
});
