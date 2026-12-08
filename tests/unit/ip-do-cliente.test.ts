import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import { clientIpFromHeaders, clientIpForInet } from "@/lib/http/ip-do-cliente";

const FIRST_JUMP = "6.6.6.6";
const REAL = "203.0.113.7";


const behindDoTunel = (cf: string | null) =>
  new Headers({
    "x-forwarded-for": `${FIRST_JUMP}, ${REAL}`,
    ...(cf === null ? {} : { "cf-connecting-ip": cf }),
  });

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("ipDoCliente — topology declared by the edge", () => {
  it("with IP_DO_CLIENTE_HEADER, returns the address that the edge wrote, not the 1st hop of x-forwarded-for", () => {
    vi.stubEnv("IP_DO_CLIENTE_HEADER", "cf-connecting-ip");
    expect(clientIpFromHeaders(behindDoTunel(REAL))).toBe(REAL);
    expect(clientIpForInet(behindDoTunel(REAL))).toBe(REAL);
  });

  it("with the variable, missing header or that is not IP falls within the usual rule", () => {
    vi.stubEnv("IP_DO_CLIENTE_HEADER", "cf-connecting-ip");
    expect(clientIpFromHeaders(behindDoTunel(null))).toBe(FIRST_JUMP);
    expect(clientIpFromHeaders(behindDoTunel("nao-e-ip"))).toBe(FIRST_JUMP);
    expect(clientIpFromHeaders(behindDoTunel(`${REAL}, 1.1.1.1`))).toBe(FIRST_JUMP);
  });

  it("without the variable, cf-connecting-ip is ignored — in Caddy mode, the client writes it", () => {
    vi.stubEnv("IP_DO_CLIENTE_HEADER", "");
    expect(clientIpFromHeaders(behindDoTunel(REAL))).toBe(FIRST_JUMP);
    expect(clientIpFromHeaders(new Headers({ "cf-connecting-ip": REAL }))).toBeNull();
  });

  it("without the variable, today's ruler: 1st hop of XFF, then x-real-ip, then null", () => {
    vi.stubEnv("IP_DO_CLIENTE_HEADER", "");
    expect(clientIpFromHeaders(new Headers({ "x-forwarded-for": ` ${REAL} , 10.0.0.1` }))).toBe(REAL);
    expect(clientIpFromHeaders(new Headers({ "x-real-ip": REAL }))).toBe(REAL);
    expect(clientIpFromHeaders(new Headers())).toBeNull();
  });
});

describe("fence — a ruler just for the IP of those who access", () => {
  it("no one reads x-forwarded-for on its own outside of lib/http/client-ip.ts", () => {


    const files = execFileSync("git", ["ls-files", "app", "lib", "workers", "components", "hooks"], {
      encoding: "utf8",
    })
      .split("\n")
      .filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f))
      .filter((f) => f !== "lib/http/ip-do-cliente.ts");
    const reading = /\.get\(\s*["'`]x-forwarded-for["'`]\s*\)/i;
    const infratores = files.filter((f) => reading.test(readFileSync(f, "utf8")));
    expect(files.length, "a varredura não achou arquivo nenhum").toBeGreaterThan(100);
    expect(infratores, "use ipDoCliente(headers) de @/lib/http/ip-do-cliente").toEqual([]);
  });
});
