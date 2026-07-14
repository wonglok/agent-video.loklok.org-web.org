const INSTANCE_KEY = "instanceId";
const LOCK_TTL = 30_000; // stale after 30s

const LOCK_DIR_PREFIX = "project-";

function projectDirName(projectId: string): string {
  return `${LOCK_DIR_PREFIX}${projectId}`;
}

async function getProjectDir(
  root: FileSystemDirectoryHandle,
  projectId: string,
): Promise<FileSystemDirectoryHandle> {
  return root.getDirectoryHandle(projectDirName(projectId), { create: true });
}

export interface LockData {
  instanceId: string;
  color: string;
  timestamp: number;
}

// ── Instance ID ──

export function getInstanceId(): string {
  let id = sessionStorage.getItem(INSTANCE_KEY);
  if (!id) {
    id = crypto.randomUUID();
    sessionStorage.setItem(INSTANCE_KEY, id);
  }
  return id;
}

// ── Sharp color from instance ID ──

const SHARP_COLORS = [
  "#FF3B5C", // hot red
  "#FF6B00", // blaze orange
  "#FFD700", // sharp yellow
  "#00E676", // neon green
  "#00E5FF", // cyan
  "#2979FF", // vivid blue
  "#651FFF", // deep purple
  "#F500F5", // magenta
  "#FF1744", // scarlet
  "#FF9100", // amber
  "#76FF03", // lime
  "#00B8D4", // teal
  "#536DFE", // indigo
  "#D500F9", // violet
  "#FF4081", // pink
  "#FF6E40", // deep orange
];

export function getInstanceColor(): string {
  const id = getInstanceId();
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return SHARP_COLORS[Math.abs(hash) % SHARP_COLORS.length];
}

// ── Browser File System Lock ──

export async function readLock(projectId: string): Promise<LockData | null> {
  const root = await navigator.storage.getDirectory();
  try {
    const dir = await root.getDirectoryHandle(projectDirName(projectId));
    const handle = await dir.getFileHandle("lock.json");
    const file = await handle.getFile();
    return JSON.parse(await file.text());
  } catch {
    return null;
  }
}

async function writeLock(projectId: string, data: LockData): Promise<void> {
  const root = await navigator.storage.getDirectory();
  const dir = await getProjectDir(root, projectId);
  const handle = await dir.getFileHandle("lock.json", { create: true });
  const writable = await handle.createWritable();
  await writable.write(JSON.stringify(data));
  await writable.close();
}

async function deleteLock(projectId: string): Promise<void> {
  const root = await navigator.storage.getDirectory();
  try {
    const dir = await root.getDirectoryHandle(projectDirName(projectId));
    await dir.removeEntry("lock.json");
  } catch {
    // already gone
  }
}

/**
 * Try to acquire the AI processing lock for a project.
 * Returns `null` if acquired (caller can proceed).
 * Returns the existing LockData if another instance holds the lock.
 */
export async function tryAcquireLock(projectId: string): Promise<LockData | null> {
  const existing = await readLock(projectId);

  if (existing) {
    const age = Date.now() - existing.timestamp;
    if (age < LOCK_TTL) {
      return existing; // lock is held by another active instance
    }
    // Stale lock — take it over
  }

  const lock: LockData = {
    instanceId: getInstanceId(),
    color: getInstanceColor(),
    timestamp: Date.now(),
  };
  await writeLock(projectId, lock);
  return null; // lock acquired
}

/**
 * Refresh the lock timestamp so it doesn't go stale during a long operation.
 */
export async function refreshLock(projectId: string): Promise<void> {
  const existing = await readLock(projectId);
  if (existing && existing.instanceId === getInstanceId()) {
    existing.timestamp = Date.now();
    await writeLock(projectId, existing);
  }
}

/**
 * Release the lock — call when AI processing is done or page unloads.
 */
export async function releaseLock(projectId: string): Promise<void> {
  const existing = await readLock(projectId);
  if (existing && existing.instanceId === getInstanceId()) {
    await deleteLock(projectId);
  }
}

// ── Beforeunload prevention ──

let preventUnloadHandler: ((e: BeforeUnloadEvent) => void) | null = null;

export function setPreventUnload(active: boolean): void {
  if (active && !preventUnloadHandler) {
    preventUnloadHandler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", preventUnloadHandler);
  } else if (!active && preventUnloadHandler) {
    window.removeEventListener("beforeunload", preventUnloadHandler);
    preventUnloadHandler = null;
  }
}

// Always release lock on unload
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", () => {
    releaseLock();
  });
}
