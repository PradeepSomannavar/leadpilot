// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  novaSala,
  resolveServidorDeVideo,
  servidorDeVideo,
  urlDaSala,
} from "@/lib/video/jitsi";

describe("video calling server (Jitsi)", () => {
  it("empty, just space or missing = installation does not offer video calling", () => {
    expect(resolveServidorDeVideo(undefined)).toBeNull();
    expect(resolveServidorDeVideo(null)).toBeNull();
    expect(resolveServidorDeVideo("")).toBeNull();
    expect(resolveServidorDeVideo("   ")).toBeNull();
    expect(resolveServidorDeVideo("   /  ")).toBeNull();
  });

  it("trim space and end bar(s) — just one room, not two", () => {
    expect(resolveServidorDeVideo("  https://meet.jit.si ")).toBe(
      "https://meet.jit.si",
    );
    expect(resolveServidorDeVideo("https://meet.jit.si///")).toBe(
      "https://meet.jit.si",
    );
    expect(resolveServidorDeVideo("https://video.empresa.com.br/")).toBe(
      "https://video.empresa.com.br",
    );
  });

  it("keeps internal path (installation with Jitsi behind subdirectory)", () => {
    expect(resolveServidorDeVideo("https://empresa.com/jitsi")).toBe(
      "https://empresa.com/jitsi",
    );
  });

  it("outside of http(s) it becomes null — the URL becomes a href, it cannot become code", () => {
    expect(resolveServidorDeVideo("javascript:alert(1)")).toBeNull();
    expect(resolveServidorDeVideo("data:text/html,<script>x</script>")).toBeNull();
    expect(resolveServidorDeVideo("file:///etc/passwd")).toBeNull();
    expect(resolveServidorDeVideo("meet.jit.si")).toBeNull();

    expect(urlDaSala(resolveServidorDeVideo("javascript:alert(1)"), "sala-1")).toBeNull();
  });

  it("on server reads process.env, no window", () => {

    const before = process.env.JITSI_SERVER_URL;
    process.env.JITSI_SERVER_URL = "https://meet.jit.si/";
    expect(servidorDeVideo()).toBe("https://meet.jit.si");
    process.env.JITSI_SERVER_URL = "";
    expect(servidorDeVideo()).toBeNull();
    if (before === undefined) delete process.env.JITSI_SERVER_URL;
    else process.env.JITSI_SERVER_URL = before;
  });
});

describe("the room is random and by call", () => {
  it("prefix with 'sala-' and not with the product name", () => {
    const room = novaSala();
    expect(room.startsWith("sala-")).toBe(true);


    expect(room.toLowerCase()).not.toContain("deskcomm");
    expect(room.toLowerCase()).not.toContain("upsay");
    expect(room.toLowerCase()).not.toContain("webtecnica");
  });

  it("two calls never land in the same room", () => {

    expect(novaSala()).not.toBe(novaSala());
    const salas = new Set(Array.from({ length: 50 }, () => novaSala()));
    expect(salas.size).toBe(50);
  });

  it("room is a slug that the URL accepts (no space, with hyphen)", () => {
    const room = novaSala();
    expect(room).toMatch(/^sala-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(room).not.toMatch(/\s/);
  });

  it("Full URL only when there is a server; no server, no orphan room", () => {
    expect(urlDaSala("https://meet.jit.si", "sala-x")).toBe(
      "https://meet.jit.si/sala-x",
    );
    expect(urlDaSala(null, "sala-x")).toBeNull();
    expect(urlDaSala(resolveServidorDeVideo(""), "sala-x")).toBeNull();
  });
});

describe("the room is also created outside a secure context (self-host at http://IP)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("without crypto.randomUUID (the browser at http://IP) the room is still born, random", () => {


    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const salas = Array.from({ length: 50 }, () => novaSala());
    for (const room of salas) {
      expect(room).toMatch(
        /^sala-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    }
    expect(new Set(salas).size).toBe(50);
  });
});
