import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const root = process.cwd();
const open = readFileSync(
  join(root, "app/api/v1/agencia/clientes/[id]/abrir/route.ts"),
  "utf8",
);
const close = readFileSync(
  join(root, "app/api/v1/agencia/sessao/encerrar/route.ts"),
  "utf8",
);

describe("agency delegated session and authorization short cache", () => {
  it("invalidate cached absence before navigating to client", () => {
    expect(open).toContain("invalidarUsuario(auth.user.id)");
    expect(open.indexOf("invalidarUsuario(auth.user.id)")).toBeLessThan(
      open.indexOf('action: "agency.session_started"'),
    );
  });

  it("invalidates identity and session before returning to the agency", () => {
    expect(close).toContain("invalidarUsuario(user.id)");
    expect(close).toContain("invalidarSessao(sessaoAtual.chave)");
    expect(close.indexOf("invalidarUsuario(user.id)")).toBeLessThan(
      close.indexOf('store.set("active_org"'),
    );
  });
});
