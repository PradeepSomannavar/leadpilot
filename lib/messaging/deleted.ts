export type MessageDirection = "inbound" | "outbound";

export function deletedMessageTextAppearsInInbox(direction: MessageDirection): boolean {
  return direction === "outbound";
}

export function deletedMessageMarker(direction: MessageDirection): string {
  return direction === "inbound"
    ? "This message was deleted by the contact"
    : "This message was deleted by the agent";
}
