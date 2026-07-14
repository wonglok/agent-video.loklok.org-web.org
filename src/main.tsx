import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./components/App.tsx";
import WorkspaceReady from "./components/WorkspaceReady.tsx";
import {
  startBackupWorker,
  runManualBackup,
  loadBackupSettings,
  saveBackupActive,
  sendWorkerCommand,
} from "./lib/backup";
import { useStore } from "./stores/store";

const store = useStore;

// ── Backup worker ──
startBackupWorker(async () => {
  try {
    await runManualBackup();
    store.getState().setBackup({ lastBackup: Date.now() });
  } catch {
    sendWorkerCommand("stop");
    store.getState().setBackup({ active: false });
    await saveBackupActive(false);
  }
});

(async () => {
  const saved = await loadBackupSettings();
  if (saved.handle && saved.folderName) {
    store.getState().setBackup({ folderName: saved.folderName });
    if (saved.active) {
      sendWorkerCommand("start");
      store.getState().setBackup({ active: true });
    }
  }
})();

createRoot(document.getElementById("root")!).render(
  <WorkspaceReady>
    <App />
  </WorkspaceReady>,
);
