import { useState, useEffect, useRef, useCallback } from "react";
import { useParams } from "react-router";
import { useStore } from "../stores/store";
import ChatPanel from "../components/ChatPanel";
import { listScenes, deleteScene, updateScene, type Scene } from "../lib/scene-tools";
import { getWorkspaceHandle } from "../lib/workspace";
import { extractFrame, stitchVideos, type StitchProgress } from "../lib/video-utils";

function SceneVideo({
  projectId,
  filename,
  onClick,
}: {
  projectId: string;
  filename: string;
  onClick?: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const ws = getWorkspaceHandle();
        if (!ws) return;
        const dir = await ws.getDirectoryHandle(`project-${projectId}`);
        const fh = await dir.getFileHandle(filename);
        const file = await fh.getFile();
        const blobUrl = URL.createObjectURL(file);
        if (!cancelled) setUrl(blobUrl);
      } catch {}
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, []);

  if (!url) return null;
  return (
    <div className="relative mt-2 group">
      <video
        src={url}
        className="w-full rounded-xl max-h-56 border border-border-subtle object-cover"
        preload="metadata"
        controls
      />
      {onClick && (
        <button
          onClick={onClick}
          className="absolute inset-0 flex items-center justify-center bg-black/0 group-hover:bg-black/30 transition-all rounded-xl cursor-zoom-in opacity-0 group-hover:opacity-100"
        >
          <svg
            width="32"
            height="32"
            viewBox="0 0 24 24"
            fill="none"
            className="text-white drop-shadow-lg"
          >
            <path d="M8 5v14l11-7z" fill="currentColor" />
          </svg>
        </button>
      )}
    </div>
  );
}

function SceneThumbnail({
  projectId,
  filename,
  title,
  onClick,
}: {
  projectId: string;
  filename: string;
  title: string;
  onClick: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const ws = getWorkspaceHandle();
        if (!ws) return;
        const dir = await ws.getDirectoryHandle(`project-${projectId}`);
        const fh = await dir.getFileHandle(filename);
        const file = await fh.getFile();
        const blobUrl = URL.createObjectURL(file);
        if (!cancelled) setUrl(blobUrl);
      } catch {
        /* file not found */
      }
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [projectId, filename]);

  if (!url) return null;
  return (
    <img
      src={url}
      alt={title}
      onClick={onClick}
      className="mt-3 w-full rounded-xl object-cover max-h-56 border border-border-subtle cursor-zoom-in hover:opacity-90 transition-opacity"
      loading="lazy"
    />
  );
}

export default function ProjectPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { projects, loaded, load, updateProject, workspaceFolder } = useStore();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">(
    "idle",
  );
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [previewImage, setPreviewImage] = useState<{ url: string; title: string } | null>(null);
  const [previewVideo, setPreviewVideo] = useState<{ url: string; title: string } | null>(null);
  const [ideaText, setIdeaText] = useState("");
  const [extractingScene, setExtractingScene] = useState<string | null>(null);
  const [stitchProgress, setStitchProgress] = useState<StitchProgress | null>(null);
  const ideaLoaded = useRef(false);
  const initialized = useRef(false);

  const refreshScenes = useCallback(async () => {
    if (!projectId) return;
    setScenes(await listScenes(projectId));
  }, [projectId]);

  // Load + auto-save idea.txt
  useEffect(() => {
    if (!projectId) return;
    (async () => {
      try {
        const ws = getWorkspaceHandle();
        if (!ws) return;
        const dir = await ws.getDirectoryHandle(`project-${projectId}`);
        const fh = await dir.getFileHandle("idea.txt");
        const file = await fh.getFile();
        setIdeaText(await file.text());
      } catch {
        /* no idea file yet */
      }
      ideaLoaded.current = true;
    })();
  }, [projectId]);

  useEffect(() => {
    if (!projectId || !ideaLoaded.current) return;
    const t = setTimeout(async () => {
      try {
        const ws = getWorkspaceHandle();
        if (!ws) return;
        const dir = await ws.getDirectoryHandle(`project-${projectId}`);
        const fh = await dir.getFileHandle("idea.txt", { create: true });
        const w = await fh.createWritable();
        await w.write(ideaText);
        await w.close();
      } catch {}
    }, 600);
    return () => clearTimeout(t);
  }, [ideaText, projectId]);

  useEffect(() => {
    if (!loaded) load();
  }, [loaded, load]);
  const project = projects.find((p) => p.id === projectId);

  useEffect(() => {
    if (project && !initialized.current) {
      setName(project.name);
      setDescription(project.description);
      initialized.current = true;
    }
  }, [project]);
  useEffect(() => {
    if (!initialized.current || !projectId || !name.trim()) return;
    const t = setTimeout(async () => {
      setSaveStatus("saving");
      await updateProject(projectId, {
        name: name.trim(),
        description: description.trim(),
      });
      setSaveStatus("saved");
      setTimeout(() => setSaveStatus("idle"), 2000);
    }, 600);
    return () => clearTimeout(t);
  }, [name, description, projectId, updateProject]);

  // Refresh scenes on mount + poll for agent updates
  useEffect(() => {
    refreshScenes();
    const interval = setInterval(refreshScenes, 5000);
    return () => clearInterval(interval);
  }, [refreshScenes]);

  async function handleDeleteScene(id: string) {
    await deleteScene(projectId!, id);
    await refreshScenes();
  }

  async function handleExtractFrame(scene: Scene, frameType: "first" | "last") {
    if (!scene.videoFilename || !projectId) return;
    setExtractingScene(`${scene.id}-${frameType}`);
    try {
      const imageFilename = await extractFrame(projectId, scene.videoFilename, frameType);
      if (!scene.imageFilename) {
        await updateScene(projectId, scene.id, { imageFilename });
      }
      await refreshScenes();

      // Trigger download
      const ws = getWorkspaceHandle();
      if (ws) {
        const dir = await ws.getDirectoryHandle(`project-${projectId}`);
        const fh = await dir.getFileHandle(imageFilename);
        const file = await fh.getFile();
        const url = URL.createObjectURL(file);
        const a = document.createElement("a");
        a.href = url;
        a.download = imageFilename;
        a.click();
        URL.revokeObjectURL(url);
      }
    } catch (err) { console.error(err); }
    setExtractingScene(null);
  }

  async function handleStitchAll() {
    if (!projectId) return;
    const withVideos = scenes.filter(s => s.videoFilename);
    if (withVideos.length < 2) return;
    setStitchProgress({ phase: "normalize", current: 0, total: withVideos.length, pct: 0 });
    try {
      const blob = await stitchVideos(projectId, withVideos.map(s => s.videoFilename!), (p) => setStitchProgress({ ...p }));
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${project?.name ?? "project"}-stitched.mp4`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) { console.error(err); }
    setTimeout(() => setStitchProgress(null), 3000);
  }

  if (!loaded)
    return (
      <div className="flex flex-col items-center justify-center py-32 text-text-tertiary text-sm gap-5">
        <div className="spinner" />
        Loading workspace
      </div>
    );

  if (!workspaceFolder) {
    window.location.href = "/";
    return null;
  }

  if (!project)
    return (
      <div className="flex flex-col items-center justify-center py-32">
        <h1 className="text-2xl font-semibold mb-4 text-text-primary">
          Project not found
        </h1>
        <a href="/" className="text-accent-text font-medium hover:underline">
          Back to Home
        </a>
      </div>
    );

  return (
    <div className="flex flex-col h-[100svh] p-6">
      <header className="flex items-center justify-between mb-6 shrink-0">
        <a
          href="/"
          className="inline-flex items-center gap-2 text-sm font-medium text-text-tertiary hover:text-text-primary transition-colors"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M10 3L5 8L10 13"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          Back to Projects
        </a>
        <div className="flex items-center gap-8">
          <h1 className="text-2xl font-semibold text-text-primary">
            {project.name}
          </h1>
          <div aria-live="polite" className="min-w-[80px] text-right">
            {saveStatus === "saving" && (
              <span className="text-[13px] font-medium text-text-tertiary animate-pulse">
                Saving...
              </span>
            )}
            {saveStatus === "saved" && (
              <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-accent-start">
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 18 18"
                  fill="none"
                  aria-hidden="true"
                >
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
        </div>
      </header>

      <div className="flex gap-6 flex-1 min-h-0">
        {/* Left: Agent Chat (fixed 400px, full height) */}
        <div className="w-[400px] shrink-0 flex flex-col min-h-0">
          <ChatPanel projectId={projectId!} />
        </div>

        {/* Right: Scrollable GUI */}
        <div className="flex-1 min-w-0 overflow-y-auto flex flex-col gap-6 pb-6">
          {/* Project editor */}
          <div className="glass rounded-3xl p-8 shrink-0">
            <label className="flex flex-col gap-3">
              <span className="text-[11px] font-semibold text-text-tertiary uppercase tracking-widest">
                Project Name
              </span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="Enter project name"
                className="px-5 py-4 text-[15px] border border-border-subtle rounded-xl bg-white/70 text-text-primary outline-none backdrop-blur-md focus:border-border-focus focus:shadow-[0_0_0_3px_rgba(167,139,250,0.12)] transition-all placeholder:text-text-tertiary/60"
              />
            </label>
            <label className="flex flex-col gap-3 mt-6">
              <span className="text-[11px] font-semibold text-text-tertiary uppercase tracking-widest">
                Description
              </span>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                placeholder="What's this project about?"
                className="px-5 py-4 text-[15px] border border-border-subtle rounded-xl bg-white/70 text-text-primary outline-none backdrop-blur-md focus:border-border-focus focus:shadow-[0_0_0_3px_rgba(167,139,250,0.12)] transition-all resize-none placeholder:text-text-tertiary/60 leading-relaxed"
              />
            </label>
          </div>

          {/* Original Idea */}
          <div className="glass rounded-3xl p-8 shrink-0">
            <h2 className="text-xs font-semibold uppercase text-text-tertiary tracking-wider mb-4">
              Original Idea
            </h2>
            <textarea
              value={ideaText}
              onChange={(e) => setIdeaText(e.target.value)}
              rows={4}
              placeholder="Your original vision, goals, and creative direction..."
              className="w-full px-5 py-4 text-[15px] border border-border-subtle rounded-xl bg-white/70 text-text-primary outline-none backdrop-blur-md focus:border-border-focus focus:shadow-[0_0_0_3px_rgba(167,139,250,0.12)] transition-all resize-none placeholder:text-text-tertiary/60 leading-relaxed"
            />
          </div>

          {/* Scene list */}
          <div className="glass rounded-3xl p-8">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-xs font-semibold uppercase text-text-tertiary tracking-wider">
                Scenes
              </h2>
              <span className="text-xs text-text-tertiary">
                {scenes.length} scene{scenes.length !== 1 ? "s" : ""}
              </span>
            </div>
            {scenes.length === 0 ? (
              <div className="text-center py-12 text-text-tertiary text-sm">
                No scenes yet. Ask the agent to create some from your script.
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {scenes.map((scene) => (
                  <div
                    key={scene.id}
                    className="flex items-start gap-4 p-4 glass border border-border-subtle rounded-2xl group"
                  >
                    <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-accent-start/10 text-accent-start text-sm font-bold shrink-0">
                      {scene.order}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <h3 className="text-[15px] font-semibold text-text-primary truncate">
                          {scene.title}
                        </h3>
                        <span
                          className={`text-[11px] font-medium ${scene.duration > 13 ? "text-danger-text" : "text-text-tertiary"}`}
                        >
                          {scene.duration}s{scene.duration > 13 ? " ⚠" : ""}
                        </span>
                      </div>
                      {scene.description && (
                        <p className="text-[13px] text-text-secondary leading-relaxed line-clamp-2">
                          {scene.description}
                        </p>
                      )}
                      {scene.notes && (
                        <p className="text-[12px] text-text-tertiary mt-1 italic">
                          {scene.notes}
                        </p>
                      )}
                      {scene.imageFilename && (
                        <SceneThumbnail
                          projectId={projectId!}
                          filename={scene.imageFilename}
                          title={scene.title}
                          onClick={() => {
                            const ws = getWorkspaceHandle();
                            if (!ws) return;
                            ws.getDirectoryHandle(`project-${projectId}`)
                              .then((dir) =>
                                dir.getFileHandle(scene.imageFilename!),
                              )
                              .then((fh) => fh.getFile())
                              .then((file) => {
                                setPreviewImage({
                                  url: URL.createObjectURL(file),
                                  title: scene.title,
                                });
                              })
                              .catch(() => {});
                          }}
                        />
                      )}
                      {scene.videoFilename && (
                        <>
                          <SceneVideo projectId={projectId!} filename={scene.videoFilename}
                            onClick={() => {
                              const ws = getWorkspaceHandle();
                              if (!ws) return;
                              ws.getDirectoryHandle(`project-${projectId}`).then((dir) => dir.getFileHandle(scene.videoFilename!))
                                .then((fh) => fh.getFile()).then((file) => {
                                  setPreviewVideo({ url: URL.createObjectURL(file), title: scene.title });
                                }).catch(() => {});
                            }}
                          />
                          <div className="flex gap-2 mt-2">
                            <button onClick={() => handleExtractFrame(scene, "first")}
                              disabled={extractingScene === `${scene.id}-first`}
                              className="flex-1 px-2 py-1.5 text-[10px] font-medium text-text-secondary glass border border-border-subtle rounded-lg hover:text-accent-text transition-all disabled:opacity-50">
                              {extractingScene === `${scene.id}-first` ? "Extracting..." : "First Frame"}
                            </button>
                            <button onClick={() => handleExtractFrame(scene, "last")}
                              disabled={extractingScene === `${scene.id}-last`}
                              className="flex-1 px-2 py-1.5 text-[10px] font-medium text-text-secondary glass border border-border-subtle rounded-lg hover:text-accent-text transition-all disabled:opacity-50">
                              {extractingScene === `${scene.id}-last` ? "Extracting..." : "Last Frame"}
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                    <button
                      onClick={() => handleDeleteScene(scene.id)}
                      className="opacity-0 group-hover:opacity-100 px-2.5 py-1 text-[11px] font-medium text-danger-text bg-danger-bg border border-danger-border rounded-lg backdrop-blur-md hover:bg-danger-text/15 transition-all shrink-0"
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {scenes.filter(s => s.videoFilename).length >= 2 && (
            <div className="shrink-0 space-y-3">
              <button onClick={handleStitchAll} disabled={stitchProgress !== null && stitchProgress.phase !== "done"}
                className="w-full px-6 py-3.5 text-sm font-medium text-white rounded-xl btn-gradient hover:-translate-y-px transition-all disabled:opacity-50">
                {stitchProgress && stitchProgress.phase !== "done" ? (
                  stitchProgress.phase === "normalize"
                    ? `Normalizing video ${stitchProgress.current}/${stitchProgress.total}...`
                    : "Combining videos..."
                ) : stitchProgress?.phase === "done" ? "Download Complete!" : "Stitch Videos Together & Download"}
              </button>
              {stitchProgress && stitchProgress.phase !== "done" && (
                <div className="glass rounded-2xl p-4 space-y-2">
                  <div className="flex items-center justify-between text-[12px] text-text-tertiary">
                    <span>{stitchProgress.phase === "normalize" ? "Re-encoding to consistent MP4 format" : "Combining into final video"}</span>
                    <span className="font-mono">{stitchProgress.pct}%</span>
                  </div>
                  <div className="w-full h-1.5 bg-black/[0.06] rounded-full overflow-hidden">
                    <div className="h-full bg-gradient-to-r from-accent-start to-accent-end rounded-full transition-all duration-300" style={{ width: `${stitchProgress.pct}%` }} />
                  </div>
                </div>
              )}
              {stitchProgress?.phase === "done" && (
                <div className="glass rounded-2xl p-3 text-center text-[13px] text-accent-start font-medium">
                  Stitch complete! Your video is downloading...
                </div>
              )}
            </div>
          )}

          <p className="text-[12px] text-text-tertiary font-medium text-center shrink-0">
            Created{" "}
            {new Date(project.createdAt).toLocaleString(undefined, {
              month: "long",
              day: "numeric",
              year: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}
          </p>
        </div>
      </div>
      {/* Image preview modal */}
      {previewImage && (
        <div
          className="fixed inset-0 z-[400] flex items-center justify-center bg-black/60 backdrop-blur-md p-8"
          onClick={() => setPreviewImage(null)}
        >
          <div
            className="relative max-w-[90vw] max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setPreviewImage(null)}
              className="absolute -top-10 right-0 text-white/70 hover:text-white text-sm font-medium transition-colors"
            >
              Close ✕
            </button>
            <img
              src={previewImage.url}
              alt={previewImage.title}
              className="max-w-[90vw] max-h-[85vh] rounded-2xl shadow-2xl object-contain"
            />
            <p className="text-center text-white/60 text-sm mt-3">
              {previewImage.title}
            </p>
          </div>
        </div>
      )}

      {/* Video preview modal */}
      {previewVideo && (
        <div
          className="fixed inset-0 z-[400] flex items-center justify-center bg-black/60 backdrop-blur-md p-8"
          onClick={() => setPreviewVideo(null)}
        >
          <div
            className="relative max-w-[90vw] max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setPreviewVideo(null)}
              className="absolute -top-10 right-0 text-white/70 hover:text-white text-sm font-medium transition-colors"
            >
              Close ✕
            </button>
            <video
              src={previewVideo.url}
              controls
              autoPlay
              className="max-w-[90vw] max-h-[85vh] rounded-2xl shadow-2xl"
            />
            <p className="text-center text-white/60 text-sm mt-3">
              {previewVideo.title}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
