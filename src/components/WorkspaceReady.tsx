import { useState, useEffect, type ReactNode } from "react";
import { useStore } from "../stores/store";
import { restoreWorkspace } from "../lib/workspace";

export default function WorkspaceReady({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const setWorkspace = useStore((s) => s.setWorkspace);
  const load = useStore((s) => s.load);

  useEffect(() => {
    (async () => {
      const name = await restoreWorkspace();
      if (name) setWorkspace(name);
      await load();
      setReady(true);
    })();
  }, [load, setWorkspace]);

  if (!ready) {
    return (
      <div className="workspace-loading">
        <div className="workspace-loading-content">
          <div className="workspace-loading-spinner" />
          <h1>Video Agent</h1>
          <p>Loading your workspace...</p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
