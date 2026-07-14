import { create } from "zustand";
import type { Project, AppSettings } from "../lib/types";
import {
  loadProjects,
  saveProjects,
  loadSettings,
  saveSettings,
} from "../lib/storage";
import {
  wsLoadProjects,
  wsSaveProjects,
  wsLoadSettings,
  wsSaveSettings,
} from "../lib/workspace";
import { getInstanceId, getInstanceColor } from "../lib/instance";

interface BackupState {
  active: boolean;
  folderName: string | null;
  lastBackup: number | null;
}

interface Store {
  instanceId: string;
  instanceColor: string;
  projects: Project[];
  settings: AppSettings;
  loaded: boolean;
  backup: BackupState;
  workspaceFolder: string | null;

  load: () => Promise<void>;
  createProject: (name: string, description: string) => Promise<void>;
  deleteProject: (id: string) => Promise<void>;
  updateProject: (id: string, updates: Partial<Pick<Project, "name" | "description">>) => Promise<void>;
  setFalAiKey: (key: string) => Promise<void>;
  setBackup: (backup: Partial<BackupState>) => void;
  setWorkspace: (folder: string | null) => void;
}

function useWorkspace(): boolean {
  return useStore.getState().workspaceFolder !== null;
}

export const useStore = create<Store>((set, get) => ({
  instanceId: getInstanceId(),
  instanceColor: getInstanceColor(),
  projects: [],
  settings: { falAiKey: "" },
  loaded: false,
  backup: { active: false, folderName: null, lastBackup: null },
  workspaceFolder: null,

  load: async () => {
    const ws = get().workspaceFolder !== null;
    const [projects, settings] = await Promise.all([
      ws ? wsLoadProjects() : loadProjects(),
      ws ? wsLoadSettings() : loadSettings(),
    ]);
    set({ projects, settings, loaded: true });
  },

  createProject: async (name, description) => {
    const project: Project = {
      id: crypto.randomUUID(),
      name,
      description,
      createdAt: Date.now(),
    };
    const projects = [...get().projects, project];
    if (useWorkspace()) {
      await wsSaveProjects(projects);
    } else {
      await saveProjects(projects);
    }
    set({ projects });
  },

  deleteProject: async (id) => {
    const projects = get().projects.filter((p) => p.id !== id);
    if (useWorkspace()) {
      await wsSaveProjects(projects);
    } else {
      await saveProjects(projects);
    }
    set({ projects });
  },

  updateProject: async (id, updates) => {
    const projects = get().projects.map((p) =>
      p.id === id ? { ...p, ...updates } : p
    );
    if (useWorkspace()) {
      await wsSaveProjects(projects);
    } else {
      await saveProjects(projects);
    }
    set({ projects });
  },

  setFalAiKey: async (key) => {
    const settings = { ...get().settings, falAiKey: key };
    if (useWorkspace()) {
      await wsSaveSettings(settings);
    } else {
      await saveSettings(settings);
    }
    set({ settings });
  },

  setBackup: (partial) => {
    set({ backup: { ...get().backup, ...partial } });
  },

  setWorkspace: (folder) => {
    set({ workspaceFolder: folder });
  },
}));
