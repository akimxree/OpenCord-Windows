/** A local monotonic wall-time floor: ordinary clock corrections never extend an
 * already revealed protected TTL or one-view session. Forward wall time wins. */
export function createProtectedExpiryClock(wall:()=>number=()=>Date.now(),mono:()=>number=()=>performance.now()):()=>number{
 let floor=wall(),last=mono();return()=>{const next=mono();floor=Math.max(floor+Math.max(0,next-last),wall());last=next;return Math.floor(floor);};
}
