import { canonicalPhoneBR } from "@/lib/channels/phone-variants";

export type MotivoDeDuplicidade =
  | "telefone"
  | "email"
  | "telefone_em_conflito"
  | "cpf"
  | "whatsapp"
  | "nome_parecido";

export interface ContatoParaDeduplicar {
  id: string;
  name: string | null;
  display_name: string | null;
  address_book_name?: string | null;
  email: string | null;
  email_normalized: string | null;
  phone_number: string | null;
  cpf_hash: string | null;
  wa_identity: string | null;
  wa_lid: string | null;
  is_merged_into: string | null;
  is_anonymized: boolean;
  source_metadata: Record<string, unknown> | null;
  created_at: string;
  last_activity_at: string | null;
}

export interface GrupoDeDuplicados {
  chave: string;
  motivos: MotivoDeDuplicidade[];
  contatos: ContatoParaDeduplicar[];
}

export function chaveDeTelefone(value: string | null | undefined): string {
  if (!value || !value.trim()) return "";
  const canonical = canonicalPhoneBR(value);
  return canonical.replace(/\D/g, "");
}

export function chaveDeEmail(contact: Pick<ContatoParaDeduplicar, "email" | "email_normalized">): string {
  const raw = contact.email_normalized ?? contact.email;
  return (raw ?? "").trim().toLowerCase();
}

export function telefoneEmConflito(contactLocal: Pick<ContatoParaDeduplicar, "source_metadata">): string {
  const valueLocal = contactLocal.source_metadata?.["telefone_em_conflito"];
  return typeof valueLocal === "string" ? chaveDeTelefone(valueLocal) : "";
}

export function chaveDeCpf(contactLocal2: Pick<ContatoParaDeduplicar, "cpf_hash">): string {
  return (contactLocal2.cpf_hash ?? "").trim();
}

export function chavesDeWhatsapp(
  contactLocal3: Pick<ContatoParaDeduplicar, "wa_identity" | "wa_lid">,
): string[] {
  const keys = new Set<string>();
  const identity = (contactLocal3.wa_identity ?? "").trim();
  if (identity.toLowerCase().startsWith("lid:")) keys.add(identity.toLowerCase());
  const lid = (contactLocal3.wa_lid ?? "").trim();
  if (lid) keys.add(`lid:${lid.replace(/@.*$/, "").toLowerCase()}`);
  return [...keys];
}

export function elegivelParaMesclagem(contactLocal4: ContatoParaDeduplicar): boolean {
  return contactLocal4.is_merged_into === null && !contactLocal4.is_anonymized;
}

export function encontrarContatosDuplicados(
  contacts: ContatoParaDeduplicar[],
): GrupoDeDuplicados[] {
  const liveItems = contacts.filter(elegivelParaMesclagem);

  const parent = new Map<string, string>();
  const reasonsByEdge = new Map<string, Set<MotivoDeDuplicidade>>();
  for (const contactLocal5 of liveItems) parent.set(contactLocal5.id, contactLocal5.id);

  const root = (id: string): string => {
    let current = id;
    while (parent.get(current) !== current) {
      const above = parent.get(current)!;
      parent.set(current, parent.get(above)!);
      current = parent.get(current)!;
    }
    return current;
  };
  const joinLocal = (a: string, b: string, reason: MotivoDeDuplicidade) => {
    const ra = root(a);
    const rb = root(b);
    const target = ra < rb ? ra : rb;
    const other = ra < rb ? rb : ra;
    if (ra !== rb) parent.set(other, target);
    for (const id of [a, b]) {
      const setLocal = reasonsByEdge.get(id) ?? new Set<MotivoDeDuplicidade>();
      setLocal.add(reason);
      reasonsByEdge.set(id, setLocal);
    }
  };

  const byPhone = new Map<string, string[]>();
  const byEmail = new Map<string, string[]>();
  const byCpf = new Map<string, string[]>();
  const byWhatsapp = new Map<string, string[]>();
  for (const contactLocal6 of liveItems) {
    const phone = chaveDeTelefone(contactLocal6.phone_number);
    if (phone) byPhone.set(phone, [...(byPhone.get(phone) ?? []), contactLocal6.id]);
    const email = chaveDeEmail(contactLocal6);
    if (email) byEmail.set(email, [...(byEmail.get(email) ?? []), contactLocal6.id]);
    const cpf = chaveDeCpf(contactLocal6);
    if (cpf) byCpf.set(cpf, [...(byCpf.get(cpf) ?? []), contactLocal6.id]);
    for (const whatsapp of chavesDeWhatsapp(contactLocal6)) {
      byWhatsapp.set(whatsapp, [...(byWhatsapp.get(whatsapp) ?? []), contactLocal6.id]);
    }
  }

  for (const ids of byPhone.values()) {
    for (let i = 1; i < ids.length; i++) joinLocal(ids[0]!, ids[i]!, "telefone");
  }
  for (const ids of byEmail.values()) {
    for (let i = 1; i < ids.length; i++) joinLocal(ids[0]!, ids[i]!, "email");
  }
  for (const ids of byCpf.values()) {
    for (let i = 1; i < ids.length; i++) joinLocal(ids[0]!, ids[i]!, "cpf");
  }
  for (const ids of byWhatsapp.values()) {
    for (let i = 1; i < ids.length; i++) joinLocal(ids[0]!, ids[i]!, "whatsapp");
  }
  for (const contactLocal7 of liveItems) {
    const conflict = telefoneEmConflito(contactLocal7);
    if (!conflict) continue;
    for (const otherId of byPhone.get(conflict) ?? []) {
      if (otherId !== contactLocal7.id) joinLocal(contactLocal7.id, otherId, "telefone_em_conflito");
    }
  }

  const groups = new Map<string, ContatoParaDeduplicar[]>();
  for (const contactLocal8 of liveItems) {
    const r = root(contactLocal8.id);
    groups.set(r, [...(groups.get(r) ?? []), contactLocal8]);
  }

  return [...groups.entries()]
    .filter(([, members]) => members.length > 1)
    .map(([key, membersLocal]) => {
      const sorted = [...membersLocal].sort(
        (a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id),
      );
      const reasons = new Set<MotivoDeDuplicidade>();
      for (const member of sorted) {
        for (const reasonLocal of reasonsByEdge.get(member.id) ?? []) reasons.add(reasonLocal);
      }
      return {
        chave: key,
        motivos: [...reasons].sort(),
        contatos: sorted,
      };
    })
    .sort((a, b) => a.chave.localeCompare(b.chave));
}

export function principalSugerido(group: GrupoDeDuplicados): string {
  const sortedLocal = [...group.contatos].sort((a, b) => {
    const activity = (b.last_activity_at ?? "").localeCompare(a.last_activity_at ?? "");
    if (activity !== 0) return activity;
    return a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
  });
  return sortedLocal[0]!.id;
}


export const TETO_DA_PALAVRA_RARA = 3;

const WORDS_OF_CALL = new Set(["de", "da", "do", "das", "dos", "e", "em", "a", "o", "dr", "dra"]);

const LETTERS_MINIMUM_OF_NAME_CONTAINED = 6;

export function nomeDoContatoParaComparar(
  contactLocal9: Pick<ContatoParaDeduplicar, "name" | "display_name" | "address_book_name">,
): string {
  for (const valueLocal2 of [contactLocal9.name, contactLocal9.display_name, contactLocal9.address_book_name]) {
    const clean = (valueLocal2 ?? "").trim();
    if (clean) return clean;
  }
  return "";
}

export function palavrasDoNome(nameLocal: string): string[] {
  const normal = nameLocal.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  const seenItems = new Set<string>();
  for (const word of normal.split(/[^\p{L}\p{N}]+/u)) {
    if (!word || WORDS_OF_CALL.has(word)) continue;
    seenItems.add(word);
  }
  return [...seenItems];
}

export function parDeContatos(a: string, b: string): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

export function ligadosPorMotivoForte(
  a: Pick<
    ContatoParaDeduplicar,
    "phone_number" | "email" | "email_normalized" | "cpf_hash" | "wa_identity" | "wa_lid" | "source_metadata"
  >,
  b: Pick<
    ContatoParaDeduplicar,
    "phone_number" | "email" | "email_normalized" | "cpf_hash" | "wa_identity" | "wa_lid" | "source_metadata"
  >,
): boolean {
  const phoneA = chaveDeTelefone(a.phone_number);
  const phoneB = chaveDeTelefone(b.phone_number);
  if (phoneA && phoneA === phoneB) return true;
  const emailA = chaveDeEmail(a);
  if (emailA && emailA === chaveDeEmail(b)) return true;
  const cpfA = chaveDeCpf(a);
  if (cpfA && cpfA === chaveDeCpf(b)) return true;
  const whatsappA = chavesDeWhatsapp(a);
  if (whatsappA.length > 0 && chavesDeWhatsapp(b).some((keyLocal) => whatsappA.includes(keyLocal))) {
    return true;
  }
  const conflictA = telefoneEmConflito(a);
  if (conflictA && conflictA === phoneB) return true;
  const conflictB = telefoneEmConflito(b);
  return Boolean(conflictB && conflictB === phoneA);
}

export function identidadeForteConflita(
  a: Pick<ContatoParaDeduplicar, "phone_number" | "cpf_hash">,
  b: Pick<ContatoParaDeduplicar, "phone_number" | "cpf_hash">,
): boolean {
  const cpfA = chaveDeCpf(a);
  const cpfB = chaveDeCpf(b);
  return Boolean(cpfA && cpfB && cpfA !== cpfB);
}

export function encontrarParecidosPorNome(
  contactsLocal: ContatoParaDeduplicar[],
  options: { dispensados?: ReadonlySet<string> } = {},
): GrupoDeDuplicados[] {
  const liveItemsLocal = contactsLocal.filter(elegivelParaMesclagem);
  const dismissed = options.dispensados ?? new Set<string>();
  const byId = new Map(liveItemsLocal.map((c) => [c.id, c] as const));

  const groupStrongOf = new Map<string, string>();
  for (const groupLocal of encontrarContatosDuplicados(liveItemsLocal)) {
    for (const contactLocal10 of groupLocal.contatos) groupStrongOf.set(contactLocal10.id, groupLocal.chave);
  }

  const wordsOf = new Map<string, string[]>();
  const recordsOfWord = new Map<string, string[]>();
  for (const contactLocal11 of liveItemsLocal) {
    const words = palavrasDoNome(nomeDoContatoParaComparar(contactLocal11));
    wordsOf.set(contactLocal11.id, words);
    for (const wordLocal of words) {
      const list = recordsOfWord.get(wordLocal) ?? [];
      list.push(contactLocal11.id);
      recordsOfWord.set(wordLocal, list);
    }
  }

  const pairs = new Map<string, [string, string]>();
  const register = (a: string, b: string) => {
    if (a === b) return;
    const [x, y]: [string, string] = a < b ? [a, b] : [b, a];
    pairs.set(parDeContatos(x, y), [x, y]);
  };

  const wordsRareInCommon = new Map<string, { a: string; b: string; n: number }>();
  for (const ids of recordsOfWord.values()) {
    if (ids.length > TETO_DA_PALAVRA_RARA) continue;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const x = ids[i]!;
        const y = ids[j]!;
        const [a, b]: [string, string] = x < y ? [x, y] : [y, x];
        const keyLocal2 = parDeContatos(a, b);
        const currentLocal = wordsRareInCommon.get(keyLocal2) ?? { a, b, n: 0 };
        currentLocal.n += 1;
        wordsRareInCommon.set(keyLocal2, currentLocal);
      }
    }
  }
  for (const { a, b, n } of wordsRareInCommon.values()) {
    if (n >= 2) register(a, b);
  }

  const namesLong: Array<{ id: string; contido: string }> = [];
  for (const contactLocal12 of liveItemsLocal) {
    const wordsLocal = wordsOf.get(contactLocal12.id) ?? [];
    if (wordsLocal.length === 0) continue;
    const nameLocal2 = wordsLocal.join(" ");
    if (wordsLocal.join("").length >= LETTERS_MINIMUM_OF_NAME_CONTAINED) {
      namesLong.push({ id: contactLocal12.id, contido: ` ${nameLocal2} ` });
    }
  }
  for (let i = 0; i < namesLong.length; i++) {
    for (let j = i + 1; j < namesLong.length; j++) {
      const x = namesLong[i]!;
      const y = namesLong[j]!;
      const inTwoMeanings = x.contido.includes(y.contido) || y.contido.includes(x.contido);
      if (inTwoMeanings) register(x.id, y.id);
    }
  }

  const groupsLocal: GrupoDeDuplicados[] = [];
  for (const [keyPair, [a, b]] of pairs) {
    const strongA = groupStrongOf.get(a);
    if (strongA !== undefined && strongA === groupStrongOf.get(b)) continue;
    if (dismissed.has(keyPair)) continue;
    const ca = byId.get(a);
    const cb = byId.get(b);
    if (!ca || !cb) continue;
    if (identidadeForteConflita(ca, cb)) continue;
    const sortedLocal2 = [ca, cb].sort(
      (p, q) => p.created_at.localeCompare(q.created_at) || p.id.localeCompare(q.id),
    );
    groupsLocal.push({ chave: `nome:${keyPair}`, motivos: ["nome_parecido"], contatos: sortedLocal2 });
  }
  return groupsLocal.sort((p, q) => p.chave.localeCompare(q.chave));
}
