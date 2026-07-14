import { useState, useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { readLock, setPreventUnload } from "../lib/instance";
import type { LockData } from "../lib/instance";
import { useStore } from "../stores/store";

function extractProjectId(pathname: string): string | null {
  const match = pathname.match(/^\/project\/([^/]+)/);
  return match ? match[1] : null;
}

export default function LockBanner() {
  const { pathname } = useLocation();
  const projectId = extractProjectId(pathname);
  const [lock, setLock] = useState<LockData | null>(null);
  const instanceId = useStore((s) => s.instanceId);
  const prevOwnRef = useRef(false);

  useEffect(() => {
    if (!projectId) { setLock(null); return; }
    let cancelled = false;
    async function poll() {
      const data = await readLock(projectId!);
      if (cancelled) return;
      if (data && Date.now() - data.timestamp < 30_000) setLock(data);
      else setLock(null);
    }
    poll();
    const interval = setInterval(poll, 2000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [projectId]);

  useEffect(() => {
    const isOwn = !!(lock && lock.instanceId === instanceId);
    if (isOwn !== prevOwnRef.current) {
      setPreventUnload(isOwn);
      prevOwnRef.current = isOwn;
    }
  }, [lock, instanceId]);

  if (!lock) return null;

  const isOwn = lock.instanceId === instanceId;

  return (
    <div className={`lock-banner flex items-center justify-center gap-3 py-3.5 px-6 text-sm font-medium animate-[banner-slide-in_0.4s_ease] ${isOwn ? "bg-gradient-to-br from-accent-start/95 to-accent-end/95 text-white backdrop-blur-md shadow-lg shadow-accent-start/30" : "bg-white/90 text-text-primary backdrop-blur-lg border-b border-border-subtle shadow-md"}`}>
      <span className="lock-banner-dot w-4 h-4 rounded-full shrink-0" style={{ background: lock.color, boxShadow: `0 0 8px ${lock.color}` }} />
      <span>
        {isOwn ? "AI is processing — please do not close this window or tab" : `Another instance (${lock.instanceId.slice(0, 8)}) is processing this project`}
      </span>
    </div>
  );
}
