import type {SupabaseClient} from '@supabase/supabase-js';
import {logger} from '@/lib/logger';
import type {PublishOutcome} from './first-publication';
const causes={
 sem_canal:'Connect or choose a WhatsApp channel for this agent.',
 sem_credencial:'Add and validate the AI provider\'s key.',
 sem_modelo:'Sync the catalog and choose a model that supports tools.',
 modelo_ambiguo:'Explicitly choose the provider and model for this agent.',
 sem_versao:'This agent doesn\'t have a published version yet. Resume the preserved setup.',
 migracao_falhou:'The recovery didn\'t finish. Resume the preserved setup and review the channel, model and credential.',
 pronto:'The setup was recovered. Replies use the agent\'s published version.',
} as const;
export type LegacyRecoveryCause=keyof typeof causes;
const LEGACY_RECOVERY_CODE_DB: Record<LegacyRecoveryCause, string> = {
 sem_canal: 'missing_channel',
 sem_credencial: 'missing_credential',
 sem_modelo: 'missing_model',
 modelo_ambiguo: 'ambiguous_model',
 sem_versao: 'missing_version',
 migracao_falhou: 'migration_failed',
 pronto: 'ready',
};
export function legacyRecoveryCause(result:PublishOutcome):LegacyRecoveryCause{
 if(result.published)return 'pronto';
 if(result.reason==='no_channel')return 'sem_canal';
 if(result.reason==='sem_chave')return 'sem_credencial';
 if(result.reason==='no_model')return 'sem_modelo';
 return 'migracao_falhou';
}
export function legacyRecoveryMessage(code:LegacyRecoveryCause){return causes[code];}
export async function recordLegacyNotice(db:SupabaseClient,org:string,agent:string,code:LegacyRecoveryCause){
 try{
  const {error}=await db.rpc('fn_agent_legacy_notice',{p_org:org,p_agent:agent,p_code:LEGACY_RECOVERY_CODE_DB[code],p_title:code==='pronto'?'Agente recuperado':'Agent needs to finish setup',p_body:`${causes[code]} Abra IA → Agentes → Recuperar agente legado.`});
  if(error)throw error;
 }catch(error){logger.warn('Falha ao registrar estado do agente legado',{organization_id:org,agent_id:agent,code,error:error instanceof Error?error.message:String(error)});}
}
