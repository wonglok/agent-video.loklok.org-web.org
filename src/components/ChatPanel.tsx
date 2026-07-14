import { useState, useRef, useEffect } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { fal } from "@fal-ai/client";
import { tryAcquireLock, releaseLock } from "../lib/instance";
import { useStore } from "../stores/store";
import { createTools, loadChatMessages, saveChatMessages, listScenes, readIdeaFile, type ToolDef } from "../lib/scene-tools";
import type { LockData } from "../lib/instance";

interface ChatMessage {
  role: "user" | "agent" | "tool";
  text: string;
  id: string;
}

interface ToolProgress {
  callId: string;
  name: string;
  arguments: Record<string, unknown>;
  result?: string;
  error?: string;
  status: "running" | "done" | "error";
}

const MAX_TOOL_ROUNDS = 500;

export default function ChatPanel({ projectId }: { projectId: string }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [processing, setProcessing] = useState(false);
  const [blockedBy, setBlockedBy] = useState<LockData | null>(null);
  const [toolProgress, setToolProgress] = useState<ToolProgress[]>([]);
  const [showResetModal, setShowResetModal] = useState(false);
  const instanceColor = useStore((s) => s.instanceColor);
  const instanceId = useStore((s) => s.instanceId);
  const falAiKey = useStore((s) => s.settings.falAiKey);
  const projects = useStore((s) => s.projects);
  const bottomRef = useRef<HTMLDivElement>(null);
  const project = projects.find((p) => p.id === projectId);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, toolProgress]);

  // Load persisted chat messages on mount
  useEffect(() => {
    (async () => {
      const saved = await loadChatMessages(projectId);
      if (saved.length > 0) {
        setMessages(saved.map((m) => ({ role: m.role as "user" | "agent", text: m.text, id: m.id })));
      }
    })();
  }, [projectId]);

  // Persist chat messages whenever they change
  useEffect(() => {
    if (messages.length === 0) return;
    const persistable = messages
      .filter((m) => m.role === "user" || m.role === "agent")
      .map((m) => ({ role: m.role as "user" | "agent", text: m.text, id: m.id, timestamp: Date.now() }));
    saveChatMessages(projectId, persistable);
  }, [messages, projectId]);

  async function buildSystemPrompt(tools: ToolDef[]): Promise<string> {
    const [idea, scenes] = await Promise.all([
      readIdeaFile(projectId).catch(() => ""),
      listScenes(projectId).catch(() => []),
    ]);

    const sceneSummary = scenes.length > 0
      ? scenes.map((s) => `  - [${s.id}] ${s.title} (order: ${s.order}, duration: ${s.duration}s): ${s.description || "no description"}`).join("\n")
      : "  (none)";

    const toolDescriptions = tools
      .map((t) => `- ${t.name}: ${t.description}\n  Parameters: ${JSON.stringify(t.parameters)}`)
      .join("\n");

    return `You are a creative video production agent. You help users plan and manage video projects by managing ideas and scenes.

## Current Project State (from disk)
Name: "${project?.name ?? "Untitled"}"
Description: ${project?.description ?? "No description"}

Original Idea:
${idea || "(not yet captured — ask the user for their vision)"}

Scenes:
${sceneSummary}

## Available Tools

${toolDescriptions}

## How to Use Tools

When you need to use a tool, output it as a fenced JSON block:

\`\`\`tool
{"tool": "tool_name", "arguments": {...}}
\`\`\`

You can call multiple tools in one message by including multiple tool blocks.

## Guidelines

- Be concise and helpful. Default to 2-4 sentences when responding.
- When the user shares their project idea, ALWAYS use read_idea first to check what's already saved, then use write_idea to preserve their vision. The idea file is the single source of truth for the project's creative direction.
- **CRITICAL**: Each scene MUST be 13 seconds or shorter. Never create a scene with duration > 13. If a script segment would be longer, split it into multiple scenes.
- When the user provides a script or story, extract scenes using create_scene for each one. First use list_scenes to check what already exists.
- Use generate_scene_image to create AI-generated keyframe images for scenes. You can specify a visual_style to guide the generation (e.g., cinematic, anime, watercolor, photorealism, oil painting, blueprint). The scene must have an image before generating a video.
- Use generate_scene_video to create an AI video from a scene's image. The scene MUST already have an image. Provide a prompt describing the camera movement and action. Always check list_scenes first to confirm the scene has an imageFilename.
- Use extract_first_frame or extract_last_frame to extract frames from a video as PNG images. The scene must already have a video. This is useful for getting thumbnail images from generated videos.
- For destructive actions (delete), always ask for confirmation.
- When showing scene IDs to the user, also show the scene title.
- If the user seems new, guide them through: capture idea → create scenes → review → refine.`;
  }

  function parseToolCalls(content: string): { tool: string; arguments: Record<string, unknown> }[] {
    const calls: { tool: string; arguments: Record<string, unknown> }[] = [];
    const regex = /```tool\n([\s\S]*?)```/g;
    let match;
    while ((match = regex.exec(content)) !== null) {
      try {
        const parsed = JSON.parse(match[1].trim());
        if (parsed.tool) calls.push({ tool: parsed.tool, arguments: parsed.arguments || {} });
      } catch {}
    }
    return calls;
  }

  function stripToolBlocks(content: string): string {
    return content.replace(/```tool\n[\s\S]*?```/g, "").trim();
  }

  interface LLMMessage { role: "system" | "user" | "assistant" | "tool"; content: string; tool_call_id?: string; }

  async function callLLM(messages: LLMMessage[]): Promise<string> {
    fal.config({ credentials: falAiKey });
    const result = await fal.subscribe("openrouter/router/openai/v1/chat/completions", {
      input: {
        model: "deepseek/deepseek-v4-pro",
        messages: messages as unknown as Record<string, unknown>[],
        max_tokens: 2048,
        temperature: 0.7,
      },
      logs: true,
      onQueueUpdate: (update) => {
        if (update.status === "IN_PROGRESS") {
          update.logs.map((log) => log.message).forEach(console.log);
        }
      },
    });
    const data = result.data as { choices: { message: { content: string } }[] };
    return data.choices[0].message.content;
  }

  async function runAgenticLoop(chatHistory: { role: "user" | "agent"; content: string }[], onToolProgress: (tp: ToolProgress) => void): Promise<{ text: string; toolCalls: { name: string; arguments: Record<string, unknown>; result: string }[] }> {
    const tools = createTools(projectId, falAiKey);
    const toolMap = new Map<string, ToolDef>(tools.map((t) => [t.name, t]));
    const messages: LLMMessage[] = [{ role: "system", content: await buildSystemPrompt(tools) }];

    // Add conversation history (last 20)
    const recentHistory = chatHistory.slice(-20);
    for (const msg of recentHistory) {
      messages.push({ role: msg.role === "user" ? "user" : "assistant", content: msg.content });
    }

    const allToolCalls: { name: string; arguments: Record<string, unknown>; result: string }[] = [];

    let round = 0;
    while (round < MAX_TOOL_ROUNDS) {
      round++;
      const responseText = await callLLM(messages);
      const toolCalls = parseToolCalls(responseText);

      if (toolCalls.length === 0) {
        return { text: stripToolBlocks(responseText), toolCalls: allToolCalls };
      }

      messages.push({ role: "assistant", content: responseText });

      for (const tc of toolCalls) {
        const tool = toolMap.get(tc.tool);
        if (!tool) {
          const errMsg = `Error: unknown tool "${tc.tool}". Available: ${tools.map((t) => t.name).join(", ")}.`;
          messages.push({ role: "tool", content: errMsg, tool_call_id: tc.tool });
          allToolCalls.push({ name: tc.tool, arguments: tc.arguments, result: "" });
          continue;
        }

        const callId = crypto.randomUUID();
        onToolProgress({ callId, name: tc.tool, arguments: tc.arguments, status: "running" });

        try {
          const result = await tool.execute(tc.arguments);
          messages.push({ role: "tool", content: result, tool_call_id: tc.tool });
          allToolCalls.push({ name: tc.tool, arguments: tc.arguments, result });
          onToolProgress({ callId, name: tc.tool, arguments: tc.arguments, result, status: "done" });
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : "Unknown error";
          messages.push({ role: "tool", content: `Error: ${errMsg}`, tool_call_id: tc.tool });
          allToolCalls.push({ name: tc.tool, arguments: tc.arguments, result: "" });
          onToolProgress({ callId, name: tc.tool, arguments: tc.arguments, result: "", error: errMsg, status: "error" });
        }
      }

      // Rebuild system prompt with updated context
      messages[0] = { role: "system", content: await buildSystemPrompt(tools) };
    }

    // Max rounds — ask for summary
    messages.push({ role: "user", content: "Summarize what was accomplished in a brief message." });
    const finalText = await callLLM(messages);
    return { text: finalText, toolCalls: allToolCalls };
  }

  async function handleSend() {
    const text = input.trim();
    if (!text || processing) return;
    setInput("");
    const userMsg: ChatMessage = { role: "user", text, id: crypto.randomUUID() };
    const newMessages = [...messages, userMsg];
    setMessages(newMessages);

    const blocked = await tryAcquireLock(projectId);
    if (blocked) { setBlockedBy(blocked); return; }

    setBlockedBy(null);
    setProcessing(true);
    setToolProgress([]);

    const chatHistory = newMessages
      .filter((m) => m.role === "user" || m.role === "agent")
      .map((m) => ({ role: m.role as "user" | "agent", content: m.text }));

    const agentId = crypto.randomUUID();

    try {
      const response = await runAgenticLoop(chatHistory, (tp) => {
        setToolProgress((prev) => {
          const idx = prev.findIndex((p) => p.callId === tp.callId);
          if (idx >= 0) {
            const updated = [...prev];
            updated[idx] = tp;
            return updated;
          }
          return [...prev, tp];
        });
      });

      // Build final agent message text
      let agentText = response.text;
      if (response.toolCalls.length > 0 && !agentText) {
        agentText = "Done. Check your scenes.";
      }

      setMessages((prev) => [...prev, { role: "agent", text: agentText, id: agentId }]);
    } catch {
      setMessages((prev) => [...prev, { role: "agent", text: "Error. Check your fal.ai API key.", id: agentId }]);
    }

    await releaseLock(projectId);
    setProcessing(false);
    setToolProgress([]);
  }

  return (
    <div className="flex-1 flex flex-col glass rounded-3xl overflow-hidden">
      <div className="flex items-center gap-2.5 px-5 py-3.5 border-b border-border-subtle text-sm font-semibold text-text-primary bg-black/[0.015] shrink-0">
        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: instanceColor, boxShadow: `0 0 6px ${instanceColor}` }} />
        Agent Chat
        <div className="ml-auto flex items-center gap-2">
          <button
            onClick={() => setShowResetModal(true)}
            className="px-2.5 py-1 text-[10px] font-medium text-text-tertiary hover:text-danger-text bg-black/[0.03] hover:bg-danger-bg rounded-lg transition-all"
            title="Reset chat"
          >
            Reset
          </button>
          <span className="font-mono text-[11px] font-medium text-text-tertiary">{instanceId.slice(0, 8)}</span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-5 flex flex-col gap-3">
        {messages.length === 0 && (
          <div className="text-center py-12 text-text-tertiary text-sm">
            <p>Ask the agent anything about your video project.</p>
            <p className="text-[13px] mt-2">Try: "Create scenes from this script..." or "List all scenes"</p>
          </div>
        )}

        {messages.map((msg) => (
          <div key={msg.id} className={`max-w-[85%] ${msg.role === "user" ? "self-end" : msg.role === "tool" ? "self-center" : "self-start"}`}>
            <div className={`px-4 py-3 rounded-2xl text-sm leading-relaxed ${msg.role === "user" ? "bg-gradient-to-br from-accent-start to-accent-end text-white rounded-br whitespace-pre-wrap" : msg.role === "tool" ? "bg-white/80 border border-border-subtle rounded-2xl text-text-secondary text-xs whitespace-pre-wrap" : "bg-black/[0.04] text-text-primary rounded-bl chat-markdown"}`}>
              {msg.role === "agent" ? (
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.text}</ReactMarkdown>
              ) : (
                msg.text
              )}
            </div>
          </div>
        ))}

        {/* Tool progress indicators */}
        {toolProgress.map((tp) => (
          <div key={tp.callId} className="self-center flex items-center gap-2 px-3 py-1.5 text-xs text-text-tertiary bg-white/50 border border-border-subtle rounded-xl">
            {tp.status === "running" ? (
              <span className="spinner w-3 h-3 border-2" />
            ) : tp.status === "error" ? (
              <span className="text-danger-text">✗</span>
            ) : (
              <span className="text-accent-start">✓</span>
            )}
            <span>{tp.name}</span>
            {tp.status === "error" && <span className="text-danger-text truncate max-w-[200px]">{tp.error}</span>}
          </div>
        ))}

        {/* Thinking indicator */}
        {processing && (
          <div className="self-start px-4 py-3.5 bg-black/[0.04] rounded-2xl rounded-bl flex items-center gap-1">
            <span className="chat-typing-dot w-[7px] h-[7px] rounded-full bg-text-tertiary" />
            <span className="chat-typing-dot w-[7px] h-[7px] rounded-full bg-text-tertiary" />
            <span className="chat-typing-dot w-[7px] h-[7px] rounded-full bg-text-tertiary" />
          </div>
        )}

        {blockedBy && (
          <div className="self-center flex items-center gap-2 px-4 py-2 text-[13px] text-text-secondary bg-white/80 border border-border-subtle rounded-2xl">
            <span className="w-3.5 h-3.5 rounded-full shrink-0 lock-banner-dot" style={{ background: blockedBy.color, boxShadow: `0 0 8px ${blockedBy.color}` }} />
            Locked by {blockedBy.instanceId.slice(0, 8)}
            <button onClick={() => setBlockedBy(null)} className="ml-2 px-2.5 py-1 text-xs font-medium bg-black/[0.04] rounded-lg hover:bg-black/[0.08] transition-all">Dismiss</button>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <div className="flex gap-2.5 px-5 py-4 border-t border-border-subtle bg-black/[0.01]">
        <textarea value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSend(); } }} placeholder="Ask the agent..." rows={2} disabled={processing}
          className="flex-1 min-h-[44px] max-h-[100px] px-3.5 py-2.5 text-sm border border-border-subtle rounded-xl bg-white/70 resize-none outline-none backdrop-blur-md focus:border-border-focus transition-all disabled:opacity-50" />
        <button onClick={handleSend} disabled={processing || !input.trim()} className="px-5 py-2.5 text-sm font-medium text-white rounded-xl btn-gradient hover:-translate-y-px disabled:opacity-50 shrink-0 self-end">Send</button>
      </div>

      {/* Reset confirmation modal */}
      {showResetModal && (
        <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/20 backdrop-blur-sm" onClick={() => setShowResetModal(false)}>
          <div className="glass rounded-3xl p-8 max-w-sm mx-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-semibold text-text-primary mb-3">Clear Chat History</h3>
            <p className="text-sm text-text-secondary leading-relaxed mb-6">
              This will permanently delete all chat messages for this project. This action cannot be undone.
            </p>
            <div className="flex gap-3 justify-end">
              <button onClick={() => setShowResetModal(false)} className="px-5 py-2 text-[13px] font-medium text-text-secondary glass border border-border-subtle rounded-2xl btn-glass hover:text-text-primary transition-all">
                Cancel
              </button>
              <button onClick={() => { setMessages([]); saveChatMessages(projectId, []); setShowResetModal(false); }}
                className="px-5 py-2 text-[13px] font-medium text-white bg-danger-text rounded-2xl hover:bg-danger-text/90 transition-all">
                Clear All
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
