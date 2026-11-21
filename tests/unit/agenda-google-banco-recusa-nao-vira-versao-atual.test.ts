// @vitest-environment node
import { describe, expect, it } from "vitest";
import { mensagemDaRecusaDePublicacao } from "@/lib/agenda/google/sync-executor";

/** O erro como o `googleRpc` entrega: `Error` com `code` do SQLSTATE. */
function erroDoBanco(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

describe("erro de banco no executor: permanente tem frase própria", () => {
  it("42501 (google_connection_unavailable) não é lido como versão desatualizada", () => {
    const mensagem = mensagemDaRecusaDePublicacao(
      erroDoBanco("42501", "google_connection_unavailable"),
      "PATCH",
    );
    expect(mensagem).not.toContain("O compromisso mudou");
    expect(mensagem).not.toContain("reler a versão atual");
    expect(mensagem).toContain("The destination calendar no longer appears in the Google account.");
    expect(mensagem.length).toBeLessThanOrEqual(200);
  });

  it("o PT409 continua dizendo que o compromisso mudou (nada mudou aqui)", () => {
    const mensagem = mensagemDaRecusaDePublicacao(erroDoBanco("PT409", "google_stale"), "PATCH");
    expect(mensagem).toBe(
      "The appointment changed. Sync will reread the current version.",
    );
  });

  it("guarda que não é de versão (42501 do dono, P0002) também não vira 'mudou'", () => {
    for (const [code, texto] of [
      ["42501", "google_owner_unavailable"],
      ["42501", "google_contact_redacted"],
      ["P0002", "appointment_not_found"],
      ["22023", "google_action_invalid"],
    ] as const) {
      const mensagem = mensagemDaRecusaDePublicacao(erroDoBanco(code, texto), "PATCH");
      expect(mensagem, `${code}/${texto}`).not.toContain("O compromisso mudou");
    }
  });

  it("erro sem `code` mantém a frase genérica de conexão", () => {
    expect(mensagemDaRecusaDePublicacao(new Error("falhou"), "PATCH")).toBe(
      "Couldn't sync. Check the connection and try again.",
    );
  });

  it("falha de rede (`code` vazio ou indefinido) também não é guarda permanente", () => {
    for (const code of ["", undefined]) {
      const erro = Object.assign(new Error("TypeError: fetch failed"), { code });
      expect(mensagemDaRecusaDePublicacao(erro, "PATCH"), String(code)).toBe(
        "Couldn't sync. Check the connection and try again.",
      );
    }
  });
});
