import type {
  ModelOption,
  PermissionMode,
  SkillOrAgentInfo,
  SlashCommandCatalogItem,
  SlashUiAction,
} from "../shared/types.js";
import type { AgyConversationRow } from "./agy-bridge.js";

export const BUILTIN_SLASH_COMMANDS: SlashCommandCatalogItem[] = [
  { command: "/compact", description: "Compact active (or given) conversation to save context", category: "cli" },
  { command: "/usage", description: "Show live Antigravity quota usage summary", category: "cli" },
  { command: "/model", description: "List or switch the Manager model (e.g. /model opus medium)", category: "cli" },
  { command: "/effort", description: "Set reasoning effort (none|low|medium|high|xhigh|max)", category: "cli" },
  { command: "/mode", description: "Set permission mode (plan|accept-edits|auto)", category: "cli" },
  { command: "/resume", description: "List or resume a previous Antigravity conversation", category: "cli" },
  { command: "/clear", description: "Start a fresh Manager thread", category: "cli" },
  { command: "/new", description: "Start a fresh Manager thread", category: "cli" },
  { command: "/help", description: "List all built-in commands and active skills", category: "cli" },
];

export interface SlashCommandContext {
  conversationId?: string;
  currentModel: string;
  currentEffort: string;
  currentMode: PermissionMode;
  models: ModelOption[];
  skills: SkillOrAgentInfo[];
  compactConversation: (
    conversationId: string,
    undo?: boolean
  ) => Promise<{ ok: boolean; output: string }>;
  fetchUsage: () => Promise<{ ok: boolean; markdown: string }>;
  listConversations: () => Promise<AgyConversationRow[]>;
}

export type SlashCommandResult =
  | { handled: false }
  | { handled: true; replyText: string; uiAction?: SlashUiAction };

const VALID_EFFORTS = new Set([
  "default",
  "none",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

const VALID_MODES = new Set<PermissionMode>(["plan", "accept-edits", "auto"]);

export function parseSlashCommand(
  prompt: string
): { name: string; args: string } | null {
  const trimmed = prompt.trim();
  if (!trimmed.startsWith("/")) return null;
  const match = trimmed.match(/^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/);
  if (!match) return null;
  return {
    name: match[1].toLowerCase(),
    args: (match[2] ?? "").trim(),
  };
}

export async function executeSlashCommand(
  prompt: string,
  ctx: SlashCommandContext
): Promise<SlashCommandResult> {
  const parsed = parseSlashCommand(prompt);
  if (!parsed) return { handled: false };

  switch (parsed.name) {
    case "compact": {
      const tokens = parsed.args ? parsed.args.split(/\s+/) : [];
      const undo = tokens.includes("--undo");
      const explicitId = tokens.find((t) => !t.startsWith("--"));
      const targetId = explicitId || ctx.conversationId;
      if (!targetId) {
        return {
          handled: true,
          replyText:
            "No active saved conversation to compact yet. Send a prompt first or pass a conversation ID: `/compact <conversation-id>`.",
        };
      }
      const res = await ctx.compactConversation(targetId, undo);
      return {
        handled: true,
        replyText: res.output,
      };
    }

    case "usage": {
      const res = await ctx.fetchUsage();
      return {
        handled: true,
        replyText: res.markdown,
      };
    }

    case "clear":
    case "new": {
      return {
        handled: true,
        replyText: "Started a fresh Manager thread.",
        uiAction: { type: "clear_thread" },
      };
    }

    case "effort": {
      const val = parsed.args.toLowerCase();
      if (!val) {
        return {
          handled: true,
          replyText: `Current effort: **${ctx.currentEffort}**. Valid levels: \`default\`, \`none\`, \`low\`, \`medium\`, \`high\`, \`xhigh\`, \`max\`.`,
        };
      }
      if (!VALID_EFFORTS.has(val)) {
        return {
          handled: true,
          replyText: `Unknown effort \`${val}\`. Choose one of: \`default\`, \`none\`, \`low\`, \`medium\`, \`high\`, \`xhigh\`, \`max\`.`,
        };
      }
      return {
        handled: true,
        replyText: `Effort set to **${val}**.`,
        uiAction: { type: "set_effort", value: val },
      };
    }

    case "mode": {
      const val = parsed.args.toLowerCase() as PermissionMode;
      if (!val) {
        return {
          handled: true,
          replyText: `Current mode: **${ctx.currentMode}**. Valid modes: \`plan\`, \`accept-edits\`, \`auto\`.`,
        };
      }
      if (!VALID_MODES.has(val)) {
        return {
          handled: true,
          replyText: `Unknown mode \`${val}\`. Choose \`plan\`, \`accept-edits\`, or \`auto\`.`,
        };
      }
      return {
        handled: true,
        replyText: `Permission mode set to **${val}**.`,
        uiAction: { type: "set_mode", value: val },
      };
    }

    case "model": {
      if (!parsed.args) {
        const list = ctx.models
          .map((m) => `- \`${m.id}\` — ${m.label}`)
          .join("\n");
        return {
          handled: true,
          replyText: `Current model: **${ctx.currentModel}**\n\nAvailable models:\n${list}`,
        };
      }
      const q = parsed.args.toLowerCase();
      const qTokens = q.split(/\s+/).filter(Boolean);
      const exact = ctx.models.find((m) => m.id.toLowerCase() === q);
      const matched =
        exact ??
        ctx.models.find((m) => {
          const hay = `${m.id} ${m.label}`.toLowerCase();
          return qTokens.every((tok) => hay.includes(tok));
        });
      if (!matched) {
        return {
          handled: true,
          replyText: `No model matched \`${parsed.args}\`. Run \`/model\` to see all available models.`,
        };
      }
      return {
        handled: true,
        replyText: `Switched model to **${matched.label}** (\`${matched.id}\`).`,
        uiAction: { type: "set_model", value: matched.id },
      };
    }

    case "resume": {
      const rows = await ctx.listConversations();
      if (!parsed.args) {
        if (rows.length === 0) {
          return {
            handled: true,
            replyText: "No saved Antigravity conversations found.",
          };
        }
        const list = rows
          .slice(0, 10)
          .map((r) => `- \`${r.id.slice(0, 8)}\` (${r.modified}) — ${r.title}`)
          .join("\n");
        return {
          handled: true,
          replyText: `Recent conversations (run \`/resume <id-or-prefix>\`):\n${list}`,
        };
      }

      const needle = parsed.args.toLowerCase();
      const matched = rows.find(
        (r) =>
          r.id.toLowerCase() === needle ||
          r.id.toLowerCase().startsWith(needle)
      );
      if (matched) {
        return {
          handled: true,
          replyText: `Resumed **${matched.title}** (\`${matched.id}\`).`,
          uiAction: {
            type: "resume_thread",
            value: matched.id,
            title: matched.title,
          },
        };
      }
      if (/^[0-9a-f-]{36}$/i.test(parsed.args)) {
        return {
          handled: true,
          replyText: `Resumed conversation \`${parsed.args}\`.`,
          uiAction: { type: "resume_thread", value: parsed.args },
        };
      }
      return {
        handled: true,
        replyText: `No conversation matched \`${parsed.args}\`. Run \`/resume\` to list recent conversations.`,
      };
    }

    case "help": {
      const cmdLines = BUILTIN_SLASH_COMMANDS.map(
        (c) => `- \`${c.command}\` — ${c.description}`
      ).join("\n");
      const skillNames = ctx.skills
        .slice(0, 15)
        .map((s) => `\`/${s.name}\``)
        .join(", ");
      return {
        handled: true,
        replyText: `**Pixel Office Commands**\n${cmdLines}\n\n**Antigravity Skills & Workflows** (passed natively to \`agy\`):\n${
          skillNames || "Any installed skill or workflow (e.g. `/goal`, `/grill-me`, `/teamwork`, `/boost`)."
        }`,
      };
    }

    default:
      // Any other /skill or /workflow passes straight through to `agy -p`
      return { handled: false };
  }
}
