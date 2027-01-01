import { useState } from 'react';
import { CalendarClock, Clock3, Repeat2, Send } from 'lucide-react';
import { Button, Input, Modal } from '../../components/ui';
import { useLocale } from '../../localization';
import { type IntervalUnit, type ScheduledDraft, type ScheduledTarget, intervalMinutes, MAX_INTERVAL_MINUTES, MAX_SCHEDULE_TEXT, nextInitialDue, parseLocalDateTime, splitInterval, toLocalDateTime } from './types';
import './scheduling.css';

export type ScheduleMessageDialogProps = {
  target: ScheduledTarget;
  targetLabel: string;
  initialText?: string;
  initialDraft?: ScheduledDraft;
  editing?: boolean;
  onClose: () => void;
  onSave: (draft: ScheduledDraft) => Promise<void>;
};
export function ScheduleMessageDialog({target,targetLabel,initialText='',initialDraft,editing=false,onClose,onSave}: ScheduleMessageDialogProps) {
  const ru=useLocale()==='ru'; const tr=(r:string,e:string)=>ru?r:e;
  const [text,setText]=useState(initialDraft?.text ?? initialText);
  const [due,setDue]=useState(toLocalDateTime(initialDraft?.dueAt ?? nextInitialDue()));
  const [recurring,setRecurring]=useState(initialDraft?.intervalMinutes!=null);
  const firstInterval=splitInterval(initialDraft?.intervalMinutes??null);
  const [count,setCount]=useState(firstInterval.value);
  const [unit,setUnit]=useState<IntervalUnit>(firstInterval.unit);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const close=()=>{if(!busy)onClose();};
  const save=async()=>{
    if(busy)return;setError('');
    const content=text.trim(), time=parseLocalDateTime(due);
    if(!content||content.length>MAX_SCHEDULE_TEXT){setError(tr(`Введи сообщение (до ${MAX_SCHEDULE_TEXT} символов).`,`Enter a message (up to ${MAX_SCHEDULE_TEXT} characters).`));return;}
    if(time===null||time<=Date.now()){setError(tr('Выбери корректные дату и время в будущем.','Choose a valid date and time in the future.'));return;}
    const interval=recurring?intervalMinutes(count,unit):null;
    if(recurring&&interval===null){setError(tr('Интервал должен быть от одной минуты до 30 дней.','Interval must be from one minute to 30 days.'));return;}
    setBusy(true);
    try{await onSave({target,targetLabel:targetLabel.trim().slice(0,128)||null,text:content,dueAt:time,intervalMinutes:interval});onClose();}
    catch{setError(tr('Не удалось сохранить расписание. Попробуй ещё раз.','Could not save the schedule. Try again.'));}
    finally{setBusy(false);}
  };
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone || tr('Местное время','Local time');
  return <Modal title={editing?tr('Редактировать расписание','Edit schedule'):tr('Запланировать сообщение','Schedule a message')} closeLabel={tr('Закрыть','Close')} description={targetLabel} onClose={close} size="md" className="oc-dialog--schedule" icon={<CalendarClock size={20}/>} footer={<><Button variant="secondary" onClick={close} disabled={busy}>{tr('Отмена','Cancel')}</Button><Button loading={busy} onClick={()=>void save()} leadingIcon={<Send size={16}/>}>{editing?tr('Сохранить','Save'):tr('Запланировать','Schedule')}</Button></>}>
    <div className="oc-schedule-form">
      <div className="oc-schedule-mode" role="group" aria-label={tr('Тип отправки','Delivery type')}><Button variant={recurring?'secondary':'primary'} aria-pressed={!recurring} onClick={()=>setRecurring(false)} disabled={busy} leadingIcon={<Clock3 size={17}/>}>{tr('Один раз','One time')}</Button><Button variant={recurring?'primary':'secondary'} aria-pressed={recurring} onClick={()=>setRecurring(true)} disabled={busy} leadingIcon={<Repeat2 size={17}/>}>{tr('Повторять','Repeat')}</Button></div>
      <label className="oc-schedule-field"><span>{tr('Сообщение','Message')}</span><textarea rows={3} maxLength={MAX_SCHEDULE_TEXT} value={text} onChange={event=>setText(event.target.value)} disabled={busy} placeholder={tr('Введите сообщение…','Write a message…')} /></label>
      <Input type="datetime-local" label={recurring?tr('Первая отправка','First delivery'):tr('Дата и время','Date and time')} value={due} onChange={event=>setDue(event.target.value)} disabled={busy} min={toLocalDateTime(Date.now()+60_000)} hint={`${tr('Часовой пояс','Time zone')}: ${zone}`} />
      {recurring&&<div className="oc-schedule-repeat"><Input type="number" min="1" max={MAX_INTERVAL_MINUTES} step="1" label={tr('Повтор каждые','Repeat every')} value={count} onChange={event=>setCount(event.target.value)} disabled={busy}/><label className="oc-schedule-field"><span>{tr('Единица времени','Time unit')}</span><select value={unit} onChange={event=>setUnit(event.target.value as IntervalUnit)} disabled={busy}><option value="minutes">{tr('Минут','Minutes')}</option><option value="hours">{tr('Часов','Hours')}</option><option value="days">{tr('Дней','Days')}</option></select></label></div>}
      <p className="oc-schedule-hint">{target.kind==='community'?tr('Сообщение отправится, когда это устройство подключится к нужному сообществу.','The message will be sent when this device is connected to that community.'):tr('Сообщение отправится с этого устройства, когда приложение подключено.','The message will be sent from this device when the app is connected.')}{recurring&&<>{' '}{tr('Пропущенные повторения не отправятся пачкой.','Missed repetitions will not be sent in a burst.')}</>}</p>
      {error&&<p role="alert" className="oc-schedule-error">{error}</p>}
    </div>
  </Modal>;
}