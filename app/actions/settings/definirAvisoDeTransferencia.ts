"use server";
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { audit } from '@/lib/audit';
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from '@/lib/auth/server';
import { podeAdministrarEmpresa } from '@/lib/auth/pode-administrar-empresa';
import { supportWriteError } from '@/lib/impersonate/support';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Enables or disables alerts for handoffs to human customer service (#3784).
 * Same guard as `definirNomeInformado`;
 */
export async function definirAvisoDeTransferencia(enable: boolean): Promise<{ ok: boolean; error?: string }> {
  const entrada = z.boolean().safeParse(enable);
  if (!entrada.success) return { ok: false, error: 'Invalid input.' };
  const user = await loadAuthUser();
  if (!user) return { ok: false, error: 'Your session expired. Sign in again.' };
  if (supportWriteError(user.support)) return { ok: false, error: 'Read-only access.' };
  const org = await resolveActiveOrg(user);
  if (!org || !podeAdministrarEmpresa(user, org)) return { ok: false, error: 'Only an administrator can change this option.' };
  if (await mfaEmDivida()) return { ok: false, error: 'Confirm the second factor to save.' };
  const admin = createAdminClient();
  const { data, error: leitura } = await admin.from('organizations').select('settings').eq('id', org.orgId).maybeSingle();
  if (leitura || !data) return { ok: false, error: 'Couldn\'t read the settings.' };
  const current = (data.settings ?? {}) as Record<string, unknown>;
  const crm = (current.crm ?? {}) as Record<string, unknown>;
  const { data: saved, error } = await admin.from('organizations')
    .update({ settings: { ...current, crm: { ...crm, avisar_transferencia_no_whatsapp: entrada.data } } })
    .eq('id', org.orgId).eq('settings', JSON.stringify(current)).select('id').maybeSingle();
  if (error || !saved) return { ok: false, error: 'The settings changed or couldn\'t be saved. Reload and try again.' };
  await audit({ action: 'crm.aviso_de_transferencia_alterado', actorUserId: user.id, organizationId: org.orgId,
    resourceType: 'organization', resourceId: org.orgId, metadata: { ligado: entrada.data } });
  revalidatePath('/app/ai/cases/avisos');
  return { ok: true };
}
