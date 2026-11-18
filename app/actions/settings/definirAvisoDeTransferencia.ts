"use server";
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { audit } from '@/lib/audit';
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from '@/lib/auth/server';
import { podeAdministrarEmpresa } from '@/lib/auth/pode-administrar-empresa';
import { supportWriteError } from '@/lib/impersonate/support';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Liga/desliga o aviso das transferências para atendimento humano (#3784).
 * Mesma porta de `definirNomeInformado`; ausente continua LIGADO, como o aviso
 * de Propostas. Quem lê: o SQL de `performHumanHandoff` (o evento nem nasce) e
 * `aplicaAvisoHandoff` (desligar no meio do caminho cancela antes da reserva).
 */
export async function definirAvisoDeTransferencia(ligar: boolean): Promise<{ ok: boolean; error?: string }> {
  const entrada = z.boolean().safeParse(ligar);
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
  const atual = (data.settings ?? {}) as Record<string, unknown>;
  const crm = (atual.crm ?? {}) as Record<string, unknown>;
  const { data: salva, error } = await admin.from('organizations')
    .update({ settings: { ...atual, crm: { ...crm, avisar_transferencia_no_whatsapp: entrada.data } } })
    .eq('id', org.orgId).eq('settings', JSON.stringify(atual)).select('id').maybeSingle();
  if (error || !salva) return { ok: false, error: 'The settings changed or couldn\'t be saved. Reload and try again.' };
  await audit({ action: 'crm.aviso_de_transferencia_alterado', actorUserId: user.id, organizationId: org.orgId,
    resourceType: 'organization', resourceId: org.orgId, metadata: { ligado: entrada.data } });
  revalidatePath('/app/ai/cases/avisos');
  return { ok: true };
}
