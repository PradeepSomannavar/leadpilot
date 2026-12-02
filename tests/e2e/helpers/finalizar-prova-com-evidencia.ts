export async function finalizarProvaComEvidencia(
  beforeOfCleanup: () => Promise<void>,
  clean: () => Promise<void>,
  afterOfCleanup: () => Promise<void>,
): Promise<void> {
  let failed = false;
  let firstFailure: unknown;
  const tryValue = async (stage: () => Promise<void>) => {
    try { await stage(); }
    catch (error) {
      if (!failed) firstFailure = error;
      failed = true;
    }
  };
  try {
    await tryValue(beforeOfCleanup);
  } finally {
    try { await tryValue(clean); }
    finally { await tryValue(afterOfCleanup); }
  }
  if (failed) throw firstFailure;
}
