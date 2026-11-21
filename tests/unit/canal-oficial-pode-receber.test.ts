import { describe, expect, it } from "vitest";

import { metaPodeReceber } from "@/lib/channels/meta/webhook";

describe("metaPodeReceber — as duas metades, nunca uma", () => {
  it("com os dois segredos: pode receber", () => {
    expect(metaPodeReceber({ META_WEBHOOK_VERIFY_TOKEN: "vt", META_APP_SECRET: "as" })).toBe(true);
  });

  it("SÓ o verify token: NÃO pode — o handshake passa e a mensagem morre em 401", () => {
    // Este é o caso que a versão anterior deixava passar como pronto.
    expect(metaPodeReceber({ META_WEBHOOK_VERIFY_TOKEN: "vt" })).toBe(false);
  });

  it("SÓ o app secret: não pode — sem verify token o webhook nem é aceito", () => {
    expect(metaPodeReceber({ META_APP_SECRET: "as" })).toBe(false);
  });

  it("nenhum dos dois: é o estado de toda instalação recém-feita", () => {
    expect(metaPodeReceber({})).toBe(false);
  });

  it.each([
    ["string vazia", ""],
    ["só espaços", "   "],
  ])("%s é ausente, não configurado — o .env nasce com `CHAVE=`", (_nome, valor) => {
    expect(metaPodeReceber({ META_WEBHOOK_VERIFY_TOKEN: valor, META_APP_SECRET: "as" })).toBe(false);
    expect(metaPodeReceber({ META_WEBHOOK_VERIFY_TOKEN: "vt", META_APP_SECRET: valor })).toBe(false);
  });
});
