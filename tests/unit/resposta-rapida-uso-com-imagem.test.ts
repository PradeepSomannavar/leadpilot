import { describe, expect, it } from "vitest";

import { payloadDeUso } from "@/lib/inbox/template-vars";
import type { MidiaDeTemplate } from "@/lib/templates/midias";

const MIDIA: MidiaDeTemplate = {
  storage_path: "org-1/templates/tpl-1/9b1f0000-0000-4000-8000-0000000000aa.jpg",
  media_mime: "image/jpeg",
  media_size_bytes: 48213,
};

describe("payload de uso da resposta rápida", () => {
  it("⭐ template COM imagem: devolve o texto interpolado E as mídias", () => {
    const payload = payloadDeUso(
      { id: "tpl-1", body: "Olá {{primeiro_nome}}, veja o modelo.", midias: [MIDIA] },
      { name: "Ana Souza" },
    );

    expect(payload.texto).toBe("Olá Ana, veja o modelo.");
    expect(payload.midias).toHaveLength(1);
    expect(payload.midias[0]).toEqual(MIDIA);
  });

  it("template SÓ de texto: continua devolvendo só texto (midias vazio)", () => {
    const payload = payloadDeUso(
      { id: "tpl-2", body: "Hi {{nome}}, how are you?", midias: [] },
      { name: "Ana Souza" },
    );

    expect(payload.texto).toBe("Hi Ana Souza, how are you?");
    expect(payload.midias).toEqual([]);
  });
});
