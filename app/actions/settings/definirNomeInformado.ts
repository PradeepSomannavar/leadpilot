"use server";
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { audit } from '@/lib/audit';
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from '@/lib/auth/server';
import { podeAdministrarEmpresa } from '@/lib/auth/pode-administrar-empresa';
import { supportWriteError } from '@/lib/impersonate/support';
import { createAdminClient } from '@/lib/supabase/admin';

/** Uses the same admin guard as the contact rules. If absent, it stays off. */
export async function definirNomeInformado(enable: boolean): Promise<{ ok: boolean; error?: string }> {
  const entrada = z.boolean().safeParse(enable);
  if (!entrada.success) return { ok: false, error: 'Invalid input.' };
  const user = await loadAuthUser();
  if (!user) return { ok: false, error: 'Your session expired. Sign in again.' };
  if (supportWriteError(user.support)) return { ok: false, error: 'Acesso somente leitura.' };
  const org = await resolveActiveOrg(user);
  if (!org || !podeAdministrarEmpresa(user, org)) return { ok: false, error: 'Only an administrator can change this option.' };
  if (await mfaEmDivida()) return { ok: false, error: 'Confirm the second factor to save.' };
  const admin = createAdminClient();
  const { data, error: leitura } = await admin.from('organizations').select('settings').eq('id', org.orgId).maybeSingle();
  if (leitura || !data) return { ok: false, error: 'Couldn\'t read the settings.' };
  const current = (data.settings ?? {}) as Record<string, unknown>;
  const crm = (current.crm ?? {}) as Record<string, unknown>;
  const { data: saved, error } = await admin.from('organizations')
    .update({ settings: { ...current, crm: { ...crm, nome_informado_no_atendimento: entrada.data } } })
    .eq('id', org.orgId).eq('settings', JSON.stringify(current)).select('id').maybeSingle();
  if (error || !saved) return { ok: false, error: 'The settings changed or couldn\'t be saved. Reload and try again.' };
  await audit({ action: 'crm.nome_informado_alterado', actorUserId: user.id, organizationId: org.orgId,
    resourceType: 'organization', resourceId: org.orgId, metadata: { ligado: entrada.data } });
  revalidatePath('/app/settings/atendimento');
  revalidatePath('/app', 'layout');
  return { ok: true };
}
