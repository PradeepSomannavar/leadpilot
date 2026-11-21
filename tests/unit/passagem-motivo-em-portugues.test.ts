import { readFileSync, readdirSync } from "node:fs";
import { join, relative, win32 } from "node:path";

import { describe, expect, it } from "vitest";

import {
  FRASE_DO_MOTIVO,
  FRASE_DO_MOTIVO_DO_AVISO,
  MOTIVOS_DA_PASSAGEM,
  MOTIVOS_DO_AVISO,
} from "@/lib/escalacao/passagem";

const RAIZ = join(__dirname, "..", "..");

function separadorPosix(relativo: string): string {
  return relativo.replaceAll("\\", "/");
}

const USO_COMO_CHAVE: Array<{ arquivo: string; codigo: string; razao: string }> = [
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

/** Os arquivos de tela, onde um código cru vira texto no rosto de quem opera. */
function arquivosDeTela(): string[] {
  const achados: string[] = [];
  const visitar = (dir: string): void => {
    for (const entrada of readdirSync(dir, { withFileTypes: true })) {
      const caminho = join(dir, entrada.name);
      if (entrada.isDirectory()) {
        if (entrada.name === "node_modules" || entrada.name === "api") continue;
        visitar(caminho);
        continue;
      }
      if (/\.tsx?$/.test(entrada.name) && !/\.test\.tsx?$/.test(entrada.name)) achados.push(caminho);
    }
  };
  for (const pasta of ["app", "components", "hooks"]) visitar(join(RAIZ, pasta));
  return achados;
}

describe("o motivo da passagem tem frase em português", () => {
  it("CONTROLE DE VACUIDADE: os dois vocabulários não estão vazios", () => {
    // Uma tupla esvaziada faria todos os `for` abaixo passarem sem medir nada —
    // o verde vácuo que este repo já pagou várias vezes.
    expect(MOTIVOS_DA_PASSAGEM.length).toBeGreaterThanOrEqual(9);
    expect(MOTIVOS_DO_AVISO.length).toBeGreaterThanOrEqual(6);
  });

  it("todo motivo tem frase, e nenhuma frase é vazia nem o próprio código", () => {
    for (const motivo of MOTIVOS_DA_PASSAGEM) {
      const frase = FRASE_DO_MOTIVO[motivo];
      expect(frase, `motivo sem frase: ${motivo}`).toBeTruthy();
      expect(frase.trim().length, `frase vazia para ${motivo}`).toBeGreaterThan(10);
      // "requested_human" como frase satisfaria o tipo e não traduziria nada.
      expect(frase).not.toContain(motivo);
      expect(frase).not.toMatch(/_/u);
    }
  });

  it("todo motivo de AVISO tem frase — é o que a tela diz quando o cliente não foi avisado", () => {
    for (const motivo of MOTIVOS_DO_AVISO) {
      const frase = FRASE_DO_MOTIVO_DO_AVISO[motivo];
      expect(frase, `motivo de aviso sem frase: ${motivo}`).toBeTruthy();
      expect(frase).not.toContain(motivo);
      expect(frase).not.toMatch(/_/u);
    }
  });


  it("CONTROLE DE PLATAFORMA: o par arquivo→código é o mesmo no Windows e no Linux", () => {
    const raizWindows = "C:\\deskcomm";
    const raizLinux = "/srv/deskcomm";
    const esperado = "components/connections/ChannelAiAccess.tsx";

    const parWindows = separadorPosix(
      win32.relative(raizWindows, win32.join(raizWindows, "components", "connections", "ChannelAiAccess.tsx")),
    );
    const parLinux = separadorPosix(
      relative(raizLinux, join(raizLinux, "components", "connections", "ChannelAiAccess.tsx")),
    );

    const liberados = new Set(USO_COMO_CHAVE.map((u) => `${u.arquivo} → ${u.codigo}`));
    expect(parWindows, "o par do Windows precisa casar com o literal da allowlist").toBe(esperado);
    expect(parLinux, "o par do Linux não pode ter mudado de forma").toBe(esperado);
    expect(
      liberados.has(`${parWindows} → pre_go_live`),
      "o uso legítimo tem de ser liberado com o par do Windows",
    ).toBe(true);
    expect(
      liberados.has(`${parLinux} → pre_go_live`),
      "o uso legítimo tem de ser liberado com o par do Linux",
    ).toBe(true);
    // NEGATIVO: sem normalizar, o par do Windows não entraria na allowlist e o
    // caso acima acusaria vazamento falso.
    expect(
      win32.relative(raizWindows, win32.join(raizWindows, "components", "connections", "ChannelAiAccess.tsx")),
      "controle negativo: se isto casasse, a normalização seria inútil e o defeito voltaria",
    ).not.toBe(esperado);
  });

  it("nenhum código cru do vocabulário aparece em `app/`, `components/` ou `hooks/`", () => {
    const arquivos = arquivosDeTela();
    // Sem esta guarda, um erro de caminho devolveria lista vazia e o caso
    // passaria afirmando que nada vaza sobre zero arquivo lido.
    expect(arquivos.length, "a varredura não leu arquivo nenhum de tela").toBeGreaterThan(100);

    const codigos = [...MOTIVOS_DA_PASSAGEM, ...MOTIVOS_DO_AVISO];
    const liberados = new Set(USO_COMO_CHAVE.map((u) => `${u.arquivo} → ${u.codigo}`));
    const vazamentos: string[] = [];
    for (const arquivo of arquivos) {
      const fonte = readFileSync(arquivo, "utf8");
      for (const codigo of codigos) {
        if (!new RegExp(`\\b${codigo}\\b`, "u").test(fonte)) continue;
        const par = `${separadorPosix(relative(RAIZ, arquivo))} → ${codigo}`;
        if (!liberados.has(par)) vazamentos.push(par);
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

  it("a allowlist não sobrevive ao arquivo que a motivou", () => {
    const mortas = USO_COMO_CHAVE.filter((u) => {
      let fonte: string;
      try {
        fonte = readFileSync(join(RAIZ, u.arquivo), "utf8");
      } catch {
        return true;
      }
      return !new RegExp(`\\b${u.codigo}\\b`, "u").test(fonte);
    }).map((u) => `${u.arquivo} → ${u.codigo}`);
    expect(mortas, "entrada de USO_COMO_CHAVE que não corresponde mais a nada — apague").toEqual([]);
  });
});
