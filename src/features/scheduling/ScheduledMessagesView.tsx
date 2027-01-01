import { useEffect, useState } from 'react';
import { ArrowLeft, CalendarClock, Clock3, Pencil, Pause, Play, Repeat2, Trash2 } from 'lucide-react';
import { Button, Modal } from '../../components/ui';
import { useLocale } from '../../localization';
import { type ScheduledMessage, type ScheduledTarget, formatScheduledDate, intervalDisplay, isLeaseActive } from './types';
import './scheduling.css';

export type ScheduledMessagesViewProps={items:ScheduledMessage[]; targetLabel:(target:ScheduledTarget)=>string; onBack:()=>void; onEdit:(item:ScheduledMessage)=>void; onPause:(item:ScheduledMessage)=>Promise<void>; onResume:(item:ScheduledMessage)=>Promise<void>; onCancel:(item:ScheduledMessage)=>Promise<void>; onDelete:(item:ScheduledMessage)=>Promise<void>; loading?:boolean;loadError?:boolean;onRefresh?:()=>void;};

export function ScheduledMessagesView({items,targetLabel,onBack,onEdit,onPause,onResume,onCancel,onDelete,loading=false,loadError=false,onRefresh}:ScheduledMessagesViewProps) {
  const locale=useLocale(); const ru=locale==='ru';const tr=(r:string,e:string)=>ru?r:e;
  const [tab,setTab]=useState<'once'|'recurring'>('once');
  const [busy,setBusy]=useState<string|null>(null);
  const [error,setError]=useState('');
  const [confirm,setConfirm]=useState<{item:ScheduledMessage;action:'cancel'|'delete'}|null>(null);
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),1000);return()=>window.clearInterval(timer);},[]);
  const sorted=[...items].sort((a,b)=>(a.nextDueAt??Number.MAX_SAFE_INTEGER)-(b.nextDueAt??Number.MAX_SAFE_INTEGER)||b.updatedAt-a.updatedAt);
  const once=sorted.filter(item=>item.intervalMinutes===null),recurring=sorted.filter(item=>item.intervalMinutes!==null);
  const current=tab==='once'?once:recurring;
  const run=async(item:ScheduledMessage,action:()=>Promise<void>)=>{
    if(busy)return;setBusy(item.id);setError('');try{await action();}catch{setError(tr('Не удалось изменить расписание. Обнови список и попробуй снова.','Could not update the schedule. Refresh and try again.'));}finally{setBusy(null);}
  };
  const status=(item:ScheduledMessage)=>{
    if(item.state==='completed')return tr('Отправлено','Sent');
    if(item.state==='cancelled')return tr('Отменено','Cancelled');
    if(item.state==='paused')return tr('Приостановлено','Paused');
    if(isLeaseActive(item,now))return tr('Отправляется','Sending');
    if(item.occurrence!==null||item.nextDueAt!==null&&item.nextDueAt<=now)return tr('Ожидает подключения','Waiting for connection');
    return tr('Запланировано','Scheduled');
  };
  return <section className="oc-scheduled-page" aria-label={tr('Запланированные сообщения','Scheduled messages')}>
    <header className="oc-scheduled-header"><span className="oc-scheduled-badge"><CalendarClock size={23}/></span><div><small>OPENCORD / {tr('РАСПИСАНИЕ','SCHEDULE')}</small><h2>{tr('Запланированные сообщения','Scheduled messages')}<span>.</span></h2><p>{tr('Управляй будущими отправками с этого устройства.','Manage future deliveries from this device.')}</p></div><Button variant="secondary" onClick={onBack} leadingIcon={<ArrowLeft size={17}/>} className="oc-scheduled-back">{tr('К переписке','Back to chat')}</Button></header>
    <div className="oc-scheduled-body">
      <div className="oc-schedule-mode" role="group" aria-label={tr('Вид расписания','Schedule category')}><Button variant={tab==='once'?'primary':'secondary'} aria-pressed={tab==='once'} onClick={()=>setTab('once')} leadingIcon={<Clock3 size={17}/>}>{tr('Одноразовые','One time')} <span className="oc-schedule-count">{once.length}</span></Button><Button variant={tab==='recurring'?'primary':'secondary'} aria-pressed={tab==='recurring'} onClick={()=>setTab('recurring')} leadingIcon={<Repeat2 size={17}/>}>{tr('Повторяющиеся','Recurring')} <span className="oc-schedule-count">{recurring.length}</span></Button></div>
      {error&&<p role="alert" className="oc-schedule-error">{error}</p>}{loadError&&<div role="alert" className="oc-schedule-error">{tr('Не удалось открыть расписание.','Could not load schedules.')} {onRefresh&&<Button size="sm" variant="secondary" onClick={onRefresh}>{tr('Повторить','Retry')}</Button>}</div>}
      {loading&&<p role="status" className="oc-scheduled-empty">{tr('Загрузка…','Loading…')}</p>}
      {!loading&&!loadError&&current.length===0&&<div className="oc-scheduled-empty"><CalendarClock size={30}/><strong>{tr('Здесь пока пусто','Nothing here yet')}</strong><p>{tr('Запланируй сообщение прямо в поле ввода переписки.','Schedule a message from the chat composer.')}</p></div>}
      <div className="oc-scheduled-list">{current.map(item=>{
        const live=isLeaseActive(item,now),disabled=busy!==null||live,terminal=item.state==='completed'||item.state==='cancelled';
        const editable=!terminal&&!item.occurrence;
        return <article className="oc-scheduled-card" key={item.id}>
          <div className="oc-scheduled-card-top"><strong>{item.targetLabel||targetLabel(item.target)}</strong><span className={`oc-scheduled-status oc-scheduled-status--${item.state}`}>{status(item)}</span></div>
          <p className="oc-scheduled-message">{item.text||tr('Сообщение','Message')}</p>
          <div className="oc-scheduled-meta"><span><Clock3 size={15}/>{item.state==='completed'?formatScheduledDate(item.lastSentAt,locale):formatScheduledDate(item.nextDueAt,locale)}</span>{item.intervalMinutes!==null&&<span><Repeat2 size={15}/>{intervalDisplay(item.intervalMinutes,ru)}</span>}</div>
          {item.lastError&&<p className="oc-scheduled-warning" role="status">{tr('Последняя попытка не завершилась. Повтор с тем же идентификатором исключает дубли в личной переписке.','The last attempt did not finish. Direct-message retries use the same identifier to avoid duplicates.')}</p>}
          {item.occurrence&&!terminal&&!live&&<p className="oc-scheduled-warning">{tr('Отправка уже была начата; до подтверждения доставки редактирование недоступно.','Delivery has already started; editing is unavailable until it is confirmed.')}</p>}
          <div className="oc-scheduled-actions">
            {editable&&<Button variant="secondary" size="sm" disabled={disabled} onClick={()=>onEdit(item)} leadingIcon={<Pencil size={15}/>}>{tr('Изменить','Edit')}</Button>}
            {item.state==='active'&&<Button variant="secondary" size="sm" disabled={disabled} onClick={()=>void run(item,()=>onPause(item))} leadingIcon={<Pause size={15}/>}>{tr('Пауза','Pause')}</Button>}
            {item.state==='paused'&&<Button variant="secondary" size="sm" disabled={disabled} onClick={()=>void run(item,()=>onResume(item))} leadingIcon={<Play size={15}/>}>{tr('Продолжить','Resume')}</Button>}
            {!terminal&&<Button variant="ghost" size="sm" disabled={disabled} onClick={()=>setConfirm({item,action:'cancel'})} leadingIcon={<Trash2 size={15}/>}>{tr('Отменить','Cancel')}</Button>}
            {terminal&&<Button variant="ghost" size="sm" disabled={disabled} onClick={()=>setConfirm({item,action:'delete'})} leadingIcon={<Trash2 size={15}/>}>{tr('Удалить из списка','Remove from list')}</Button>}
          </div>
        </article>;
      })}</div>
    </div>
    {confirm&&<Modal title={confirm.action==='cancel'?tr('Отменить отправку?','Cancel delivery?'):tr('Удалить из списка?','Remove from the list?')} closeLabel={tr('Закрыть','Close')} onClose={()=>setConfirm(null)} size="sm" titleDot={false} footer={<><Button variant="secondary" onClick={()=>setConfirm(null)}>{tr('Назад','Back')}</Button><Button variant="danger" onClick={()=>{const pending=confirm;setConfirm(null);void run(pending.item,()=>pending.action==='cancel'?onCancel(pending.item):onDelete(pending.item));}}>{confirm.action==='cancel'?tr('Отменить','Cancel delivery'):tr('Удалить','Remove')}</Button></>}><p>{confirm.item.occurrence?tr('Предыдущая попытка могла уже доставить сообщение. Отмена предотвращает новые повторы, но не удаляет уже доставленное.','A previous attempt might already have delivered this message. Cancelling prevents further repetitions but does not delete delivered messages.'):tr('Это действие изменит только расписание на этом устройстве.','This changes the schedule on this device only.')}</p></Modal>}
  </section>;
}