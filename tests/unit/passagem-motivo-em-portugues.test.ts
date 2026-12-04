import { readFileSync, readdirSync } from "node:fs";
import { join, relative, win32 } from "node:path";

import { describe, expect, it } from "vitest";

import {
  FRASE_DO_MOTIVO,
  FRASE_DO_MOTIVO_DO_AVISO,
  MOTIVOS_DA_PASSAGEM,
  MOTIVOS_DO_AVISO,
} from "@/lib/escalacao/passagem";

const ROOT = join(__dirname, "..", "..");

function separatorPosix(relativo: string): string {
  return relativo.replaceAll("\\", "/");
}

const USE_HOW_KEY: Array<{ arquivo: string; codigo: string; razao: string }> = [
  {
    arquivo: "components/connections/ChannelAiAccess.tsx",
    codigo: "pre_go_live",
    razao:
      "`channel_ai_access.mode` — comparação, não exibição: a tela mostra t(\"IA em modo de teste\")",
  },
  {
    arquivo: "app/actions/settings/updateComportamento.ts",
    codigo: "orcamento_de_ia",
    razao:
      "chave do schema Zod do comportamento da instalação (`z.enum([\"on\",\"avisar\",\"off\"])`) — outro conceito, não o motivo da passagem",
  },
  {
    arquivo: "app/admin/(protected)/sistema/_form.tsx",
    codigo: "orcamento_de_ia",
    razao:
      "chave do campo no formulário de comportamento da instalação (`trocar(\"orcamento_de_ia\", …)`) — outro conceito, não o motivo da passagem",
  },
];


function filesOfScreen(): string[] {
  const achados: string[] = [];
  const visitar = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "api") continue;
        visitar(path);
        continue;
      }
      if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) achados.push(path);
    }
  };
  for (const folder of ["app", "components", "hooks"]) visitar(join(ROOT, folder));
  return achados;
}

describe("the reason for the passage has a sentence in Portuguese", () => {
  it("EMPTY CONTROL: both vocabularies are not empty", () => {


    expect(MOTIVOS_DA_PASSAGEM.length).toBeGreaterThanOrEqual(9);
    expect(MOTIVOS_DO_AVISO.length).toBeGreaterThanOrEqual(6);
  });

  it("every reason has a phrase, and no phrase is empty, not even the code itself", () => {
    for (const reason of MOTIVOS_DA_PASSAGEM) {
      const phrase = FRASE_DO_MOTIVO[reason];
      expect(phrase, `motivo sem frase: ${reason}`).toBeTruthy();
      expect(phrase.trim().length, `frase vazia para ${reason}`).toBeGreaterThan(10);

      expect(phrase).not.toContain(reason);
      expect(phrase).not.toMatch(/_/u);
    }
  });

  it("Every reason for WARNING has a phrase — that's what the screen says when the customer has not been warned", () => {
    for (const reason of MOTIVOS_DO_AVISO) {
      const phrase = FRASE_DO_MOTIVO_DO_AVISO[reason];
      expect(phrase, `motivo de aviso sem frase: ${reason}`).toBeTruthy();
      expect(phrase).not.toContain(reason);
      expect(phrase).not.toMatch(/_/u);
    }
  });


  it("PLATFORM CONTROL: the file→code pair is the same on Windows and Linux", () => {
    const rootWindows = "C:\\deskcomm";
    const rootLinux = "/srv/deskcomm";
    const expected = "components/connections/ChannelAiAccess.tsx";

    const pairWindows = separatorPosix(
      win32.relative(rootWindows, win32.join(rootWindows, "components", "connections", "ChannelAiAccess.tsx")),
    );
    const pairLinux = separatorPosix(
      relative(rootLinux, join(rootLinux, "components", "connections", "ChannelAiAccess.tsx")),
    );

    const released = new Set(USE_HOW_KEY.map((u) => `${u.arquivo} → ${u.codigo}`));
    expect(pairWindows, "o par do Windows precisa casar com o literal da allowlist").toBe(expected);
    expect(pairLinux, "o par do Linux não pode ter mudado de forma").toBe(expected);
    expect(
      released.has(`${pairWindows} → pre_go_live`),
      "o uso legítimo tem de ser liberado com o par do Windows",
    ).toBe(true);
    expect(
      released.has(`${pairLinux} → pre_go_live`),
      "o uso legítimo tem de ser liberado com o par do Linux",
    ).toBe(true);


    expect(
      win32.relative(rootWindows, win32.join(rootWindows, "components", "connections", "ChannelAiAccess.tsx")),
      "controle negativo: se isto casasse, a normalização seria inútil e o defeito voltaria",
    ).not.toBe(expected);
  });

  it("no raw vocabulary codes appear in `app/`, `components/` or `hooks/`", () => {
    const files = filesOfScreen();


    expect(files.length, "a varredura não leu arquivo nenhum de tela").toBeGreaterThan(100);

    const codes = [...MOTIVOS_DA_PASSAGEM, ...MOTIVOS_DO_AVISO];
    const released = new Set(USE_HOW_KEY.map((u) => `${u.arquivo} → ${u.codigo}`));
    const vazamentos: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      for (const code of codes) {
        if (!new RegExp(`\\b${code}\\b`, "u").test(source)) continue;
        const pair = `${separatorPosix(relative(ROOT, file))} → ${code}`;
        if (!released.has(pair)) vazamentos.push(pair);
      }
    }
    expect(
      vazamentos,
      "Código de vocabulário do banco dentro de uma tela. Ele existe para a " +
        "constraint recusar lixo, não para alguém ler: use `t(FRASE_DO_MOTIVO[codigo])`. " +
        "Se a tela precisa do código como CHAVE (data-testid, filtro), escreva o porquê " +
        "ao lado e traga o caso para cá.",
    ).toEqual([]);
  });

  it("the allowlist does not survive the file that caused it", () => {
    const mortas = USE_HOW_KEY.filter((u) => {
      let source: string;
      try {
        source = readFileSync(join(ROOT, u.arquivo), "utf8");
      } catch {
        return true;
      }
      return !new RegExp(`\\b${u.codigo}\\b`, "u").test(source);
    }).map((u) => `${u.arquivo} → ${u.codigo}`);
    expect(mortas, "entrada de USO_COMO_CHAVE que não corresponde mais a nada — apague").toEqual([]);
  });
});
