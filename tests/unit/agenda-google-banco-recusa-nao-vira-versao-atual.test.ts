// @vitest-environment node
import { describe, expect, it } from "vitest";
import { mensagemDaRecusaDePublicacao } from "@/lib/agenda/google/sync-executor";


function errorOfDatabase(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

describe("bank error in executor: permanent has its own phrase", () => {
  it("42501 (google_connection_unavailable) is not read as outdated version", () => {
    const messageLocal = mensagemDaRecusaDePublicacao(
      errorOfDatabase("42501", "google_connection_unavailable"),
      "PATCH",
    );
    expect(messageLocal).not.toContain("O compromisso mudou");
    expect(messageLocal).not.toContain("reler a versão atual");
    expect(messageLocal).toContain("The destination calendar no longer appears in the Google account.");
    expect(messageLocal.length).toBeLessThanOrEqual(200);
  });

  it("PT409 keeps saying that the commitment has changed (nothing has changed here)", () => {
    const messageLocal = mensagemDaRecusaDePublicacao(errorOfDatabase("PT409", "google_stale"), "PATCH");
    expect(messageLocal).toBe(
      "The appointment changed. Sync will reread the current version.",
    );
  });

  it("guard that is not the version (42501 from the owner, P0002) also does not become 'changed'", () => {
    for (const [code, text] of [
      ["42501", "google_owner_unavailable"],
      ["42501", "google_contact_redacted"],
      ["P0002", "appointment_not_found"],
      ["22023", "google_action_invalid"],
    ] as const) {
      const messageLocal = mensagemDaRecusaDePublicacao(errorOfDatabase(code, text), "PATCH");
      expect(messageLocal, `${code}/${text}`).not.toContain("O compromisso mudou");
    }
  });

  it("error without `code` keeps generic connection phrase", () => {
    expect(mensagemDaRecusaDePublicacao(new Error("falhou"), "PATCH")).toBe(
      "Couldn't sync. Check the connection and try again.",
    );
  });

  it("network failure (`code` empty or undefined) is also not permanent guard", () => {
    for (const code of ["", undefined]) {
      const error = Object.assign(new Error("TypeError: fetch failed"), { code });
      expect(mensagemDaRecusaDePublicacao(error, "PATCH"), String(code)).toBe(
        "Couldn't sync. Check the connection and try again.",
      );
    }
  });
});
