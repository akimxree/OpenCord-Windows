import { useLayoutEffect, type RefObject } from 'react';

// Start the CSS clock only after a real pending-pose paint. An immediate
// mount animation can otherwise spend its duration in WebView layout work.
// This affects presentation only: no remount, focus change, or layout sizing.
export function useSurfaceEntrance(ref: RefObject<HTMLElement | null>, active: boolean) {
  useLayoutEffect(() => {
    const node = ref.current;
    if (!active || !node) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let first = 0, second = 0, fallback = 0;
    const clear = () => {
      cancelAnimationFrame(first); cancelAnimationFrame(second); window.clearTimeout(fallback);
      delete node.dataset.entrance;
    };
    const end = (event: AnimationEvent) => {
      if ((event.target === node || (node.classList.contains('oc-feature-host') && event.animationName === 'oc-060-panel-enter'))
        && ['oc-060-panel-enter', 'oc-060-dialog-in', 'oc-060-surface-fade', 'oc-060-details-enter'].includes(event.animationName)) clear();
    };
    const change = () => { if (reduced.matches) clear(); };
    if (!reduced.matches) {
      node.dataset.entrance = 'pending';
      first = requestAnimationFrame(() => {
        second = requestAnimationFrame(() => {
          if (reduced.matches || !node.isConnected) { clear(); return; }
          node.dataset.entrance = 'running';
          fallback = window.setTimeout(clear, 600);
        });
      });
    }
    node.addEventListener('animationend', end);
    reduced.addEventListener('change', change);
    return () => {
      clear(); node.removeEventListener('animationend', end); reduced.removeEventListener('change', change);
    };
  }, [ref, active]);
}
