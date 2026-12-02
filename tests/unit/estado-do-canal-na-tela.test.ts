import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  ESTADOS_DO_CANAL,
  lerEstadoDoCanal,
  nomeDoCanal,
  rotuloDoEstadoDoCanal,
} from "@/lib/channels/estado";

function filesOfScreen(root: string): string[] {
  const output: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (name === "node_modules" || name === ".next") continue;
        walk(path);
      } else if (/\.tsx$/.test(name) && !/\.test\.tsx$/.test(name)) {
        output.push(path);
      }
    }
  };
  walk(root);
  return output;
}

const SCREENS = [...filesOfScreen("app"), ...filesOfScreen("components")];

describe("channel state vocabulary", () => {
  it("covers exactly the five amounts that the bank accepts", () => {


    expect([...ESTADOS_DO_CANAL].sort()).toEqual(
      ["FAILED", "SCAN_QR_CODE", "STARTING", "STOPPED", "WORKING"].sort(),
    );
  });

  it("no label is the enum itself", () => {


    for (const e of ESTADOS_DO_CANAL) {
      expect(rotuloDoEstadoDoCanal(e), e).not.toBe(e);
      expect(rotuloDoEstadoDoCanal(e), e).not.toMatch(/^[A-Z_]+$/);
    }
  });

  it("state outside the vocabulary does not leak the raw value", () => {


    const l = lerEstadoDoCanal("SOMETHING_NEW");
    expect(l.rotulo).not.toContain("SOMETHING_NEW");
    expect(l.utilizavel).toBe(false);
    expect(lerEstadoDoCanal(null).rotulo).not.toBe("null");
  });

  it("only WORKING is usable", () => {
    const useful = ESTADOS_DO_CANAL.filter((e) => lerEstadoDoCanal(e).utilizavel);
    expect(useful).toEqual(["WORKING"]);
  });
});

describe("the name of the channel", () => {
  it("is never the internal session identifier", () => {


    const withoutName = nomeDoCanal({ display_name: null, phone_number: null });
    expect(withoutName).toBe("Unnamed number");
    expect(withoutName).not.toMatch(/^org_/);
  });

  it("prefer the nickname, then the phone number", () => {
    expect(nomeDoCanal({ display_name: "Sales", phone_number: "5511999" })).toBe("Sales");
    expect(nomeDoCanal({ display_name: null, phone_number: "5511999" })).toBe("5511999");

    expect(nomeDoCanal({ display_name: "   ", phone_number: "5511999" })).toBe("5511999");
  });
});

describe("as telas", () => {
  it("none mounts label with the internal name of the session", () => {
    const infratores = SCREENS.filter((f) => {
      const src = readFileSync(f, "utf8");
      return /(display_name|apelido)[^\n]{0,40}\?\?[^\n]{0,20}waha_session_name/.test(src) ||
        /waha_session_name\s*\|\|\s*["'`]/.test(src) ||
        /(display_name[^\n]{0,30}\|\|[^\n]{0,30}waha_session_name)/.test(src);
    });
    expect(
      infratores,
      "o identificador do transporte não pode ser o nome que o usuário lê",
    ).toEqual([]);
  });

  it("no channel selector prints raw state", () => {


    const infratores = SCREENS.filter((f) => {
      const src = readFileSync(f, "utf8");
      return /·\s*\{\s*[a-z]\.status\s*\}/.test(src) || /\{\s*[a-z]\.status\s*\}\s*<\/SelectItem>/.test(src);
    });
    expect(infratores, "traduza com `rotuloDoEstadoDoCanal`").toEqual([]);
  });
});
