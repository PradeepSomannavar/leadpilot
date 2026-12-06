// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  newRoom,
  resolveVideoServer,
  videoServer,
  roomUrl,
} from "@/lib/video/jitsi";

describe("video calling server (Jitsi)", () => {
  it("empty, just space or missing = installation does not offer video calling", () => {
    expect(resolveVideoServer(undefined)).toBeNull();
    expect(resolveVideoServer(null)).toBeNull();
    expect(resolveVideoServer("")).toBeNull();
    expect(resolveVideoServer("   ")).toBeNull();
    expect(resolveVideoServer("   /  ")).toBeNull();
  });

  it("trim space and end bar(s) — just one room, not two", () => {
    expect(resolveVideoServer("  https://meet.jit.si ")).toBe(
      "https://meet.jit.si",
    );
    expect(resolveVideoServer("https://meet.jit.si///")).toBe(
      "https://meet.jit.si",
    );
    expect(resolveVideoServer("https://video.empresa.com.br/")).toBe(
      "https://video.empresa.com.br",
    );
  });

  it("keeps internal path (installation with Jitsi behind subdirectory)", () => {
    expect(resolveVideoServer("https://empresa.com/jitsi")).toBe(
      "https://empresa.com/jitsi",
    );
  });

  it("outside of http(s) it becomes null — the URL becomes a href, it cannot become code", () => {
    expect(resolveVideoServer("javascript:alert(1)")).toBeNull();
    expect(resolveVideoServer("data:text/html,<script>x</script>")).toBeNull();
    expect(resolveVideoServer("file:///etc/passwd")).toBeNull();
    expect(resolveVideoServer("meet.jit.si")).toBeNull();

    expect(roomUrl(resolveVideoServer("javascript:alert(1)"), "sala-1")).toBeNull();
  });

  it("on server reads process.env, no window", () => {

    const before = process.env.JITSI_SERVER_URL;
    process.env.JITSI_SERVER_URL = "https://meet.jit.si/";
    expect(videoServer()).toBe("https://meet.jit.si");
    process.env.JITSI_SERVER_URL = "";
    expect(videoServer()).toBeNull();
    if (before === undefined) delete process.env.JITSI_SERVER_URL;
    else process.env.JITSI_SERVER_URL = before;
  });
});

describe("the room is random and by call", () => {
  it("prefix with 'sala-' and not with the product name", () => {
    const room = newRoom();
    expect(room.startsWith("sala-")).toBe(true);


    expect(room.toLowerCase()).not.toContain("deskcomm");
    expect(room.toLowerCase()).not.toContain("upsay");
    expect(room.toLowerCase()).not.toContain("webtecnica");
  });

  it("two calls never land in the same room", () => {

    expect(newRoom()).not.toBe(newRoom());
    const salas = new Set(Array.from({ length: 50 }, () => newRoom()));
    expect(salas.size).toBe(50);
  });

  it("room is a slug that the URL accepts (no space, with hyphen)", () => {
    const room = newRoom();
    expect(room).toMatch(/^sala-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(room).not.toMatch(/\s/);
  });

  it("Full URL only when there is a server; no server, no orphan room", () => {
    expect(roomUrl("https://meet.jit.si", "sala-x")).toBe(
      "https://meet.jit.si/sala-x",
    );
    expect(roomUrl(null, "sala-x")).toBeNull();
    expect(roomUrl(resolveVideoServer(""), "sala-x")).toBeNull();
  });
});

describe("the room is also created outside a secure context (self-host at http://IP)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("without crypto.randomUUID (the browser at http://IP) the room is still born, random", () => {


    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const salas = Array.from({ length: 50 }, () => newRoom());
    for (const room of salas) {
      expect(room).toMatch(
        /^sala-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    }
    expect(new Set(salas).size).toBe(50);
  });
});
