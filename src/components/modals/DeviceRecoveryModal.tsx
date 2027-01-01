import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ShieldCheck, Smartphone, Monitor, RotateCw, AlertTriangle } from 'lucide-react';
import { Modal } from '../ui';
import { t, useLocale, localizeError } from '../../localization';
import './DeviceRecoveryModal.css';

export type RecoveryResult={prepared:true;requiresLogin:true;credentialRemoved:boolean};
type Candidate={candidateId:string;name:string;platform:string;createdAt:string;lastSeenAt:string};
type Props={accountId:string;conversationId:string;isCurrent:()=>boolean;onClose:()=>void;onPrepared:(result:RecoveryResult)=>void};
function candidates(value:unknown):Candidate[]{
  if(!Array.isArray(value))throw new Error('Invalid recovery response.');
  const unique=new Map<string,Candidate>();
  for(const item of value){if(!item||typeof item.candidateId!=='string'||!item.candidateId||item.candidateId.length>128||typeof item.name!=='string'||typeof item.platform!=='string'||typeof item.createdAt!=='string'||typeof item.lastSeenAt!=='string')continue;unique.set(item.candidateId,item);}
  return [...unique.values()];
}
export function DeviceRecoveryModal({accountId,conversationId,isCurrent,onClose,onPrepared}:Props){
  const locale=useLocale();
  const [rows,setRows]=useState<Candidate[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[selected,setSelected]=useState<string|null>(null),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false);
  const busyRef=useRef(false),mounted=useRef(false),revision=useRef(0),current=useRef(isCurrent),initial=useRef<Promise<unknown>|null>(null);current.current=isCurrent;
  const valid=(epoch:number)=>mounted.current&&revision.current===epoch&&current.current();
  const load=(reuse=false)=>{
    if(!current.current()||busyRef.current)return;
    const epoch=++revision.current;setLoading(true);setError('');setRows([]);setSelected(null);setConfirmed(false);
    const request=reuse?(initial.current??=invoke('device_recovery_candidates',{accountId,conversationId})):invoke('device_recovery_candidates',{accountId,conversationId});
    void request.then(value=>{if(valid(epoch))setRows(candidates(value));}).catch(error=>{if(valid(epoch))setError(localizeError(String(error)));}).finally(()=>{if(valid(epoch))setLoading(false);});
  };
  useEffect(()=>{mounted.current=true;load(true);return()=>{mounted.current=false;revision.current++;};},[accountId,conversationId]);
  const selectedRow=rows.find(item=>item.candidateId===selected);
  const format=(value:string)=>{const date=new Date(value);return Number.isFinite(date.getTime())?new Intl.DateTimeFormat(locale==='ru'?'ru-RU':'en-US',{dateStyle:'medium',timeStyle:'short'}).format(date):t('deviceRecovery.unknownDate');};
  const select=(id:string)=>{setSelected(id);setConfirmed(false);setError('');};
  const prepare=async()=>{
    if(!selectedRow||!confirmed||busyRef.current||loading||!current.current())return;
    const epoch=revision.current;busyRef.current=true;setBusy(true);setError('');
    try{
      const result=await invoke<RecoveryResult>('device_recovery_prepare',{accountId,conversationId,candidateId:selectedRow.candidateId,confirm:true});
      // The confirmed native mutation may finish after a conversation/call navigation.
      // Its successful result must reach the parent; the parent checks the original auth epoch.
      if(result?.prepared!==true||result.requiresLogin!==true||typeof result.credentialRemoved!=='boolean')throw Error('Invalid recovery result.');
      onPrepared(result);
    }catch(error){if(valid(epoch))setError(localizeError(String(error)));}
    finally{if(valid(epoch)){busyRef.current=false;setBusy(false);}}
  };
  return <Modal title={t('deviceRecovery.title')} description={t('deviceRecovery.description')} eyebrow="OPENCORD / DEVICE RECOVERY" closeLabel={t('common.close')} onClose={()=>{if(!busyRef.current)onClose();}} size="md" className="oc-dialog--device-recovery" icon={<ShieldCheck size={19}/>} footer={<div className="device-recovery-footer"><button type="button" className="oc-btn" disabled={busy} onClick={onClose}>{t('common.cancel')}</button><button type="button" className="oc-btn oc-btn--primary" disabled={!selectedRow||!confirmed||busy||loading} onClick={()=>void prepare()}>{busy?t('deviceRecovery.preparing'):t('deviceRecovery.prepare')}</button></div>}>
    <div className="device-recovery-warning" role="note"><AlertTriangle size={18}/><div><strong>{t('deviceRecovery.warningTitle')}</strong><p>{t('deviceRecovery.warning')}</p></div></div>
    {loading?<p role="status" className="oc-hint">{t('deviceRecovery.loading')}</p>:<>
      {error&&<p role="alert" className="oc-error">{error}</p>}
      {!rows.length&&!error&&<p className="oc-hint" role="status">{t('deviceRecovery.none')}</p>}
      {!rows.length&&error&&<button type="button" className="oc-btn" onClick={()=>load()}><RotateCw size={15}/>{t('common.retry')}</button>}
      {rows.length>0&&<fieldset className="device-recovery-options" disabled={busy}><legend>{t('deviceRecovery.choose')}</legend>{rows.map(row=><label key={row.candidateId} className={'device-recovery-row'+(selected===row.candidateId?' is-selected':'')}><input type="radio" name="recovery-candidate" checked={selected===row.candidateId} onChange={()=>select(row.candidateId)}/><span className="device-recovery-icon">{row.platform==='android'?<Smartphone size={20}/>:<Monitor size={20}/>}</span><span className="device-recovery-details"><strong>{row.name}</strong><small>{row.platform==='android'?t('settings.devicePlatformPhone'):row.platform==='windows'?t('settings.devicePlatformDesktop'):t('settings.devicePlatformUnknown')}</small><small>{t('deviceRecovery.created',{date:format(row.createdAt)})}</small><small>{t('deviceRecovery.lastSeen',{date:format(row.lastSeenAt)})}</small></span></label>)}</fieldset>}
      {selectedRow&&<label className="device-recovery-confirm"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event=>setConfirmed(event.target.checked)}/><span>{t('deviceRecovery.confirm',{name:selectedRow.name})}</span></label>}
    </>}
  </Modal>;
}
