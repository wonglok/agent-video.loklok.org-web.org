import { useState, useEffect, useCallback, useRef } from "react";
import JSZip from "jszip";
import { getWorkspaceHandle, getWorkspaceName, restoreWorkspace } from "../lib/workspace";

interface Entry {
  name: string;
  kind: "file" | "directory";
  size?: number;
}

interface Column {
  entries: Entry[];
  name: string;
  selectedIndex: number;
}

// ── Helpers ──

async function getRoot(): Promise<FileSystemDirectoryHandle> {
  const ws = getWorkspaceHandle();
  if (ws) return ws;
  return navigator.storage.getDirectory();
}

async function fetchDir(root: FileSystemDirectoryHandle, path: string[]): Promise<Entry[]> {
  let current = root;
  for (const seg of path) current = await current.getDirectoryHandle(seg);
  const result: Entry[] = [];
  for await (const [name, handle] of current) result.push({ name, kind: handle.kind });
  const withSizes = await Promise.all(result.map(async (entry) => {
    if (entry.kind === "file") { try { const fh = await current.getFileHandle(entry.name); const file = await fh.getFile(); return { ...entry, size: file.size }; } catch { return entry; } }
    return entry;
  }));
  withSizes.sort((a, b) => { if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1; return a.name.localeCompare(b.name); });
  return withSizes;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function entryPath(columns: Column[], colIndex: number, entryName: string): string {
  return [...columns.slice(1, colIndex + 1).map(c => c.name), entryName].join("/");
}

export default function FilesPage() {
  const [columns, setColumns] = useState<Column[]>([{ entries: [], name: "root", selectedIndex: 0 }]);
  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState<Entry | null>(null);
  const [previewContent, setPreviewContent] = useState<string | null>(null);
  const [focusedCol, setFocusedCol] = useState(0);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [showMoveModal, setShowMoveModal] = useState(false);
  const [moveDestPath, setMoveDestPath] = useState<string[]>([]);
  const [moveDirEntries, setMoveDirEntries] = useState<Entry[]>([]);
  const [lastClickEntry, setLastClickEntry] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [source, setSource] = useState<string>("Browser Storage");
  const containerRef = useRef<HTMLDivElement>(null);
  const path = columns.slice(1).map((c) => c.name);

  const showToast = useCallback((msg: string) => { setToast(msg); setTimeout(() => setToast(null), 2500); }, []);

  useEffect(() => { (async () => { await restoreWorkspace(); const wsName = getWorkspaceName(); setSource(wsName ? `Workspace / ${wsName}` : "Browser Storage"); const root = await getRoot(); const entries = await fetchDir(root, []); setColumns([{ entries, name: wsName ?? "root", selectedIndex: 0 }]); setLoading(false); })(); }, []);

  const openDir = useCallback(async (colIndex: number, dirName: string) => {
    const newPath = [...path.slice(0, colIndex), dirName];
    const root = await getRoot();
    const entries = await fetchDir(root, newPath);
    setColumns([...columns.slice(0, colIndex + 1), { entries, name: dirName, selectedIndex: 0 }]);
    setFocusedCol(colIndex + 1);
    setPreview(null); setPreviewContent(null);
  }, [columns, path]);

  const selectFile = useCallback(async (colIndex: number, entry: Entry) => {
    const newCols = columns.map((c, i) => i === colIndex ? { ...c, selectedIndex: c.entries.indexOf(entry) } : c).slice(0, colIndex + 1);
    setColumns(newCols); setFocusedCol(colIndex); setPreview(entry);
    if (entry.kind === "file") {
      try { const root = await getRoot(); const fp = newCols.slice(1).map(c => c.name); let dir = root; for (const s of fp) dir = await dir.getDirectoryHandle(s); const fh = await dir.getFileHandle(entry.name); const file = await fh.getFile(); setPreviewContent(file.text().then(t => t.slice(0, 10_000))); } catch { setPreviewContent(Promise.resolve("[Cannot read]")); }
    } else { setPreviewContent(null); }
  }, [columns]);

  const setSelectedIndex = useCallback((colIndex: number, index: number) => { setColumns(prev => prev.map((c, i) => i === colIndex ? { ...c, selectedIndex: index } : c)); }, []);

  // Selection
  const selectAllInColumn = useCallback((colIndex: number) => {
    const col = columns[colIndex]; if (!col) return;
    setSelectedPaths(prev => { const next = new Set(prev); col.entries.forEach(e => next.add(entryPath(columns, colIndex, e.name))); return next; });
  }, [columns]);
  const deselectAll = useCallback(() => setSelectedPaths(new Set()), []);

  // Refresh columns after mutation
  const refreshAllColumns = useCallback(async () => {
    const root = await getRoot();
    const newCols: Column[] = [{ entries: await fetchDir(root, []), name: columns[0]?.name ?? "root", selectedIndex: 0 }];
    let currentPath: string[] = [];
    for (let i = 1; i < columns.length; i++) {
      const dirName = columns[i].name;
      try { let parent = root; for (const seg of currentPath) parent = await parent.getDirectoryHandle(seg); await parent.getDirectoryHandle(dirName); currentPath.push(dirName); newCols.push({ entries: await fetchDir(root, currentPath), name: dirName, selectedIndex: 0 }); } catch { break; }
    }
    return newCols;
  }, [columns]);

  const handleRemove = useCallback(async () => {
    if (selectedPaths.size === 0) return;
    if (!window.confirm(`Delete ${selectedPaths.size} item(s)? This cannot be undone.`)) return;
    const root = await getRoot();
    for (const fullPath of selectedPaths) { const segs = fullPath.split("/"); const name = segs.pop()!; try { let dir = root; for (const s of segs) dir = await dir.getDirectoryHandle(s); await dir.removeEntry(name, { recursive: true }); } catch {} }
    setSelectedPaths(new Set()); setPreview(null); setPreviewContent(null);
    const nc = await refreshAllColumns(); setColumns(nc); setFocusedCol(p => Math.min(p, nc.length - 1));
    showToast(`Deleted ${selectedPaths.size} item(s)`);
  }, [selectedPaths, refreshAllColumns, showToast]);

  // Move modal
  const openMoveModal = useCallback(async () => { if (selectedPaths.size === 0) return; const root = await getRoot(); setMoveDestPath([]); setMoveDirEntries(await fetchDir(root, [])); setShowMoveModal(true); }, [selectedPaths]);
  const navigateMoveDir = useCallback(async (dirName: string) => { const np = [...moveDestPath, dirName]; setMoveDestPath(np); setMoveDirEntries(await fetchDir(await getRoot(), np)); }, [moveDestPath]);
  const navigateMoveUp = useCallback(async () => { const np = moveDestPath.slice(0, -1); setMoveDestPath(np); setMoveDirEntries(await fetchDir(await getRoot(), np)); }, [moveDestPath]);

  const handleMove = useCallback(async () => {
    const root = await getRoot();
    for (const fullPath of selectedPaths) {
      const segs = fullPath.split("/"); const name = segs.pop()!;
      try { let sd = root; for (const s of segs) sd = await sd.getDirectoryHandle(s); let dd = root; for (const s of moveDestPath) dd = await dd.getDirectoryHandle(s);
        try { const sf = await sd.getFileHandle(name); const f = await sf.getFile(); const df = await dd.getFileHandle(name, { create: true }); const w = await df.createWritable(); await w.write(await f.arrayBuffer()); await w.close(); await sd.removeEntry(name); }
        catch { try { const ss = await sd.getDirectoryHandle(name); const ds = await dd.getDirectoryHandle(name, { create: true }); await copyDir(ss, ds); await sd.removeEntry(name, { recursive: true }); } catch {} }
      } catch {}
    }
    setSelectedPaths(new Set()); setShowMoveModal(false); setPreview(null); setPreviewContent(null);
    const nc = await refreshAllColumns(); setColumns(nc); setFocusedCol(p => Math.min(p, nc.length - 1));
    showToast(`Moved ${selectedPaths.size} item(s)`);
  }, [selectedPaths, moveDestPath, refreshAllColumns, showToast]);

  const handleZip = useCallback(async () => {
    if (selectedPaths.size === 0) return;
    const zip = new JSZip(); const root = await getRoot();
    async function addToZip(zd: JSZip, d: FileSystemDirectoryHandle, en: string) { try { const fh = await d.getFileHandle(en); zd.file(en, await fh.getFile()); } catch { try { const sd = await d.getDirectoryHandle(en); const sz = zd.folder(en)!; for await (const [n] of sd) await addToZip(sz, sd, n); } catch {} } }
    for (const fp of selectedPaths) { const s = fp.split("/"); const n = s.pop()!; let d = root; for (const seg of s) try { d = await d.getDirectoryHandle(seg); } catch { break; } await addToZip(zip, d, n); }
    const blob = await zip.generateAsync({ type: "blob" }); const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `browser-fs-backup-${Date.now()}.zip`; a.click(); URL.revokeObjectURL(url);
    setSelectedPaths(new Set()); showToast(`Zipped ${selectedPaths.size} item(s)`);
  }, [selectedPaths, showToast]);

  // Keyboard
  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if ((e.key === "Delete" || e.key === "Backspace") && selectedPaths.size > 0) { e.preventDefault(); handleRemove(); }
      else if (e.key === "a" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); selectAllInColumn(focusedCol); }
      else if (e.key === "Escape") deselectAll();
      else if (e.key === "ArrowDown") { e.preventDefault(); const col = columns[focusedCol]; if (!col) return; const i = Math.min(col.selectedIndex + 1, col.entries.length - 1); setSelectedIndex(focusedCol, i); selectFile(focusedCol, col.entries[i]); }
      else if (e.key === "ArrowUp") { e.preventDefault(); const col = columns[focusedCol]; if (!col) return; const i = Math.max(col.selectedIndex - 1, 0); setSelectedIndex(focusedCol, i); selectFile(focusedCol, col.entries[i]); }
      else if (e.key === "ArrowRight") { e.preventDefault(); const col = columns[focusedCol]; if (!col) return; const e2 = col.entries[col.selectedIndex]; if (e2?.kind === "directory") openDir(focusedCol, e2.name); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); if (focusedCol > 0) { setFocusedCol(focusedCol - 1); setPreview(null); setPreviewContent(null); } }
    }
    window.addEventListener("keydown", handleKey); return () => window.removeEventListener("keydown", handleKey);
  }, [focusedCol, columns, openDir, selectFile, setSelectedIndex, selectedPaths, handleRemove, selectAllInColumn, deselectAll]);

  useEffect(() => { document.querySelector(`[data-col="${focusedCol}"]`)?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" }); }, [focusedCol]);

  if (loading) return <div className="flex flex-col items-center justify-center py-32 text-text-tertiary text-sm gap-5"><div className="spinner" />Loading file browser</div>;

  const selectedCount = selectedPaths.size;

  return (
    <div>
      {/* Header */}
      <header className="mb-8">
        <a href="/" className="inline-flex items-center gap-2 text-sm font-medium text-text-tertiary hover:text-text-primary transition-colors mb-5">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M10 3L5 8L10 13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
          Back to Projects
        </a>
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold text-text-primary">Files</h1>
          <span className="text-[11px] font-semibold px-3 py-1 rounded-full bg-accent-start/10 text-accent-start">{source}</span>
        </div>
      </header>

      {/* Toolbar */}
      <div className="flex items-center justify-between px-4 py-2.5 mb-5 glass rounded-2xl flex-wrap gap-2">
        <div className="flex items-center gap-1 flex-wrap">
          <button onClick={() => selectAllInColumn(focusedCol)} className="px-3 py-1.5 text-[12px] font-medium text-text-secondary hover:text-text-primary hover:bg-black/[0.04] rounded-lg transition-all">Select All</button>
          <button onClick={deselectAll} disabled={selectedCount === 0} className="px-3 py-1.5 text-[12px] font-medium text-text-secondary hover:text-text-primary hover:bg-black/[0.04] rounded-lg transition-all disabled:opacity-35">Deselect</button>
          <span className="w-px h-4 bg-border-subtle mx-1" />
          <button onClick={handleRemove} disabled={selectedCount === 0} className="px-3 py-1.5 text-[12px] font-medium text-text-secondary hover:text-danger-text hover:bg-danger-bg rounded-lg transition-all disabled:opacity-35">Remove ({selectedCount})</button>
          <button onClick={openMoveModal} disabled={selectedCount === 0} className="px-3 py-1.5 text-[12px] font-medium text-text-secondary hover:text-text-primary hover:bg-black/[0.04] rounded-lg transition-all disabled:opacity-35">Move ({selectedCount})</button>
          <button onClick={handleZip} disabled={selectedCount === 0} className="px-3 py-1.5 text-[12px] font-medium text-text-secondary hover:text-text-primary hover:bg-black/[0.04] rounded-lg transition-all disabled:opacity-35">Zip ({selectedCount})</button>
        </div>
        {selectedCount > 0 && <span className="text-[12px] text-text-tertiary font-medium">{selectedCount} item{selectedCount !== 1 ? "s" : ""} selected</span>}
      </div>

      {/* Columns */}
      <div className="-mx-12 overflow-x-auto" ref={containerRef}>
        <div className="flex gap-px px-12 min-w-max h-[480px]">
          {columns.map((col, colIndex) => (
            <div key={colIndex} data-col={colIndex}
              className={`w-[220px] shrink-0 flex flex-col glass rounded-xl overflow-hidden transition-all ${colIndex === focusedCol ? "border-accent-start/40 shadow-[0_0_0_2px_rgba(167,139,250,0.1)]" : ""}`}
              onClick={() => { setFocusedCol(colIndex); const e = col.entries[col.selectedIndex]; if (e) selectFile(colIndex, e); }}>
              <div className="px-3.5 py-2.5 text-[12px] font-semibold text-text-secondary uppercase tracking-wider border-b border-border-subtle bg-black/[0.01] shrink-0">{col.name}</div>
              <div className="flex-1 overflow-y-auto py-1">
                {col.entries.map((entry, entryIndex) => {
                  const isSelected = entryIndex === col.selectedIndex && colIndex === focusedCol;
                  const p = entryPath(columns, colIndex, entry.name);
                  const isChecked = selectedPaths.has(p);
                  return (
                    <div key={entry.name}
                      className={`flex items-center gap-1.5 px-3.5 py-1.5 text-[13px] cursor-pointer select-none transition-colors ${isSelected ? "bg-accent-start/15 text-accent-text" : "text-text-primary hover:bg-black/[0.02]"}`}
                      onClick={(e) => { e.stopPropagation(); setFocusedCol(colIndex); setSelectedIndex(colIndex, entryIndex); entry.kind === "directory" ? openDir(colIndex, entry.name) : selectFile(colIndex, entry); }}
                      onDoubleClick={(e) => { e.stopPropagation(); if (entry.kind === "directory") { setSelectedIndex(colIndex, entryIndex); openDir(colIndex, entry.name); } }}>
                      <input type="checkbox" checked={isChecked} onChange={(e) => { setSelectedPaths(prev => { const next = new Set(prev); e.target.checked ? next.add(p) : next.delete(p); return next; }); }} onClick={(e) => { e.stopPropagation(); setFocusedCol(colIndex); setSelectedIndex(colIndex, entryIndex); }} className="w-3.5 h-3.5 shrink-0 accent-accent-start" />
                      <span className="w-3.5 text-[10px] text-text-tertiary text-center shrink-0">{entry.kind === "directory" ? "▸" : ""}</span>
                      <span className="flex-1 truncate">{entry.name}</span>
                      {entry.kind === "file" && entry.size !== undefined && <span className="text-[11px] text-text-tertiary font-mono shrink-0">{formatSize(entry.size)}</span>}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          {/* Preview */}
          <div className="w-[280px] shrink-0 flex flex-col glass rounded-xl overflow-hidden">
            <div className="px-3.5 py-2.5 text-[12px] font-semibold text-text-secondary uppercase tracking-wider border-b border-border-subtle bg-black/[0.01] shrink-0">Preview</div>
            <div className="flex-1 flex flex-col items-center p-8 overflow-y-auto">
              {preview ? (
                <>
                  <div className="text-5xl mb-4 opacity-80">{preview.kind === "directory" ? "📁" : "📄"}</div>
                  <div className="text-[15px] font-semibold text-text-primary text-center break-all mb-6">{preview.name}</div>
                  <div className="w-full flex flex-col gap-2">
                    <div className="flex justify-between items-center py-2 border-b border-border-subtle text-[13px] text-text-primary"><span className="font-medium text-text-tertiary">Kind</span><span>{preview.kind === "directory" ? "Folder" : "File"}</span></div>
                    {preview.size !== undefined && <div className="flex justify-between items-center py-2 border-b border-border-subtle text-[13px] text-text-primary"><span className="font-medium text-text-tertiary">Size</span><span>{formatSize(preview.size)}</span></div>}
                  </div>
                  {previewContent && <pre className="w-full mt-5 p-3.5 bg-black/[0.02] rounded-xl font-mono text-[11px] leading-relaxed text-text-secondary overflow-auto whitespace-pre-wrap break-all max-h-[200px]">{previewContent}</pre>}
                </>
              ) : (
                <div className="text-text-tertiary text-[13px] pt-16">Select a file to preview</div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Keyboard hints */}
      <p className="mt-5 text-center text-text-tertiary text-[12px]">
        <kbd className="inline-block px-1.5 py-0.5 font-mono text-[11px] bg-surface border border-border-subtle rounded shadow-sm">↑</kbd><kbd className="inline-block px-1.5 py-0.5 font-mono text-[11px] bg-surface border border-border-subtle rounded shadow-sm">↓</kbd> Navigate &nbsp;
        <kbd className="inline-block px-1.5 py-0.5 font-mono text-[11px] bg-surface border border-border-subtle rounded shadow-sm">←</kbd><kbd className="inline-block px-1.5 py-0.5 font-mono text-[11px] bg-surface border border-border-subtle rounded shadow-sm">→</kbd> Columns &nbsp;
        <kbd className="inline-block px-1.5 py-0.5 font-mono text-[11px] bg-surface border border-border-subtle rounded shadow-sm">Space</kbd> Select &nbsp;
        <kbd className="inline-block px-1.5 py-0.5 font-mono text-[11px] bg-surface border border-border-subtle rounded shadow-sm">⌘A</kbd> All &nbsp;
        <kbd className="inline-block px-1.5 py-0.5 font-mono text-[11px] bg-surface border border-border-subtle rounded shadow-sm">⌫</kbd> Delete
      </p>

      {/* Toast */}
      {toast && <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-[400] px-6 py-2.5 text-[13px] font-medium text-white bg-text-primary rounded-2xl shadow-lg animate-[toast-in_0.3s_ease,toast-out_0.3s_2.2s_ease_forwards]">{toast}</div>}

      {/* Move Modal */}
      {showMoveModal && (
        <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/25 backdrop-blur-sm" onClick={() => setShowMoveModal(false)}>
          <div className="w-[500px] max-w-[90vw] max-h-[80vh] bg-white rounded-3xl border border-border-subtle shadow-xl flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-5">
              <h2 className="text-base font-semibold text-text-primary">Move to...</h2>
              <button onClick={() => setShowMoveModal(false)} className="px-4 py-2 text-[13px] font-medium text-text-secondary bg-black/[0.04] rounded-xl backdrop-blur-md hover:bg-black/[0.08] transition-all">Cancel</button>
            </div>
            <div className="flex items-center gap-0.5 px-6 pb-3 text-[13px] flex-wrap border-b border-border-subtle">
              <button onClick={() => { setMoveDestPath([]); getRoot().then(r => fetchDir(r, [])).then(setMoveDirEntries); }} className="px-1.5 py-0.5 text-[13px] font-medium text-accent-text rounded hover:bg-accent-start/10 transition-all">root</button>
              {moveDestPath.map((seg, i) => (
                <span key={i}><span className="text-text-tertiary mx-0.5 text-[12px]">/</span>
                  <button onClick={() => { const np = moveDestPath.slice(0, i + 1); setMoveDestPath(np); getRoot().then(r => fetchDir(r, np)).then(setMoveDirEntries); }} className="px-1.5 py-0.5 text-[13px] font-medium text-accent-text rounded hover:bg-accent-start/10 transition-all">{seg}</button>
                </span>
              ))}
            </div>
            <div className="flex-1 overflow-y-auto px-6 py-2 min-h-[150px] max-h-[300px]">
              {moveDestPath.length > 0 && (
                <div className="flex items-center gap-1.5 px-3.5 py-1.5 text-[13px] cursor-pointer text-text-secondary hover:bg-black/[0.02] rounded-lg transition-colors" onClick={navigateMoveUp}>
                  <span className="w-3.5 text-[10px] text-text-tertiary text-center">▸</span><span>..</span>
                </div>
              )}
              {moveDirEntries.filter(e => e.kind === "directory").map(entry => (
                <div key={entry.name} className="flex items-center gap-1.5 px-3.5 py-1.5 text-[13px] cursor-pointer text-text-primary hover:bg-black/[0.02] rounded-lg transition-colors" onClick={() => navigateMoveDir(entry.name)}>
                  <span className="w-3.5 text-[10px] text-text-tertiary text-center">▸</span><span>{entry.name}</span>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between px-6 py-4 border-t border-border-subtle bg-black/[0.01]">
              <span className="text-[12px] text-text-tertiary font-medium max-w-[280px] truncate">Destination: {moveDestPath.length === 0 ? "root" : moveDestPath.join(" / ")}</span>
              <button onClick={handleMove} className="px-5 py-2.5 text-sm font-medium text-white rounded-xl btn-gradient hover:-translate-y-px transition-all">Move {selectedCount} item{selectedCount !== 1 ? "s" : ""} Here</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

async function copyDir(src: FileSystemDirectoryHandle, dst: FileSystemDirectoryHandle): Promise<void> {
  for await (const [name, handle] of src) {
    if (handle.kind === "file") { const file = await handle.getFile(); const df = await dst.getFileHandle(name, { create: true }); const w = await df.createWritable(); await w.write(await file.arrayBuffer()); await w.close(); }
    else { const ss = await src.getDirectoryHandle(name); const ds = await dst.getDirectoryHandle(name, { create: true }); await copyDir(ss, ds); }
  }
}
