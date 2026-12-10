import { lookup } from "node:dns/promises";

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  authorizedInternalDestinations,
  isDestinationEntryValid,
  forgetInternalDestinations,
  internalDestinationsState,
  destinationRejectionReason,
} from "./internal-destinations-authorized";


const minimumOfEnv = vi.hoisted(() => ({ valor: "" }));
vi.mock("@/lib/env", () => ({
  env: {
    get IA_DESTINOS_INTERNOS_PERMITIDOS() {
      return minimumOfEnv.valor;
    },
  },
}));


const database = vi.hoisted(() => ({
  lista: null as string[] | null,
  erro: null as { code: string; message: string } | null,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () =>
            database.erro
              ? { data: null, error: database.erro }
              : { data: { internal_destinations: database.lista }, error: null },
        }),
      }),
    }),
  }),
}));

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));


const dns = vi.hoisted(() => ({ resposta: [] as Array<{ address: string; family: number }> }));
vi.mock("node:dns/promises", () => {
  const lookup = vi.fn(async () => dns.resposta);

  return { lookup, default: { lookup } };
});

const lookupMock = vi.mocked(lookup);

beforeEach(() => {
  vi.clearAllMocks();
  forgetInternalDestinations();
  minimumOfEnv.valor = "";
  database.lista = null;
  database.erro = null;
  dns.resposta = [{ address: "93.184.216.34", family: 4 }];
});

describe("list source: database takes precedence, .env is the fallback (#1004, item 1)", () => {
  it("without screen configuration or .env, nothing is authorized", async () => {
    await expect(authorizedInternalDestinations()).resolves.toEqual([]);
  });

  it("without screen configuration, .env applies and the screen identifies that source", async () => {
    minimumOfEnv.valor = " 10.1.2.7 , 10.9.0.0/16 ";

    await expect(authorizedInternalDestinations()).resolves.toEqual(["10.1.2.7", "10.9.0.0/16"]);
    forgetInternalDestinations();
    await expect(internalDestinationsState()).resolves.toMatchObject({
      lista: ["10.1.2.7", "10.9.0.0/16"],
      vemDoPiso: true,
    });
  });

  it("screen configuration overrides .env, including an EMPTY list", async () => {
    minimumOfEnv.valor = "10.1.2.7";
    database.lista = [];

    await expect(authorizedInternalDestinations()).resolves.toEqual([]);
    forgetInternalDestinations();


    await expect(internalDestinationsState()).resolves.toMatchObject({ vemDoPiso: false });
  });

  it("database silence does not restore .env: the last successful read remains in effect", async () => {
    minimumOfEnv.valor = "10.1.2.7";
    database.lista = [];
    await expect(authorizedInternalDestinations()).resolves.toEqual([]);

    database.erro = { code: "57P01", message: "conexão caiu" };
    forgetMemoKeepingKnown();
    await expect(authorizedInternalDestinations()).resolves.toEqual([]);
  });
});

describe("the six cases from decision 22-d (#1004, item 7)", () => {
  it("1. internal address NOT listed → rejected", async () => {
    database.lista = [];

    await expect(destinationRejectionReason("http://10.1.2.7:8080/v1", "instalacao")).resolves.toBe(
      "unsafe_url:private_host",
    );
  });

  it("2. listed and configured by the INSTALLATION → accepted", async () => {
    database.lista = ["10.1.0.0/16"];

    await expect(destinationRejectionReason("http://10.1.2.7:8080/v1", "instalacao")).resolves.toBeNull();
  });

  it("3. listed but configured by an ORGANIZATION → rejected", async () => {
    database.lista = ["10.1.0.0/16"];



    await expect(destinationRejectionReason("http://10.1.2.7:8080/v1", "organizacao")).resolves.toBe(
      "unsafe_url:private_host",
    );
  });

  it("4. listed but using a scheme or protocol rejected by guards → rejected", async () => {
    database.lista = ["10.1.0.0/16", "0.0.0.0/0"];


    await expect(destinationRejectionReason("file:///etc/passwd", "instalacao")).resolves.toBe(
      "unsafe_url:scheme",
    );
    await expect(destinationRejectionReason("gopher://10.1.2.7/v1", "instalacao")).resolves.toBe(
      "unsafe_url:scheme",
    );

    const before = process.env.NODE_ENV;
    vi.stubEnv("NODE_ENV", "production");
    try {
      await expect(destinationRejectionReason("http://10.1.2.7:8080/v1", "instalacao")).resolves.toBe(
        "unsafe_url:https_required",
      );
    } finally {
      vi.stubEnv("NODE_ENV", before ?? "test");
    }

    await expect(destinationRejectionReason("http://[::1]:8080/v1", "instalacao")).resolves.toBe(
      "unsafe_url:ipv6_literal",
    );
  });

  it("5. listed NAME resolving outside the list → rejected", async () => {


    database.lista = ["10.1.0.0/16"];
    dns.resposta = [{ address: "10.9.9.9", family: 4 }];

    await expect(
      destinationRejectionReason("https://coletor.interno.exemplo/v1", "instalacao"),
    ).resolves.toBe("unsafe_url:private_ip");
    expect(lookupMock, "decidiu pelo nome, sem resolver").toHaveBeenCalled();
  });

  it("6. name resolving INSIDE a listed range passes; partial resolution does not", async () => {
    database.lista = ["10.1.0.0/16"];
    dns.resposta = [{ address: "10.1.2.3", family: 4 }];
    await expect(
      destinationRejectionReason("https://coletor.interno.exemplo/v1", "instalacao"),
    ).resolves.toBeNull();



    forgetInternalDestinations();
    dns.resposta = [
      { address: "10.1.2.3", family: 4 },
      { address: "10.9.9.9", family: 4 },
    ];
    await expect(
      destinationRejectionReason("https://coletor.interno.exemplo/v1", "instalacao"),
    ).resolves.toBe("unsafe_url:private_ip");
  });
});

describe("controls: the list is not a wildcard and preserves existing behavior", () => {
  it("public addresses still pass for both callers, with or without a list", async () => {
    database.lista = [];
    await expect(
      destinationRejectionReason("https://api.groq.com/openai/v1", "organizacao"),
    ).resolves.toBeNull();
    forgetInternalDestinations();
    database.lista = ["10.1.0.0/16"];
    await expect(
      destinationRejectionReason("https://api.groq.com/openai/v1", "instalacao"),
    ).resolves.toBeNull();
  });

  it("malformed entries do not authorize access, and a NAME is never a valid entry", () => {
    expect(isDestinationEntryValid("10.1.2.7")).toBe(true);
    expect(isDestinationEntryValid("10.1.0.0/16")).toBe(true);
    expect(isDestinationEntryValid("coletor.interno.exemplo")).toBe(false);
    expect(isDestinationEntryValid("*")).toBe(false);
    expect(isDestinationEntryValid("10.1.2.7:11434")).toBe(false);
    expect(isDestinationEntryValid("https://10.1.2.7")).toBe(false);
    expect(isDestinationEntryValid("10.1.0.0/33")).toBe(false);
    expect(isDestinationEntryValid("[::1]")).toBe(false);
  });

  it("dirty database lists do not open the network: non-ranges are ignored", async () => {


    database.lista = ["coletor.interno.exemplo", "*", "10.1.0.0/33"];
    dns.resposta = [{ address: "10.1.2.3", family: 4 }];

    await expect(
      destinationRejectionReason("https://coletor.interno.exemplo/v1", "instalacao"),
    ).resolves.toBe("unsafe_url:private_ip");
    await expect(destinationRejectionReason("http://10.1.2.3:8080/v1", "instalacao")).resolves.toBe(
      "unsafe_url:private_host",
    );
  });

  it("unreadable addresses are rejected, not authorized", async () => {
    database.lista = ["10.1.0.0/16"];

    await expect(destinationRejectionReason("isso não é um endereço", "instalacao")).resolves.toBe(
      "unsafe_url:invalid",
    );
  });
});

function forgetMemoKeepingKnown(): void {
  (globalThis as { __memoDosDestinosInternos?: unknown }).__memoDosDestinosInternos = undefined;
}
