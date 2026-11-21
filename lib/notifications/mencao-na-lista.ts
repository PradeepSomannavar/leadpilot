/** As conversas com menção PENDENTE na lista (#2372). */
type Ouvinte = () => void;

const ouvintes = new Set<Ouvinte>();
let marcadas: ReadonlySet<string> = new Set();

/** O snapshot atual — identidade estável entre mudanças. */
export function conversasComMencao(): ReadonlySet<string> {
  return marcadas;
}

/** Quem quer saber de mudanças (a lista). Devolve o cancelamento. */
export function inscreverNaListaDeMencoes(ouvinte: Ouvinte): () => void {
  ouvintes.add(ouvinte);
  return () => {
    ouvintes.delete(ouvinte);
  };
}

function avisar(): void {
  // Cópia: um ouvinte que se cancela durante o aviso não pula o próximo.
  for (const ouvinte of [...ouvintes]) ouvinte();
}

/** A conversa da nota que citou esta pessoa entra na lista marcada. */
export function marcarConversaMencionada(conversationId: string): void {
  const id = conversationId.trim();
  if (!id || marcadas.has(id)) return;
  marcadas = new Set([...marcadas, id]);
  avisar();
}

/** Abrir a conversa consome a marca dela — e só a dela. */
export function desmarcarConversaMencionada(conversationId: string): void {
  const id = conversationId.trim();
  if (!marcadas.has(id)) return;
  const proximas = new Set(marcadas);
  proximas.delete(id);
  marcadas = proximas;
  avisar();
}

/** Troca de organização ou de pessoa: a marca de uma não vale para a outra. */
export function limparMencoesDaLista(): void {
  if (marcadas.size === 0) return;
  marcadas = new Set();
  avisar();
}
