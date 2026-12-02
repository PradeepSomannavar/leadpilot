import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { renderTemplate } from "@/lib/automation/template";
import { renderizarTextoDeFollowup } from "@/lib/automation/texto-do-followup";
import { renderizar } from "@/lib/campanhas/renderizador";
import { patchDoNome } from "@/lib/contacts/nome-da-agenda";
import { nomeDoContato, rotuloDoContato, rotuloParaAEquipe } from "@/lib/contacts/rotulo-do-contato";
import { interpolateTemplate } from "@/lib/inbox/template-vars";

const APELIDO = "Maria caloteira";


const CONTACT = {
  id: "c1",
  name: null,
  display_name: null,
  address_book_name: APELIDO,
  phone_number: "+5562984480025",
};

describe("the name of the calendar does not appear in the message", () => {
  it("automation: {{name}}, {{first_name}} and the explicit path are left without it", () => {
    const text = renderTemplate(
      "Oi {{nome}} / {{primeiro_nome}} / {{contact.address_book_name}} / {{ contact.address_book_name }}",
      { contact: CONTACT },
    );
    expect(text).not.toContain("caloteira");
    expect(text).not.toContain("Maria");
  });

  it("follow-up: neither {{name}} nor the explicit path contain the nickname", () => {
    const text = renderizarTextoDeFollowup(
      "Oi {{nome}}, {{primeiro_nome}}! Lembrete para {{contact.address_book_name}}.",
      { contact: CONTACT },
    );
    expect(text).not.toContain("caloteira");
    expect(text).not.toContain("Maria");
    expect(text).not.toContain("{{");
  });

  it("campaign: recipient name is missing, and variable is marked as missing", () => {
    const r = renderizar("Oi {{nome}}, {{primeiro_nome}}", { nome: nomeDoContato(CONTACT) });
    expect(r.texto).not.toContain("Maria");
    expect(r.faltando).toEqual(expect.arrayContaining(["nome", "primeiro_nome"]));
  });

  it("inbox quick reply: {{name}} becomes literal", () => {
    expect(interpolateTemplate("Oi {{nome}}", CONTACT)).toBe("Oi {{nome}}");
  });

  it("label that goes out to the client (PDF of the proposal) appears on the phone, not on the nickname", () => {
    expect(nomeDoContato(CONTACT)).toBeNull();
    expect(rotuloDoContato(CONTACT)).not.toContain("Maria");
  });

  it("the scan writes the agenda only in the team field", () => {
    const patch = patchDoNome(CONTACT, { agenda: APELIDO, perfil: null });
    expect(patch).toEqual({ address_book_name: APELIDO });
    expect(patch).not.toHaveProperty("name");
    expect(patch).not.toHaveProperty("display_name");
  });
});

describe("control: the team sees the name", () => {
  it("labelParaAEquipe shows the agenda when there is no name chosen in the CRM", () => {
    expect(rotuloParaAEquipe(CONTACT)).toBe(APELIDO);
  });

  it("the name chosen in the CRM wins the agenda; the agenda beats the profile nickname", () => {
    expect(rotuloParaAEquipe({ ...CONTACT, name: "Maria Souza" })).toBe("Maria Souza");
    expect(rotuloParaAEquipe({ ...CONTACT, display_name: "Mari" })).toBe(APELIDO);
    expect(rotuloParaAEquipe({ ...CONTACT, address_book_name: null, display_name: "Mari" })).toBe("Mari");
  });
});

const WHO_READS_CALENDAR: Record<string, string> = {
  "app/api/v1/cron/contact-names/route.ts": "a varredura que ESCREVE o campo",
  "lib/channels/meta/ingest.ts": "o app WhatsApp Business (coexistência) que ESCREVE o campo",
  "lib/contacts/nome-da-agenda.ts": "decide o que a varredura grava",
  "lib/contacts/agenda-do-celular.ts":
    "o 'Sincronizar agenda' (#2776) que ESCREVE o campo no contato que acabou de nascer; não lê nem monta mensagem",
  "lib/contacts/rotulo-do-contato.ts": "rotuloParaAEquipe, o rótulo das telas da equipe",
  "lib/variaveis/resolvedor.ts": "a guarda que recusa {{contact.address_book_name}}",
  "lib/database.types.ts": "tipos gerados do banco",
  "lib/audit/actions.ts": "só o NOME da ação de auditoria (contact.address_book_name_filled); não lê a coluna",
  "lib/types/contacts.ts": "tipo da ficha e da lista de contatos",
  "hooks/inbox/useConversationsRealtime.ts": "tipo do contato da caixa de entrada",
  "app/api/v1/conversations/_handler.ts": "select da caixa de entrada (tela da equipe)",
  "app/api/v1/contacts/_handler.ts": "select da ficha e da lista (tela da equipe)",
  "app/app/contacts/[id]/_client.tsx": "a ficha mostra o campo, marcado como só da equipe",
  "lib/lgpd/export-collector.ts":
    "o acesso do TITULAR (LGPD Art. 18 II, data.json): é dado pessoal dele, apagado na anonimização — não é mensagem, é o que ele pediu",
  "app/api/v1/lgpd/requests/[id]/preview/route.ts": "a prévia do export que a equipe confere antes de entregar",
  "lib/contacts/duplicados.ts":
    "a varredura de duplicados lê o nome da agenda para sugerir fichas parecidas (Spec 31); não monta mensagem",
  "app/api/v1/contacts/duplicates/route.ts": "select da tela Duplicados (tela da equipe)",
  "app/api/v1/contacts/compare/route.ts": "a comparação lado a lado da tela Duplicados (tela da equipe)",
  "hooks/contacts/useContactDuplicates.ts": "tipo da lista de duplicados (tela da equipe)",
  "hooks/contacts/useCompararFichas.ts": "tipo da comparação lado a lado (tela da equipe)",
  "components/contacts/ComparacaoDeFichas.tsx": "a comparação mostra o nome da agenda à equipe, ao lado do nome da ficha",
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules" || name.startsWith(".")) return [];
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("who reads the column", () => {
  it("only the files listed mention address_book_name", () => {
    const citam = ["app", "lib", "components", "hooks", "workers"]
      .flatMap((d) => files(d))
      .filter((f) => readFileSync(f, "utf8").includes("address_book_name"))
      .sort();
    expect(citam).toEqual(Object.keys(WHO_READS_CALENDAR).sort());
  });
});
