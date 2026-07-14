import localforage from "localforage";
import { loadProjects, loadSettings } from "./storage";

const BACKUP_KEY = "backup-settings";

interface BackupSettings {
  folderName: string | null;
  active: boolean;
}

let dirHandle: FileSystemDirectoryHandle | null = null;

export function isFileSystemAccessSupported(): boolean {
  return "showDirectoryPicker" in window;
}

export function getBackupDirName(): string | null {
  return dirHandle?.name ?? null;
}

export async function selectBackupFolder(): Promise<string> {
  const handle = await window.showDirectoryPicker({ mode: "readwrite" });
  dirHandle = handle;
  await persistHandle(handle);
  await persistSettings({ folderName: handle.name, active: false });
  return handle.name;
}

export async function runManualBackup(): Promise<void> {
  if (!dirHandle) return;

  const [projects, settings] = await Promise.all([
    loadProjects(),
    loadSettings(),
  ]);

  const permission =
    (await dirHandle.queryPermission({ mode: "readwrite" })) === "granted";
  if (!permission) {
    const requested = await dirHandle.requestPermission({ mode: "readwrite" });
    if (requested !== "granted") {
      dirHandle = null;
      await clearPersisted();
      throw new Error("Permission lost");
    }
  }

  const projectsFile = await dirHandle.getFileHandle("projects.json", { create: true });
  const projectsWritable = await projectsFile.createWritable();
  await projectsWritable.write(JSON.stringify(projects, null, 2));
  await projectsWritable.close();

  const settingsFile = await dirHandle.getFileHandle("settings.json", { create: true });
  const settingsWritable = await settingsFile.createWritable();
  await settingsWritable.write(JSON.stringify(settings, null, 2));
  await settingsWritable.close();
}

// ── localForage persistence ──

async function persistHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  await localforage.setItem("backup-dir-handle", handle);
}

async function restoreHandle(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const handle = await localforage.getItem<FileSystemDirectoryHandle>("backup-dir-handle");
    if (!handle) return null;

    // Re-verify permission
    const perm =
      (await handle.queryPermission({ mode: "readwrite" })) === "granted";
    if (!perm) {
      const requested = await handle.requestPermission({ mode: "readwrite" });
      if (requested !== "granted") return null;
    }

    return handle;
  } catch {
    return null;
  }
}

async function persistSettings(settings: BackupSettings): Promise<void> {
  await localforage.setItem(BACKUP_KEY, settings);
}

async function clearPersisted(): Promise<void> {
  await localforage.removeItem(BACKUP_KEY);
  await localforage.removeItem("backup-dir-handle");
}

export async function loadBackupSettings(): Promise<BackupSettings & { handle: FileSystemDirectoryHandle | null }> {
  try {
    const settings = await localforage.getItem<BackupSettings>(BACKUP_KEY);
    const handle = await restoreHandle();
    if (handle) dirHandle = handle;
    return {
      folderName: settings?.folderName ?? null,
      active: settings?.active ?? false,
      handle,
    };
  } catch {
    return { folderName: null, active: false, handle: null };
  }
}

export async function saveBackupActive(active: boolean): Promise<void> {
  const current = await localforage.getItem<BackupSettings>(BACKUP_KEY);
  await persistSettings({
    folderName: current?.folderName ?? getBackupDirName() ?? "",
    active,
  });
}

// ── Web Worker management ──

let backupWorker: Worker | null = null;

export function startBackupWorker(onTick: () => void): void {
  if (backupWorker) return;

  backupWorker = new Worker(
    new URL("../backup-worker.ts", import.meta.url),
    { type: "module" },
  );

  backupWorker.onmessage = (e: MessageEvent) => {
    if (e.data.type === "tick") {
      onTick();
    }
  };
}

export function stopBackupWorker(): void {
  if (backupWorker) {
    backupWorker.postMessage({ type: "stop" });
    backupWorker.terminate();
    backupWorker = null;
  }
}

export function sendWorkerCommand(type: "start" | "stop"): void {
  backupWorker?.postMessage({ type });
}

export function hasBackupWorker(): boolean {
  return backupWorker !== null;
}

export async function forgetBackup(): Promise<void> {
  dirHandle = null;
  await clearPersisted();
}
