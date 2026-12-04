import { describe, expect, it } from "vitest";

import { lerChaveStripeDeTeste } from "../e2e/helpers/chave-stripe-de-teste";

const TEST = "sk_test_51AbCdEfGhIjKlMnOp";

const PRODUCTION = ["sk", "live", "51AbCdEfGhIjKlMnOp"].join("_");
const RESTRICTED_OF_PRODUCTION = ["rk", "live", "51AbCdEfGhIjKlMnOp"].join("_");

describe("the key to real testing is ALWAYS testing", () => {
  it("absent skips (the scoreboard says skipped)", () => expect(lerChaveStripeDeTeste(undefined)).toEqual({ tipo: "ausente" }));
  it("sk_test_ and rk_test_ pass, without spaces", () => {
    expect(lerChaveStripeDeTeste(` ${TEST} `)).toEqual({ tipo: "teste", chave: TEST });
    expect(lerChaveStripeDeTeste("rk_test_51AbCdEfGhIjKl")).toEqual({ tipo: "teste", chave: "rk_test_51AbCdEfGhIjKl" });
  });
  it.each([PRODUCTION, RESTRICTED_OF_PRODUCTION])("%s is rejected, and the message does not repeat the key", (key) => {
    expect(() => lerChaveStripeDeTeste(key)).toThrow(/PRODUÇÃO recusada/);
    try { lerChaveStripeDeTeste(key); } catch (e) { expect(String(e)).not.toContain(key); }
  });
  it("strange form is refused", () => expect(() => lerChaveStripeDeTeste("pk_test_51AbCdEfGhIjKl")).toThrow(/forma/));
});
