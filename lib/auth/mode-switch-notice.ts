
import { readGoTruePublicConfig, type GoTruePublicConfig } from "@/lib/auth/invitation-in-gotrue";
import type { SignupMode } from "@/lib/auth/registration-policy";


export function expectedDisableSignup(mode: SignupMode): boolean {
  return mode === "so_convite";
}


const DEADLINE_MS = 4_000;


function readWithDeadline(): Promise<GoTruePublicConfig | null> {
  return new Promise((resolveValue) => {
    const clock = setTimeout(() => resolveValue(null), DEADLINE_MS);
    readGoTruePublicConfig().then(
      (config) => {
        clearTimeout(clock);
        resolveValue(config);
      },
      () => {
        clearTimeout(clock);
        resolveValue(null);
      },
    );
  });
}


export async function hasModeSwitchNotice(mode: SignupMode): Promise<boolean> {
  const config = await readWithDeadline();
  if (config === null) return false;
  return config.disable_signup !== expectedDisableSignup(mode);
}
