import { beforeEach, describe, expect, it, vi } from "vitest";

import { assertSafeResolvedDestination, isSpecialIp } from "@/lib/automation/outbound-ip";



const dns = vi.hoisted(() => ({
  resposta: [] as Array<{ address: string; family: number }>,
  erro: null as Error | null,
}));
vi.mock("node:dns/promises", () => {
  const lookup = vi.fn(async () => {
    if (dns.erro) throw dns.erro;
    return dns.resposta;
  });
  return { lookup, default: { lookup } };
});

beforeEach(() => {
  dns.resposta = [];
  dns.erro = null;
});

describe("ipEhEspecial — tracks a webhook should never reach", () => {
  it.each([
    ["loopback", "127.0.0.1"],
    ["loopback fora do .1", "127.99.88.77"],
    ["privada 10/8", "10.1.2.3"],
    ["privada 192.168/16", "192.168.0.10"],
    ["privada 172.16/12 (rede do Docker)", "172.17.0.2"],
    ["limite superior da 172.16/12", "172.31.255.254"],
    ["metadata de nuvem", "169.254.169.254"],
    ["CGNAT 100.64/10", "100.64.1.1"],
    ["este host", "0.0.0.0"],
    ["broadcast", "255.255.255.255"],
    ["multicast", "224.0.0.1"],
    ["IPv6 loopback", "::1"],
    ["IPv6 não especificado", "::"],
    ["IPv6 ULA", "fc00::1"],
    ["IPv6 link-local", "fe80::1"],
    ["IPv4-mapped escondendo loopback", "::ffff:127.0.0.1"],
    ["NAT64 (alcança IPv4 privado)", "64:ff9b::a00:1"],
    ["lixo", "não-é-ip"],
  ])("recusa %s", (label, ip) => {
    expect(isSpecialIp(ip)).toBe(true);
  });

  it.each([
    ["IPv4 público", "8.8.8.8"],
    ["IPv4 público 2", "93.184.216.34"],
    ["logo ABAIXO da 172.16/12", "172.15.255.255"],
    ["logo ACIMA da 172.16/12", "172.32.0.1"],
    ["logo abaixo da 100.64/10", "100.63.255.255"],
    ["IPv6 público", "2606:4700:4700::1111"],
  ])("accepts %s", (label, ip) => {


    expect(isSpecialIp(ip)).toBe(false);
  });
});

describe("assertDestinoResolvidoSeguro — resolves before judging", () => {
  it("private literal is refused without querying DNS", async () => {
    await expect(assertSafeResolvedDestination("127.0.0.1")).rejects.toThrow("unsafe_url:private_ip");
  });

  it("public literal passes", async () => {
    await expect(assertSafeResolvedDestination("8.8.8.8")).resolves.toBeUndefined();
  });

  it("hostname that resolves to private IP is refused (rebinding)", async () => {
    dns.resposta = [{ address: "169.254.169.254", family: 4 }];
    await expect(assertSafeResolvedDestination("metadata.atacante.example")).rejects.toThrow(
      "unsafe_url:private_ip",
    );
  });

  it("a public AND a private address in the SAME response is refused", () => {

    dns.resposta = [
      { address: "93.184.216.34", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ];
    return expect(assertSafeResolvedDestination("dois-registros.example")).rejects.toThrow(
      "unsafe_url:private_ip",
    );
  });

  it("POSITIVE CONTROL: hostname that resolves only to public passes", async () => {
    dns.resposta = [{ address: "93.184.216.34", family: 4 }];
    await expect(assertSafeResolvedDestination("legitimo.example")).resolves.toBeUndefined();
  });

  it("Failing DNS refuses (failing closed costs a delivery; open costs the internal network)", async () => {
    dns.erro = new Error("ENOTFOUND");
    await expect(assertSafeResolvedDestination("nao-existe.example")).rejects.toThrow(
      "unsafe_url:dns_failed",
    );
  });

  it("EMPTY response from DNS also refuses", async () => {
    dns.resposta = [];
    await expect(assertSafeResolvedDestination("vazio.example")).rejects.toThrow(
      "unsafe_url:dns_empty",
    );
  });
});
