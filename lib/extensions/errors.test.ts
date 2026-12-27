import { describe, expect, it } from "vitest";

import { safeCause, ExtensionError } from "./errors";

describe("causaSegura", () => {
  it("retains code and status from structured causes", () => {
    const error = new ExtensionError("extension_download_failed", {
      cause: { code: "http_status", status: 404 },
    });
    expect(safeCause(error)).toEqual({ cause_code: "http_status", cause_status: 404 });
  });

  it("retains Node network error codes", () => {
    const network = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), { code: "ECONNREFUSED" });
    const errorLocal = new ExtensionError("extension_download_failed", { cause: network });
    expect(safeCause(errorLocal)).toEqual({ cause_code: "ECONNREFUSED", cause_status: null });
  });

  it("discards free text; only stable codes and integer status leave", () => {
    const errorLocal2 = new ExtensionError("extension_download_failed", {
      cause: { code: "resposta <html> com dado do servidor", status: 404.5, message: "segredo" },
    });
    expect(safeCause(errorLocal2)).toEqual({ cause_code: null, cause_status: null });
  });

  it("no cause returns both null fields rather than omitting them", () => {
    expect(safeCause(new ExtensionError("extension_digest_mismatch"))).toEqual({
      cause_code: null,
      cause_status: null,
    });
    expect(safeCause("não é erro")).toEqual({ cause_code: null, cause_status: null });
  });
});
