import { useRef, useState } from 'react';
import { t } from '../../localization';

type ZoomRange = { min: number; max: number; step: number; value: number };
type ZoomSettings = MediaTrackSettings & { zoom?: number };
type ZoomCapabilities = MediaTrackCapabilities & { zoom?: { min?: number; max?: number; step?: number } };
type ZoomConstraints = MediaTrackConstraints & { zoom?: { exact: number } };

function readZoom(track: MediaStreamTrack): ZoomRange | null {
  try {
    const z=(track.getCapabilities?.() as ZoomCapabilities | undefined)?.zoom;
    const value=(track.getSettings() as ZoomSettings).zoom;
    if(track.readyState!=='live'||!z||!Number.isFinite(z.min)||!Number.isFinite(z.max)||!Number.isFinite(value)||z.max!<=z.min!)return null;
    const min=z.min!,max=z.max!;
    return {min,max,step:Number.isFinite(z.step)&&z.step!>0?z.step!:(max-min)/100,value:Math.max(min,Math.min(max,value!))};
  }catch{return null;}
}

/** Only use the live track's own reported capability. Never crop video or simulate zoom. */
export function useCameraZoom(onError:(message:string)=>void) {
  const track=useRef<MediaStreamTrack|null>(null), epoch=useRef(0), pending=useRef(false);
  const [range,setRange]=useState<ZoomRange|null>(null),[busy,setBusy]=useState(false);
  const attach=(next:MediaStreamTrack|null)=>{
    if(track.current===next)return;
    ++epoch.current;track.current=next;pending.current=false;setBusy(false);setRange(next?readZoom(next):null);
  };
  const change=async(requested:number)=>{
    const current=track.current,scope=epoch.current;
    if(!current||pending.current)return;
    const limits=readZoom(current);
    if(!limits||!Number.isFinite(requested))return;
    const value=Math.max(limits.min,Math.min(limits.max,limits.min+Math.round((requested-limits.min)/limits.step)*limits.step));
    pending.current=true;setBusy(true);
    try {
      // Preserve resolution, frame rate and all already negotiated constraints.
      await current.applyConstraints({...current.getConstraints(),zoom:{exact:value}} as ZoomConstraints);
      if(scope!==epoch.current||track.current!==current)return;
      const actual=readZoom(current);setRange(actual);
      if(!actual||Math.abs(actual.value-value)>Math.max(.001,limits.step/2))onError(t('camera.zoomFailed'));
    }catch{
      if(scope===epoch.current&&track.current===current){setRange(readZoom(current));onError(t('camera.zoomFailed'));}
    }finally{
      if(scope===epoch.current&&track.current===current){pending.current=false;setBusy(false);}
    }
  };
  const render=(disabled:boolean)=>range&&<label className="camera-zoom-control"><span>{t('camera.zoom')} · {range.value.toFixed(1)}×</span><input type="range" aria-label={t('camera.zoom')} min={range.min} max={range.max} step={range.step} value={range.value} disabled={disabled||busy} onChange={event=>void change(Number(event.currentTarget.value))}/></label>;
  return {attach,isBusy:()=>pending.current,render};
}
