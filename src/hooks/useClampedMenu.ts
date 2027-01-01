import { useLayoutEffect, type RefObject } from 'react';

/** Fixed-position menus retain the original pointer anchor and re-clamp to the
 * visible viewport after size/content changes, rather than a guessed height. */
export function useClampedMenu(ref:RefObject<HTMLElement|null>, anchor:{x:number;y:number}|null, enabled=true) {
  const x=anchor?.x,y=anchor?.y;
  useLayoutEffect(()=>{
    const node=ref.current;
    if(!enabled||x===undefined||y===undefined||!node)return;
    const viewport=window.visualViewport;
    let frame=0;
    const write=(property:'maxWidth'|'minWidth'|'maxHeight'|'left'|'top',value:string)=>{if(node.style[property]!==value)node.style[property]=value;};
    const place=()=>{
      const left=viewport?.offsetLeft??0,top=viewport?.offsetTop??0;
      const width=viewport?.width??window.innerWidth,height=viewport?.height??window.innerHeight;
      const pad=Math.min(8,width/4,height/4);
      const maxWidth=Math.max(0,Math.min(320,width-pad*2));
      write('maxWidth',maxWidth+'px');
      write('minWidth',Math.min(node.classList.contains('p2p-message-menu')?174:236,maxWidth)+'px');
      write('maxHeight',Math.max(0,height-pad*2)+'px');
      const box=node.getBoundingClientRect();
      write('left',Math.max(left+pad,Math.min(x,left+width-pad-box.width))+'px');
      write('top',Math.max(top+pad,Math.min(y,top+height-pad-box.height))+'px');
    };
    place();
    const observer=new ResizeObserver(()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;place();});});observer.observe(node);
    window.addEventListener('resize',place);
    viewport?.addEventListener('resize',place);viewport?.addEventListener('scroll',place);
    return()=>{cancelAnimationFrame(frame);observer.disconnect();window.removeEventListener('resize',place);viewport?.removeEventListener('resize',place);viewport?.removeEventListener('scroll',place);};
  },[ref,x,y,enabled]);
}