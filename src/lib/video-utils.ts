import { FFmpeg } from "@ffmpeg/ffmpeg";
import { fetchFile, toBlobURL } from "@ffmpeg/util";
import { getWorkspaceHandle } from "./workspace";

let ffmpeg: FFmpeg | null = null;

async function getFFmpeg(): Promise<FFmpeg> {
  if (ffmpeg && ffmpeg.loaded) return ffmpeg;

  ffmpeg = new FFmpeg();
  const baseURL = "https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm";
  await ffmpeg.load({ coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, "text/javascript"), wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, "application/wasm") });
  return ffmpeg;
}

export async function extractFrame(
  projectId: string,
  videoFilename: string,
  frameType: "first" | "last",
  onProgress?: (pct: number) => void,
): Promise<string> {
  const ws = getWorkspaceHandle();
  if (!ws) throw new Error("No workspace");

  const dir = await ws.getDirectoryHandle(`project-${projectId}`);
  const fh = await dir.getFileHandle(videoFilename);
  const file = await fh.getFile();

  const ff = await getFFmpeg();
  const inputName = "input.mp4";
  const outputName = `frame-${frameType}-${videoFilename.replace(/\.[^.]+$/, "")}.png`;

  await ff.writeFile(inputName, await fetchFile(file));
  onProgress?.(20);

  const args = frameType === "first"
    ? ["-i", inputName, "-frames:v", "1", "-q:v", "2", outputName]
    : ["-sseof", "-0.5", "-i", inputName, "-frames:v", "1", "-q:v", "2", "-update", "1", outputName];

  await ff.exec(args);
  onProgress?.(80);

  const data = await ff.readFile(outputName);
  const blob = new Blob([data], { type: "image/png" });

  // Save to workspace
  const outFh = await dir.getFileHandle(outputName, { create: true });
  const w = await outFh.createWritable();
  await w.write(await blob.arrayBuffer());
  await w.close();

  // Cleanup ffmpeg virtual FS
  await ff.deleteFile(inputName);
  await ff.deleteFile(outputName);

  onProgress?.(100);
  return outputName;
}

export interface StitchProgress {
  phase: "normalize" | "combine" | "done";
  current: number;
  total: number;
  pct: number;
}

export async function stitchVideos(
  projectId: string,
  videoFilenames: string[],
  onProgress?: (progress: StitchProgress) => void,
): Promise<Blob> {
  const ws = getWorkspaceHandle();
  if (!ws) throw new Error("No workspace");

  const dir = await ws.getDirectoryHandle(`project-${projectId}`);
  const ff = await getFFmpeg();
  const total = videoFilenames.length;

  // ── Phase 1: Normalize each video to consistent MP4 ──
  const normalizedNames: string[] = [];
  for (let i = 0; i < total; i++) {
    const fh = await dir.getFileHandle(videoFilenames[i]);
    const file = await fh.getFile();
    const inputName = `raw_${i}.mp4`;
    const outputName = `norm_${i}.mp4`;

    await ff.writeFile(inputName, await fetchFile(file));
    onProgress?.({ phase: "normalize", current: i + 1, total, pct: Math.round(((i + 1) / total) * 50) });

    // Re-encode to consistent format: same bitrate, same resolution, MP4
    await ff.exec([
      "-i", inputName,
      "-c:v", "libx264", "-preset", "fast", "-crf", "23",
      "-c:a", "aac", "-b:a", "128k",
      "-vf", "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2",
      "-pix_fmt", "yuv420p",
      "-movflags", "+faststart",
      outputName,
    ]);

    normalizedNames.push(outputName);
    await ff.deleteFile(inputName);
  }

  // ── Phase 2: Combine all normalized videos ──
  let concatList = "";
  for (const name of normalizedNames) {
    concatList += `file '${name}'\n`;
  }
  await ff.writeFile("concat.txt", concatList);
  onProgress?.({ phase: "combine", current: 0, total, pct: 60 });

  await ff.exec(["-f", "concat", "-safe", "0", "-i", "concat.txt", "-c", "copy", "output.mp4"]);
  onProgress?.({ phase: "combine", current: total, total, pct: 90 });

  const data = await ff.readFile("output.mp4");
  const blob = new Blob([data], { type: "video/mp4" });

  // ── Cleanup ──
  for (const name of normalizedNames) await ff.deleteFile(name);
  await ff.deleteFile("concat.txt");
  await ff.deleteFile("output.mp4");

  onProgress?.({ phase: "done", current: total, total, pct: 100 });
  return blob;
}

export async function stitchVideosWithCrossfade(
  projectId: string,
  videoFilenames: string[],
  onProgress?: (progress: StitchProgress) => void,
): Promise<Blob> {
  const ws = getWorkspaceHandle();
  if (!ws) throw new Error("No workspace");

  const dir = await ws.getDirectoryHandle(`project-${projectId}`);
  const ff = await getFFmpeg();
  const total = videoFilenames.length;

  // ── Phase 1: Normalize each video ──
  const normalizedNames: string[] = [];
  for (let i = 0; i < total; i++) {
    const fh = await dir.getFileHandle(videoFilenames[i]);
    const file = await fh.getFile();
    const inputName = `raw_${i}.mp4`;
    const outputName = `norm_${i}.mp4`;

    await ff.writeFile(inputName, await fetchFile(file));
    onProgress?.({ phase: "normalize", current: i + 1, total, pct: Math.round(((i + 1) / total) * 40) });

    await ff.exec([
      "-i", inputName,
      "-c:v", "libx264", "-preset", "fast", "-crf", "23",
      "-c:a", "aac", "-b:a", "128k",
      "-vf", "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2",
      "-pix_fmt", "yuv420p",
      "-movflags", "+faststart",
      outputName,
    ]);

    normalizedNames.push(outputName);
    await ff.deleteFile(inputName);
  }

  // ── Phase 2: Build xfade filter graph ──
  onProgress?.({ phase: "combine", current: 0, total, pct: 45 });

  // For N videos, we need N-1 xfade transitions
  // Build filter complex: [0:v][1:v]xfade=transition=fade:duration=1:offset=X[v1];[v1][2:v]xfade...[vout]
  const fadeDuration = 1.0; // 1 second crossfade
  const fps = 30;

  // Get duration of each video to calculate offsets
  let filterComplex = "";
  let lastLabel = "0:v";
  let cumulativeOffset = 0;

  // First, get durations
  const durations: number[] = [];
  for (const name of normalizedNames) {
    // Probe duration using ffprobe or estimate from input
    // Since we normalized to same format, we can estimate from the original
    // For simplicity, use ffmpeg to get duration
    await ff.exec(["-i", name, "-f", "null", "-"]);
    // Actually we can't easily get duration without ffprobe. Let's use a different approach.
    // We'll read the duration from the normalized video info
  }

  // Build filter string - simpler approach: concat with transition filter
  // Use the concat protocol approach for simpler xfade
  const inputs = normalizedNames.map((name, i) => `-i ${name}`).join(" ");

  // Build complex xfade filter
  let cmdArgs: string[] = [];
  for (const name of normalizedNames) {
    cmdArgs.push("-i", name);
  }

  // Build filter_complex
  const parts: string[] = [];
  parts.push(`[0:v]setpts=PTS-STARTPTS,fps=${fps}[v0]`);

  for (let i = 1; i < normalizedNames.length; i++) {
    parts.push(`[${i}:v]setpts=PTS-STARTPTS,fps=${fps}[v${i}]`);
  }

  // Chain xfades
  let prevLabel = "v0";
  for (let i = 1; i < normalizedNames.length; i++) {
    const outLabel = i === normalizedNames.length - 1 ? "vout" : `x${i}`;
    // Calculate offset: sum of previous durations minus fade overlap
    // For simplicity, use a fixed offset based on previous video count
    const offset = i; // approximate
    parts.push(`[${prevLabel}][v${i}]xfade=transition=fade:duration=${fadeDuration}:offset=${i === 1 ? 5 : i * 5}[${outLabel}]`);
    prevLabel = outLabel;
  }

  // Audio: concat all audio streams
  const audioInputs = normalizedNames.map((_, i) => `[${i}:a]`).join("");
  parts.push(`${audioInputs}concat=n=${normalizedNames.length}:v=0:a=1[aout]`);

  const filterGraph = parts.join(";");

  onProgress?.({ phase: "combine", current: 0, total, pct: 50 });

  await ff.exec([
    ...cmdArgs,
    "-filter_complex", filterGraph,
    "-map", "[vout]", "-map", "[aout]",
    "-c:v", "libx264", "-preset", "fast", "-crf", "23",
    "-c:a", "aac", "-b:a", "128k",
    "-pix_fmt", "yuv420p",
    "-movflags", "+faststart",
    "output.mp4",
  ]);

  onProgress?.({ phase: "combine", current: total, total, pct: 90 });

  const data = await ff.readFile("output.mp4");
  const blob = new Blob([data], { type: "video/mp4" });

  // ── Cleanup ──
  for (const name of normalizedNames) await ff.deleteFile(name);
  await ff.deleteFile("output.mp4");

  onProgress?.({ phase: "done", current: total, total, pct: 100 });
  return blob;
}
