import { afterEach, describe, expect, it, vi } from "vitest";

import { completarLocalizacao } from "@/lib/channels/zernio/localizacao";
import type { ZernioInboundMessage } from "@/lib/channels/zernio/webhook";
import {
  geocodificarReverso,
  idiomaDaConsulta,
  lerRespostaDoGoogle,
  textoDoEnderecoAproximado,
} from "@/lib/mapas/geocodificacao";
import { corpoDaLocalizacao, lerLocalizacao } from "@/lib/messaging/localizacao";

vi.mock("@/lib/channels/zernio/credentials", async (orig) => ({
  ...(await orig<typeof import("@/lib/channels/zernio/credentials")>()),
  resolveZernioCreds: vi.fn(async () => ({ accountId: "acc_1", apiKey: "k", baseUrl: "https://z.test/api", source: "session" })),
}));

const comp = (long_name: string, ...types: string[]) => ({ long_name, short_name: long_name, types });


const CURITIBA = {
  status: "OK",
  results: [
    {
      types: ["premise", "street_address"],
      address_components: [
        comp("1000", "street_number"),
        comp("Rua XV de Novembro", "route"),
        comp("Centro", "sublocality_level_1", "sublocality", "political"),
        comp("Curitiba", "locality", "political"),
        comp("Curitiba", "administrative_area_level_2", "political"),
        comp("Paraná", "administrative_area_level_1", "political"),
        comp("Brasil", "country", "political"),
      ],
    },
  ],
};


const ARE_PAULO = {
  status: "OK",
  results: [
    {
      types: ["establishment", "point_of_interest"],
      address_components: [
        comp("100", "street_number"),
        comp("Praça da Sé", "route"),
        comp("São Paulo", "locality", "political"),
        comp("São Paulo", "administrative_area_level_1", "political"),
      ],
    },
    {
      types: ["neighborhood", "political"],
      address_components: [
        comp("Sé", "sublocality_level_1", "sublocality", "political"),
        comp("São Paulo", "locality", "political"),
      ],
    },
  ],
};

describe("Google's response becomes an approximate address", () => {
  it("street, city and state — without neighborhood or number", () => {
    const r = lerRespostaDoGoogle(CURITIBA);
    expect(r).toEqual({ ok: true, endereco: { rua: "Rua XV de Novembro", cidade: "Curitiba", regiao: "Paraná" } });
    expect(r.ok && textoDoEnderecoAproximado(r.endereco)).toBe("Rua XV de Novembro, Curitiba, Paraná");
  });

  it("the state equal to the city is not repeated, and without a municipality the locality is worth", () => {
    const r = lerRespostaDoGoogle(ARE_PAULO);
    expect(r.ok && textoDoEnderecoAproximado(r.endereco)).toBe("Praça da Sé, São Paulo");
  });

  it("⭐ rural area: the city is the MUNICIPALITY, not the town that Google calls a location", () => {


    const r = lerRespostaDoGoogle({
      status: "OK",
      results: [
        {
          address_components: [
            comp("Estrada Municipal", "route"),
            comp("Vila Rural", "neighborhood", "political"),
            comp("Povoado Boa Vista", "locality", "political"),
            comp("Município Exemplo", "administrative_area_level_2", "political"),
            comp("Minas Gerais", "administrative_area_level_1", "political"),
          ],
        },
      ],
    });
    expect(r.ok && textoDoEnderecoAproximado(r.endereco)).toBe("Estrada Municipal, Município Exemplo, Minas Gerais");
  });

  it("\"Unnamed Road\" is not a street, and \"Canelones Department\" is Canelones", () => {


    const r = lerRespostaDoGoogle({
      status: "OK",
      results: [
        {
          address_components: [
            comp("Unnamed Road", "route"),
            comp("Pando", "administrative_area_level_2", "political"),
            comp("Canelones Department", "administrative_area_level_1", "political"),
          ],
        },
      ],
    });
    expect(r).toEqual({ ok: true, endereco: { cidade: "Pando", regiao: "Canelones" } });
  });

  it("⭐ API not enabled and key refused are DIFFERENT reasons — they require different actions", () => {

    expect(
      lerRespostaDoGoogle({ status: "REQUEST_DENIED", error_message: "This API is not activated on your API project." }),
    ).toMatchObject({ ok: false, motivo: "api_desativada" });
    expect(
      lerRespostaDoGoogle({ status: "REQUEST_DENIED", error_message: "The provided API key is invalid." }),
    ).toMatchObject({ ok: false, motivo: "chave_recusada" });
    expect(lerRespostaDoGoogle({ status: "ZERO_RESULTS", results: [] })).toMatchObject({ ok: false, motivo: "sem_resultado" });
    expect(lerRespostaDoGoogle({ status: "OVER_QUERY_LIMIT" })).toMatchObject({ ok: false, motivo: "cota" });
    expect(lerRespostaDoGoogle("lixo")).toMatchObject({ ok: false, motivo: "desconhecido" });
  });

  it("OK without any useful component does not invent address", () => {
    expect(lerRespostaDoGoogle({ status: "OK", results: [{ address_components: [comp("Brasil", "country")] }] })).toEqual({
      ok: false,
      motivo: "sem_resultado",
    });
  });

  it("the language of the names follows that of the organization, through the language registry", () => {
    expect(idiomaDaConsulta("en")).toBe("en");
    expect(idiomaDaConsulta("es-MX")).toBe("en");
    expect(idiomaDaConsulta("pt-BR")).toBe("en");
    expect(idiomaDaConsulta(null)).toBe("en");

    expect(idiomaDaConsulta("xx-YY")).toBe("en");
  });
});

describe("the call to Google", () => {
  it("sends coordinates, language and key; does not launch on the network or in response without JSON", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify(CURITIBA), { status: 200 }));
    const r = await geocodificarReverso("CHAVE", { latitude: -25.4284, longitude: -49.2733 }, { idioma: "es", fetchImpl: f as never });
    expect(r.ok).toBe(true);
    const url = new URL(String((f.mock.calls[0] as unknown[])[0]));
    expect(url.host).toBe("maps.googleapis.com");
    expect(url.searchParams.get("latlng")).toBe("-25.4284,-49.2733");
    expect(url.searchParams.get("language")).toBe("es");
    expect(url.searchParams.get("key")).toBe("CHAVE");

    const out = vi.fn(async () => {
      throw new DOMException("tempo", "TimeoutError");
    });
    expect(await geocodificarReverso("CHAVE", { latitude: 1, longitude: 2 }, { fetchImpl: out as never })).toMatchObject({
      ok: false,
      motivo: "rede",
    });
    const html = vi.fn(async () => new Response("<html>", { status: 502 }));
    expect(await geocodificarReverso("CHAVE", { latitude: 1, longitude: 2 }, { fetchImpl: html as never })).toMatchObject({
      ok: false,
      motivo: "rede",
    });
  });
});

describe("the body of the pin — what the agent reads", () => {
  it("⭐ with approximate address: marked (approx.), before the link", () => {
    const loc = { latitude: -25.4284, longitude: -49.2733, aproximado: { rua: "Rua XV de Novembro", cidade: "Curitiba", regiao: "Paraná" } };
    expect(corpoDaLocalizacao(loc)).toBe("📍 Rua XV de Novembro, Curitiba, Paraná (aprox.) — https://maps.google.com/?q=-25.4284,-49.2733");
  });

  it("control: no approximate address, the body is the same as before", () => {
    expect(corpoDaLocalizacao({ latitude: -23.55, longitude: -46.63 })).toBe("📍 https://maps.google.com/?q=-23.55,-46.63");
  });

  it("the address recorded in the metadata comes back when read (the screen shows it), and garbage in it is ignored", () => {
    const read = lerLocalizacao({ latitude: -23.55, longitude: -46.63, aproximado: { cidade: "Osasco", bairro: 7, x: "y" } });
    expect(read?.aproximado).toEqual({ cidade: "Osasco" });
    expect(lerLocalizacao({ latitude: -23.55, longitude: -46.63, aproximado: {} })?.aproximado).toBeUndefined();
  });
});



const ORG = "11111111-1111-1111-1111-111111111111";

const PIN = {
  direction: "inbound",
  kind: "message",
  conversationId: "conv",
  externalId: "wamid.X",
  accountId: "acc_1",
  text: "📍 Location",
  attachments: [],
  sentAt: null,
  identity: {},

  location: { latitude: -25.4284, longitude: -49.2733 },
} as unknown as ZernioInboundMessage;

function adminFalse(options: { temChave: boolean }) {
  const rpc = vi.fn(async (name: string) => ({ data: name === "fn_decrypt_oauth" ? "CHAVE_DE_MAPAS" : null, error: null }));
  return {
    rpc,
    from(table: string) {
      const rows: Record<string, unknown> = {
        map_provider_credentials: options.temChave ? { api_key_encrypted: "\\xabc" } : null,
        organizations: { locale: "es" },
      };
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
      };
      return q;
    },
  };
}


function networkFalse(google: () => Response) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    if (String(url).includes("maps.googleapis.com")) return google();
    return new Response("{}", { status: 500 });
  });
}
const calledProvider = (f: ReturnType<typeof networkFalse>) =>
  f.mock.calls.some(([u]) => !String(u).includes("maps.googleapis.com"));

describe("the pin that arrives through the channel", () => {
  afterEach(() => vi.restoreAllMocks());

  it("⭐ with the Maps key: the pin enters street, city and state", async () => {
    const f = networkFalse(() => new Response(JSON.stringify(CURITIBA), { status: 200 }));
    const msg = await completarLocalizacao(adminFalse({ temChave: true }) as never, ORG, PIN);
    expect(msg.location?.aproximado).toEqual({ rua: "Rua XV de Novembro", cidade: "Curitiba", regiao: "Paraná" });
    expect(corpoDaLocalizacao(msg.location!)).toContain("Rua XV de Novembro, Curitiba, Paraná (aprox.)");
    const google = f.mock.calls.find(([u]) => String(u).includes("maps.googleapis.com"));
    expect(new URL(String(google![0])).searchParams.get("language")).toBe("en");
    expect(calledProvider(f), "as coordenadas já vieram no webhook").toBe(false);
  });

  it("⭐ keyless: no calls to Google, and the pin is the same as before", async () => {
    const f = networkFalse(() => new Response("{}", { status: 200 }));
    const msg = await completarLocalizacao(adminFalse({ temChave: false }) as never, ORG, PIN);
    expect(msg.location).toEqual({ latitude: -25.4284, longitude: -49.2733 });
    expect(f).not.toHaveBeenCalled();
  });

  it("Google refusing or offline: the pin enters with the coordinates, without an address", async () => {
    networkFalse(() => new Response(JSON.stringify({ status: "REQUEST_DENIED", error_message: "This API is not activated on your API project." }), { status: 200 }));
    const refused = await completarLocalizacao(adminFalse({ temChave: true }) as never, ORG, PIN);
    expect(refused.location).toEqual({ latitude: -25.4284, longitude: -49.2733 });

    vi.restoreAllMocks();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      throw new TypeError("fetch failed");
    });
    const outDoAr = await completarLocalizacao(adminFalse({ temChave: true }) as never, ORG, PIN);
    expect(outDoAr.location).toEqual({ latitude: -25.4284, longitude: -49.2733 });
  });

  it("⭐ NO pin coordinates in the webhook: no network calls within the receive", async () => {
    const f = networkFalse(() => new Response(JSON.stringify(CURITIBA), { status: 200 }));
    const withoutCoordinates = { ...PIN, location: undefined } as ZernioInboundMessage;
    const msg = await completarLocalizacao(adminFalse({ temChave: true }) as never, ORG, withoutCoordinates);
    expect(msg).toBe(withoutCoordinates);
    expect(f).not.toHaveBeenCalled();
  });
});
