import { beforeEach, describe, expect, it, vi } from "vitest";

const { sendStatusImage } = vi.hoisted(() => ({ sendStatusImage: vi.fn() }));

vi.mock("@/lib/waha/client", () => ({
  getWahaClient: () => ({ sendStatusImage }),
}));

import { bancoFalso, type Linha } from "@/tests/helpers/banco-falso-do-status";

import { lerPublico, publicarStatusDoWhatsapp } from "./publicacao-de-status";
import { getAdapter } from "./index";
import type { PublishStatusInput } from "./types";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const IMG = "A".repeat(200);

const SESSION: Linha = {
  id: CHANNEL,
  provider: "waha",
  status: "WORKING",
  archived_at: null,
  waha_session_name: "loja",
  meta_phone_number_id: null,
  zernio_account_id: null,
  datafy_phone_number_id: null,
  metadata: { guardar_historico: true },
};

const entry = (over: Partial<Parameters<typeof publicarStatusDoWhatsapp>[0]> = {}) => ({
  canalId: CHANNEL,
  organizationId: ORG,
  imagem: { mime: "image/jpeg" as const, base64: IMG },
  contatos: ["+55 (15) 99999-9999"],
  ...over,
});

describe("Status publication — the path uses the channel adapter", () => {
  beforeEach(() => {
    sendStatusImage.mockReset().mockResolvedValue({ id: { id: "ST-1" } });
  });

  it("Sends the Status envelope with audience already in JID for adapter translation", async () => {
    const { db } = bancoFalso({ sessao: SESSION });

    const done = await publicarStatusDoWhatsapp({
      db,
      ...entry({ contatos: ["+55 (15) 99999-9999", "5515988887777"], legenda: "Promo" }),
    });

    expect(sendStatusImage).toHaveBeenCalledWith("loja", {
      mimetype: "image/jpeg",
      data: IMG,
      caption: "Promo",
      contacts: ["5515999999999@c.us", "5515988887777@c.us"],
    });
    expect(done).toEqual({
      publicado: true,
      statusId: "ST-1",
      publico: "2 contato(s)",
      excluidos: 0,
      deduplicado: false,
    });
  });

  it("`todos` sends WITHOUT a list: provider absence means the whole number audience", async () => {
    const { db } = bancoFalso({ sessao: SESSION });

    const doneLocal = await publicarStatusDoWhatsapp({ db, ...entry({ contatos: undefined, todos: true }) });

    const envelope = sendStatusImage.mock.calls[0]![1] as Record<string, unknown>;
    expect(envelope).not.toHaveProperty("contacts");
    expect(doneLocal.publico).toBe("todos");
  });

  it("The adapter METHOD publishes and receives a NEUTRAL digit audience, not JID", async () => {
    const adapter = getAdapter("waha");
    const original = adapter.publishStatus;
    if (!original) throw new Error("o adapter WAHA deveria implementar publishStatus");
    const seenItems: PublishStatusInput[] = [];
    adapter.publishStatus = async (publication) => {
      seenItems.push(publication);
      return original.call(adapter, publication);
    };

    try {
      const { db } = bancoFalso({ sessao: SESSION });
      await publicarStatusDoWhatsapp({ db, ...entry({ legenda: "Promo" }) });
    } finally {
      adapter.publishStatus = original;
    }

    expect(seenItems).toHaveLength(1);
    expect(seenItems[0]?.sessionRef).toBe("loja");
    expect(seenItems[0]?.publico).toEqual({ tipo: "contatos", numeros: ["5515999999999"] });
    expect(seenItems[0]?.legenda).toBe("Promo");
    expect(seenItems[0]?.imagem).toEqual({ mime: "image/jpeg", base64: IMG });
  });

  it("An operator-disabled channel rejects before publishing", async () => {
    const { db } = bancoFalso({ sessao: { ...SESSION, metadata: { disabled: true, guardar_historico: true } } });

    await expect(publicarStatusDoWhatsapp({ db, ...entry() })).rejects.toThrow(/canal_desativado/);
    expect(sendStatusImage).not.toHaveBeenCalled();
  });

  it("A channel lacking Status publication responds through capability without exposing its identity to the feature", async () => {
    const { db } = bancoFalso({
      sessao: { ...SESSION, provider: "meta_cloud", waha_session_name: null, meta_phone_number_id: "123" },
    });

    await expect(publicarStatusDoWhatsapp({ db, ...entry() })).rejects.toThrow(/canal_sem_status/);
    expect(sendStatusImage).not.toHaveBeenCalled();
  });

  it("An offline channel rejects with its state in the message", async () => {
    const { db } = bancoFalso({ sessao: { ...SESSION, status: "SCAN_QR_CODE" } });

    await expect(publicarStatusDoWhatsapp({ db, ...entry() })).rejects.toThrow(/SCAN_QR_CODE/);
    expect(sendStatusImage).not.toHaveBeenCalled();
  });

  it("Publishing to ALL without historical archive EXPLAINS the missing requirement and enables nothing", async () => {
    const { db, contagem: count } = bancoFalso({ sessao: { ...SESSION, metadata: {} } });

    await expect(
      publicarStatusDoWhatsapp({ db, ...entry({ contatos: undefined, todos: true }) }),
    ).rejects.toThrow(/acervo_desligado/);
    expect(sendStatusImage).not.toHaveBeenCalled();
    expect(count.escritasEmCanais).toBe(0);
  });

  it("Without archive, LIST remains valid because archive only governs `todos`", async () => {
    const { db } = bancoFalso({ sessao: { ...SESSION, metadata: {} } });

    const doneLocal2 = await publicarStatusDoWhatsapp({ db, ...entry() });

    expect(doneLocal2.publicado).toBe(true);
    expect(sendStatusImage).toHaveBeenCalledTimes(1);
  });

  it.each(["waha_status_400", "waha_status_422"])(
    "`todos` rejected by the channel (%s) becomes operator wording without a provider name",
    async (rejection) => {
      sendStatusImage.mockRejectedValue(new Error(rejection));
      const { db } = bancoFalso({ sessao: SESSION });

      const errorLocal = await publicarStatusDoWhatsapp({
        db,
        ...entry({ contatos: undefined, todos: true }),
      }).catch((e: Error) => e);

      expect(String(errorLocal)).toMatch(/publico_indisponivel: WhatsApp doesn't have this number's contact list\. Check that "Keep history" is on in the Connections Hub\. If the number was paired before that, the list may not exist yet: enter the contacts one by one\./);
      expect(String(errorLocal)).not.toMatch(/waha/i);
    },
  );

  it.each([
    ["sem resposta no teto", "waha_timeout: sem resposta em 30000ms"],
    ["conexão caída", "fetch failed"],
    ["erro do provedor", "waha_status_500"],
  ])("%s: uncertain; rejection requests verification instead of repetition", async (_case, failure) => {
    sendStatusImage.mockRejectedValue(new Error(failure));
    const { db } = bancoFalso({ sessao: SESSION });

    await expect(publicarStatusDoWhatsapp({ db, ...entry() })).rejects.toThrow(/publicacao_incerta/);
  });

  it("Uncertain with a key: retry does NOT republish because the first publication may have succeeded", async () => {
    sendStatusImage.mockRejectedValue(new Error("waha_timeout: sem resposta em 30000ms"));
    const { db } = bancoFalso({ sessao: SESSION });
    const common = entry({ idempotencyKey: "run-3" });

    await expect(publicarStatusDoWhatsapp({ db, ...common })).rejects.toThrow(/publicacao_incerta/);
    await expect(publicarStatusDoWhatsapp({ db, ...common })).rejects.toThrow(/publicacao_incerta/);

    expect(sendStatusImage).toHaveBeenCalledTimes(1);
  });

  it("Channel rejection releases the key: nothing sent, so retry publishes", async () => {
    sendStatusImage.mockRejectedValueOnce(new Error("waha_status_400"));
    const { db } = bancoFalso({ sessao: SESSION });
    const commonLocal = entry({ idempotencyKey: "run-4" });

    await expect(publicarStatusDoWhatsapp({ db, ...commonLocal })).rejects.toThrow(/publicacao_recusada/);
    const doneLocal3 = await publicarStatusDoWhatsapp({ db, ...commonLocal });

    expect(doneLocal3.publicado).toBe(true);
    expect(sendStatusImage).toHaveBeenCalledTimes(2);
  });

  it("Channel rejection with a list also uses Portuguese wording", async () => {
    sendStatusImage.mockRejectedValue(new Error("waha_status_400"));
    const { db } = bancoFalso({ sessao: SESSION });

    const errorLocal2 = await publicarStatusDoWhatsapp({ db, ...entry() }).catch((e: Error) => e);

    expect(String(errorLocal2)).toMatch(/publicacao_recusada: .*HTTP 400/);
    expect(String(errorLocal2)).not.toMatch(/waha/i);
  });

  it("Audience is an explicit choice: neither omitted nor both", async () => {
    const { db } = bancoFalso({ sessao: SESSION });

    await expect(publicarStatusDoWhatsapp({ db, ...entry({ contatos: undefined }) })).rejects.toThrow(
      /publico_ausente/,
    );
    await expect(
      publicarStatusDoWhatsapp({ db, ...entry({ contatos: ["5515999999999"], todos: true }) }),
    ).rejects.toThrow(/publico_ambiguo/);
    expect(sendStatusImage).not.toHaveBeenCalled();
  });

  it("Idempotency: the same key returns the first publication WITHOUT republishing", async () => {
    const { db } = bancoFalso({ sessao: SESSION });
    const commonLocal2 = entry({ idempotencyKey: "run-1:step-3", legenda: "Promo" });

    const first = await publicarStatusDoWhatsapp({ db, ...commonLocal2 });
    const second = await publicarStatusDoWhatsapp({ db, ...commonLocal2 });

    expect(sendStatusImage).toHaveBeenCalledTimes(1);
    expect(first.deduplicado).toBe(false);
    expect(second).toEqual({ ...first, deduplicado: true });
  });

  it("The same key with ANOTHER image conflicts rather than replaying", async () => {
    const { db } = bancoFalso({ sessao: SESSION });

    await publicarStatusDoWhatsapp({ db, ...entry({ idempotencyKey: "run-2" }) });
    await expect(
      publicarStatusDoWhatsapp({
        db,
        ...entry({ idempotencyKey: "run-2", imagem: { mime: "image/jpeg", base64: "B".repeat(200) } }),
      }),
    ).rejects.toThrow(/idempotency_conflict/);
    expect(sendStatusImage).toHaveBeenCalledTimes(1);
  });
});

describe("Status publication — opt-outs are excluded from the list", () => {
  const BLOCKED = {
    phone_number: "+5515999999999",
    is_blocked: true,
    is_anonymized: false,
    is_personal: false,
  };

  beforeEach(() => {
    sendStatusImage.mockReset().mockResolvedValue({ id: { id: "ST-1" } });
  });

  it("Removes blocked contacts, publishes to the rest and reports exclusions", async () => {
    const { db } = bancoFalso({ sessao: SESSION, contatos: [BLOCKED] });

    const doneLocal4 = await publicarStatusDoWhatsapp({
      db,
      ...entry({ contatos: ["5515999999999", "5515988887777"] }),
    });

    const envelope = sendStatusImage.mock.calls[0]![1] as { contacts: string[] };
    expect(envelope.contacts).toEqual(["5515988887777@c.us"]);
    expect(doneLocal4).toMatchObject({ publico: "1 contato(s)", excluidos: 1 });
  });

  it("Matches the other number spelling: registration without the ninth digit is also excluded", async () => {
    const { db } = bancoFalso({ sessao: SESSION, contatos: [BLOCKED] });

    const doneLocal5 = await publicarStatusDoWhatsapp({
      db,
      ...entry({ contatos: ["551599999999", "5515988887777"] }),
    });

    expect(doneLocal5.excluidos).toBe(1);
  });

  it("Reaches an extra record phone belonging to someone who opted out", async () => {
    const { db } = bancoFalso({
      sessao: SESSION,
      telefonesExtras: [
        {
          phone_number: "+5515977776666",
          contacts: { is_blocked: true, is_anonymized: false, is_personal: false },
        },
        {
          phone_number: "+5515988887777",
          contacts: { is_blocked: false, is_anonymized: false, is_personal: false },
        },
      ],
    });

    const doneLocal6 = await publicarStatusDoWhatsapp({
      db,
      ...entry({ contatos: ["5515977776666", "5515988887777"] }),
    });

    const envelope = sendStatusImage.mock.calls[0]![1] as { contacts: string[] };
    expect(envelope.contacts).toEqual(["5515988887777@c.us"]);
    expect(doneLocal6.excluidos).toBe(1);
  });

  it("Removes LGPD-redacted contacts: without record or extra phones, only the marker remembers", async () => {
    const { db } = bancoFalso({
      sessao: SESSION,
      contatos: [{ phone_number: null, is_blocked: false, is_anonymized: true, is_personal: false }],
      telefonesExtras: [],
      apagados: ["5515999999999"],
    });

    const doneLocal7 = await publicarStatusDoWhatsapp({
      db,
      ...entry({ contatos: ["+55 (15) 99999-9999", "5515988887777"] }),
    });

    const envelope = sendStatusImage.mock.calls[0]![1] as { contacts: string[] };
    expect(envelope.contacts).toEqual(["5515988887777@c.us"]);
    expect(doneLocal7).toMatchObject({ publico: "1 contato(s)", excluidos: 1 });
  });

  it.each([
    ["erro de leitura", { data: null, error: { message: "fora do ar" } }],
    ["resposta sem sim nem não", { data: null, error: null }],
  ])("Without the redaction marker (%s), nothing publishes", async (_caseLocal, responseOfBrand) => {
    const { db } = bancoFalso({ sessao: SESSION, respostaDaMarca: responseOfBrand });

    await expect(publicarStatusDoWhatsapp({ db, ...entry() })).rejects.toThrow(/opt_out_ilegivel/);
    expect(sendStatusImage).not.toHaveBeenCalled();
  });

  it("Personal contacts are excluded through the primary phone", async () => {
    const { db } = bancoFalso({
      sessao: SESSION,
      contatos: [{ phone_number: "+5515999999999", is_blocked: false, is_anonymized: false, is_personal: true }],
    });

    const doneLocal8 = await publicarStatusDoWhatsapp({
      db,
      ...entry({ contatos: ["5515999999999", "5515988887777"] }),
    });

    const envelope = sendStatusImage.mock.calls[0]![1] as { contacts: string[] };
    expect(envelope.contacts).toEqual(["5515988887777@c.us"]);
    expect(doneLocal8.excluidos).toBe(1);
  });

  it("Personal contacts are excluded through extra record phones", async () => {
    const { db } = bancoFalso({
      sessao: SESSION,
      telefonesExtras: [
        {
          phone_number: "+5515977776666",
          contacts: { is_blocked: false, is_anonymized: false, is_personal: true },
        },
      ],
    });

    const doneLocal9 = await publicarStatusDoWhatsapp({
      db,
      ...entry({ contatos: ["5515977776666", "5515988887777"] }),
    });

    const envelope = sendStatusImage.mock.calls[0]![1] as { contacts: string[] };
    expect(envelope.contacts).toEqual(["5515988887777@c.us"]);
    expect(doneLocal9.excluidos).toBe(1);
  });

  it("Ordinary contacts remain in the audience: reading a record alone does not exclude it", async () => {
    const { db } = bancoFalso({
      sessao: SESSION,
      contatos: [{ phone_number: "+5515999999999", is_blocked: false, is_anonymized: false, is_personal: false }],
    });

    const doneLocal10 = await publicarStatusDoWhatsapp({ db, ...entry() });

    expect(doneLocal10).toMatchObject({ publico: "1 contato(s)", excluidos: 0 });
  });

  it("An entirely excluded list does not publish and explains why", async () => {
    const { db } = bancoFalso({ sessao: SESSION, contatos: [BLOCKED] });

    await expect(publicarStatusDoWhatsapp({ db, ...entry() })).rejects.toThrow(/publico_vazio/);
    expect(sendStatusImage).not.toHaveBeenCalled();
  });

  it("Unable to read opt-outs, publishes nothing", async () => {
    const { db } = bancoFalso({ sessao: SESSION, erroEmContatos: { message: "fora do ar" } });

    await expect(publicarStatusDoWhatsapp({ db, ...entry() })).rejects.toThrow(/opt_out_ilegivel/);
    expect(sendStatusImage).not.toHaveBeenCalled();
  });

  it("An opt-out after publication does not create a key conflict: retry receives the receipt", async () => {
    const contactsLocal: Linha[] = [];
    const { db } = bancoFalso({ sessao: SESSION, contatos: contactsLocal });
    const commonLocal3 = entry({ idempotencyKey: "run-5" });

    await publicarStatusDoWhatsapp({ db, ...commonLocal3 });
    contactsLocal.push(BLOCKED);

    await expect(publicarStatusDoWhatsapp({ db, ...commonLocal3 })).resolves.toMatchObject({
      deduplicado: true,
      excluidos: 0,
    });
    expect(sendStatusImage).toHaveBeenCalledTimes(1);
  });

  it("`todos` does not query contacts because WhatsApp owns that selection", async () => {
    const { db } = bancoFalso({
      sessao: SESSION,
      erroEmContatos: { message: "não devia ler" },
      respostaDaMarca: { data: null, error: { message: "não devia perguntar" } },
    });

    const doneLocal11 = await publicarStatusDoWhatsapp({ db, ...entry({ contatos: undefined, todos: true }) });

    expect(doneLocal11).toMatchObject({ publico: "todos", excluidos: 0 });
  });
});

describe("lerPublico — digits, not masks, govern", () => {
  it("Accepts formats people use to write phone numbers", () => {
    expect(lerPublico(["+55 (15) 99999-9999", "5515 98888-7777"])).toEqual({
      tipo: "contatos",
      numeros: ["5515999999999", "5515988887777"],
    });
  });

  it("Rejects nonphones while identifying WHICH entry is invalid", () => {
    expect(() => lerPublico(["abc"])).toThrow(/contato_invalido: entry 1 /);
    expect(() => lerPublico(["5515999999999", "1234"])).toThrow(/contato_invalido: entry 2 /);
  });

  it("Rejection states position WITHOUT repeating input because the message enters audit", () => {
    expect(() => lerPublico(["joao 123"])).toThrow(/^(?!.*joao)(?!.*123)/);
  });

  it("Does not repeat numbers — sending twice is noise, not audience", () => {
    expect(lerPublico(["+55 15 99999-9999", "5515999999999"])).toEqual({
      tipo: "contatos",
      numeros: ["5515999999999"],
    });
  });

  it("An empty list does not mean everyone", () => {
    expect(() => lerPublico([])).toThrow(/publico_ausente/);
    expect(() => lerPublico(undefined)).toThrow(/publico_ausente/);
  });
});
