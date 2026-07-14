import { useState, useEffect } from "react";
import JSZip from "jszip";
import { useStore } from "../stores/store";
import {
  isFileSystemAccessSupported,
  selectBackupFolder,
  getBackupDirName,
  runManualBackup,
  saveBackupActive,
  sendWorkerCommand,
  forgetBackup,
} from "../lib/backup";
import {
  selectWorkspace,
  forgetWorkspace,
  wsGetProjectDir,
  wsDeleteProjectDir,
  getWorkspaceHandle,
} from "../lib/workspace";

export default function HomePage() {
  const {
    projects,
    settings,
    loaded,
    backup,
    workspaceFolder,
    createProject,
    deleteProject,
    setFalAiKey,
    setBackup,
    setWorkspace,
  } = useStore();
  const [projectName, setProjectName] = useState("");
  const [projectDesc, setProjectDesc] = useState("");
  const [falKeyInput, setFalKeyInput] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [fsaSupported] = useState(isFileSystemAccessSupported);
  const [backingUp, setBackingUp] = useState(false);
  const [keySaved, setKeySaved] = useState(false);

  useEffect(() => {
    setFalKeyInput(settings.falAiKey);
  }, [settings.falAiKey]);
  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(async () => {
      await setFalAiKey(falKeyInput.trim());
      setKeySaved(true);
      setTimeout(() => setKeySaved(false), 2000);
    }, 600);
    return () => clearTimeout(t);
  }, [falKeyInput, loaded, setFalAiKey]);

  async function handleSelectWorkspace() {
    setWorkspace(await selectWorkspace());
  }
  async function handleForgetWorkspace() {
    await forgetWorkspace();
    setWorkspace(null);
  }
  async function handleSelectBackupFolder() {
    setBackup({ folderName: await selectBackupFolder() });
  }
  async function handleForgetBackup() {
    sendWorkerCommand("stop");
    await forgetBackup();
    setBackup({ active: false, folderName: null, lastBackup: null });
  }
  async function handleToggleBackup() {
    if (backup.active) {
      sendWorkerCommand("stop");
      setBackup({ active: false });
      await saveBackupActive(false);
    } else {
      if (!getBackupDirName()) {
        await handleSelectBackupFolder();
        if (!getBackupDirName()) return;
      }
      sendWorkerCommand("start");
      setBackup({ active: true });
      await saveBackupActive(true);
    }
  }
  async function handleManualBackup() {
    setBackingUp(true);
    try {
      await runManualBackup();
      setBackup({ lastBackup: Date.now() });
    } catch {}
    setBackingUp(false);
  }

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    if (!projectName.trim()) return;
    await createProject(projectName.trim(), projectDesc.trim());
    const created =
      useStore.getState().projects[useStore.getState().projects.length - 1];
    if (created) await wsGetProjectDir(created.id);
    setProjectName("");
    setProjectDesc("");
  }
  async function handleDeleteProject(id: string) {
    await wsDeleteProjectDir(id);
    await deleteProject(id);
  }

  async function handleExportProject(id: string, name: string) {
    const ws = getWorkspaceHandle();
    if (!ws) return;
    const zip = new JSZip();
    const projectDir = await wsGetProjectDir(id);
    if (!projectDir) return;
    async function addToZip(zipDir: JSZip, fsDir: FileSystemDirectoryHandle) {
      for await (const [n, h] of fsDir) {
        if (h.kind === "file") {
          zipDir.file(n, await (h as FileSystemFileHandle).getFile());
        } else {
          addToZip(
            zipDir.folder(n)!,
            (await (h as FileSystemDirectoryHandle).getDirectoryHandle?.(n)) ??
              fsDir.getDirectoryHandle(n),
          );
        }
      }
    }
    await addToZip(zip, projectDir);
    const blob = await zip.generateAsync({ type: "blob" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${name.replace(/\s+/g, "-")}.zip`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleImportZip() {
    const ws = getWorkspaceHandle();
    if (!ws) return;
    const [fh] = await window.showOpenFilePicker({
      types: [{ description: "ZIP", accept: { "application/zip": [".zip"] } }],
    });
    const file = await fh.getFile();
    const zip = await JSZip.loadAsync(file);
    const pid = crypto.randomUUID();
    const pd = await ws.getDirectoryHandle(`project-${pid}`, { create: true });
    for (const [path, entry] of Object.entries(zip.files)) {
      if (entry.dir) continue;
      const segs = path.split("/");
      const fn = segs.pop()!;
      let d = pd;
      for (const s of segs) d = await d.getDirectoryHandle(s, { create: true });
      const df = await d.getFileHandle(fn, { create: true });
      const w = await df.createWritable();
      await w.write(await entry.async("uint8array"));
      await w.close();
    }
    await createProject(file.name.replace(/\.zip$/i, ""), "");
  }

  function formatBackupTime(ts: number) {
    return new Date(ts).toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }

  if (!loaded)
    return (
      <div className="flex flex-col items-center justify-center py-20 text-text-tertiary text-sm gap-5">
        <div className="spinner" />
        Loading your workspace
      </div>
    );

  return (
    <div className="max-w-3xl mx-auto">
      <header className="text-center my-10">
        <h1 className="text-[44px] font-bold gradient-text">Video Agent</h1>
        <p className="text-text-tertiary text-base mt-3">
          Create and manage your video projects
        </p>
      </header>

      {!workspaceFolder ? (
        <div className="grid grid-cols-1 gap-5">
          <div className="glass rounded-3xl p-12 text-center">
            <h2 className="text-xs font-semibold uppercase text-text-tertiary tracking-wider mb-5">
              Workspace
            </h2>
            <p className="text-text-secondary text-sm leading-relaxed mb-6 max-w-md mx-auto">
              Choose a folder on your computer to store all project data. When
              set, files are saved directly to your local drive instead of
              browser storage.
            </p>
            <button
              onClick={handleSelectWorkspace}
              className="px-7 py-3.5 text-sm font-medium text-white rounded-xl btn-gradient transition-all hover:-translate-y-px"
            >
              Choose Workspace Folder
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Workspace */}
          <div className="glass rounded-3xl p-7">
            <h2 className="text-xs font-semibold uppercase text-text-tertiary tracking-wider mb-5">
              Workspace
            </h2>
            <div className="flex items-center gap-3 mb-4">
              <span className="text-xl">📁</span>
              <span className="text-[15px] font-semibold text-text-primary">
                {workspaceFolder}
              </span>
              <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-accent-start/10 text-accent-start">
                active
              </span>
            </div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <a
                href="/files"
                className="px-5 py-2 text-[13px] font-medium text-text-secondary glass border border-border-subtle rounded-2xl no-underline btn-glass hover:text-accent-text hover:border-accent-start/30 hover:shadow-[0_0_16px_rgba(167,139,250,0.08)] transition-all"
              >
                Browse Files
              </a>
              <button
                onClick={handleSelectWorkspace}
                className="px-5 py-2 text-[13px] font-medium text-text-secondary glass border border-border-subtle rounded-2xl btn-glass hover:text-accent-text hover:border-accent-start/30 hover:shadow-[0_0_16px_rgba(167,139,250,0.08)] transition-all"
              >
                Change
              </button>
              <button
                onClick={handleForgetWorkspace}
                className="px-3.5 py-1.5 text-[13px] font-medium text-danger-text bg-danger-bg border border-danger-border rounded-xl backdrop-blur-md hover:bg-danger-text/15 transition-all"
              >
                Forget
              </button>
            </div>
          </div>

          {/* Auto Backup */}
          <div className="glass rounded-3xl p-7">
            <h2 className="text-xs font-semibold uppercase text-text-tertiary tracking-wider mb-5">
              Auto Backup
            </h2>
            {!fsaSupported ? (
              <p className="text-text-secondary text-sm">
                Your browser does not support the File System Access API. Please
                use <strong>Google Chrome</strong> on macOS or Windows.
              </p>
            ) : (
              <div className="flex flex-col gap-5">
                <div className="flex gap-3 flex-wrap">
                  <button
                    onClick={handleSelectBackupFolder}
                    className="px-5 py-2 text-[13px] font-medium text-text-secondary glass border border-border-subtle rounded-2xl btn-glass hover:text-accent-text hover:border-accent-start/30 transition-all"
                  >
                    {backup.folderName
                      ? `Folder: ${backup.folderName}`
                      : "Select Backup Folder"}
                  </button>
                  {backup.folderName && (
                    <>
                      <button
                        onClick={handleManualBackup}
                        disabled={backingUp}
                        className="inline-flex items-center gap-2 px-5 py-2 text-[13px] font-medium text-text-secondary glass border border-border-subtle rounded-2xl btn-glass hover:text-accent-text hover:border-accent-start/30 transition-all disabled:opacity-50 min-w-[130px] justify-center"
                      >
                        {backingUp ? (
                          <>
                            <span className="spinner w-3.5 h-3.5 border-2" />
                            Backing up...
                          </>
                        ) : (
                          "Backup Now"
                        )}
                      </button>
                      <button
                        onClick={handleForgetBackup}
                        className="px-3.5 py-1.5 text-[13px] font-medium text-danger-text bg-danger-bg border border-danger-border rounded-xl backdrop-blur-md hover:bg-danger-text/15 transition-all"
                      >
                        Forget
                      </button>
                    </>
                  )}
                </div>
                {backup.folderName && (
                  <label className="flex items-center justify-between cursor-pointer text-[15px] font-medium text-text-primary">
                    <span>Auto-backup every 20s</span>
                    <button
                      onClick={handleToggleBackup}
                      role="switch"
                      aria-checked={backup.active}
                      className={`toggle-switch ${backup.active ? "on" : ""}`}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </label>
                )}
                {backup.lastBackup && (
                  <p className="text-[13px] text-text-tertiary font-medium">
                    {backup.active ? "Last backup: " : "Manual backup: "}
                    {formatBackupTime(backup.lastBackup)}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* fal.ai Key */}
          <div className="glass rounded-3xl p-7 md:col-span-2">
            <h2 className="text-xs font-semibold uppercase text-text-tertiary tracking-wider mb-5">
              fal.ai API Key
            </h2>
            <div className="flex gap-3">
              <input
                type={showKey ? "text" : "password"}
                value={falKeyInput}
                onChange={(e) => setFalKeyInput(e.target.value)}
                placeholder="Paste your fal.ai API key"
                className="flex-1 px-4 py-3 text-[15px] border border-border-subtle rounded-xl bg-white/70 text-text-primary outline-none backdrop-blur-md focus:border-border-focus focus:shadow-[0_0_0_3px_rgba(167,139,250,0.12)] transition-all"
              />
              <button
                onClick={() => setShowKey(!showKey)}
                className="px-4 py-3 text-sm font-medium text-text-secondary bg-black/[0.04] rounded-xl backdrop-blur-md hover:bg-black/[0.08] transition-all shrink-0"
              >
                {showKey ? "Hide" : "Show"}
              </button>
            </div>
            {keySaved && (
              <span className="inline-flex items-center gap-1.5 mt-3 text-[13px] font-medium text-accent-start">
                <svg width="14" height="14" viewBox="0 0 18 18" fill="none">
                  <path
                    d="M4 9L7.5 12.5L14 6"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                Saved
              </span>
            )}
          </div>

          {/* Project Manager */}
          <div className="glass rounded-3xl p-7 md:col-span-2">
            <h2 className="text-xs font-semibold uppercase text-text-tertiary tracking-wider mb-5">
              Project Manager
            </h2>
            <form
              onSubmit={handleCreateProject}
              className="flex flex-col gap-3.5 mb-9"
            >
              <input
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="Project name"
                required
                className="px-5 py-4 text-base border border-border-subtle rounded-xl bg-white/70 text-text-primary outline-none backdrop-blur-md focus:border-border-focus focus:shadow-[0_0_0_3px_rgba(167,139,250,0.12)] transition-all"
              />
              <input
                value={projectDesc}
                onChange={(e) => setProjectDesc(e.target.value)}
                placeholder="Description (optional)"
                className="px-5 py-4 text-base border border-border-subtle rounded-xl bg-white/70 text-text-primary outline-none backdrop-blur-md focus:border-border-focus focus:shadow-[0_0_0_3px_rgba(167,139,250,0.12)] transition-all"
              />
              <div className="flex items-center gap-2.5">
                <button
                  type="submit"
                  className="px-7 py-3.5 text-sm font-medium text-white rounded-xl btn-gradient transition-all hover:-translate-y-px"
                >
                  Create Project
                </button>
                <button
                  type="button"
                  onClick={handleImportZip}
                  className="px-5 py-2 text-[13px] font-medium text-text-secondary glass border border-border-subtle rounded-2xl btn-glass hover:text-accent-text hover:border-accent-start/30 transition-all"
                >
                  Import Zip
                </button>
              </div>
            </form>
            {projects.length === 0 ? (
              <div className="text-center py-16 text-text-tertiary text-sm bg-white/70 border border-dashed border-border-subtle rounded-3xl backdrop-blur-md">
                No projects yet. Create your first one above.
              </div>
            ) : (
              <ul className="list-none p-0 m-0 flex flex-col gap-3.5">
                {projects.map((p) => (
                  <li
                    key={p.id}
                    className="flex items-center gap-6 p-6 glass border border-border-subtle rounded-2xl flex-wrap glass-hover transition-all"
                  >
                    <a
                      href={`/project/${p.id}`}
                      className="flex-1 block no-underline text-inherit"
                    >
                      <h3 className="text-base font-semibold text-text-primary">
                        {p.name}
                      </h3>
                      {p.description && (
                        <p className="text-sm text-text-secondary mt-2 whitespace-pre-wrap">
                          {p.description}
                        </p>
                      )}
                      <time
                        dateTime={new Date(p.createdAt).toISOString()}
                        className="block text-xs text-text-tertiary font-medium mt-3"
                      >
                        {new Date(p.createdAt).toLocaleDateString(undefined, {
                          month: "long",
                          day: "numeric",
                          year: "numeric",
                        })}
                      </time>
                    </a>
                    <div className="flex items-center gap-2 shrink-0">
                      <a
                        href={`/project/${p.id}`}
                        className="px-5 py-2 text-[13px] font-medium text-text-secondary glass border border-border-subtle rounded-2xl no-underline btn-glass hover:text-accent-text hover:border-accent-start/30 transition-all"
                      >
                        Enter Project
                      </a>
                      <button
                        onClick={() => handleExportProject(p.id, p.name)}
                        className="px-5 py-2 text-[13px] font-medium text-text-secondary glass border border-border-subtle rounded-2xl btn-glass hover:text-accent-text hover:border-accent-start/30 transition-all"
                      >
                        Export Zip
                      </button>
                      <button
                        onClick={() => handleDeleteProject(p.id)}
                        className="px-3.5 py-1.5 text-[13px] font-medium text-danger-text bg-danger-bg border border-danger-border rounded-xl backdrop-blur-md hover:bg-danger-text/15 transition-all"
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
