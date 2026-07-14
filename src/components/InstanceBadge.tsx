import { useStore } from "../stores/store";

export default function InstanceBadge() {
  const instanceId = useStore((s) => s.instanceId);
  const instanceColor = useStore((s) => s.instanceColor);

  return (
    <div className="fixed top-4 right-4 z-[100] flex items-center gap-2 px-3 py-1.5 pl-2 bg-surface/70 backdrop-blur-md border border-border-subtle rounded-2xl shadow-sm text-xs" title={`Instance: ${instanceId}`}>
      <span className="instance-dot w-3.5 h-3.5 rounded-full shrink-0" style={{ background: instanceColor }} />
      <span className="font-mono text-[11px] font-semibold text-text-secondary tracking-wide">{instanceId.slice(0, 8)}</span>
      <span className="w-px h-3.5 bg-border-subtle" />
      <a href="/files" className="text-[11px] font-medium text-text-tertiary no-underline hover:text-accent-text transition-colors">Files</a>
    </div>
  );
}
