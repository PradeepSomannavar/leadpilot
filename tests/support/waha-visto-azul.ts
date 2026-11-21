export const ehVistoAzul = (url: string | undefined): boolean =>
  (url ?? "").split("?")[0] === "/api/sendSeen";
