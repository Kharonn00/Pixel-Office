import type { SkillOrAgentInfo } from "../../../shared/types.js";

interface CommandEntry {
  command: string;
  description: string;
}

const CLI_COMMANDS: CommandEntry[] = [
  { command: "/compact", description: "Compact active conversation to save context" },
  { command: "/usage", description: "Show live Antigravity quota usage" },
  { command: "/model", description: "List or switch the Manager model" },
  { command: "/effort", description: "Set reasoning effort (none..max)" },
  { command: "/mode", description: "Set permission mode (plan|accept-edits|auto)" },
  { command: "/resume", description: "List or resume a previous conversation" },
  { command: "/clear", description: "Start a fresh Manager thread" },
  { command: "/new", description: "Start a fresh Manager thread" },
  { command: "/help", description: "Show all commands and active skills" },
];

const WORKFLOW_COMMANDS: CommandEntry[] = [
  { command: "/plan", description: "Enter step-by-step planning mode" },
  { command: "/goal", description: "Run a thorough goal-driven session" },
  { command: "/grill-me", description: "Align on design decisions interactively" },
  { command: "/teamwork", description: "Coordinate a team of subagents" },
  { command: "/boost", description: "Deep thinking & rigorous verification" },
  { command: "/learn", description: "Persist a learned behavior for future tasks" },
  { command: "/browser", description: "Web browsing and app interaction" },
  { command: "/schedule", description: "Set a recurring cron or timer" },
];

export class CommandsDrawer {
  private root: HTMLElement;
  private onSelectCommand: (commandText: string) => void;
  private skills: SkillOrAgentInfo[] = [];
  private query = "";
  private listRoot: HTMLElement | null = null;
  private skillsSignature = "";
  private dirty = true;

  constructor(
    root: HTMLElement,
    onSelectCommand: (commandText: string) => void
  ) {
    this.root = root;
    this.onSelectCommand = onSelectCommand;
    this.buildShell();
  }

  updateSkills(skills: SkillOrAgentInfo[]): void {
    this.skills = skills;
    const signature = JSON.stringify(
      skills.map((s) => [s.name, s.kind, s.description])
    );
    if (signature === this.skillsSignature) return;
    this.skillsSignature = signature;
    if (this.root.hidden) {
      this.dirty = true;
      return;
    }
    this.renderLists();
  }

  /** Render the deferred list when the Commands tab becomes visible. */
  flush(): void {
    if (!this.root.hidden && this.dirty) {
      this.dirty = false;
      this.renderLists();
    }
  }

  private buildShell(): void {
    this.root.replaceChildren();

    const searchWrap = document.createElement("search");
    searchWrap.className = "commands-search";

    const input = document.createElement("input");
    input.type = "search";
    input.placeholder = "Filter commands and skills...";
    input.setAttribute("aria-label", "Filter commands and skills");
    input.addEventListener("input", () => {
      this.query = input.value.trim().toLowerCase();
      this.renderLists();
    });
    searchWrap.appendChild(input);

    const listRoot = document.createElement("div");
    listRoot.className = "control-col";
    this.listRoot = listRoot;

    this.root.append(searchWrap, listRoot);
    this.dirty = true;
    if (!this.root.hidden) {
      this.dirty = false;
      this.renderLists();
    }
  }

  private renderGroup(title: string, items: CommandEntry[]): HTMLElement | null {
    const filtered = this.query
      ? items.filter(
          (i) =>
            i.command.toLowerCase().includes(this.query) ||
            i.description.toLowerCase().includes(this.query)
        )
      : items;
    if (filtered.length === 0) return null;

    const group = document.createElement("div");
    group.className = "command-group";

    const heading = document.createElement("h2");
    heading.className = "command-group-title";
    heading.textContent = title;
    group.appendChild(heading);

    for (const item of filtered) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "command-row-btn";

      const name = document.createElement("span");
      name.className = "command-row-name";
      name.textContent = item.command;

      const desc = document.createElement("span");
      desc.className = "command-row-desc";
      desc.textContent = item.description;

      btn.append(name, desc);
      btn.addEventListener("click", () => {
        this.onSelectCommand(`${item.command} `);
      });
      group.appendChild(btn);
    }

    return group;
  }

  private renderLists(): void {
    if (!this.listRoot) return;
    this.dirty = false;
    this.listRoot.replaceChildren();

    const skillEntries: CommandEntry[] = this.skills.map((s) => ({
      command: s.kind === "agent" ? `@${s.name}` : `/${s.name}`,
      description: s.description || `Run ${s.name}`,
    }));

    const sections = [
      this.renderGroup("Office & CLI commands", CLI_COMMANDS),
      this.renderGroup("Antigravity workflows", WORKFLOW_COMMANDS),
      this.renderGroup("Installed skills & agents", skillEntries),
    ].filter((el): el is HTMLElement => el !== null);

    if (sections.length === 0) {
      const empty = document.createElement("p");
      empty.className = "field-label";
      empty.textContent = "No matching commands or skills.";
      this.listRoot.appendChild(empty);
      return;
    }

    for (const s of sections) {
      this.listRoot.appendChild(s);
    }
  }
}
