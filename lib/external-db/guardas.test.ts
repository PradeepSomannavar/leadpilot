import { describe, expect, it } from "vitest";

import { isDatabaseIpForbidden, validateDatabaseHost } from "./guardas";

describe("ipDeBancoProibido", () => {
  it.each([
    "169.254.169.254", // metadata de nuvem
    "127.0.0.1",
    "127.10.20.30",
    "0.0.0.0",
    "100.64.0.1", // CGNAT
    "192.0.2.10", // TEST-NET
    "198.18.0.5", // benchmark
    "203.0.113.9", // TEST-NET
    "224.0.0.1", // multicast
    "240.0.0.1", // reservada
    "::1",
    "::",
    "fe80::1",
    "fc00::1",
    "ff02::1",
    "2001:db8::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::127.0.0.1",
    "0:0:0:0:0:0:0:1", // loopback expandido
    "0000:0000:0000:0000:0000:0000:0000:0001", // loopback expandido
    "0:0:0:0:0:0:0:0", // :: expandido
    "64:ff9b::192.168.1.1", // NAT64 apontando para LAN
  ])("blocks %s", (ip) => {
    expect(isDatabaseIpForbidden(ip)).toBe(true);
  });

  it.each([
    "8.8.8.8",
    "1.1.1.1",
    "10.1.2.3",
    "172.16.5.5",
    "192.168.0.10",
    "2606:4700:4700::1111",
    "::ffff:8.8.8.8", // IPv4-mapeado público não é bloqueado por tabela
  ])("allows %s", (ip) => {
    expect(isDatabaseIpForbidden(ip)).toBe(false);
  });

  it("rejects unrecognized inputs", () => {
    expect(isDatabaseIpForbidden("nao-e-ip")).toBe(true);
    expect(isDatabaseIpForbidden("999.1.1.1")).toBe(true);
  });
});

describe("validarHostDeBanco", () => {
  it("rejects empty hosts and hosts containing slashes or spaces", async () => {
    await expect(validateDatabaseHost("")).resolves.toEqual({ ok: false, motivo: "host_invalido" });
    await expect(validateDatabaseHost("db.local/path")).resolves.toEqual({
      ok: false,
      motivo: "host_invalido",
    });
    await expect(validateDatabaseHost("db local")).resolves.toEqual({
      ok: false,
      motivo: "host_invalido",
    });
  });

  it("rejects forbidden IP literals", async () => {
    await expect(validateDatabaseHost("169.254.169.254")).resolves.toEqual({
      ok: false,
      motivo: "ip_especial",
    });
  });

  it("accepts public and LAN IP literals", async () => {
    await expect(validateDatabaseHost("8.8.8.8")).resolves.toEqual({ ok: true, enderecos: ["8.8.8.8"] });
    await expect(validateDatabaseHost("10.0.0.7")).resolves.toEqual({ ok: true, enderecos: ["10.0.0.7"] });
  });

  it("accepts bracketed IPv6 literals", async () => {
    await expect(validateDatabaseHost("[2606:4700::1111]")).resolves.toEqual({
      ok: true,
      enderecos: ["2606:4700::1111"],
    });
  });

  it("resolves hostnames and rejects forbidden localhost addresses", async () => {
    const r = await validateDatabaseHost("localhost");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toBe("ip_especial");
  });

  it("DNS failures fail closed", async () => {
    // `.invalid` é reservado por RFC 2606 e nunca resolve — sem rede no teste.
    await expect(validateDatabaseHost("db.invalid")).resolves.toEqual({
      ok: false,
      motivo: "dns_falhou",
    });
  });
});
