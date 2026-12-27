import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { encryptRuleActionSecrets } from "@/lib/webhooks/secrets";

const SECRET = "segredo-de-teste-nao-use";

function adminWithEncryption(available = true): SupabaseClient {
  return {
    rpc: async (fn: string) =>
      fn === "fn_encrypt_oauth" && available
        ? { data: "\\xc1f7a00", error: null }
        : { data: null, error: { message: "sem chave" } },
  } as unknown as SupabaseClient;
}

const aiDecideWithWebhook = () => ({
  type: "ai_decide",
  config: {
    custo_de_token: true,
    instrucao: "Se pediu orçamento, avisa o ERP; senão, etiqueta.",
    opcoes: [
      { id: "erp", rotulo: "Avisar o ERP", acao: { type: "call_webhook", config: { url: "https://erp.test/hook", secret: SECRET } } },
      { id: "tag", rotulo: "Etiquetar", acao: { type: "add_tag", config: { tags: ["frio"] } } },
    ],
  },
});

describe("encryptRuleActionSecrets descends into ai_decide options", () => {
  it("Option secrets are encrypted with no plaintext remnants", async () => {
    const out = await encryptRuleActionSecrets(adminWithEncryption(), [aiDecideWithWebhook()]);

    expect(out).not.toBeNull();
    expect(JSON.stringify(out)).not.toContain(SECRET);
    const options = out![0]!.config!.opcoes as Array<{ acao: { config: Record<string, unknown> } }>;
    expect(options[0]!.acao.config).toEqual({ url: "https://erp.test/hook", secret_enc: "c1f7a00" });
    expect(options[1]!.acao.config).toEqual({ tags: ["frio"] });
  });

  it("Missing encryption key rejects the whole rule with route 422 instead of saving plaintext", async () => {
    expect(await encryptRuleActionSecrets(adminWithEncryption(false), [aiDecideWithWebhook()])).toBeNull();
  });
});
