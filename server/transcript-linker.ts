import fs from "node:fs";

export interface PendingSpawn {
  parentId: string;
  role: string;
  typeName?: string;
  prompt?: string;
  model?: string;
  workspacePaths: string[];
  timestamp: number;
}

export function normalizeWorkspacePath(raw?: string): string {
  if (!raw) return "default";
  // Normalize Windows separators so "C:\\proj" and "c:/proj" are one project.
  return raw.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

/**
 * Tier 1: Query Desktop ConversationService when ANTIGRAVITY_LS_ADDRESS is available.
 */
export async function queryDesktopParentConversation(
  conversationId: string,
  env: NodeJS.ProcessEnv = process.env
): Promise<string | undefined> {
  const addr = env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = env.ANTIGRAVITY_CSRF_TOKEN;
  if (!addr || !csrf) return undefined;

  try {
    const res = await fetch(
      `http://${addr}/product.v1.ConversationService/GetConversation`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Connect-Protocol-Version": "1",
          "x-antigravity-csrf-token": csrf,
        },
        body: JSON.stringify({ conversationId }),
        signal: AbortSignal.timeout(1000),
      }
    );
    if (!res.ok) return undefined;
    const data = (await res.json()) as {
      metadata?: { parentConversationId?: string };
    };
    return data.metadata?.parentConversationId || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Tier 2: Read trailing lines of parent's transcript.jsonl for invoke_subagent returned conversationId.
 */
export function findChildConversationInTranscript(
  transcriptPath?: string
): string[] {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return [];
  try {
    const raw = fs.readFileSync(transcriptPath, "utf8");
    const lines = raw.trim().split(/\r?\n/).slice(-40);
    const ids: string[] = [];
    const uuidRe = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
    for (const line of lines) {
      if (!line.includes("invoke_subagent") && !line.includes("conversationId")) {
        continue;
      }
      const matches = line.match(uuidRe);
      if (matches) {
        for (const m of matches) {
          if (!ids.includes(m)) ids.push(m);
        }
      }
    }
    return ids;
  } catch {
    return [];
  }
}

/**
 * Tier 3: Match a newly started session against pending invoke_subagent spawns within 5 seconds.
 */
export function matchPendingSpawn(
  pendingSpawns: PendingSpawn[],
  workspacePaths: string[],
  now: number,
  ttlMs = 5000
): PendingSpawn | undefined {
  const normTargets = new Set(workspacePaths.map(normalizeWorkspacePath));
  for (let i = pendingSpawns.length - 1; i >= 0; i--) {
    const p = pendingSpawns[i];
    if (now - p.timestamp > ttlMs) {
      // Expired entries are pruned, never left to pile up forever.
      pendingSpawns.splice(i, 1);
      continue;
    }
    const matchesWorkspace =
      p.workspacePaths.length === 0 ||
      normTargets.size === 0 ||
      p.workspacePaths.some((w) => normTargets.has(normalizeWorkspacePath(w)));
    if (matchesWorkspace) {
      pendingSpawns.splice(i, 1);
      return p;
    }
  }
  return undefined;
}
