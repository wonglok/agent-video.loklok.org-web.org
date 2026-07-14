import { getWorkspaceHandle } from "./workspace";
import { fal } from "@fal-ai/client";
import { extractFrame } from "./video-utils";

export interface Scene {
  id: string;
  title: string;
  description: string;
  duration: number;
  order: number;
  notes: string;
  imageFilename?: string;
  videoFilename?: string;
}

const SCENES_DIR = "scenes";

async function getScenesDir(
  projectId: string,
): Promise<FileSystemDirectoryHandle> {
  const ws = getWorkspaceHandle();
  if (!ws) throw new Error("No workspace");
  const projectDir = await ws.getDirectoryHandle(`project-${projectId}`);
  return projectDir.getDirectoryHandle(SCENES_DIR, { create: true });
}

export async function listScenes(projectId: string): Promise<Scene[]> {
  try {
    const dir = await getScenesDir(projectId);
    const scenes: Scene[] = [];
    for await (const [name, handle] of dir) {
      if (name.endsWith(".json") && handle.kind === "file") {
        const file = await handle.getFile();
        const scene: Scene = JSON.parse(await file.text());
        scenes.push(scene);
      }
    }
    scenes.sort((a, b) => a.order - b.order);
    return scenes;
  } catch {
    return [];
  }
}

export async function createScene(
  projectId: string,
  scene: Omit<Scene, "id"> & { id?: string },
): Promise<Scene> {
  const dir = await getScenesDir(projectId);
  const full: Scene = {
    id: scene.id ?? crypto.randomUUID(),
    title: scene.title,
    description: scene.description,
    duration: scene.duration,
    order: scene.order,
    notes: scene.notes ?? "",
  };
  const fh = await dir.getFileHandle(`${full.id}.json`, { create: true });
  const w = await fh.createWritable();
  await w.write(JSON.stringify(full, null, 2));
  await w.close();
  return full;
}

export async function updateScene(
  projectId: string,
  id: string,
  updates: Partial<Omit<Scene, "id">>,
): Promise<Scene | null> {
  const dir = await getScenesDir(projectId);
  try {
    const fh = await dir.getFileHandle(`${id}.json`);
    const file = await fh.getFile();
    const existing: Scene = JSON.parse(await file.text());
    const updated: Scene = { ...existing, ...updates, id };
    const w = await fh.createWritable();
    await w.write(JSON.stringify(updated, null, 2));
    await w.close();
    return updated;
  } catch {
    return null;
  }
}

export async function deleteScene(
  projectId: string,
  id: string,
): Promise<boolean> {
  const dir = await getScenesDir(projectId);
  try {
    await dir.removeEntry(`${id}.json`);
    return true;
  } catch {
    return false;
  }
}

export async function getScene(
  projectId: string,
  id: string,
): Promise<Scene | null> {
  const dir = await getScenesDir(projectId);
  try {
    const fh = await dir.getFileHandle(`${id}.json`);
    const file = await fh.getFile();
    return JSON.parse(await file.text());
  } catch {
    return null;
  }
}

// ── createTools() — typed tool definitions with execute functions ──

export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (args: Record<string, unknown>) => Promise<string>;
}

// ── Idea file helpers ──

export async function readIdeaFile(projectId: string): Promise<string> {
  try {
    const dir = await getProjectDir(projectId);
    const fh = await dir.getFileHandle("idea.txt");
    const file = await fh.getFile();
    return file.text();
  } catch {
    return "";
  }
}

async function writeIdeaFile(projectId: string, content: string): Promise<void> {
  const dir = await getProjectDir(projectId);
  const fh = await dir.getFileHandle("idea.txt", { create: true });
  const w = await fh.createWritable();
  await w.write(content);
  await w.close();
}

export function createTools(projectId: string, apiKey?: string): ToolDef[] {
  return [
    {
      name: "read_idea",
      description: "Read the original project idea from idea.txt. Use this first to understand what the user wants before making changes.",
      parameters: { type: "object", properties: {}, required: [] },
      execute: async () => {
        const content = await readIdeaFile(projectId);
        return content || "(idea.txt is empty — ask the user for their original idea)";
      },
    },
    {
      name: "write_idea",
      description: "Write or update the original project idea to idea.txt. Use this to jot down and preserve the user's core concept, goals, and vision. Always capture the key creative direction.",
      parameters: {
        type: "object",
        properties: {
          content: { type: "string", description: "The full idea content to write. Should capture the user's original vision, goals, and creative direction." },
        },
        required: ["content"],
      },
      execute: async (args) => {
        await writeIdeaFile(projectId, args.content as string);
        return "Idea saved to idea.txt";
      },
    },
    {
      name: "list_scenes",
      description: "List all scenes in the current project, sorted by order",
      parameters: { type: "object", properties: {}, required: [] },
      execute: async () => {
        const scenes = await listScenes(projectId);
        return JSON.stringify(scenes, null, 2);
      },
    },
    {
      name: "create_scene",
      description: "Create a new scene in the project. Each scene MUST be 13 seconds or shorter. If content would be longer, split it into multiple scenes.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Scene title" },
          description: { type: "string", description: "Scene description" },
          duration: { type: "number", description: "Duration in seconds (max 13)" },
          order: { type: "number", description: "Order in the sequence" },
          notes: { type: "string", description: "Additional notes" },
        },
        required: ["title", "description", "duration", "order"],
      },
      execute: async (args) => {
        const scene = await createScene(projectId, {
          title: args.title as string,
          description: args.description as string,
          duration: args.duration as number,
          order: args.order as number,
          notes: (args.notes as string) ?? "",
        });
        return JSON.stringify(scene, null, 2);
      },
    },
    {
      name: "update_scene",
      description: "Update an existing scene",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "Scene ID" },
          title: { type: "string" },
          description: { type: "string" },
          duration: { type: "number", description: "Duration in seconds (max 13)" },
          order: { type: "number" },
          notes: { type: "string" },
        },
        required: ["id"],
      },
      execute: async (args) => {
        const scene = await updateScene(projectId, args.id as string, {
          title: args.title as string | undefined,
          description: args.description as string | undefined,
          duration: args.duration as number | undefined,
          order: args.order as number | undefined,
          notes: args.notes as string | undefined,
        });
        return scene ? JSON.stringify(scene, null, 2) : "Scene not found";
      },
    },
    {
      name: "delete_scene",
      description: "Delete a scene by ID",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "Scene ID to delete" },
        },
        required: ["id"],
      },
      execute: async (args) => {
        const ok = await deleteScene(projectId, args.id as string);
        return ok ? "Scene deleted" : "Scene not found";
      },
    },
    {
      name: "generate_scene_image",
      description: "Generate an AI image for a scene using its title and description. The image is saved to the project folder and the scene is updated with the image filename. Only call this after the scene exists.",
      parameters: {
        type: "object",
        properties: {
          scene_id: { type: "string", description: "ID of the scene to generate an image for" },
          visual_style: { type: "string", description: "Optional visual style guidance (e.g., cinematic, anime, watercolor, photorealism)" },
        },
        required: ["scene_id"],
      },
      execute: async (args) => {
        if (!apiKey) return "Error: No fal.ai API key configured. Please set it in the project settings.";

        const scene = await getScene(projectId, args.scene_id as string);
        if (!scene) return "Scene not found";

        const visualStyle = (args.visual_style as string) || "cinematic, high quality, photorealistic";
        const prompt = `Create a high-quality video scene image.

Scene: "${scene.title}"
Description: ${scene.description || "No description"}
Duration: ${scene.duration}s
Visual Style: ${visualStyle}

The image should be cinematic, well-composed, and suitable as a keyframe for this scene. Use professional lighting, clear subjects, and a strong visual hierarchy.`;

        fal.config({ credentials: apiKey });
        const result = await fal.subscribe("openai/gpt-image-2", {
          input: {
            prompt,
            quality: "medium",
            image_size: { width: 1440, height: 900 },
            num_images: 1,
            output_format: "png",
          },
          logs: true,
          onQueueUpdate: (update) => {
            if (update.status === "IN_PROGRESS") {
              update.logs.map((log) => log.message).forEach(console.log);
            }
          },
        });

        const data = result.data as { images?: { url?: string }[] };
        const imageUrl = data.images?.[0]?.url;
        if (!imageUrl) return "Error: No image URL in response";

        // Download and save to project folder
        const response = await fetch(imageUrl);
        const blob = await response.blob();
        const filename = `scene-${args.scene_id}.png`;

        const ws = getWorkspaceHandle();
        if (!ws) return "Error: No workspace";
        const dir = await ws.getDirectoryHandle(`project-${projectId}`);
        const fh = await dir.getFileHandle(filename, { create: true });
        const w = await fh.createWritable();
        await w.write(await blob.arrayBuffer());
        await w.close();

        // Update scene with image filename
        await updateScene(projectId, args.scene_id as string, { imageFilename: filename });

        return `Image generated and saved as ${filename}. Scene updated.`;
      },
    },
    {
      name: "generate_scene_video",
      description: "Generate an AI video for a scene from its image. The scene MUST already have an image (imageFilename) before calling this. Use the scene's title and description for the prompt.",
      parameters: {
        type: "object",
        properties: {
          scene_id: { type: "string", description: "ID of the scene to generate a video for. Must already have an image." },
          prompt: { type: "string", description: "Video motion prompt describing camera movement and action (e.g., 'slow orbit, cinematic lighting, subtle camera motion')" },
        },
        required: ["scene_id", "prompt"],
      },
      execute: async (args) => {
        if (!apiKey) return "Error: No fal.ai API key configured.";

        const scene = await getScene(projectId, args.scene_id as string);
        if (!scene) return "Scene not found";
        if (!scene.imageFilename) return "Error: This scene has no image yet. Generate an image first using generate_scene_image.";

        // Read the image from disk and create a data URL
        const ws = getWorkspaceHandle();
        if (!ws) return "Error: No workspace";
        const dir = await ws.getDirectoryHandle(`project-${projectId}`);
        const fh = await dir.getFileHandle(scene.imageFilename);
        const file = await fh.getFile();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });

        const videoPrompt = (args.prompt as string) ||
          `${scene.title}: ${scene.description}. Cinematic, high quality, smooth motion.`;

        fal.config({ credentials: apiKey });
        const result = await fal.subscribe("alibaba/happy-horse/v1.1/image-to-video", {
          input: {
            image_url: dataUrl,
            prompt: videoPrompt,
            resolution: "720p",
            duration: Math.min(scene.duration, 13),
          },
          logs: true,
          onQueueUpdate: (update) => {
            if (update.status === "IN_PROGRESS") {
              update.logs.map((log) => log.message).forEach(console.log);
            }
          },
        });

        const data = result.data as { video?: { url?: string } } | { url?: string };
        const videoUrl = (data as { video?: { url?: string } }).video?.url ?? (data as { url?: string }).url;
        if (!videoUrl) return "Error: No video URL in response";

        // Download and save to project folder
        const response = await fetch(videoUrl);
        const blob = await response.blob();
        const videoFilename = `scene-${args.scene_id}.mp4`;

        const videoFh = await dir.getFileHandle(videoFilename, { create: true });
        const w = await videoFh.createWritable();
        await w.write(await blob.arrayBuffer());
        await w.close();

        // Update scene with video filename
        await updateScene(projectId, args.scene_id as string, { videoFilename });

        return `Video generated and saved as ${videoFilename}. Scene updated with video.`;
      },
    },
    {
      name: "extract_first_frame",
      description: "Extract the first frame from a scene's video and save it as a PNG image. The scene must already have a video (videoFilename). The extracted image becomes the scene's image if it doesn't have one yet.",
      parameters: {
        type: "object",
        properties: {
          scene_id: { type: "string", description: "ID of the scene to extract a frame from. Must already have a video." },
        },
        required: ["scene_id"],
      },
      execute: async (args) => {
        const scene = await getScene(projectId, args.scene_id as string);
        if (!scene) return "Scene not found";
        if (!scene.videoFilename) return "Error: This scene has no video yet. Generate a video first using generate_scene_video.";

        const imageFilename = await extractFrame(projectId, scene.videoFilename, "first");
        if (!scene.imageFilename) {
          await updateScene(projectId, scene.id, { imageFilename });
        }
        return `First frame extracted and saved as ${imageFilename}. ${!scene.imageFilename ? "Scene image updated." : ""}`;
      },
    },
    {
      name: "extract_last_frame",
      description: "Extract the last frame from a scene's video and save it as a PNG image. The scene must already have a video (videoFilename). The extracted image becomes the scene's image if it doesn't have one yet.",
      parameters: {
        type: "object",
        properties: {
          scene_id: { type: "string", description: "ID of the scene to extract a frame from. Must already have a video." },
        },
        required: ["scene_id"],
      },
      execute: async (args) => {
        const scene = await getScene(projectId, args.scene_id as string);
        if (!scene) return "Scene not found";
        if (!scene.videoFilename) return "Error: This scene has no video yet. Generate a video first using generate_scene_video.";

        const imageFilename = await extractFrame(projectId, scene.videoFilename, "last");
        if (!scene.imageFilename) {
          await updateScene(projectId, scene.id, { imageFilename });
        }
        return `Last frame extracted and saved as ${imageFilename}. ${!scene.imageFilename ? "Scene image updated." : ""}`;
      },
    },
  ];
}

// ── Chat message persistence ──

export interface ChatMessage {
  role: "user" | "agent";
  text: string;
  id: string;
  timestamp: number;
}

async function getProjectDir(projectId: string): Promise<FileSystemDirectoryHandle> {
  const ws = getWorkspaceHandle();
  if (!ws) throw new Error("No workspace");
  return ws.getDirectoryHandle(`project-${projectId}`);
}

export async function loadChatMessages(projectId: string): Promise<ChatMessage[]> {
  try {
    const dir = await getProjectDir(projectId);
    const fh = await dir.getFileHandle("chat-messages.json");
    const file = await fh.getFile();
    return JSON.parse(await file.text());
  } catch {
    return [];
  }
}

export async function saveChatMessages(projectId: string, messages: ChatMessage[]): Promise<void> {
  const dir = await getProjectDir(projectId);
  const fh = await dir.getFileHandle("chat-messages.json", { create: true });
  const w = await fh.createWritable();
  await w.write(JSON.stringify(messages, null, 2));
  await w.close();
}
