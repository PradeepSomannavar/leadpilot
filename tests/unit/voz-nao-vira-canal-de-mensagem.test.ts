import { describe, expect, it } from "vitest";

import { listSelectableChannels } from "@/lib/channels/selectable";
import { sessaoProntaParaEnvio } from "@/lib/automation/start-conversation";

type Linha = Record<string, unknown>;

function bancoDeMentira(linhas: Linha[]) {
  const chamadas: string[] = [];
  const construir = () => {
    let atual = [...linhas];
    let teto: number | null = null;
    const cadeia = {
      select: () => cadeia,
      order: (coluna: string) => {
        atual = [...atual].sort((a, b) =>
          String(a[coluna] ?? "").localeCompare(String(b[coluna] ?? "")),
        );
        return cadeia;
      },
      eq: (c: string, v: unknown) => {
        atual = atual.filter((l) => l[c] === v);
        return cadeia;
      },
      is: (c: string, v: unknown) => {
        atual = atual.filter((l) => (l[c] ?? null) === v);
        return cadeia;
      },
      in: (c: string, vs: unknown[]) => {
        chamadas.push(c);
        atual = atual.filter((l) => vs.includes(l[c]));
        return cadeia;
      },
      limit: (n: number) => {
        teto = n;
        return cadeia;
      },
      then: (ok: (r: { data: Linha[]; error: null }) => unknown) =>
        ok({ data: teto === null ? atual : atual.slice(0, teto), error: null }),
    };
    return cadeia;
  };
  return { db: { from: () => construir() } as never, chamadas };
}

const VOZ: Linha = {
  id: "linha-de-voz",
  organization_id: "org",
  provider: "wacalls",
  display_name: null,
  phone_number: null,
  status: "WORKING",
  waha_session_name: null,
  archived_at: null,
  created_at: "2020-01-01T00:00:00Z", // a MAIS ANTIGA: ganharia o `[0]` e o `limit(1)`
};
const WHATSAPP: Linha = {
  id: "numero-de-verdade",
  organization_id: "org",
  provider: "waha",
  display_name: "Comercial",
  phone_number: "5511999990000",
  status: "WORKING",
  waha_session_name: "org-comercial",
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
};

describe("o seletor de canais não oferece a linha de chamada de voz", () => {
  it("controle positivo: o canal de mensagem continua sendo oferecido", async () => {
    const { db } = bancoDeMentira([WHATSAPP]);
    const canais = await listSelectableChannels(db, "org");
    expect(canais.map((c) => c.id)).toEqual(["numero-de-verdade"]);
  });

  it("a voz some da lista, mesmo sendo a sessão mais antiga da organização", async () => {
    const { db } = bancoDeMentira([VOZ, WHATSAPP]);
    const canais = await listSelectableChannels(db, "org");
    expect(canais.map((c) => c.id)).toEqual(["numero-de-verdade"]);
    // O `[0]` de `first-publication.ts` é o que amarra o primeiro agente.
    expect(canais[0]?.id).not.toBe("linha-de-voz");
  });

  it("organização que SÓ pareou voz não tem canal nenhum a oferecer", async () => {
    const { db } = bancoDeMentira([VOZ]);
    expect(await listSelectableChannels(db, "org")).toEqual([]);
  });
});

describe("a automação não envia texto pela linha de chamada de voz", () => {
  it("controle positivo: escolhe o canal de mensagem WORKING", async () => {
    const { db } = bancoDeMentira([WHATSAPP]);
    expect(await sessaoProntaParaEnvio(db, "org")).toBe("numero-de-verdade");
  });

  it("com voz e WhatsApp, escolhe o WhatsApp mesmo a voz sendo mais antiga", async () => {
    const { db } = bancoDeMentira([VOZ, WHATSAPP]);
    expect(await sessaoProntaParaEnvio(db, "org")).toBe("numero-de-verdade");
  });

  it("só voz: devolve null em vez de um canal que não entrega", async () => {
    // O caminho de queda (`tentar(false)`, sem exigir WORKING) também precisa do
    // filtro — sem ele a voz voltava justamente quando não havia mais ninguém.
    const { db } = bancoDeMentira([VOZ]);
    expect(await sessaoProntaParaEnvio(db, "org")).toBeNull();
  });
});
