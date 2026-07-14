import localforage from "localforage";
import type { Project, AppSettings } from "./types";

const WORKSPACE_KEY = "workspace-handle";
const WS_SETTINGS_KEY = "workspace-settings";
const PROJECTS_FILE = "projects.json";
const SETTINGS_FILE = "settings.json";

let wsHandle: FileSystemDirectoryHandle | null = null;

export function getWorkspaceName(): string | null {
  return wsHandle?.name ?? null;
}

export function hasWorkspace(): boolean {
  return wsHandle !== null;
}

export function getWorkspaceHandle(): FileSystemDirectoryHandle | null {
  return wsHandle;
}

export async function forgetWorkspace(): Promise<void> {
  wsHandle = null;
  await localforage.removeItem(WORKSPACE_KEY);
  await localforage.removeItem(WS_SETTINGS_KEY);
}

export async function selectWorkspace(): Promise<string> {
  const handle = await window.showDirectoryPicker({ mode: "readwrite" });
  wsHandle = handle;
  await localforage.setItem(WORKSPACE_KEY, handle);

  const name = handle.name;
  await localforage.setItem(WS_SETTINGS_KEY, { folderName: name });
  return name;
}

export async function restoreWorkspace(): Promise<string | null> {
  try {
    const handle = await localforage.getItem<FileSystemDirectoryHandle>(WORKSPACE_KEY);
    if (!handle) return null;

    const perm = (await handle.queryPermission({ mode: "readwrite" })) === "granted";
    if (!perm) {
      const req = await handle.requestPermission({ mode: "readwrite" });
      if (req !== "granted") return null;
    }

    wsHandle = handle;
    return handle.name;
  } catch {
    return null;
  }
}

// ── File I/O on workspace ──

async function readFile(name: string): Promise<string | null> {
  if (!wsHandle) return null;
  try {
    const fh = await wsHandle.getFileHandle(name);
    const file = await fh.getFile();
    return file.text();
  } catch {
    return null;
  }
}

async function writeFile(name: string, content: string): Promise<void> {
  if (!wsHandle) return;
  const fh = await wsHandle.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(content);
  await w.close();
}

// ── Projects ──

export async function wsLoadProjects(): Promise<Project[]> {
  const raw = await readFile(PROJECTS_FILE);
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export async function wsSaveProjects(projects: Project[]): Promise<void> {
  await writeFile(PROJECTS_FILE, JSON.stringify(projects, null, 2));
}

// ── Settings ──

export async function wsLoadSettings(): Promise<AppSettings> {
  const raw = await readFile(SETTINGS_FILE);
  if (!raw) return { falAiKey: "" };
  try {
    return JSON.parse(raw);
  } catch {
    return { falAiKey: "" };
  }
}

export async function wsSaveSettings(settings: AppSettings): Promise<void> {
  await writeFile(SETTINGS_FILE, JSON.stringify(settings, null, 2));
}

// ── Project directory ──

function projectDirName(id: string): string {
  return `project-${id}`;
}

export async function wsGetProjectDir(id: string): Promise<FileSystemDirectoryHandle | null> {
  if (!wsHandle) return null;
  try {
    return await wsHandle.getDirectoryHandle(projectDirName(id), { create: true });
  } catch {
    return null;
  }
}

export async function wsDeleteProjectDir(id: string): Promise<void> {
  if (!wsHandle) return;
  try {
    await wsHandle.removeEntry(projectDirName(id), { recursive: true });
  } catch {
    // already gone or never existed
  }
}