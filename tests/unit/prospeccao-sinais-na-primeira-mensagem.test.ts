import { describe, expect, it } from "vitest";

import { blocoDeModo, formatarDados, type OrigemDaAbordagem } from "@/lib/agent-engine/agent/abordagem-de-formulario";
import {
  estrategiaDoCandidato,
  instrucaoDeAbordagemFria,
  montarDadosDeAbordagem,
} from "@/lib/prospecting/estrategia-site";
import type { Prospect } from "@/lib/prospecting/schema";
import { siteEfetivo } from "@/lib/prospecting/site-efetivo";
import { fichaDoGoogle, tipoDeTelefone } from "@/lib/prospecting/sinais-da-empresa";

const NOW = "2026-11-12T12:00:00.000Z";

const BASE = {
  key: "k",
  maps_url: null,
  emails: [] as string[],
};

const WITHOUT_SITE_WITH_REPUTATION: Prospect = {
  ...BASE,
  name: "Clínica Sorriso",
  phone: "+5511999998888",
  website: null,
  category: "Clínica odontológica",
  address: "Rua A, 10",
  rating: 4.9,
  reviews: 37,
  socials: ["https://instagram.com/clinicasorriso"],
  whatsapp: { existe: true, verificado_em: "2026-11-03T09:00:00.000Z" },
};


function promptOf(p: Prospect) {
  const site = siteEfetivo(p, NOW);
  const strategy = site
    ? estrategiaDoCandidato(p, site, {
        ofertas: ["site"],
        nicho: p.category ?? "",
        status: "queued",
      })
    : null;
  const data = montarDadosDeAbordagem(p, site, null);
  const instruction = instrucaoDeAbordagemFria(
    "Escreva uma abordagem curta.",
    "segmento e dor",
    undefined,
    strategy,
    false,
  );
  return {
    dados: data,
    ficha: formatarDados(data),
    instrucao: instruction,
    prompt: blocoDeModo("prospeccao_fria", "abcd1234", instruction),
  };
}

describe("#4459 — the company WITHOUT a website takes the other signals to the 1st message", () => {
  it("number of reviews, network name and phone type arrive at the prompt", () => {
    const { ficha: record, dados: data } = promptOf(WITHOUT_SITE_WITH_REPUTATION);

    expect(data["Google listing"]).toBe("rating 4.9 with 37 reviews");
    expect(record).toContain("rating 4.9 with 37 reviews");

    expect(data["Social profiles"]).toBe("Instagram: https://instagram.com/clinicasorriso");
    expect(record).toContain("Instagram");

    expect(data["Phone"]).toBe("mobile — with WhatsApp (checked on 03/11/2026)");
    expect(record).toContain("Phone: mobile");

    expect(data["Audit"]).toBe("No website of their own (checked on 12/11/2026)");
  });

  it("the instruction authorizes ONE of these facts as a reason, and by name", () => {
    const { prompt } = promptOf(WITHOUT_SITE_WITH_REPUTATION);
    expect(prompt).toContain("Reason for contact: choose ONE fact from the profile");
    expect(prompt).toContain("`Audit` (the system's own measurement, on the date written in it), `Google listing` (rating and number of reviews), published `Social profiles` or `Phone`");

    expect(prompt).toContain("say it as someone who noticed");
    expect(prompt).toContain("never as an audit or a list");

    expect(prompt).toContain("data that isn't in the profile doesn't exist");
  });

  it("no public trail: nothing invented, and the conversation opens up to the routine of the business", () => {
    const withoutTrace: Prospect = {
      ...BASE,
      name: "Oficina do Zé",
      phone: "+551133334444",
      website: null,
      category: "Oficina mecânica",
      address: "Av. B, 20",
      rating: null,
      reviews: null,
      socials: [],
    };
    const { dados: data, ficha: record, prompt } = promptOf(withoutTrace);
    expect(data).not.toHaveProperty("Google listing");


    expect(record).not.toMatch(/no reviews|0 reviews/i);
    expect(prompt).toContain("If the profile doesn't bring `Google listing`, `Social profiles` or `Audit`, DON'T make up a finding:");
    expect(prompt).toMatch(/open with the business's routine \(what it does, where it is\) and offer the conversation without pretending you researched\./);
    expect(prompt).toContain("without pretending you researched");

    expect(data["Phone"]).toBe("landline");
  });

  it("landline WITHOUT WhatsApp is the strongest angle: it comes out with the conference date", () => {
    const p: Prospect = {
      ...WITHOUT_SITE_WITH_REPUTATION,
      phone: "+551133334444",
      whatsapp: { existe: false, verificado_em: "2026-11-01T08:00:00.000Z" },
    };
    expect(promptOf(p).dados["Phone"]).toBe(
      "landline — without WhatsApp (checked on 01/11/2026)",
    );
  });

  it("number from another country does not become a cell phone or landline — the length does not indicate the type", () => {
    expect(tipoDeTelefone("+351912345678")).toBeNull();
    expect(tipoDeTelefone(null)).toBeNull();
    expect(tipoDeTelefone("+551133334444")).toBe("fixo");
    expect(tipoDeTelefone("+5511999998888")).toBe("celular");
  });

  it("note and count are independent: what did not come is not written", () => {
    expect(fichaDoGoogle({ rating: 4.9, reviews: null })).toBe("rating 4.9");
    expect(fichaDoGoogle({ rating: null, reviews: 1 })).toBe("1 review");
    expect(fichaDoGoogle({ rating: null, reviews: null })).toBeNull();
  });

  it("the permission is from the FRIO branch: form and automation do not gain the reason for the form", () => {
    for (const origin of ["formulario", "automacao"] as OrigemDaAbordagem[]) {
      expect(blocoDeModo(origin, "abcd1234", "x")).not.toContain("Reason for contact:");
    }
  });

  it("the prohibition on inventing familiarity was not relaxed by the new permission", () => {
    const { prompt } = promptOf(WITHOUT_SITE_WITH_REPUTATION);
    expect(prompt).toMatch(/The person did NOT contact the company, did NOT fill in any form and does NOT know you\./);
    expect(prompt).toMatch(/DON'T say or imply that they filled in, asked for, downloaded or signed up for anything\./);
    expect(prompt).toContain("DON'T make up history, interest, a referral or previous contact");
    expect(prompt).toContain("forbidden to cite personal data");
  });
});
