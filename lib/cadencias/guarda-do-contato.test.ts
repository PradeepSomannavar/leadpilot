import { describe, expect, it } from "vitest";
import { contatoRestringido } from "./guarda-do-contato";
describe("canonical vetoes also apply to the email module", () => {
  it.each([{ is_blocked: true }, { is_personal: true }, { is_anonymized: true }, { consent: { marketing: { declined_at: "2026-10-26T12:00:00Z" } } }])("rejects %j", (contact) => { expect(contatoRestringido(contact)).toBe(true); });
  it("absence of a grant is not a recorded refusal", () => {
    expect(contatoRestringido({ consent: { marketing: { granted_at: null } } })).toBe(false);
  });
});
