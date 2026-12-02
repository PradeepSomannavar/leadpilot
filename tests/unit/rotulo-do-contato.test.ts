import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import { ehIdentificadorTecnico, nomeDoContato, rotuloDoContato, SEM_NOME } from "@/lib/contacts/rotulo-do-contato";

describe("ehIdentificadorTecnico", () => {
  it("recognizes WhatsApp addressing suffixes", () => {
    expect(ehIdentificadorTecnico("Contato 543134@lid")).toBe(true);
    expect(ehIdentificadorTecnico("5531988887777@c.us")).toBe(true);
    expect(ehIdentificadorTecnico("120363@g.us")).toBe(true);
    expect(ehIdentificadorTecnico("5511900000001@s.whatsapp.net")).toBe(true);
  });

  it("recognizes the label that the old code invented", () => {

    expect(ehIdentificadorTecnico("Contato 900928")).toBe(true);
    expect(ehIdentificadorTecnico("Contato 543134@lid")).toBe(true);
  });

  it("DO NOT confuse people's names with identifiers", () => {


    expect(ehIdentificadorTecnico("Contato Comercial da Loja")).toBe(false);
    expect(ehIdentificadorTecnico("Kaio Gomes")).toBe(false);
    expect(ehIdentificadorTecnico("Ana")).toBe(false);
    expect(ehIdentificadorTecnico("Loja 24h")).toBe(false);
    expect(ehIdentificadorTecnico("Contato 2 da obra"), "dígito no meio não é id").toBe(false);
  });
});

describe("rotuloDoContato", () => {
  it("prefers the name a person chose", () => {
    expect(rotuloDoContato({ display_name: "🌸 Kaio", name: "Kaio Gomes", phone_number: "+5531988887777" })).toBe(
      "Kaio Gomes",
    );
  });

  it("no name chosen, use what the channel informed", () => {
    expect(rotuloDoContato({ display_name: "🌸 Kaio", name: null, phone_number: "+5531988887777" })).toBe("🌸 Kaio");
  });

  it("skip the TECHNICAL display_name and use whatever comes after", () => {
    expect(
      rotuloDoContato({ display_name: "Contato 543134@lid", name: null, phone_number: "+5531988887777" }),
    ).toBe("+5531988887777");
  });

  it("the PHONE is worth more than 'No name' — and two screens ignored him", () => {
    expect(rotuloDoContato({ display_name: null, name: null, phone_number: "+5531988887777" })).toBe(
      "+5531988887777",
    );
  });

  it("BR cell phone without the ninth appears WITH the 9", () => {
    expect(rotuloDoContato({ display_name: null, name: null, phone_number: "+553284793302" })).toBe(
      "+5532984793302",
    );
  });

  it("with nothing presentable, ONE literal — not four", () => {
    expect(rotuloDoContato({ display_name: null, name: null, phone_number: null })).toBe(SEM_NOME);
    expect(rotuloDoContato({ display_name: "   ", name: "", phone_number: "" })).toBe(SEM_NOME);
    expect(rotuloDoContato(null)).toBe(SEM_NOME);
    expect(rotuloDoContato(undefined)).toBe(SEM_NOME);
  });

  it("does not return technical identifier EVEN WHEN it is the only thing that exists", () => {
    expect(rotuloDoContato({ display_name: "Contato 543134@lid", name: null, phone_number: null })).toBe(
      SEM_NOME,
    );
  });
});

describe("contactname — the name of people, without telephone or literal", () => {
  it("prefers the chosen name to the channel", () => {
    expect(nomeDoContato({ display_name: "🌸 Kaio", name: "Kaio Gomes" })).toBe("Kaio Gomes");
  });

  it("chosen technical name falls to that of the channel", () => {
    expect(nomeDoContato({ display_name: "Kaio", name: "Contato 543134@lid" })).toBe("Kaio");
  });

  it("without people's names, return null, never the phone", () => {
    expect(nomeDoContato({ display_name: null, name: " ", phone_number: "+5531988887777" })).toBeNull();
    expect(nomeDoContato(null)).toBeNull();
  });
});

describe("the seventh copy is not born", () => {
  const CHAIN = /(display_name\b\s*(\?\.\s*trim\(\)\s*)?(\|\||\?\?))|((\|\||\?\?)\s*[\w$.?]*display_name\b)/;

  const READINGS_LEGITIMAS: ReadonlyArray<{ arquivo: string; trecho: string | RegExp; motivo: string }> = [

    {
      arquivo: "components/connections/CanalBotClient.tsx",
      trecho: '{estado?.display_name ?? "—"}',
      motivo:
        "nome do ROBÔ no Telegram (channel_sessions.display_name), não de contato: o cartão do canal mostra com quem a instalação fala, não a quem ela escreve",
    },
    {
      arquivo: "app/app/prospecting/_client.tsx",
      trecho: "{c.display_name ?? c.phone_number ?? c.id}",
      motivo: "rótulo do CANAL na lista de conexões (channel_sessions), não de contato",
    },
    {
      arquivo: "app/app/prospecting/_create-agent.tsx",
      trecho: "channel={channel?.display_name ?? channel?.phone_number}",
      motivo: "mesmo rótulo de CANAL, no resumo da configuração da campanha",
    },
    {
      arquivo: "lib/prospecting/agent-setup.ts",
      trecho: "label: `${row.provider} · ${row.display_name ?? row.model}`,",
      motivo: "nome do MODELO de IA (ai_models.display_name), não de pessoa",
    },
    {
      arquivo: "lib/prospecting/agent-setup.ts",
      trecho: "?.display_name ?? selected.modelId}`,",
      motivo: "o mesmo rótulo de modelo, no caminho em que a escolha já veio da tela",
    },
    {
      arquivo: "app/api/v1/conversations/[id]/transfer/route.ts",
      trecho: /display_name: (?:linha|sessionRow)\?\.display_name \?\? null,/,
      motivo: "a prévia da transferência devolve as colunas do CANAL (channel_sessions) cruas; quem rotula é a tela",
    },
    {
      arquivo: "app/api/v1/channels/official/route.ts",
      trecho: "displayName: data?.display_name ?? null,",
      motivo: "nome do NÚMERO no canal oficial da Meta, não de contato",
    },
    {
      arquivo: "app/api/v1/channels/official/route.ts",
      trecho: /display_name: (?:existente|existing)\?\.display_name \|\| \((?:validacao|validation)\.verifiedName \?\? "Official channel"\),/,
      motivo: "nome interno do CANAL oficial preservado ao salvar a credencial de novo, não de contato",
    },
    {
      arquivo: "app/api/v1/contacts/_handler.ts",
      trecho: "display_name: input.display_name ?? null,",
      motivo: "grava a coluna que veio no corpo; não decide o nome exibido",
    },
    {
      arquivo: "app/api/v1/contacts/import/route.ts",
      trecho: /display_name: (?:contato|contact)\.display_name \?\? null,/,
      motivo: "grava a coluna lida do CSV; não decide o nome exibido",
    },
    {
      arquivo: "app/api/v1/cron/channel-health/route.ts",
      trecho: /const (?:apelido|label) = s\.display_name \?\? s\.phone_number \?\? "no name";/,
      motivo: "apelido do CANAL no aviso de saúde; `channel_sessions` não tem `name`",
    },
    {
      arquivo: "app/app/contacts/[id]/_client.tsx",
      trecho: '{contact.display_name ?? "—"}',
      motivo: "a ficha mostra a COLUNA `display_name` com rótulo próprio, logo abaixo de `name`",
    },
    {
      arquivo: "components/connections/CanalParceiroClient.tsx",
      trecho: 'estado?.display_name ?? t("Connected number")',
      motivo: "nome do CANAL conectado",
    },
    {
      arquivo: "components/connections/RedesSociaisClient.tsx",
      trecho: "{orfao.display_name ?? orfao.account_id}",
      motivo: "rótulo do CANAL órfão (channel_sessions), não de contato",
    },
    {
      arquivo: "lib/ai/classifier-models.ts",
      trecho: "display_name: m.display_name ?? m.model_id,",
      motivo: "nome de MODELO de IA",
    },
    {
      arquivo: "lib/channels/estado.ts",
      trecho: '(c.display_name ?? "").trim()',
      motivo: "`nomeDoCanal` — a função central do rótulo de canal",
    },
    {
      arquivo: "lib/lgpd/export-collector.ts",
      trecho: 'display_name: data.display_name ?? "",',
      motivo: "`organizations.display_name` do controlador no export de LGPD",
    },
    {
      arquivo: "lib/lgpd/export-collector.ts",
      trecho: "display_name: data.display_name ?? null,",
      motivo: "o export de LGPD entrega as DUAS colunas do titular cruas; não decide nome",
    },
  ];

  const DIRETORIOS = ["ls-files", "app", "lib", "components", "hooks", "workers"];

  function filesVarridos(): string[] {
    return execFileSync("git", DIRETORIOS, { encoding: "utf8" })
      .split("\n")
      .filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f))
      .filter((f) => f !== "lib/contacts/rotulo-do-contato.ts");
  }


  function scan(): { reincidentes: string[]; autorizadas: Set<(typeof READINGS_LEGITIMAS)[number]> } {
    const reincidentes: string[] = [];
    const authorized = new Set<(typeof READINGS_LEGITIMAS)[number]>();
    for (const f of filesVarridos()) {
      const rows = fs.readFileSync(path.join(process.cwd(), f), "utf8").split("\n");
      rows.forEach((row, i) => {


        if (!CHAIN.test(row)) return;
        const legitimate = READINGS_LEGITIMAS.find((l) =>
          l.arquivo === f && (typeof l.trecho === "string" ? row.includes(l.trecho) : l.trecho.test(row)),
        );
        if (legitimate) authorized.add(legitimate);
        else if (/org|tenant|session/i.test(row)) return;
        else reincidentes.push(`${f}:${i + 1}: ${row.trim().slice(0, 110)}`);
      });
    }
    return { reincidentes, autorizadas: authorized };
  }

  it("the regex RECOGNIZES the string in the three forms that have already been passed — and does not match loose mention", () => {
    for (const defect of [
      `const n = c.display_name || c.name || "Sem nome";`,
      `const n = c.display_name ?? c.name ?? "Sem nome";`,
      `const n = contato.display_name?.trim() || contato.name || "—";`,
      `const n = c.name ?? c.display_name ?? c.phone_number ?? "Lead da automação";`,

      `return alvo?.name ?? alvo?.display_name;`,

      `const n = contato.display_name ?? contato.phone_number ?? "Sem nome";`,
    ]) {
      expect(CHAIN.test(defect), defect).toBe(true);
    }

    for (const mention of [
      `.select("id, name, display_name")`,
      `column="display_name"`,
      `<dd className="mt-1">{contact.display_name}</dd>`,
      `const { display_name } = contato;`,
    ]) {
      expect(CHAIN.test(mention), mention).toBe(false);
    }
  });

  it("no files reassemble the fallback chain by hand", () => {
    const { reincidentes } = scan();
    expect(reincidentes, `\n${reincidentes.join("\n")}\n`).toEqual([]);
  });

  it("every entry from LEITURAS_LEGITIMAS still matches a real line — the list only shrinks", () => {
    const { autorizadas: authorized } = scan();
    const overdue = READINGS_LEGITIMAS.filter((l) => !authorized.has(l)).map((l) => `${l.arquivo}: ${l.trecho}`);
    expect(overdue, `\napague da lista:\n${overdue.join("\n")}\n`).toEqual([]);
  });

  it("the scan SEES files — positive control", () => {
    const files = filesVarridos();
    expect(files.length).toBeGreaterThan(100);


    expect(files).toContain("hooks/notifications/useInboundMessageAlerts.ts");
    expect(files).toContain("workers/ai-response-worker.ts");
  });
});
