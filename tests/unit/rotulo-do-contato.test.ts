import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import { ehIdentificadorTecnico, nomeDoContato, rotuloDoContato, SEM_NOME } from "@/lib/contacts/rotulo-do-contato";

describe("ehIdentificadorTecnico", () => {
  it("reconhece os sufixos de endereçamento do WhatsApp", () => {
    expect(ehIdentificadorTecnico("Contato 543134@lid")).toBe(true);
    expect(ehIdentificadorTecnico("5531988887777@c.us")).toBe(true);
    expect(ehIdentificadorTecnico("120363@g.us")).toBe(true);
    expect(ehIdentificadorTecnico("5511900000001@s.whatsapp.net")).toBe(true);
  });

  it("reconhece o rótulo que o código antigo inventava", () => {
    // Duas formas conviviam na produção — duas versões do mesmo bug.
    expect(ehIdentificadorTecnico("Contato 900928")).toBe(true);
    expect(ehIdentificadorTecnico("Contato 543134@lid")).toBe(true);
  });

  it("NÃO confunde nome de gente com identificador", () => {
    // Recusar um nome legítimo é pior que deixar passar um técnico: apaga a
    // identidade de uma pessoa real da tela de quem a atende.
    expect(ehIdentificadorTecnico("Contato Comercial da Loja")).toBe(false);
    expect(ehIdentificadorTecnico("Kaio Gomes")).toBe(false);
    expect(ehIdentificadorTecnico("Ana")).toBe(false);
    expect(ehIdentificadorTecnico("Loja 24h")).toBe(false);
    expect(ehIdentificadorTecnico("Contato 2 da obra"), "dígito no meio não é id").toBe(false);
  });
});

describe("rotuloDoContato", () => {
  it("prefere o nome que uma pessoa escolheu", () => {
    expect(rotuloDoContato({ display_name: "🌸 Kaio", name: "Kaio Gomes", phone_number: "+5531988887777" })).toBe(
      "Kaio Gomes",
    );
  });

  it("sem nome escolhido, usa o que o canal informou", () => {
    expect(rotuloDoContato({ display_name: "🌸 Kaio", name: null, phone_number: "+5531988887777" })).toBe("🌸 Kaio");
  });

  it("pula o display_name TÉCNICO e usa o que vier depois", () => {
    expect(
      rotuloDoContato({ display_name: "Contato 543134@lid", name: null, phone_number: "+5531988887777" }),
    ).toBe("+5531988887777");
  });

  it("o TELEFONE vale mais que 'Sem nome' — e duas telas o ignoravam", () => {
    expect(rotuloDoContato({ display_name: null, name: null, phone_number: "+5531988887777" })).toBe(
      "+5531988887777",
    );
  });

  it("celular BR sem o nono aparece COM o 9", () => {
    expect(rotuloDoContato({ display_name: null, name: null, phone_number: "+553284793302" })).toBe(
      "+5532984793302",
    );
  });

  it("sem nada apresentável, UM literal — não quatro", () => {
    expect(rotuloDoContato({ display_name: null, name: null, phone_number: null })).toBe(SEM_NOME);
    expect(rotuloDoContato({ display_name: "   ", name: "", phone_number: "" })).toBe(SEM_NOME);
    expect(rotuloDoContato(null)).toBe(SEM_NOME);
    expect(rotuloDoContato(undefined)).toBe(SEM_NOME);
  });

  it("não devolve identificador técnico NEM QUANDO é a única coisa que existe", () => {
    expect(rotuloDoContato({ display_name: "Contato 543134@lid", name: null, phone_number: null })).toBe(
      SEM_NOME,
    );
  });
});

describe("nomeDoContato — o nome de gente, sem telefone nem literal", () => {
  it("prefere o nome escolhido ao do canal", () => {
    expect(nomeDoContato({ display_name: "🌸 Kaio", name: "Kaio Gomes" })).toBe("Kaio Gomes");
  });

  it("nome escolhido técnico cai para o do canal", () => {
    expect(nomeDoContato({ display_name: "Kaio", name: "Contato 543134@lid" })).toBe("Kaio");
  });

  it("sem nome de gente devolve null, nunca o telefone", () => {
    expect(nomeDoContato({ display_name: null, name: " ", phone_number: "+5531988887777" })).toBeNull();
    expect(nomeDoContato(null)).toBeNull();
  });
});

describe("a sétima cópia não nasce", () => {
  const CADEIA = /(display_name\b\s*(\?\.\s*trim\(\)\s*)?(\|\||\?\?))|((\|\||\?\?)\s*[\w$.?]*display_name\b)/;

  const LEITURAS_LEGITIMAS: ReadonlyArray<{ arquivo: string; trecho: string | RegExp; motivo: string }> = [
    // ── prospecção (PR #963): nenhuma destas é nome de CONTATO ──────────────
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

  function arquivosVarridos(): string[] {
    return execFileSync("git", DIRETORIOS, { encoding: "utf8" })
      .split("\n")
      .filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f))
      .filter((f) => f !== "lib/contacts/rotulo-do-contato.ts");
  }

  /** Uma passada só serve aos dois casos: o que reincide e o que a lista autoriza em vão. */
  function varrer(): { reincidentes: string[]; autorizadas: Set<(typeof LEITURAS_LEGITIMAS)[number]> } {
    const reincidentes: string[] = [];
    const autorizadas = new Set<(typeof LEITURAS_LEGITIMAS)[number]>();
    for (const f of arquivosVarridos()) {
      const linhas = fs.readFileSync(path.join(process.cwd(), f), "utf8").split("\n");
      linhas.forEach((linha, i) => {
        // Fora as organizações: `organizations.display_name` é outro conceito e
        // tem cadeia própria e legítima.
        if (!CADEIA.test(linha)) return;
        const legitima = LEITURAS_LEGITIMAS.find((l) =>
          l.arquivo === f && (typeof l.trecho === "string" ? linha.includes(l.trecho) : l.trecho.test(linha)),
        );
        if (legitima) autorizadas.add(legitima);
        else if (/org|tenant|session/i.test(linha)) return;
        else reincidentes.push(`${f}:${i + 1}: ${linha.trim().slice(0, 110)}`);
      });
    }
    return { reincidentes, autorizadas };
  }

  it("a regex RECONHECE a cadeia nas três formas que já passaram — e não casa com menção solta", () => {
    for (const defeito of [
      `const n = c.display_name || c.name || "Sem nome";`,
      `const n = c.display_name ?? c.name ?? "Sem nome";`,
      `const n = contato.display_name?.trim() || contato.name || "—";`,
      `const n = c.name ?? c.display_name ?? c.phone_number ?? "Lead da automação";`,
      // `display_name` por ÚLTIMO, sem coalescente à direita — o lado cego da primeira regex.
      `return alvo?.name ?? alvo?.display_name;`,
      // o nome escolhido LARGADO — o lado cego da regex do par.
      `const n = contato.display_name ?? contato.phone_number ?? "Sem nome";`,
    ]) {
      expect(CADEIA.test(defeito), defeito).toBe(true);
    }

    for (const mencao of [
      `.select("id, name, display_name")`,
      `column="display_name"`,
      `<dd className="mt-1">{contact.display_name}</dd>`,
      `const { display_name } = contato;`,
    ]) {
      expect(CADEIA.test(mencao), mencao).toBe(false);
    }
  });

  it("nenhum arquivo remonta a cadeia de fallback à mão", () => {
    const { reincidentes } = varrer();
    expect(reincidentes, `\n${reincidentes.join("\n")}\n`).toEqual([]);
  });

  it("toda entrada de LEITURAS_LEGITIMAS ainda casa com uma linha real — a lista só encolhe", () => {
    const { autorizadas } = varrer();
    const vencidas = LEITURAS_LEGITIMAS.filter((l) => !autorizadas.has(l)).map((l) => `${l.arquivo}: ${l.trecho}`);
    expect(vencidas, `\napague da lista:\n${vencidas.join("\n")}\n`).toEqual([]);
  });

  it("a varredura ENXERGA arquivos — controle positivo", () => {
    const arquivos = arquivosVarridos();
    expect(arquivos.length).toBeGreaterThan(100);
    // Os dois diretórios que a versão anterior não varria, e onde moravam dois
    // dos oito pontos da #906. Tirá-los de `DIRETORIOS` fica vermelho aqui.
    expect(arquivos).toContain("hooks/notifications/useInboundMessageAlerts.ts");
    expect(arquivos).toContain("workers/ai-response-worker.ts");
  });
});
