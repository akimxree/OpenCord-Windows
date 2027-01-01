import { useState } from 'react';
import { Timer, X } from 'lucide-react';
import { Button, Input, Modal } from '../../components/ui';
import { useLocale } from '../../localization';
import { MAX_TTL_SECONDS, TTL_PRESETS, type TtlUnit, ttlDurationLabel, ttlSeconds } from './types';
import './protected-message.css';

export function TtlMessageDialog({initial,onChoose,onClose}:{initial:number|null;onChoose:(duration:number|null)=>void;onClose:()=>void}){
 const ru=useLocale()==='ru';const tr=(r:string,e:string)=>ru?r:e;
 const isPreset=initial!==null&&(TTL_PRESETS as readonly number[]).includes(initial);
 const [selected,setSelected]=useState<number|null>(isPreset?initial:null);
 const [custom,setCustom]=useState(initial!==null&&!isPreset);
 const [value,setValue]=useState(initial!==null&&!isPreset?String(initial):'5');
 const [unit,setUnit]=useState<TtlUnit>(initial!==null&&!isPreset?'seconds':'minutes');
 const [error,setError]=useState('');
 const confirm=()=>{const result=custom?ttlSeconds(value,unit):selected;if(result===null){setError(tr('Выбери длительность от 5 секунд до 30 дней.','Choose a duration from 5 seconds to 30 days.'));return;}onChoose(result);onClose();};
 return <Modal title={tr('Исчезающее сообщение','Disappearing message')} description={tr('Таймер начнётся в момент фактической отправки.','The timer starts when the message is actually sent.')} icon={<Timer size={20}/>} closeLabel={tr('Закрыть','Close')} onClose={onClose} size="sm" footer={<><Button variant="secondary" onClick={()=>{onChoose(null);onClose();}}>{tr('Обычное сообщение','Regular message')}</Button><Button onClick={confirm} leadingIcon={<Timer size={16}/>}>{tr('Установить','Set timer')}</Button></>}>
  <div className="oc-protected-form"><div role="group" aria-label={tr('Время до исчезновения','Time until expiry')} className="oc-ttl-presets">{TTL_PRESETS.map(seconds=><Button variant={!custom&&selected===seconds?'primary':'secondary'} aria-pressed={!custom&&selected===seconds} key={seconds} onClick={()=>{setSelected(seconds);setCustom(false);setError('');}}>{ttlDurationLabel(seconds,ru)}</Button>)}<Button variant={custom?'primary':'secondary'} aria-pressed={custom} onClick={()=>{setCustom(true);setError('');}}>{tr('Своё время','Custom')}</Button></div>
  {custom&&<div className="oc-ttl-custom"><Input type="number" min="1" max={MAX_TTL_SECONDS} step="1" label={tr('Длительность','Duration')} value={value} onChange={event=>setValue(event.target.value)} /><label className="oc-protected-label"><span>{tr('Единица времени','Time unit')}</span><select value={unit} onChange={event=>setUnit(event.target.value as TtlUnit)}><option value="seconds">{tr('Секунд','Seconds')}</option><option value="minutes">{tr('Минут','Minutes')}</option><option value="hours">{tr('Часов','Hours')}</option><option value="days">{tr('Дней','Days')}</option></select></label></div>}
  {error&&<p role="alert" className="oc-protected-error">{error}</p>}
  <p className="oc-protected-note">{tr('Сообщение исчезает по таймеру. Поддерживаемый системный захват экрана блокируется, пока защищённое содержимое видно. Внешние камеры и изменённые клиенты могут сохранить содержимое.','The message disappears after the timer. Supported system capture is blocked while protected content is visible. External cameras or modified clients can still preserve it.')}</p></div>
 </Modal>;
}
export function TtlComposerChip({seconds,onRemove,onEdit}:{seconds:number;onRemove:()=>void;onEdit:()=>void}){
 const ru=useLocale()==='ru';const tr=(r:string,e:string)=>ru?r:e;
 return <div className="oc-ttl-composer-chip" role="group" aria-label={tr('Таймер сообщения','Message timer')}><button type="button" className="oc-ttl-edit" onClick={onEdit}><Timer size={16}/><span>{tr('Исчезнет через','Disappears after')} {ttlDurationLabel(seconds,ru)}</span></button><button type="button" className="oc-ttl-remove" onClick={onRemove} aria-label={tr('Убрать таймер','Remove timer')} title={tr('Убрать таймер','Remove timer')}><X size={15}/></button></div>;
}
export function TtlBadge({expiresAt,now}:{expiresAt:string|null;now:number}){
  const ru=useLocale()==='ru'; const value=expiresAt===null?NaN:Date.parse(expiresAt);const sec=Math.max(0,Math.ceil((value-now)/1000));if(!Number.isFinite(sec))return null;
  const label=sec<=0?(ru?'Истекло':'Expired'):ttlDurationLabel(sec<60?sec:sec<3600?Math.ceil(sec/60)*60:sec<86400?Math.ceil(sec/3600)*3600:Math.ceil(sec/86400)*86400,ru);
  return <span className="oc-ttl-badge" aria-label={`${ru?'Исчезнет':'Disappears'}: ${label}`} title={`${ru?'Исчезнет':'Disappears'}: ${label}`}><Timer size={13} aria-hidden="true"/>{label}</span>;
}