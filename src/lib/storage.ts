import type { Project, AppSettings } from "./types";

const PROJECTS_FILE = "projects.json";
const SETTINGS_FILE = "settings.json";

async function getRoot(): Promise<FileSystemDirectoryHandle> {
  return navigator.storage.getDirectory();
}

async function readFile(name: string): Promise<string | null> {
  const root = await getRoot();
  try {
    const handle = await root.getFileHandle(name);
    const file = await handle.getFile();
    return file.text();
  } catch {
    return null;
  }
}

async function writeFile(name: string, content: string): Promise<void> {
  const root = await getRoot();
  const handle = await root.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(content);
  await writable.close();
}

export async function loadProjects(): Promise<Project[]> {
  const raw = await readFile(PROJECTS_FILE);
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export async function saveProjects(projects: Project[]): Promise<void> {
  await writeFile(PROJECTS_FILE, JSON.stringify(projects));
}

export async function loadSettings(): Promise<AppSettings> {
  const raw = await readFile(SETTINGS_FILE);
  if (!raw) return { falAiKey: "" };
  try {
    return JSON.parse(raw);
  } catch {
    return { falAiKey: "" };
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await writeFile(SETTINGS_FILE, JSON.stringify(settings));
}
