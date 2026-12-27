import fs from "node:fs";
import type { AvatarAppearance, DeskOrnament } from "../shared/types.js";

interface CostumeSpec {
  hat: string;
  outfit: string;
  prop: string;
  badgeColor: string;
  label: string;
}

interface CostumesConfig {
  version: number;
  exactSkills: Record<string, CostumeSpec>;
  roleKeywords: Array<CostumeSpec & { keywords: string[] }>;
  toolProps: Record<string, { prop: string; activityVerb: string }>;
  extensionRoles: Record<string, CostumeSpec>;
}

const SKIN_TONES = ["#F8D5B8", "#F1C29B", "#D99B72", "#A96E4B", "#7A4B31"];
const HAIR_COLORS = ["#2C1E1A", "#5A3825", "#B5651D", "#E6B85C", "#8C3B4A", "#3D5A80", "#9E9EA8"];
const SHIRT_COLORS = ["#4DC591", "#5B8DEF", "#F2A93B", "#E85A4F", "#A78BFA", "#38BDF8", "#F472B6"];
const ORNAMENTS: DeskOrnament[] = [
  "rubber_duck",
  "tiny_cactus",
  "coffee_tower",
  "pixel_cat",
  "lava_lamp",
  "sticky_notes",
];
const NICKNAMES = [
  "Pip",
  "Mochi",
  "Sprout",
  "Biscuit",
  "Waffles",
  "Noodle",
  "Gizmo",
  "Bean",
  "Pebble",
  "Clover",
  "Taco",
  "Miso",
];
const BADGE_PALETTE = [
  "#E85A4F",
  "#F2A93B",
  "#4DC591",
  "#5B8DEF",
  "#A78BFA",
  "#38BDF8",
  "#F472B6",
  "#FB923C",
];

function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function formatSkillLabel(raw: string): string {
  return raw
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (m) => m.toUpperCase())
    .slice(0, 18);
}

export class CostumeResolver {
  private config: CostumesConfig;

  constructor(configPath: string) {
    const raw = fs.readFileSync(configPath, "utf8");
    this.config = JSON.parse(raw) as CostumesConfig;
  }

  resolveCostume(input: {
    conversationId: string;
    role?: string;
    skillName?: string;
    agentType?: string;
    currentTool?: string;
    recentFilePath?: string;
  }): AvatarAppearance {
    const seed = fnv1a(input.conversationId);
    const skinTone = SKIN_TONES[seed % SKIN_TONES.length];
    const hairStyle = (seed >>> 3) % 6;
    const hairColor = HAIR_COLORS[(seed >>> 6) % HAIR_COLORS.length];
    const eyeStyle = (seed >>> 9) % 4;
    const shirtColor = SHIRT_COLORS[(seed >>> 12) % SHIRT_COLORS.length];
    const deskOrnament = ORNAMENTS[(seed >>> 15) % ORNAMENTS.length];
    const nickname = NICKNAMES[(seed >>> 18) % NICKNAMES.length];

    let spec: CostumeSpec | null = null;
    let isFallbackSkillBadge = false;

    const skillKey = (input.skillName ?? input.agentType ?? "").toLowerCase();
    if (skillKey && this.config.exactSkills[skillKey]) {
      spec = this.config.exactSkills[skillKey];
    }

    if (!spec && input.role) {
      const roleLower = input.role.toLowerCase();
      for (const rule of this.config.roleKeywords) {
        if (rule.keywords.some((kw) => roleLower.includes(kw))) {
          spec = rule;
          break;
        }
      }
    }

    if (!spec && input.recentFilePath) {
      const lower = input.recentFilePath.toLowerCase();
      for (const [ext, extSpec] of Object.entries(this.config.extensionRoles)) {
        if (lower.endsWith(ext)) {
          spec = extSpec;
          break;
        }
      }
    }

    if (!spec && (input.skillName || input.agentType)) {
      const rawName = input.skillName ?? input.agentType ?? "agent";
      const h = fnv1a(rawName);
      isFallbackSkillBadge = true;
      spec = {
        hat: "none",
        outfit: "cape",
        prop: "clipboard",
        badgeColor: BADGE_PALETTE[h % BADGE_PALETTE.length],
        label: formatSkillLabel(rawName),
      };
    }

    if (!spec) {
      spec = {
        hat: "none",
        outfit: "casual",
        prop: "coffee",
        badgeColor: shirtColor,
        label: input.role?.trim() || nickname,
      };
    }

    let prop = spec.prop;
    if (input.currentTool) {
      const direct = this.config.toolProps[input.currentTool];
      if (direct) {
        prop = direct.prop;
      } else {
        for (const [prefix, tp] of Object.entries(this.config.toolProps)) {
          if (prefix.endsWith("_") && input.currentTool.startsWith(prefix)) {
            prop = tp.prop;
            break;
          }
        }
      }
    }

    return {
      seed,
      skinTone,
      hairStyle,
      hairColor,
      eyeStyle,
      shirtColor,
      deskOrnament,
      nickname,
      hat: spec.hat,
      outfit: spec.outfit,
      prop,
      badgeColor: spec.badgeColor,
      roleLabel: spec.label,
      isFallbackSkillBadge,
    };
  }

  getToolVerb(toolName: string): string {
    const direct = this.config.toolProps[toolName];
    if (direct) return direct.activityVerb;
    for (const [prefix, tp] of Object.entries(this.config.toolProps)) {
      if (prefix.endsWith("_") && toolName.startsWith(prefix)) {
        return tp.activityVerb;
      }
    }
    return "Working";
  }
}
