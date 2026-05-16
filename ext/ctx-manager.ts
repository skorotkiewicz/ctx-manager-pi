/**
 * Context-Manage Extension
 *
 * Fine-grained conversation context management:
 * - List recent messages
 * - Remove individual messages by index, role, or content match
 * - Remove complete user↔assistant pairs
 * - Compact context on demand
 * - Optionally remove from persistent session history (best-effort; depends on platform API support)
 */

import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";
import { Type } from "@sinclair/typebox";

type ContextRole = "user" | "assistant" | "system" | "tool_call" | "tool_result" | "custom";

interface ContextEntry {
  type: string;
  role?: ContextRole;
  content?: string;
  customType?: string;
  data?: unknown;
}

interface RemovalRecord {
  action: "remove";
  indices: number[];
  fromHistory: boolean;
  timestamp: number;
}

interface CompactRecord {
  action: "compact";
  instructions?: string;
  timestamp: number;
}

function getRole(entry: ContextEntry): ContextRole {
  if (entry.type === "user") return "user";
  if (entry.type === "assistant") return "assistant";
  if (entry.type === "system") return "system";
  if (entry.type === "tool_call") return "tool_call";
  if (entry.type === "tool_result") return "tool_result";
  if (entry.type === "custom" && entry.customType) {
    const ct = entry.customType as ContextRole;
    if (ct !== "custom") return ct;
  }
  if (entry.role) return entry.role as ContextRole;

  // Platform wraps conversation messages in { type: "message", message: { role, content } }
  const nestedMsg = (entry as any).message;
  if (nestedMsg && typeof nestedMsg === "object") {
    const nestedRole = nestedMsg.role;
    if (typeof nestedRole === "string" && ["user", "assistant", "system", "tool_call", "tool_result"].includes(nestedRole)) {
      return nestedRole as ContextRole;
    }
  }

  // Try nested data for metadata
  const data = entry.data as any;
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const dataMsg = data.message;
    if (dataMsg && typeof dataMsg === "object") {
      const msgRole = dataMsg.role;
      if (typeof msgRole === "string" && ["user", "assistant", "system", "tool_call", "tool_result"].includes(msgRole)) {
        return msgRole as ContextRole;
      }
    }
    for (const key of ["role", "type", "customType", "kind", "actor"]) {
      const val = data[key];
      if (typeof val === "string" && ["user", "assistant", "system", "tool_call", "tool_result"].includes(val)) {
        return val as ContextRole;
      }
    }
  }

  return "custom";
}

function getText(entry: ContextEntry): string {
  if (typeof entry.content === "string") return entry.content;

  // Handle array content (e.g., OpenAI-style content parts)
  if (Array.isArray(entry.content)) {
    return entry.content.map((part: any) => {
      if (typeof part === "string") return part;
      if (part?.text) return part.text;
      if (part?.content) return part.content;
      return "";
    }).filter(Boolean).join(" ");
  }

  // Platform wraps conversation messages in { type: "message", message: { role, content } }
  const nestedMsg = (entry as any).message;
  if (nestedMsg && typeof nestedMsg === "object") {
    if (typeof nestedMsg.content === "string") return nestedMsg.content;
    if (typeof nestedMsg.text === "string") return nestedMsg.text;
    if (Array.isArray(nestedMsg.content)) {
      return nestedMsg.content.map((part: any) => {
        if (typeof part === "string") return part;
        if (part?.text) return part.text;
        if (part?.content) return part.content;
        return "";
      }).filter(Boolean).join(" ");
    }
    return JSON.stringify(nestedMsg);
  }

  if (typeof entry.data === "string") return entry.data;

  if (entry.data && typeof entry.data === "object") {
    const data = entry.data as any;
    if (typeof data.content === "string") return data.content;
    if (typeof data.text === "string") return data.text;
    if (typeof data.message === "string") return data.message;
    if (data.message && typeof data.message === "object") {
      if (typeof data.message.content === "string") return data.message.content;
      if (typeof data.message.text === "string") return data.message.text;
      if (Array.isArray(data.message.content)) {
        return data.message.content.map((part: any) => {
          if (typeof part === "string") return part;
          if (part?.text) return part.text;
          if (part?.content) return part.content;
          return "";
        }).filter(Boolean).join(" ");
      }
    }
    if (Array.isArray(data.content)) {
      return data.content.map((part: any) => {
        if (typeof part === "string") return part;
        if (part?.text) return part.text;
        if (part?.content) return part.content;
        return "";
      }).filter(Boolean).join(" ");
    }
    return JSON.stringify(data);
  }

  if (typeof (entry as any).text === "string") return (entry as any).text;
  if (typeof (entry as any).message === "string") return (entry as any).message;

  return "";
}

function getPreview(entry: ContextEntry, maxLen = 120): string {
  let text = getText(entry);
  text = text.replace(/\s+/g, " ").trim();
  if (text.length > maxLen) {
    text = text.slice(0, maxLen - 3) + "...";
  }
  if (text) return text;

  // Structural fallback for debugging — show raw shape when extraction fails
  try {
    const raw = JSON.stringify(entry);
    if (raw && raw !== "{}") {
      const hint = raw.replace(/\s+/g, " ").trim();
      if (hint.length > maxLen) {
        return hint.slice(0, maxLen - 3) + "...";
      }
      return hint;
    }
  } catch {
    // ignore circular reference or other stringify failures
  }

  return "(no preview)";
}

export default function (pi: ExtensionAPI) {
  // ========================
  // TOOL: context_list
  // ========================
  pi.registerTool({
    name: "context_list",
    label: "List Context Messages",
    description: "List recent messages in the current context window with index, role, and preview.",
    parameters: Type.Object({
      count: Type.Optional(Type.Number({ description: "Number of recent messages to list (default: 10, max: 50)" })),
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const branch = ctx.sessionManager?.getBranch?.() || [];
      const count = Math.min(Math.max(params.count || 10, 1), 50);

      const entries: ContextEntry[] = branch.slice(-count);
      const total = branch.length;

      const lines = entries.map((entry, i) => {
        const absIndex = total - entries.length + i;
        const relIndex = entries.length - 1 - i;
        const role = getRole(entry);
        const preview = getPreview(entry);
        return `**[${relIndex}]** (abs #${absIndex}) | **${role}** | ${preview}`;
      }).reverse(); // show newest last for readability

      const output = [
        `\u2261 Recent context messages (last ${entries.length} of ${total}):`,
        "",
        ...lines,
        "",
        "_Use `indexFromEnd` (e.g. 0=last, 1=2nd last) when calling context_remove._",
      ].join("\n");

      return {
        content: [{ type: "text", text: output }],
        details: { total, listed: entries.length },
      };
    },
  });

  // ========================
  // TOOL: context_remove
  // ========================
  pi.registerTool({
    name: "context_remove",
    label: "Remove Context Message",
    description: "Remove one or more messages from the context window by index, role, or content match.",
    parameters: Type.Object({
      indexFromEnd: Type.Optional(Type.Number({ description: "Index from end: 0=last, 1=2nd last, etc." })),
      role: Type.Optional(Type.String({ description: "Role to match: user, assistant, system, tool_call, tool_result" })),
      contentMatch: Type.Optional(Type.String({ description: "Substring to match in message content" })),
      fromHistory: Type.Optional(Type.Boolean({ description: "Also remove from persistent session history (default: false)" })),
      removePair: Type.Optional(Type.Boolean({ description: "If removing a user/assistant message, also remove the paired response/request (default: false)" })),
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const branch = ctx.sessionManager?.getBranch?.() || [];
      const total = branch.length;
      const removed: number[] = [];
      const reasons: string[] = [];

      // --- Safety: never remove the very last entry (the current instruction) ---
      const lastIndex = total - 1;

      // --- Strategy 1: exact index ---
      if (params.indexFromEnd !== undefined) {
        const target = total - 1 - params.indexFromEnd;
        if (target < 0 || target >= total) {
          return {
            content: [{ type: "text", text: `\u2717 Index ${params.indexFromEnd} from end is out of range (total: ${total}).` }],
            details: { error: "index out of range" },
          };
        }
        if (target === lastIndex) {
          return {
            content: [{ type: "text", text: "\u2717 Cannot remove the current instruction (last message) without explicit confirmation." }],
            details: { error: "cannot remove current instruction" },
          };
        }

        const entry = branch[target] as ContextEntry;
        const role = getRole(entry);

        // Protect system
        if (role === "system") {
          return {
            content: [{ type: "text", text: "\u2717 Cannot remove system messages." }],
            details: { error: "protected entry: system" },
          };
        }

        // Protect tool pairs
        if (role === "tool_call" || role === "tool_result") {
          return {
            content: [{ type: "text", text: "\u2717 Cannot remove individual tool_call or tool_result messages. Use removePair or target the associated user/assistant message instead." }],
            details: { error: "protected entry: tool pair" },
          };
        }

        removed.push(target);
        reasons.push(`index ${params.indexFromEnd} from end (#${target})`);

        // Pair removal
        if (params.removePair) {
          const pairIndex = findPairedIndex(branch, target, role);
          if (pairIndex !== -1 && pairIndex !== lastIndex && !removed.includes(pairIndex)) {
            const pairRole = getRole(branch[pairIndex] as ContextEntry);
            if (pairRole !== "system" && pairRole !== "tool_call" && pairRole !== "tool_result") {
              removed.push(pairIndex);
              reasons.push(`paired ${pairRole} at #${pairIndex}`);
            }
          }
        }
      }

      // --- Strategy 2: role + content match ---
      else if (params.role || params.contentMatch) {
        // Search from end, skip last (current instruction)
        let found = -1;
        for (let i = total - 2; i >= 0; i--) {
          const entry = branch[i] as ContextEntry;
          const role = getRole(entry);

          if (params.role && role !== params.role) continue;

          const text = getText(entry).toLowerCase();
          const match = (params.contentMatch !== undefined && params.contentMatch !== "")
            ? text.includes(params.contentMatch.toLowerCase())
            : true;
          if (!match) continue;

          found = i;
          break;
        }

        if (found === -1) {
          const rolePart = params.role ? `role='${params.role}'` : "";
          const contentPart = params.contentMatch ? `contentMatch='${params.contentMatch}'` : "";
          const matchDesc = [rolePart, contentPart].filter(Boolean).join(" and ");
          return {
            content: [{ type: "text", text: `\u2717 No message found matching ${matchDesc}.` }],
            details: { error: "no match" },
          };
        }

        const foundRole = getRole(branch[found] as ContextEntry);
        if (foundRole === "system") {
          return {
            content: [{ type: "text", text: "\u2717 Cannot remove system messages." }],
            details: { error: "protected entry: system" },
          };
        }
        if (foundRole === "tool_call" || foundRole === "tool_result") {
          return {
            content: [{ type: "text", text: "\u2717 Cannot remove individual tool_call or tool_result messages." }],
            details: { error: "protected entry: tool pair" },
          };
        }

        removed.push(found);
        reasons.push(`${foundRole} matching '${params.contentMatch}' at #${found}`);

        if (params.removePair) {
          const pairIndex = findPairedIndex(branch, found, foundRole);
          if (pairIndex !== -1 && pairIndex !== lastIndex && !removed.includes(pairIndex)) {
            const pairRole = getRole(branch[pairIndex] as ContextEntry);
            if (pairRole !== "system" && pairRole !== "tool_call" && pairRole !== "tool_result") {
              removed.push(pairIndex);
              reasons.push(`paired ${pairRole} at #${pairIndex}`);
            }
          }
        }
      }

      else {
        return {
          content: [{ type: "text", text: "\u2717 Provide at least one of: `indexFromEnd`, `role`, or `contentMatch`." }],
          details: { error: "missing parameters" },
        };
      }

      // Sort indices descending so we can remove from end without shifting
      removed.sort((a, b) => b - a);

      // Record removals in session state.
      // NOTE: fromHistory=true is recorded as intent. True deletion from persistent
      // storage depends on platform API support beyond read-only getBranch().
      const record: RemovalRecord = {
        action: "remove",
        indices: removed,
        fromHistory: params.fromHistory || false,
        timestamp: Date.now(),
      };
      pi.appendEntry("context-manage", record);

      // Build filtered branch (in-memory representation)
      const filtered = branch.filter((_, i) => !removed.includes(i));

      // Attempt to apply the filtered branch back to the session manager.
      // This is a best-effort operation: the PI platform may or may not
      // expose a writable branch API beyond the read-only getBranch().
      const applied = !!(ctx.sessionManager as any)?.setBranch?.(filtered);

      const removedRoles = removed.map(i => getRole(branch[i] as ContextEntry));
      const msg = [
        applied ? `\u2713 Removed ${removed.length} message(s):` : `\u26a0 Recorded removal of ${removed.length} message(s) (platform did not apply):`,
        ...removed.map((i, idx) => `- #${i} (${removedRoles[idx]}) — ${getPreview(branch[i] as ContextEntry, 60)}`),
        "",
        params.fromHistory
          ? "_Marked for removal from active context and persistent history._"
          : "_Marked for removal from active context only._",
        `\n_Context now has ${filtered.length} messages (was ${total})._`,
      ].join("\n");

      return {
        content: [{ type: "text", text: msg }],
        details: { removed, fromHistory: params.fromHistory || false, newLength: filtered.length, applied },
      };
    },
  });

  // ========================
  // TOOL: context_compact
  // ========================
  pi.registerTool({
    name: "context_compact",
    label: "Compact Context",
    description: "Compact the current context with custom instructions, keeping only essential information.",
    parameters: Type.Object({
      instructions: Type.Optional(Type.String({ description: "Custom instructions for what to keep during compaction" })),
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const instructions = params.instructions || "Keep only the essential decisions, file names, and current state. Remove intermediate reasoning and duplicate information.";

      const record: CompactRecord = {
        action: "compact",
        instructions,
        timestamp: Date.now(),
      };
      pi.appendEntry("context-manage", record);

      if (ctx.compact) {
        ctx.compact({
          customInstructions: instructions,
          onComplete: () => {
            ctx.ui?.notify?.("Context compacted", "success");
          },
        });
      }

      return {
        content: [{ type: "text", text: `\u2192 Context compaction requested.\n\n**Instructions:** ${instructions}` }],
        details: { instructions },
      };
    },
  });

  // ========================
  // SLASH COMMANDS
  // ========================
  pi.registerCommand("context", {
    description: "Manage conversation context: list, remove, compact",
    handler: async (args, ctx) => {
      const tokens = args.trim().split(/\s+/);
      const subcmd = tokens[0] || "";
      const rest = tokens.slice(1).join(" ");

      switch (subcmd) {
        case "list": {
          const n = parseInt(rest, 10) || 10;
          pi.sendUserMessage(`Call context_list with count=${n}`, { deliverAs: "followUp" });
          break;
        }
        case "remove": {
          // Note: indexFromEnd=0 would target the current /context command itself,
          // which the safety check blocks. "last meaningful message" is index 1.
          if (rest === "last") {
            pi.sendUserMessage("Call context_remove with indexFromEnd=1", { deliverAs: "followUp" });
          } else if (rest.startsWith("user ")) {
            const snippet = rest.slice(5).trim().replace(/^["']|["']$/g, "");
            pi.sendUserMessage(`Call context_remove with role="user" and contentMatch="${snippet}"`, { deliverAs: "followUp" });
          } else if (rest.startsWith("assistant ")) {
            const snippet = rest.slice(10).trim().replace(/^["']|["']$/g, "");
            pi.sendUserMessage(`Call context_remove with role="assistant" and contentMatch="${snippet}"`, { deliverAs: "followUp" });
          } else {
            ctx.ui?.notify?.("Usage: /context remove last | user <snippet> | assistant <snippet>", "warning");
          }
          break;
        }
        case "forget": {
          pi.sendUserMessage("Call context_remove with indexFromEnd=1 and removePair=true", { deliverAs: "followUp" });
          break;
        }
        case "compact": {
          pi.sendUserMessage("Call context_compact", { deliverAs: "followUp" });
          break;
        }
        default: {
          const help = [
            "**Context Manage Commands:**",
            "- `/context list [n]` — list last n messages",
            "- `/context remove last` — remove the last message",
            "- `/context remove user <snippet>` — remove last user message matching snippet",
            "- `/context remove assistant <snippet>` — remove last assistant message matching snippet",
            "- `/context forget` — remove previous user↔assistant pair",
            "- `/context compact` — compact context now",
          ].join("\n");
          pi.sendMessage({ customType: "context-manage-help", content: help, display: true });
        }
      }
    },
  });

  // ========================
  // SESSION START: restore state
  // ========================
  pi.on("session_start", async (_event, ctx) => {
    const branch = ctx.sessionManager?.getBranch?.() || [];
    const removals: RemovalRecord[] = [];
    for (const entry of branch) {
      if (entry.type === "custom" && entry.customType === "context-manage") {
        const data = entry.data as RemovalRecord | CompactRecord;
        if (data?.action === "remove") removals.push(data);
      }
    }
    if (removals.length > 0) {
      const totalRemoved = removals.reduce((sum, r) => sum + r.indices.length, 0);
      ctx.ui?.setStatus?.("context-manage", `\u2717 ${totalRemoved} message(s) removed this session`);
    }
  });
}

// ========================
// HELPERS
// ========================

function findPairedIndex(branch: unknown[], targetIndex: number, targetRole: ContextRole): number {
  // Simple heuristic: if removing user, look for the next assistant after it
  // if removing assistant, look for the previous user before it.
  // Abort if we cross a tool_call or tool_result — never break tool pairs.
  if (targetRole === "user") {
    for (let i = targetIndex + 1; i < branch.length; i++) {
      const role = getRole(branch[i] as ContextEntry);
      if (role === "tool_call" || role === "tool_result") return -1;
      if (role === "assistant") return i;
    }
  } else if (targetRole === "assistant") {
    for (let i = targetIndex - 1; i >= 0; i--) {
      const role = getRole(branch[i] as ContextEntry);
      if (role === "tool_call" || role === "tool_result") return -1;
      if (role === "user") return i;
    }
  }
  return -1;
}
