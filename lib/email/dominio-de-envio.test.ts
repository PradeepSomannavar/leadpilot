import { describe, expect, it } from "vitest";
import { traduzir } from "@/lib/i18n/dicionario";
import {
  diagnosticarDominioDeEnvio,
  dominioDeEndereco,
  lerPoliticaDmarc,
  registrosOficiaisDeEnvio,
  textosDosRegistros,
  type RespostasDns,
} from "./dominio-de-envio";
import {
  DOMINIO,
  SPF,
  DKIM,
  dominioOficial,
  respostasBoas,
} from "@/tests/fixtures/email-dominio-oficial";
const NOW = "2026-10-26T12:00:00.000Z";
function row(typeLocal: "spf" | "dkim" | "mx" | "dmarc", values?: readonly string[]) {
  const responses = respostasBoas();
  const changed = values
    ? {
        ...responses,
        consultas: responses.consultas.map((c) =>
          c.registro.tipo === typeLocal ? { ...c, valores: values } : c,
        ),
      }
    : responses;
  const r = diagnosticarDominioDeEnvio(dominioOficial(), changed, NOW)?.registros.find(
    (r) => r.tipo === typeLocal,
  );
  if (!r) throw new Error("linha ausente");
  return r;
}
describe("Address domain", () => {
  it("Accepts normalized domain and sender address", () => {
    expect(dominioDeEndereco("lojadaana.com")).toBe("lojadaana.com");
    expect(dominioDeEndereco("  LOJA DA ANA ")).toBeNull();
    expect(dominioDeEndereco("  LojaDaAna.COM  ")).toBe("lojadaana.com");
    expect(dominioDeEndereco("lojadaana.com.")).toBe("lojadaana.com");
    expect(dominioDeEndereco("contato@lojadaana.com")).toBe("lojadaana.com");
    expect(dominioDeEndereco("  Contato@LojaDaAna.COM ")).toBe("lojadaana.com");
    expect(dominioDeEndereco("no-reply@send.lojadaana.com")).toBe("send.lojadaana.com");
  });

  it("Rejects values that are not hostnames", () => {
    for (const entry of [
      "",
      "   ",
      null,
      undefined,
      "localhost",
      "send",
      "https://lojadaana.com",
      "lojadaana.com/path",
      "loj a.com",
      "-lojadaana.com",
      "lojadaana-.com",
      "loja_da_ana.com",
      "lojadaana..com",
      "192.168.0.1",
      "lojadaana.c",
      "a@b@lojadaana.com",
      "@lojadaana.com",
      "contato@",
      "lojadaana.com:8080",
    ]) {
      expect(dominioDeEndereco(entry), String(entry)).toBeNull();
    }
  });
});

describe("Record texts", () => {
  it("Joins chunks from the SAME record and discards empties", () => {
    expect(
      textosDosRegistros([
        ["v=DKIM1; k=rsa; ", "p=MIGfMA0GCSqGSIb3", "DQEBAQUAA4GNADCBiQKBgQC7"],
        ["   "],
        ["v=DMARC1; p=none"],
      ]),
    ).toEqual(["v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC7", "v=DMARC1; p=none"]);
  });

  it("Empty or malformed responses do not throw", () => {
    expect(textosDosRegistros(undefined)).toEqual([]);
    expect(textosDosRegistros([])).toEqual([]);
    expect(textosDosRegistros([[], ["  "]] as string[][])).toEqual([]);
  });
});

describe("Read DMARC policy", () => {
  it("Reads policy, pct, report and alignment", () => {
    expect(lerPoliticaDmarc("v=DMARC1; p=reject; pct=50; rua=mailto:a@b.com; adkim=s")).toEqual({
      politica: "reject",
      pct: 50,
      temRelatorio: true,
      alinhamentoEstrito: true,
    });
  });

  it("Unknown policy and out-of-range pct become absent values without throwing", () => {
    expect(lerPoliticaDmarc("v=DMARC1; p=banana; pct=999")).toEqual({
      politica: null,
      pct: null,
      temRelatorio: false,
      alinhamentoEstrito: false,
    });
  });
});

describe("Account records are the reference", () => {
  it("Preserves official full/relative names, type, priority and state", () => {
    const recordsLocal = registrosOficiaisDeEnvio(dominioOficial());
    expect(recordsLocal.map((r) => [r.tipo, r.nome, r.tipoDns])).toEqual([
      ["spf", "send.lojadaana.com", "TXT"],
      ["dkim", "resend._domainkey.lojadaana.com", "TXT"],
      ["mx", "send.lojadaana.com", "MX"],
    ]);
    expect(recordsLocal[2]).toMatchObject({
      valor: "10 feedback-smtp.us-east-1.amazonses.com",
      estadoNaResend: "verified",
    });
    expect(
      registrosOficiaisDeEnvio(
        dominioOficial({
          records: [
            {
              record: "SPF",
              name: "outbound.lojadaana.com.",
              type: "CNAME",
              value: "envio.provedor.example",
              status: "pending",
              ttl: "Auto",
            },
          ],
        }),
      )[0],
    ).toMatchObject({
      nome: "outbound.lojadaana.com",
      tipoDns: "CNAME",
      estadoNaResend: "pending",
    });
  });

  it.each([
    "v=spf1 -all",
    "v=spf1 include:outro.example ~all",
    "v=spf1 include:amazonses.com",
    "v=spf1 include:amazonses.com ?all",
  ])("SPF %s does not confirm the expected account record", (spf) => {
    expect(row("spf", [spf])).toMatchObject({
      estado: "conflitante",
      encontrado: spf,
      esperado: SPF,
    });
  });
  it("SPF with -all and include may match when actually requested by the account", () => {
    const r = respostasBoas();
    const valueLocal = "v=spf1 include:amazonses.com -all";
    const queries = r.consultas.map((c) =>
      c.registro.tipo === "spf"
        ? { ...c, registro: { ...c.registro, valor: valueLocal }, valores: [valueLocal] }
        : c,
    );
    expect(
      diagnosticarDominioDeEnvio(dominioOficial(), { ...r, consultas: queries }, NOW)?.registros[0]
        ?.estado,
    ).toBe("ok");
  });
  it("Two SPF records fail even if one matches", () => {
    expect(row("spf", [SPF, "v=spf1 include:outro.example ~all"]).estado).toBe("conflitante");
  });
  it("Absence reports only the queried official name without inventing a root fallback", () => {
    expect(row("spf", [])).toMatchObject({
      estado: "ausente",
      nome: "send.lojadaana.com",
      esperado: SPF,
    });
  });
  it.each(["v=DKIM1; k=rsa; p=", "v=DKIM1; k=rsa", "p=abc"])(
    "DKIM %s differs from the official key",
    (dkim) => {
      expect(row("dkim", [dkim])).toMatchObject({ estado: "conflitante", esperado: DKIM });
    },
  );
  it("Published DKIM and MX matching the account pass; absent records do not", () => {
    for (const typeLocal2 of ["dkim", "mx"] as const) {
      expect(row(typeLocal2).estado).toBe("ok");
      expect(row(typeLocal2, []).estado).toBe("ausente");
    }
  });
  it.each(["0 .", "10 mx.outro.example"])("MX %s does not confirm the account return path", (mx) => {
    expect(row("mx", [mx]).estado).toBe("conflitante");
  });
  it("An invalid official domain produces no diagnosis", () => {
    expect(
      diagnosticarDominioDeEnvio(dominioOficial({ name: "localhost" }), respostasBoas(), NOW),
    ).toBeNull();
  });
});

describe("DMARC and official state remain separate", () => {
  function diagnosis(dmarcTxt: RespostasDns["dmarcTxt"]) {
    return diagnosticarDominioDeEnvio(dominioOficial(), respostasBoas({ dmarcTxt }), NOW)!;
  }
  it("Preserves pct, report and alignment notices without predicting delivery", () => {
    const pct = diagnosis([["v=DMARC1; p=reject; pct=25; rua=mailto:d@lojadaana.com"]]);
    expect(pct.registros.at(-1)?.estado).toBe("atencao");
    expect(pct.avisos.some((a) => a.includes("pct below 100"))).toBe(true);
    expect(pct.registros.at(-1)?.encontrado).toContain("pct=25");
    const withoutReport = diagnosis([["v=DMARC1; p=reject; adkim=s"]]);
    expect(withoutReport.avisos.some((a) => a.includes("rua="))).toBe(true);
    expect(withoutReport.avisos.some((a) => a.includes("strict alignment"))).toBe(true);
  });
  it.each([
    "v=DMARC1; p=quarantine; rua=mailto:dmarc@lojadaana.com",
    "V=DMARC1; P=REJECT; RUA=mailto:dmarc@lojadaana.com",
  ])("Published policy %s is read", (valueLocal2) => {
    expect(diagnosis([[valueLocal2]]).registros.at(-1)).toMatchObject({
      estado: "ok",
      encontrado: valueLocal2,
    });
  });
  it("p=none remains attention without claiming delivery", () => {
    const d = diagnosis([["v=DMARC1; p=none; rua=mailto:d@lojadaana.com"]]);
    expect(d.registros.at(-1)?.estado).toBe("atencao");
    expect(d.avisos).toHaveLength(1);
    expect(d).not.toHaveProperty("prontoParaEnviar");
  });
  it.each([
    { registros: [] },
    { registros: [["v=DMARC1; rua=mailto:d@lojadaana.com"]] },
    { registros: [["v=DMARC1; p=none"], ["v=DMARC1; p=reject"]] },
  ])("Missing/invalid policy gets no sending badge", ({ registros: recordsLocal2 }) => {
    expect(diagnosis(recordsLocal2).bloqueios).toHaveLength(1);
  });
  it("Verified state and enabled sending come from Resend even when DNS disagrees", () => {
    const r = respostasBoas();
    const d = diagnosticarDominioDeEnvio(
      dominioOficial(),
      { ...r, consultas: r.consultas.map((c) => ({ ...c, valores: [] })) },
      NOW,
    )!;
    expect(d.estadoNaResend).toBe("verified");
    expect(d.envioHabilitado).toBe(true);
    expect(d.bloqueios).toHaveLength(3);
    expect(d).not.toHaveProperty("prontoParaEnviar");
    expect(d.conferidoEm).toBe(NOW);
    expect(d.dominio).toBe(DOMINIO);
  });
  it("Inconclusive lookup and empty DNS do not become success", () => {
    const r = respostasBoas();
    const d = diagnosticarDominioDeEnvio(
      dominioOficial({
        status: "pending",
        capabilities: { sending: "disabled", receiving: "enabled" },
      }),
      {
        ...r,
        consultas: r.consultas.map((c) => ({ ...c, valores: [], indisponivel: true })),
        dmarcTxt: [],
        dmarcIndisponivel: true,
      },
      NOW,
    )!;
    expect(d.registros.every((r) => r.estado === "indisponivel")).toBe(true);
    expect(d.bloqueios).toHaveLength(4);
    expect(d.estadoNaResend).toBe("pending");
    expect(d.envioHabilitado).toBe(false);
  });
});
