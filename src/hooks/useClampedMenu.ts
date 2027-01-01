import { useLayoutEffect, type RefObject } from 'react';

/** Fixed-position menus retain the original pointer anchor and re-clamp to the
 * visible viewport after size/content changes, rather than a guessed height. */
export function useClampedMenu(ref:RefObject<HTMLElement|null>, anchor:{x:number;y:number}|null, enabled=true) {
  const x=anchor?.x,y=anchor?.y;
  useLayoutEffect(()=>{
    const node=ref.current;
    if(!enabled||x===undefined||y===undefined||!node)return;
    const viewport=window.visualViewport;
    const place=()=>{
      const left=viewport?.offsetLeft??0,top=viewport?.offsetTop??0;
      const width=viewport?.width??window.innerWidth,height=viewport?.height??window.innerHeight;
      const pad=Math.min(8,width/4,height/4);
      const maxWidth=Math.max(0,Math.min(320,width-pad*2));
      node.style.maxWidth=maxWidth+'px';
      node.style.minWidth=Math.min(node.classList.contains('p2p-message-menu')?174:236,maxWidth)+'px';
      node.style.maxHeight=Math.max(0,height-pad*2)+'px';
      const box=node.getBoundingClientRect();
      node.style.left=Math.max(left+pad,Math.min(x,left+width-pad-box.width))+'px';
      node.style.top=Math.max(top+pad,Math.min(y,top+height-pad-box.height))+'px';
    };
    place();
    const observer=new ResizeObserver(place);observer.observe(node);
    window.addEventListener('resize',place);
    viewport?.addEventListener('resize',place);viewport?.addEventListener('scroll',place);
    return()=>{observer.disconnect();window.removeEventListener('resize',place);viewport?.removeEventListener('resize',place);viewport?.removeEventListener('scroll',place);};
  },[ref,x,y,enabled]);
}