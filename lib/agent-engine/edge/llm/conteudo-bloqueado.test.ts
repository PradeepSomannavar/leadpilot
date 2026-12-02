import { describe, expect, it } from 'vitest';
import { normalizarErro } from './run-model-call';
import { identificarConteudoBloqueado, LlmConteudoBloqueadoError } from './conteudo-bloqueado';
describe("a provider block is not a JSON, promise or balance error", () => {
  it("recognizes a validation failure with feedback received in HTTP 200", () => {
    const error = Object.assign(new Error('validation; dado que não deve aparecer'), { statusCode: 200, cause: { value: { promptFeedback: { blockReason: 'PROHIBITED_CONTENT' }, usageMetadata: { promptTokenCount: 12 }, secret: 'DADO-PRIVADO' } } });
    const result = identificarConteudoBloqueado(error);
    expect(result).toBeInstanceOf(LlmConteudoBloqueadoError);
    expect(result?.motivo).toBe('PROHIBITED_CONTENT');
    expect(result?.statusCode).toBe(200);
    expect(result?.message).not.toContain('DADO-PRIVADO');
    expect(result?.message).not.toContain('validation');
  });
  it("recognizes the SDK error JSON body without copying it into the message", () => {
    expect(identificarConteudoBloqueado({ responseBody: JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' }, content: 'DADO-PRIVADO' }) })?.motivo).toBe('SAFETY');
  });
  it("does not mistake authorization, balance, ordinary JSON or arbitrary code for a block", () => {
    expect(identificarConteudoBloqueado({ statusCode: 403, value: { promptFeedback: { blockReason: 'SAFETY' } } })).toBeNull();
    expect(identificarConteudoBloqueado(new Error('sem saldo'))).toBeNull();
    expect(identificarConteudoBloqueado({ value: { invalid: true } })).toBeNull();
    expect(identificarConteudoBloqueado({ value: { promptFeedback: { blockReason: 'DADO-PRIVADO' } } })).toBeNull();
  });
  it("terminates on a cyclic error without interpreting its message as data", () => {
    const cyclic: Record<string, unknown> = { message: 'PROHIBITED_CONTENT' }; cyclic.cause = cyclic;
    expect(identificarConteudoBloqueado(cyclic)).toBeNull();
  });
});

describe("diagnostics consumed by Runs", () => {
  it("saves the block code and keeps the message free of the received body", () => {
    const error = Object.assign(new Error('AI_TypeValidationError; corpo privado'), {
      value: { promptFeedback: { blockReason: 'PROHIBITED_CONTENT' }, usageMetadata: {}, private: 'NÃO-EXIBIR' },
    });
    const result = normalizarErro(error);
    expect(result.error_code).toBe('conteudo_bloqueado');
    expect(result.error_message).toContain('PROHIBITED_CONTENT');
    expect(result.error_message).not.toContain('NÃO-EXIBIR');
    expect(result.error_message).not.toContain('AI_TypeValidationError');
    expect(result.http_status).toBeNull();
  });
});
