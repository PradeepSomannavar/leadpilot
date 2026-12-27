
type Listener = () => void;

const listeners = new Set<Listener>();
let booked: ReadonlySet<string> = new Set();


export function conversationsWithMentions(): ReadonlySet<string> {
  return booked;
}


export function subscribeToMentionList(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify(): void {

  for (const listener of [...listeners]) listener();
}


export function markMentionedConversation(conversationId: string): void {
  const id = conversationId.trim();
  if (!id || booked.has(id)) return;
  booked = new Set([...booked, id]);
  notify();
}


export function unmarkMentionedConversation(conversationId: string): void {
  const id = conversationId.trim();
  if (!booked.has(id)) return;
  const next = new Set(booked);
  next.delete(id);
  booked = next;
  notify();
}

export function clearMentionsFromList(): void {
  if (booked.size === 0) return;
  booked = new Set();
  notify();
}
