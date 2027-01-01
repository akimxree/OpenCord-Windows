import { useCallback, useLayoutEffect, useRef, useState } from 'react';

// Presentation only: one bounded, short-lived set for explicit live arrivals.
// Historical loads, receipts, and reconciliation never call mark(). A single
// timer prunes the set even if animations are disabled or a node disappears.
const EMPTY: ReadonlySet<string> = new Set();
const LIFETIME_MS = 600;
const MAX_ACTIVE = 64;

export function useArrivalMotion(scope: string | null, conversationId: string | null) {
  const active = useRef(new Map<string, number>());
  const timer = useRef<number | null>(null);
  const live = useRef<{ scope: string; conversationId: string } | null>(null);
  const [snapshot, setSnapshot] = useState<{ scope: string; ids: ReadonlySet<string> } | null>(null);

  const publish = useCallback(function publish() {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    const current = live.current;
    if (!current) return;
    const now = performance.now();
    for (const [id, expiry] of active.current) if (expiry <= now) active.current.delete(id);
    setSnapshot(active.current.size ? { scope: current.scope, ids: new Set(active.current.keys()) } : null);
    if (active.current.size) {
      const next = Math.min(...active.current.values());
      timer.current = window.setTimeout(publish, Math.max(1, next - now));
    }
  }, []);

  useLayoutEffect(() => {
    live.current = scope && conversationId ? { scope, conversationId } : null;
    setSnapshot(null);
    return () => {
      live.current = null;
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      active.current.clear();
    };
  }, [scope, conversationId]);

  const mark = useCallback((id: string, targetConversation: string | null) => {
    const current = live.current;
    if (!current || current.conversationId !== targetConversation || !id || active.current.has(id)
      || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (active.current.size >= MAX_ACTIVE) active.current.delete(active.current.keys().next().value!);
    active.current.set(id, performance.now() + LIFETIME_MS);
    publish();
  }, [publish]);
  const finish = useCallback((id: string) => {
    if (active.current.delete(id)) publish();
  }, [publish]);
  return { ids: snapshot?.scope === scope ? snapshot.ids : EMPTY, mark, finish };
}
