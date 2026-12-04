
import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import { ehIdentificadorTecnico, nomeDoContato } from "@/lib/contacts/rotulo-do-contato";

export const REVISITA_NOME_MS = 6 * 60 * 60 * 1000;

const LIMIT_OF_NAME = 200;

export interface LeituraDeContato {
  name: string | null;
  pushname: string | null;
  shortName: string | null;
}

export interface NomeAchado {
  agenda: string | null;
  perfil: string | null;
}

export function nomeGravavel(raw: string | null | undefined): string | null {
  const v = (raw ?? "").trim().slice(0, LIMIT_OF_NAME);
  if (v === "" || ehIdentificadorTecnico(v)) return null;
  const onlyDigits = v.replace(/\D/g, "");
  if (onlyDigits.length >= 8 && onlyDigits.length <= 15 && v.replace(/[\d+\s().-]/g, "") === "") {
    return null;
  }
  return v;
}

export function idsParaConsultarAgenda(phone: string | null, lid: string | null): string[] {
  const ids: string[] = [];
  const seenItems = new Set<string>();
  const by = (id: string) => {
    if (seenItems.has(id)) return;
    seenItems.add(id);
    ids.push(id);
  };
  if (phone) {
    for (const variant of phoneLookupVariants(phone)) {
      const digits = variant.replace(/\D/g, "");
      if (digits.length >= 8) by(`${digits}@c.us`);
    }
  }
  if (lid && /^\d{5,40}$/.test(lid)) by(`${lid}@lid`);
  return ids;
}

export async function consultarNomeDaAgenda(
  read: (contactId: string) => Promise<LeituraDeContato | null>,
  phone: string | null,
  lid: string | null,
): Promise<NomeAchado & { respondeu: boolean }> {
  const ids = idsParaConsultarAgenda(phone, lid);
  let profile: string | null = null;
  let responded = false;
  for (const id of ids) {
    const readLocal = await read(id);
    if (!readLocal) continue;
    responded = true;
    const calendar = nomeGravavel(readLocal.name) ?? nomeGravavel(readLocal.shortName);
    const nickname = nomeGravavel(readLocal.pushname);
    if (!profile && nickname) profile = nickname;
    if (calendar) return { agenda: calendar, perfil: profile ?? nickname, respondeu: true };
  }
  return { agenda: null, perfil: profile, respondeu: responded };
}

export function patchDoNome(
  current: { name: string | null; display_name: string | null },
  found: NomeAchado,
): { address_book_name?: string; display_name?: string } {
  if ((current.name ?? "").trim() !== "") return {};
  if (found.agenda) return { address_book_name: found.agenda };
  if (!nomeDoContato(current) && found.perfil) return { display_name: found.perfil };
  return {};
}
