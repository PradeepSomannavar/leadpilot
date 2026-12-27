


export const SIGNAL_INTERVAL_SECONDS = 60;


export const PRESENCE_EXPIRY_SECONDS = 180;


export function isPresent(
  lastSignalAt: string | Date | null | undefined,
  now: Date,
): boolean {
  if (lastSignalAt === null || lastSignalAt === undefined) return false;
  const instant = lastSignalAt instanceof Date ? lastSignalAt : new Date(lastSignalAt);
  const ms = instant.getTime();


  if (Number.isNaN(ms)) return false;


  return now.getTime() - ms <= PRESENCE_EXPIRY_SECONDS * 1000;
}


export function shouldEmitSignal(input: { ultimoEnvioEm: Date | null; now: Date }): boolean {
  if (!input.ultimoEnvioEm) return true;
  return (
    input.now.getTime() - input.ultimoEnvioEm.getTime() >= SIGNAL_INTERVAL_SECONDS * 1000
  );
}
