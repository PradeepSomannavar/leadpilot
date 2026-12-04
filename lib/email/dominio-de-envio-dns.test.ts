import { describe, expect, it, vi } from "vitest";
import {
  conferirDominioDeEnvio,
  respostasDnsDoDominio,
  type ResolvedorDns,
} from "./dominio-de-envio-dns";
import { diagnosticarDominioDeEnvio } from "./dominio-de-envio";
import { DOMINIO, DKIM, SPF, MX, dominioOficial } from "@/tests/fixtures/email-dominio-oficial";
const NOW = () => new Date("2026-10-26T12:00:00.000Z");

function resolverFake(mapLocal: {
  txt?: Record<string, string[][]>;
  mx?: Record<string, { exchange: string; priority: number }[]>;
  cname?: Record<string, string[]>;
  erro?: string;
}): ResolvedorDns & {
  txt: ReturnType<typeof vi.fn>;
  mx: ReturnType<typeof vi.fn>;
  cname: ReturnType<typeof vi.fn>;
} {
  const missing = () =>
    Object.assign(new Error("falha DNS sintética"), { code: mapLocal.erro ?? "ENODATA" });
  return {
    txt: vi.fn(async (n: string) => {
      if (!mapLocal.txt?.[n]) throw missing();
      return mapLocal.txt[n]!;
    }),
    mx: vi.fn(async (n: string) => {
      if (!mapLocal.mx?.[n]) throw missing();
      return mapLocal.mx[n]!;
    }),
    cname: vi.fn(async (n: string) => {
      if (!mapLocal.cname?.[n]) throw missing();
      return mapLocal.cname[n]!;
    }),
  };
}
const MAP = {
  txt: {
    [`send.${DOMINIO}`]: [[SPF]],
    [`resend._domainkey.${DOMINIO}`]: [[DKIM.slice(0, 20), DKIM.slice(20)]],
    [`_dmarc.${DOMINIO}`]: [["v=DMARC1; p=reject; rua=mailto:dmarc@lojadaana.com"]],
  },
  mx: { [`send.${DOMINIO}`]: [{ priority: 10, exchange: MX + "." }] },
};

describe("Domain DNS responses", () => {
  it("Queries only official names and DMARC, joining TXT chunks of the same record", async () => {
    const dns = resolverFake(MAP);
    const r = await respostasDnsDoDominio(dominioOficial(), dns);
    expect(dns.txt.mock.calls.map((c) => c[0])).toEqual([
      `send.${DOMINIO}`,
      `resend._domainkey.${DOMINIO}`,
      `_dmarc.${DOMINIO}`,
    ]);
    expect(dns.mx.mock.calls.map((c) => c[0])).toEqual([`send.${DOMINIO}`]);
    expect(dns.cname).not.toHaveBeenCalled();
    expect(r?.consultas[1]?.valores).toEqual([DKIM]);
  });
  it("Preserves MX priority and removes only the hostname's trailing dot", async () => {
    const dns = resolverFake({
      ...MAP,
      mx: {
        [`send.${DOMINIO}`]: [
          { priority: 20, exchange: MX + "." },
          { priority: 10, exchange: "retorno.example." },
        ],
      },
    });
    const r = await respostasDnsDoDominio(dominioOficial(), dns);
    expect(r?.consultas[2]?.valores).toEqual([`20 ${MX}`, "10 retorno.example"]);
  });
  it("Null MX retains its dot through collection and does not match the account record", async () => {
    const dns = resolverFake({
      ...MAP,
      mx: { [`send.${DOMINIO}`]: [{ priority: 0, exchange: "." }] },
    });
    const r = await respostasDnsDoDominio(dominioOficial(), dns);
    expect(r?.consultas[2]?.valores).toEqual(["0 ."]);
    const d = diagnosticarDominioDeEnvio(dominioOficial(), r!, NOW().toISOString())!;
    expect(d.registros.find((r) => r.tipo === "mx")?.estado).toBe("conflitante");
    expect(d).not.toHaveProperty("prontoParaEnviar");
  });
  it("SPF -all and another provider's MX do not confirm expected records", async () => {
    const dns = resolverFake({
      txt: { ...MAP.txt, [`send.${DOMINIO}`]: [["v=spf1 -all"]] },
      mx: { [`send.${DOMINIO}`]: [{ priority: 10, exchange: "outro.example" }] },
    });
    const r = await conferirDominioDeEnvio(dominioOficial(), { resolvedor: dns, agora: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(
      r.diagnostico.registros.filter((r) => ["spf", "mx"].includes(r.tipo)).map((r) => r.estado),
    ).toEqual(["conflitante", "conflitante"]);
  });
  it.each(["ENODATA", "ENOTFOUND", "ETIMEOUT", "ESERVFAIL", "EACCES"])(
    "%s distinguishes absence from inconclusive lookup",
    async (error) => {
      const r = await conferirDominioDeEnvio(dominioOficial(), {
        resolvedor: resolverFake({ erro: error }),
        agora: NOW,
      });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const expected = error === "ENODATA" || error === "ENOTFOUND" ? "ausente" : "indisponivel";
      expect(r.diagnostico.registros.every((r) => r.estado === expected)).toBe(true);
      expect(r.diagnostico.bloqueios).toHaveLength(4);
    },
  );
  it("Custom Return-Path and two SPF CNAMEs use their actual names", async () => {
    const account = dominioOficial({
      records: [
        {
          record: "SPF",
          type: "CNAME",
          name: "outbound",
          value: "spf1.provedor.example",
          status: "verified",
          ttl: "Auto",
        },
        {
          record: "SPF",
          type: "CNAME",
          name: "routbound",
          value: "spf2.provedor.example",
          status: "verified",
          ttl: "Auto",
        },
        {
          record: "DKIM",
          type: "CNAME",
          name: "seletor._domainkey",
          value: "dkim.provedor.example",
          status: "verified",
          ttl: "Auto",
        },
      ],
    });
    const dns = resolverFake({
      txt: { [`_dmarc.${DOMINIO}`]: MAP.txt[`_dmarc.${DOMINIO}`] },
      cname: {
        [`outbound.${DOMINIO}`]: ["spf1.provedor.example."],
        [`routbound.${DOMINIO}`]: ["spf2.provedor.example."],
        [`seletor._domainkey.${DOMINIO}`]: ["dkim.provedor.example."],
      },
    });
    const r = await conferirDominioDeEnvio(account, { resolvedor: dns, agora: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(dns.cname.mock.calls.map((c) => c[0])).toEqual([
      `outbound.${DOMINIO}`,
      `routbound.${DOMINIO}`,
      `seletor._domainkey.${DOMINIO}`,
    ]);
    expect(dns.mx).not.toHaveBeenCalled();
    expect(dns.txt).toHaveBeenCalledTimes(1);
    expect(r.diagnostico.registros.every((r) => r.estado === "ok")).toBe(true);
    expect(r.diagnostico.conferidoEm).toBe(NOW().toISOString());
  });
  it("A receiving record does not impose root MX on sending verification", async () => {
    const accountLocal = dominioOficial();
    accountLocal.records.push({
      record: "Receiving",
      type: "MX",
      name: "@",
      value: "inbound.example",
      priority: 10,
      status: "verified",
      ttl: "Auto",
    });
    const dns = resolverFake(MAP);
    await respostasDnsDoDominio(accountLocal, dns);
    expect(dns.mx.mock.calls.map((c) => c[0])).toEqual([`send.${DOMINIO}`]);
  });
  it("An invalid record name does not become an arbitrary query", async () => {
    const accountLocal2 = dominioOficial({
      records: [
        {
          record: "SPF",
          type: "TXT",
          name: "https://interno.local",
          value: SPF,
          status: "verified",
          ttl: "Auto",
        },
      ],
    });
    const dns = resolverFake(MAP);
    const r = await conferirDominioDeEnvio(accountLocal2, { resolvedor: dns, agora: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.diagnostico.registros[0]?.estado).toBe("indisponivel");
    expect(dns.txt.mock.calls.map((c) => c[0])).toEqual([`_dmarc.${DOMINIO}`]);
  });
  it("An invalid domain triggers no query", async () => {
    const dns = resolverFake(MAP);
    expect(await respostasDnsDoDominio(dominioOficial({ name: "localhost" }), dns)).toBeNull();
    expect(dns.txt).not.toHaveBeenCalled();
    expect(dns.mx).not.toHaveBeenCalled();
    expect(dns.cname).not.toHaveBeenCalled();
  });
});
