import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { copyToClipboard } from "./clipboard";

describe("copyToClipboard — inside AND outside secure contexts", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("Available navigator.clipboard delegates and returns true", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await expect(copyToClipboard("abc")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("abc");
  });

  it("WITHOUT navigator.clipboard in insecure contexts, execCommand fallback returns true", async () => {
    vi.stubGlobal("navigator", {});
    const exec = vi.fn().mockReturnValue(true);
    document.execCommand = exec;
    await expect(copyToClipboard("xyz")).resolves.toBe(true);
    expect(exec).toHaveBeenCalledWith("copy");
  });

  it("Clipboard permission denial AND failed execCommand return false without throwing", async () => {
    vi.stubGlobal("navigator", {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    });
    document.execCommand = vi.fn().mockReturnValue(false);
    await expect(copyToClipboard("x")).resolves.toBe(false);
  });

  it("No use-client file uses raw navigator.clipboard", () => {
    const root = join(__dirname, "..");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name === ".next" || name.startsWith(".")) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) {
          walk(p);
        } else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) {
          if (p.endsWith(join("lib", "clipboard.ts"))) continue;
          const src = readFileSync(p, "utf8");
          const isClient = src.slice(0, 200).includes('"use client"');
          if (isClient && /navigator\.clipboard/.test(src)) offenders.push(p);
        }
      }
    };
    for (const d of ["app", "components", "hooks", "lib"]) walk(join(root, d));
    expect(offenders).toEqual([]);
  });
});

describe("copyToClipboard — modal focus-trap fallback", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  function mountsDialog(): HTMLElement {
    document.body.innerHTML = `
      <div id="fora"><button id="fora-botao">copiar fora</button></div>
      <div role="dialog" aria-modal="true" id="dialogo">
        <button id="copiar">Copiar</button>
      </div>`;
    (document.querySelector("#copiar") as HTMLButtonElement).focus();
    return document.querySelector("#dialogo") as HTMLElement;
  }

  it("Open dialogs host the attached fallback textarea INSIDE the dialog during copy", async () => {
    const dialog = mountsDialog();
    vi.stubGlobal("navigator", {});
    let textareaInsideOfDialog = false;
    document.execCommand = vi.fn(() => {
      textareaInsideOfDialog = dialog.querySelector("textarea") !== null;
      return true;
    });
    await expect(copyToClipboard("https://hooks.exemplo.com/f/abc")).resolves.toBe(true);
    expect(document.execCommand).toHaveBeenCalledWith("copy");
    expect(textareaInsideOfDialog).toBe(true);
    expect(dialog.querySelector("textarea")).toBeNull();
  });

  it("Fallback textarea calls focus() BEFORE select()", async () => {
    mountsDialog();
    vi.stubGlobal("navigator", {});
    document.execCommand = vi.fn().mockReturnValue(true);
    const focusLocal = vi.spyOn(HTMLTextAreaElement.prototype, "focus");
    const select = vi.spyOn(HTMLTextAreaElement.prototype, "select");
    await copyToClipboard("abc");
    expect(focusLocal).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledTimes(1);
    expect(focusLocal.mock.invocationCallOrder[0]!).toBeLessThan(
      select.mock.invocationCallOrder[0]!,
    );
  });

  it("WITHOUT an open dialog, attaches to document.body for other call sites", async () => {
    document.body.innerHTML = `<button id="soltinho">copiar</button>`;
    (document.querySelector("#soltinho") as HTMLButtonElement).focus();
    vi.stubGlobal("navigator", {});
    let textareaInBody = false;
    document.execCommand = vi.fn(() => {
      textareaInBody = document.querySelector("body > textarea") !== null;
      return true;
    });
    await expect(copyToClipboard("abc")).resolves.toBe(true);
    expect(textareaInBody).toBe(true);
  });

  it("Focus returns to the button after copy INSIDE dialogs", async () => {
    mountsDialog();
    const button = document.querySelector("#copiar") as HTMLButtonElement;
    vi.stubGlobal("navigator", {});
    document.execCommand = vi.fn().mockReturnValue(true);
    await copyToClipboard("abc");
    expect(document.activeElement).toBe(button);
  });

  it("Focus returns to the button after copy WITHOUT dialogs", async () => {
    document.body.innerHTML = `<button id="soltinho">copiar</button>`;
    const buttonLocal = document.querySelector("#soltinho") as HTMLButtonElement;
    buttonLocal.focus();
    vi.stubGlobal("navigator", {});
    document.execCommand = vi.fn().mockReturnValue(true);
    await copyToClipboard("abc");
    expect(document.activeElement).toBe(buttonLocal);
  });
});
