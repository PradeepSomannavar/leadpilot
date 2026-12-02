import { describe, expect, it, vi } from "vitest";

import { corpoDoEnvio } from "../edge/crm/send-message";
import {
  enviarComFotos,
  LIMITE_DA_LEGENDA,
  prepararFotosDoProduto,
  type FotoParaEnvio,
} from "./fotos-do-produto";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER_ORG = "aaaaaaaa-0000-4000-8000-000000000002";
const PRODUCT = "bbbbbbbb-0000-4000-8000-000000000001";
const CONVERSATION = "cccccccc-0000-4000-8000-000000000001";
const COVER = `${ORG}/${PRODUCT}/11111111-2222-4333-8444-555555555555.jpg`;
const SECOND = `${ORG}/${PRODUCT}/66666666-7777-4888-8999-000000000000.png`;

function database(row: { id: string; fotos: string[] | null } | null) {
  const query = vi.fn(async (_sql: string, _values: unknown[]) => ({ rows: row ? [row] : [] }));
  return { db: { query } as never, query };
}

describe("prepararFotosDoProduto — catalog photos go to the conversation folder", () => {
  it("copies each photo to whatsapp-media/<org>/<conversa>/ in screen order", async () => {
    const { db, query } = database({ id: PRODUCT, fotos: [COVER, SECOND] });
    const copy = vi.fn(async () => true);

    const r = await prepararFotosDoProduto(db, copy, {
      tenantId: ORG,
      conversationId: CONVERSATION,
      codigo: " IP15 ",
    });


    expect(query.mock.calls[0]?.[1]).toEqual([ORG, "IP15"]);
    expect(copy.mock.calls).toEqual([
      [COVER, `${ORG}/${CONVERSATION}/catalogo-11111111-2222-4333-8444-555555555555.jpg`],
      [SECOND, `${ORG}/${CONVERSATION}/catalogo-66666666-7777-4888-8999-000000000000.png`],
    ]);
    expect(r).toEqual({
      ok: true,
      tinha: 2,
      fotos: [
        { kind: "image", storagePath: `${ORG}/${CONVERSATION}/catalogo-11111111-2222-4333-8444-555555555555.jpg`, mime: "image/jpeg" },
        { kind: "image", storagePath: `${ORG}/${CONVERSATION}/catalogo-66666666-7777-4888-8999-000000000000.png`, mime: "image/png" },
      ],
    });
  });

  it("never copies paths belonging to ANOTHER organization; copying uses service role", async () => {
    const foreign = `${OTHER_ORG}/${PRODUCT}/11111111-2222-4333-8444-555555555555.jpg`;
    const { db } = database({ id: PRODUCT, fotos: [foreign] });
    const copyLocal = vi.fn(async () => true);

    const r = await prepararFotosDoProduto(db, copyLocal, { tenantId: ORG, conversationId: CONVERSATION, codigo: "IP15" });

    expect(copyLocal).not.toHaveBeenCalled();
    expect(r).toEqual({ ok: true, fotos: [], tinha: 0 });
  });

  it("nonexistent codes return a teaching error to the model without copying", async () => {
    const { db } = database(null);
    const copyLocal2 = vi.fn(async () => true);

    const r = await prepararFotosDoProduto(db, copyLocal2, { tenantId: ORG, conversationId: CONVERSATION, codigo: "XX" });

    expect(r.ok).toBe(false);
    expect(copyLocal2).not.toHaveBeenCalled();
  });

  it("failed photo copies are omitted while the rest continue; degrade instead of crash", async () => {
    const { db } = database({ id: PRODUCT, fotos: [COVER, SECOND] });
    const copyLocal3 = vi.fn(async (origin: string) => origin !== COVER);

    const r = await prepararFotosDoProduto(db, copyLocal3, { tenantId: ORG, conversationId: CONVERSATION, codigo: "IP15" });

    expect(r.ok && r.fotos.map((f) => f.mime)).toEqual(["image/png"]);
    expect(r.ok && r.tinha).toBe(2);
  });
});

describe("enviarComFotos — text captions the first photo", () => {
  const PHOTO_1: FotoParaEnvio = { kind: "image", storagePath: `${ORG}/${CONVERSATION}/catalogo-1.jpg`, mime: "image/jpeg" };
  const PHOTO_2: FotoParaEnvio = { kind: "image", storagePath: `${ORG}/${CONVERSATION}/catalogo-2.jpg`, mime: "image/jpeg" };

  function channel(outcomes: string[] = []) {
    const sent: Array<{ tipo: "texto" | "foto"; corpo: string; foto?: string }> = [];
    let i = 0;
    const next = () => ({ kind: outcomes[i++] ?? "sent", messageId: `m${i}` });
    return {
      enviados: sent,
      opts: {
        enviarTexto: async (bodyLocal: string) => (sent.push({ tipo: "texto", corpo: bodyLocal }), next()),
        enviarFoto: async (photo: FotoParaEnvio, caption: string) => (
          sent.push({ tipo: "foto", corpo: caption, foto: photo.storagePath }), next()
        ),
        sleep: vi.fn(async () => undefined),
        jitter: () => 1500,
      },
    };
  }

  it("no photo means the usual text send", async () => {
    const c = channel();
    await enviarComFotos("Custa R$ 10", [], c.opts);
    expect(c.enviados).toEqual([{ tipo: "texto", corpo: "Custa R$ 10" }]);
  });

  it("with photos: cover gets the text, others have no caption, with anti-ban pauses", async () => {
    const c = channel();
    await enviarComFotos("iPhone 15 por R$ 5.499", [PHOTO_1, PHOTO_2], c.opts);
    expect(c.enviados).toEqual([
      { tipo: "foto", corpo: "iPhone 15 por R$ 5.499", foto: PHOTO_1.storagePath },
      { tipo: "foto", corpo: "", foto: PHOTO_2.storagePath },
    ]);
    expect(c.opts.sleep).toHaveBeenCalledTimes(1);
  });

  it("text exceeding WhatsApp caption length sends as text before photos", async () => {
    const c = channel();
    const long = "a".repeat(LIMITE_DA_LEGENDA + 1);
    await enviarComFotos(long, [PHOTO_1], c.opts);
    expect(c.enviados).toEqual([
      { tipo: "texto", corpo: long },
      { tipo: "foto", corpo: "", foto: PHOTO_1.storagePath },
    ]);
  });

  describe("turn message cap (max_sends_per_turn)", () => {
    const PHOTO_3: FotoParaEnvio = { kind: "image", storagePath: `${ORG}/${CONVERSATION}/catalogo-3.jpg`, mime: "image/jpeg" };
    const withCap = (c: ReturnType<typeof channel>, cap: number) => ({
      ...c.opts,
      restantes: () => cap - c.enviados.length,
    });

    it("long description + 3 photos with cap 3: text uses one slot, only 2 photos send", async () => {
      const c = channel();
      const longLocal = "a".repeat(LIMITE_DA_LEGENDA + 1);
      await enviarComFotos(longLocal, [PHOTO_1, PHOTO_2, PHOTO_3], withCap(c, 3));
      expect(c.enviados).toHaveLength(3);
      expect(c.enviados.map((e) => e.tipo)).toEqual(["texto", "foto", "foto"]);
    });

    it("fitting caption + 3 photos with cap 3: all 3 send; cover carries text", async () => {
      const c = channel();
      await enviarComFotos("Caneca por R$ 49", [PHOTO_1, PHOTO_2, PHOTO_3], withCap(c, 3));
      expect(c.enviados.map((e) => e.tipo)).toEqual(["foto", "foto", "foto"]);
    });

    it("exhausted cap: only text sends, without photos", async () => {
      const c = channel();
      await enviarComFotos("Caneca por R$ 49", [PHOTO_1], { ...c.opts, restantes: () => 0 });
      expect(c.enviados).toEqual([{ tipo: "texto", corpo: "Caneca por R$ 49" }]);
    });
  });

  it("stops at the first unsuccessful outcome; blocked contacts receive no second photo", async () => {
    const c = channel(["blocked"]);
    const r = await enviarComFotos("oi", [PHOTO_1, PHOTO_2], c.opts);
    expect(r.kind).toBe("blocked");
    expect(c.enviados).toHaveLength(1);
  });
});

describe("corpoDoEnvio — photos reach the handler as conversation images", () => {
  const base = {
    tenantId: ORG,
    leadId: "lead",
    jobId: "job",
    seq: 1,
    conversationId: CONVERSATION,
  };

  it("with media: image type, path and MIME, with caption in body", () => {
    expect(
      corpoDoEnvio({ ...base, body: "legenda", media: { kind: "image", storagePath: "p.jpg", mime: "image/jpeg" } }, "k"),
    ).toEqual({
      conversation_id: CONVERSATION,
      type: "image",
      media_storage_path: "p.jpg",
      media_mime: "image/jpeg",
      body: "legenda",
      metadata: { idempotency_key: "k" },
    });
  });

  it("photos without captions have NO body; send schema rejects empty bodies", () => {
    const bodyLocal2 = corpoDoEnvio({ ...base, body: "", media: { kind: "image", storagePath: "p.jpg", mime: "image/jpeg" } }, "k");
    expect("body" in bodyLocal2).toBe(false);
  });

  it("audio remains audio at the handler boundary", () => {
    expect(
      corpoDoEnvio(
        {
          ...base,
          body: "",
          media: { kind: "audio", storagePath: "apresentacao.ogg", mime: "audio/ogg" },
        },
        "k",
      ),
    ).toMatchObject({
      type: "audio",
      media_storage_path: "apresentacao.ogg",
      media_mime: "audio/ogg",
    });
  });

  it("ordinary text remains text", () => {
    expect(corpoDoEnvio({ ...base, body: "oi" }, "k")).toMatchObject({ type: "text", body: "oi" });
  });
});
