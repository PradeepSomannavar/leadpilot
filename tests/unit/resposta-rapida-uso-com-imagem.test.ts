import { describe, expect, it } from "vitest";

import { payloadDeUso } from "@/lib/inbox/template-vars";
import type { MidiaDeTemplate } from "@/lib/templates/midias";

const MEDIA: MidiaDeTemplate = {
  storage_path: "org-1/templates/tpl-1/9b1f0000-0000-4000-8000-0000000000aa.jpg",
  media_mime: "image/jpeg",
  media_size_bytes: 48213,
};

describe("quick response usage payload", () => {
  it("⭐ template WITH image: returns the interpolated text AND media", () => {
    const payload = payloadDeUso(
      { id: "tpl-1", body: "Olá {{primeiro_nome}}, veja o modelo.", midias: [MEDIA] },
      { name: "Ana Souza" },
    );

    expect(payload.texto).toBe("Olá Ana, veja o modelo.");
    expect(payload.midias).toHaveLength(1);
    expect(payload.midias[0]).toEqual(MEDIA);
  });

  it("Text ONLY template: continues returning text only (empty media)", () => {
    const payload = payloadDeUso(
      { id: "tpl-2", body: "Hi {{nome}}, how are you?", midias: [] },
      { name: "Ana Souza" },
    );

    expect(payload.texto).toBe("Hi Ana Souza, how are you?");
    expect(payload.midias).toEqual([]);
  });
});
