import { describe, expect, it } from "vitest";

import { listConversationsQuerySchema } from "@/lib/schemas";
import { PISO_DA_BUSCA } from "@/lib/inbox/termo-de-busca";

describe("a busca não vai ao banco com 1 caractere", () => {
  it("CONTROLE: termo de 2 caracteres é aceito", () => {
    const r = listConversationsQuerySchema.safeParse({ search: "an" });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.search).toBe("an");
  });

  it("termo de 1 caractere é RECUSADO", () => {
    expect(listConversationsQuerySchema.safeParse({ search: "a" }).success).toBe(false);
  });

  it("espaço em volta não conta como caractere", () => {
    expect(listConversationsQuerySchema.safeParse({ search: " a " }).success).toBe(false);
  });

  it("o termo chega ao handler já aparado", () => {
    const r = listConversationsQuerySchema.safeParse({ search: "  ana  " });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.search).toBe("ana");
  });

  it("o schema honra exatamente o PISO_DA_BUSCA que a tela lê", () => {
    const curto = "a".repeat(PISO_DA_BUSCA - 1);
    const exato = "a".repeat(PISO_DA_BUSCA);
    expect(listConversationsQuerySchema.safeParse({ search: curto }).success).toBe(false);
    expect(listConversationsQuerySchema.safeParse({ search: exato }).success).toBe(true);
  });
});
