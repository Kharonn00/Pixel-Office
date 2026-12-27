import type {
  AgentRecord,
  ManagerSession,
  ModelOption,
  PermissionMode,
  ProjectSummary,
  SkillOrAgentInfo,
  SlashCommandCatalogItem,
  SlashUiAction,
} from "../../../shared/types.js";
import { renderMarkdownToFragment } from "./markdown.js";

const BUILTIN_CLIENT_COMMANDS: SlashCommandCatalogItem[] = [
  { command: "/compact", description: "Compact active conversation to save context", category: "cli" },
  { command: "/usage", description: "Show live Antigravity quota usage", category: "cli" },
  { command: "/model", description: "Switch Manager model (e.g. /model opus medium)", category: "cli" },
  { command: "/effort", description: "Set reasoning effort (none..max)", category: "cli" },
  { command: "/mode", description: "Set permission mode (plan|accept-edits|auto)", category: "cli" },
  { command: "/resume", description: "List or resume a previous conversation", category: "cli" },
  { command: "/clear", description: "Start a fresh Manager thread", category: "cli" },
  { command: "/new", description: "Start a fresh Manager thread", category: "cli" },
  { command: "/help", description: "Show all commands and active skills", category: "cli" },
  { command: "/plan", description: "Enter step-by-step planning mode", category: "skill" },
  { command: "/goal", description: "Run a thorough goal-driven session", category: "skill" },
  { command: "/grill-me", description: "Align on design decisions interactively", category: "skill" },
  { command: "/teamwork", description: "Coordinate a team of subagents", category: "skill" },
  { command: "/boost", description: "Deep thinking & rigorous verification", category: "skill" },
  { command: "/learn", description: "Persist a learned behavior for future tasks", category: "skill" },
  { command: "/browser", description: "Web browsing and app interaction", category: "skill" },
  { command: "/schedule", description: "Set a recurring cron or timer", category: "skill" },
];

export interface ManagerActionResult {
  ok: boolean;
  error?: string;
}

export interface ManagerDrawerCallbacks {
  onOpenAddProject: () => void;
  onRefreshModels: () => void;
  onSendPrompt: (params: {
    projectPath: string;
    conversationId?: string;
    prompt: string;
    model: string;
    effort: string;
    mode: PermissionMode;
  }) => Promise<ManagerActionResult>;
  onFocusAgent: (agentId: string) => void;
}

/**
 * Pick the Manager session to display.
 *
 * `null` means "no explicit choice yet" (adopt the newest session).
 * `""` means "explicit blank new thread" and must never fall back to a session.
 */
export function pickActiveSession(
  sessions: ManagerSession[],
  selectedConversationId: string | null
): ManagerSession | undefined {
  if (selectedConversationId === "") return undefined;
  if (selectedConversationId === null) return sessions[0];
  return (
    sessions.find((s) => s.conversationId === selectedConversationId) ??
    sessions[0]
  );
}

/** Insert a slash command while preserving trailing arguments already typed. */
export function mergeCommandText(current: string, commandText: string): string {
  const trimmed = current.trimStart();
  const rest = trimmed.startsWith("/")
    ? trimmed.replace(/^\/\S*\s?/, "")
    : trimmed;
  return `${commandText}${rest}`;
}

export class ManagerDrawer {
  private root: HTMLElement;
  private callbacks: ManagerDrawerCallbacks;
  private selectedProjectPath = "";
  /** null = unset (adopt newest session), "" = explicit new blank thread. */
  private selectedConversationId: string | null = null;
  private selectedModel = "gemini-4-neon-high";
  private selectedEffort = "default";
  private selectedMode: PermissionMode = "accept-edits";

  private projects: ProjectSummary[] = [];
  private models: ModelOption[] = [];
  private skills: SkillOrAgentInfo[] = [];
  private sessions: ManagerSession[] = [];
  private agents: AgentRecord[] = [];

  private chatFeedEl: HTMLElement | null = null;
  private promptEl: HTMLTextAreaElement | null = null;
  private slashMenuEl: HTMLElement | null = null;
  private slashMatches: SlashCommandCatalogItem[] = [];
  private slashActiveIdx = 0;

  private projectsSignature = "";
  private threadSignature = "";
  private modelsSignature = "";
  private messagesSignature = "";
  private lastRenderedSession = "";
  private msgNodes = new Map<string, { card: HTMLElement; body: HTMLElement }>();

  constructor(root: HTMLElement, callbacks: ManagerDrawerCallbacks) {
    this.root = root;
    this.callbacks = callbacks;
    this.buildShell();
  }

  updateData(data: {
    projects: ProjectSummary[];
    models: ModelOption[];
    skills: SkillOrAgentInfo[];
    sessions: ManagerSession[];
    agents: AgentRecord[];
  }): void {
    this.projects = data.projects;
    this.models = data.models;
    this.skills = data.skills;
    this.sessions = data.sessions;
    this.agents = data.agents;

    if (!this.selectedProjectPath && this.projects.length > 0) {
      this.selectedProjectPath = this.projects[0].path;
    }
    if (
      this.models.length > 0 &&
      !this.models.some((m) => m.id === this.selectedModel)
    ) {
      this.selectedModel = this.models[0].id;
    }
    this.syncControls();
    this.renderMessages();
  }

  setActiveConversation(conversationId: string): void {
    this.selectedConversationId = conversationId;
    this.syncControls();
    this.renderMessages();
  }

  /** Follow a server-side conversation re-key without duplicating the thread. */
  handleRekey(oldId: string, newId: string): void {
    if (this.selectedConversationId === oldId) {
      this.selectedConversationId = newId;
    }
  }

  insertCommand(commandText: string): void {
    if (!this.promptEl) return;
    this.promptEl.value = mergeCommandText(this.promptEl.value, commandText);
    this.hideSlashMenu();
    this.promptEl.focus();
  }

  applySlashUiAction(action: SlashUiAction): void {
    switch (action.type) {
      case "clear_thread":
        this.selectedConversationId = "";
        this.syncControls();
        this.renderMessages();
        break;
      case "set_model":
        if (action.value) {
          this.selectedModel = action.value;
          this.syncControls();
        }
        break;
      case "set_effort":
        if (action.value) {
          this.selectedEffort = action.value;
          const el = this.root.querySelector<HTMLSelectElement>("#mgr-effort-select");
          if (el) el.value = action.value;
        }
        break;
      case "set_mode":
        if (action.value) {
          this.selectedMode = action.value as PermissionMode;
          const el = this.root.querySelector<HTMLSelectElement>("#mgr-mode-select");
          if (el) el.value = action.value;
        }
        break;
      case "resume_thread":
        if (action.value) {
          this.selectedConversationId = action.value;
          this.syncControls();
          this.renderMessages();
        }
        break;
    }
  }

  appendStreamDelta(conversationId: string, messageId: string, delta: string): void {
    const session = this.sessions.find((s) => s.conversationId === conversationId);
    if (!session) return;
    const msg = session.messages.find((m) => m.id === messageId);
    if (!msg) return;
    msg.text += delta;

    // Patch only the streaming message node instead of rebuilding the feed.
    if (session.conversationId === this.getActiveSession()?.conversationId) {
      const nodes = this.msgNodes.get(messageId);
      if (nodes && this.chatFeedEl) {
        const nearBottom = this.isNearBottom();
        nodes.body.replaceChildren(renderMarkdownToFragment(document, msg.text || "..."));
        if (nearBottom) this.chatFeedEl.scrollTop = this.chatFeedEl.scrollHeight;
      }
    }
    this.messagesSignature = this.computeMessagesSignature();
  }

  private isNearBottom(): boolean {
    const feed = this.chatFeedEl;
    if (!feed) return true;
    return feed.scrollHeight - feed.scrollTop - feed.clientHeight < 32;
  }

  private getActiveSession(): ManagerSession | undefined {
    return pickActiveSession(this.sessions, this.selectedConversationId);
  }

  private buildShell(): void {
    this.root.replaceChildren();

    // Project row
    const projRow = document.createElement("div");
    projRow.className = "control-row";
    const projCol = document.createElement("div");
    projCol.className = "control-col";
    const projLabel = document.createElement("label");
    projLabel.className = "field-label";
    projLabel.htmlFor = "mgr-project-select";
    projLabel.textContent = "Project";
    const projSelect = document.createElement("select");
    projSelect.id = "mgr-project-select";
    projSelect.className = "studio-select";
    projSelect.addEventListener("change", () => {
      this.selectedProjectPath = projSelect.value;
    });
    projCol.append(projLabel, projSelect);

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "hud-btn compact";
    addBtn.textContent = "Add folder";
    addBtn.style.alignSelf = "flex-end";
    addBtn.addEventListener("click", () => this.callbacks.onOpenAddProject());
    projRow.append(projCol, addBtn);

    // Conversation switcher
    const threadRow = document.createElement("div");
    threadRow.className = "control-row";
    const threadCol = document.createElement("div");
    threadCol.className = "control-col";
    const threadLabel = document.createElement("label");
    threadLabel.className = "field-label";
    threadLabel.htmlFor = "mgr-thread-select";
    threadLabel.textContent = "Manager thread";
    const threadSelect = document.createElement("select");
    threadSelect.id = "mgr-thread-select";
    threadSelect.className = "studio-select";
    threadSelect.addEventListener("change", () => {
      this.selectedConversationId = threadSelect.value;
      this.renderMessages();
    });
    threadCol.append(threadLabel, threadSelect);
    threadRow.append(threadCol);

    // Model + Effort + Mode row
    const modelRow = document.createElement("div");
    modelRow.className = "control-row";

    const modelCol = document.createElement("div");
    modelCol.className = "control-col";
    const modelLabel = document.createElement("label");
    modelLabel.className = "field-label";
    modelLabel.htmlFor = "mgr-model-select";
    modelLabel.textContent = "Model (/model)";
    const modelSelect = document.createElement("select");
    modelSelect.id = "mgr-model-select";
    modelSelect.className = "studio-select";
    modelSelect.addEventListener("change", () => {
      this.selectedModel = modelSelect.value;
    });
    modelCol.append(modelLabel, modelSelect);

    const effortCol = document.createElement("div");
    effortCol.className = "control-col";
    effortCol.style.maxWidth = "96px";
    const effortLabel = document.createElement("label");
    effortLabel.className = "field-label";
    effortLabel.htmlFor = "mgr-effort-select";
    effortLabel.textContent = "Effort";
    const effortSelect = document.createElement("select");
    effortSelect.id = "mgr-effort-select";
    effortSelect.className = "studio-select";
    for (const lvl of ["default", "none", "low", "medium", "high", "xhigh", "max"]) {
      const opt = document.createElement("option");
      opt.value = lvl;
      opt.textContent = lvl;
      effortSelect.appendChild(opt);
    }
    effortSelect.addEventListener("change", () => {
      this.selectedEffort = effortSelect.value;
    });
    effortCol.append(effortLabel, effortSelect);

    const modeCol = document.createElement("div");
    modeCol.className = "control-col";
    modeCol.style.maxWidth = "110px";
    const modeLabel = document.createElement("label");
    modeLabel.className = "field-label";
    modeLabel.htmlFor = "mgr-mode-select";
    modeLabel.textContent = "Mode";
    const modeSelect = document.createElement("select");
    modeSelect.id = "mgr-mode-select";
    modeSelect.className = "studio-select";
    for (const m of ["accept-edits", "plan", "auto"] as const) {
      const opt = document.createElement("option");
      opt.value = m;
      opt.textContent = m;
      modeSelect.appendChild(opt);
    }
    modeSelect.addEventListener("change", () => {
      this.selectedMode = modeSelect.value as PermissionMode;
    });
    modeCol.append(modeLabel, modeSelect);

    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "hud-btn compact";
    refreshBtn.textContent = "Refresh";
    refreshBtn.style.alignSelf = "flex-end";
    refreshBtn.addEventListener("click", () => this.callbacks.onRefreshModels());

    // Model + Refresh on their own row so the select keeps a usable width.
    modelRow.append(modelCol, refreshBtn);

    // Effort + Mode on a second row.
    const tuningRow = document.createElement("div");
    tuningRow.className = "control-row";
    tuningRow.style.alignItems = "flex-end";
    tuningRow.append(effortCol, modeCol);

    // Chat feed
    const chatFeed = document.createElement("div");
    chatFeed.className = "chat-feed";
    this.chatFeedEl = chatFeed;

    // Composer
    const composer = document.createElement("div");
    composer.className = "composer";

    const slashMenu = document.createElement("div");
    slashMenu.className = "slash-menu";
    slashMenu.setAttribute("role", "listbox");
    slashMenu.setAttribute("aria-label", "Slash commands");
    slashMenu.hidden = true;
    this.slashMenuEl = slashMenu;

    const textarea = document.createElement("textarea");
    textarea.placeholder =
      "Ask the Manager or type / for commands (/compact, /usage, /model, skills)...";
    textarea.setAttribute("aria-label", "Prompt for Manager");
    this.promptEl = textarea;

    const sendRow = document.createElement("div");
    sendRow.className = "control-row";
    sendRow.style.justifyContent = "space-between";

    const hint = document.createElement("span");
    hint.className = "field-label";
    hint.textContent = "Type / for commands | Ctrl+Enter to send";

    const errorEl = document.createElement("p");
    errorEl.className = "error-msg";
    errorEl.hidden = true;

    const sendBtn = document.createElement("button");
    sendBtn.type = "button";
    sendBtn.className = "primary-btn";
    sendBtn.textContent = "Send prompt";

    let submitting = false;

    const submit = () => {
      const text = textarea.value.trim();
      if (!text || submitting) return;
      submitting = true;
      sendBtn.disabled = true;
      errorEl.hidden = true;
      this.hideSlashMenu();
      // Keep the prompt in the box until the server accepts it.
      void this.callbacks
        .onSendPrompt({
          projectPath: this.selectedProjectPath,
          conversationId: this.selectedConversationId || undefined,
          prompt: text,
          model: this.selectedModel,
          effort: this.selectedEffort,
          mode: this.selectedMode,
        })
        .then((result) => {
          submitting = false;
          sendBtn.disabled = false;
          if (result.ok) {
            if (textarea.value.trim() === text) textarea.value = "";
          } else {
            errorEl.textContent = result.error ?? "Could not send prompt.";
            errorEl.hidden = false;
          }
        })
        .catch(() => {
          submitting = false;
          sendBtn.disabled = false;
          errorEl.textContent = "Could not send prompt.";
          errorEl.hidden = false;
        });
    };

    const acceptSlashSelection = () => {
      const chosen = this.slashMatches[this.slashActiveIdx];
      if (!chosen || !this.promptEl) return;
      this.promptEl.value = `${chosen.command} `;
      this.hideSlashMenu();
      this.promptEl.focus();
    };

    textarea.addEventListener("input", () => {
      this.updateSlashMenu(textarea.value);
    });

    // Close a stuck-open slash menu when focus leaves or the user clicks away.
    textarea.addEventListener("blur", () => {
      this.hideSlashMenu();
    });
    document.addEventListener("pointerdown", (e) => {
      if (this.slashMenuEl?.hidden !== false) return;
      const target = e.target as Node | null;
      if (!target) return;
      if (this.slashMenuEl?.contains(target) || textarea.contains(target)) return;
      this.hideSlashMenu();
    });

    sendBtn.addEventListener("click", submit);
    textarea.addEventListener("keydown", (e) => {
      if (this.slashMenuEl && !this.slashMenuEl.hidden && this.slashMatches.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          this.slashActiveIdx = (this.slashActiveIdx + 1) % this.slashMatches.length;
          this.renderSlashMenu();
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          this.slashActiveIdx =
            (this.slashActiveIdx - 1 + this.slashMatches.length) %
            this.slashMatches.length;
          this.renderSlashMenu();
          return;
        }
        if (e.key === "Tab" || (e.key === "Enter" && !e.ctrlKey && !e.metaKey)) {
          e.preventDefault();
          acceptSlashSelection();
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          this.hideSlashMenu();
          return;
        }
      }

      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        submit();
      }
    });

    sendRow.append(hint, sendBtn);
    composer.append(slashMenu, textarea, errorEl, sendRow);

    this.root.append(projRow, threadRow, modelRow, tuningRow, chatFeed, composer);
  }

  private syncControls(): void {
    const projSelect = this.root.querySelector<HTMLSelectElement>("#mgr-project-select");
    if (projSelect) {
      const projSig = JSON.stringify(
        this.projects.map((p) => [p.id, p.path, p.name])
      );
      if (projSig !== this.projectsSignature) {
        this.projectsSignature = projSig;
        projSelect.replaceChildren();
        for (const p of this.projects) {
          const opt = document.createElement("option");
          opt.value = p.path;
          opt.textContent = p.name;
          projSelect.appendChild(opt);
        }
      }
      if (projSelect.value !== this.selectedProjectPath) {
        projSelect.value = this.selectedProjectPath;
      }
    }

    const threadSelect = this.root.querySelector<HTMLSelectElement>("#mgr-thread-select");
    if (threadSelect) {
      const threadSig = JSON.stringify([
        this.selectedConversationId ?? null,
        this.sessions.map((s) => [s.conversationId, s.projectName, s.title]),
      ]);
      if (threadSig !== this.threadSignature) {
        this.threadSignature = threadSig;
        threadSelect.replaceChildren();
        const newOpt = document.createElement("option");
        newOpt.value = "";
        newOpt.textContent = "New Manager thread";
        threadSelect.appendChild(newOpt);
        for (const s of this.sessions) {
          const opt = document.createElement("option");
          opt.value = s.conversationId;
          opt.textContent = `${s.projectName}: ${s.title}`;
          threadSelect.appendChild(opt);
        }
      }
      const wantThread = this.selectedConversationId ?? "";
      if (threadSelect.value !== wantThread) {
        threadSelect.value = wantThread;
      }
    }

    const modelSelect = this.root.querySelector<HTMLSelectElement>("#mgr-model-select");
    if (modelSelect) {
      const modelSig = JSON.stringify(this.models.map((m) => [m.id, m.label, m.family]));
      if (modelSig !== this.modelsSignature) {
        this.modelsSignature = modelSig;
        modelSelect.replaceChildren();
        const families = new Map<string, ModelOption[]>();
        for (const m of this.models) {
          const list = families.get(m.family) ?? [];
          list.push(m);
          families.set(m.family, list);
        }
        for (const [family, list] of families.entries()) {
          const group = document.createElement("optgroup");
          group.label = family;
          for (const m of list) {
            const opt = document.createElement("option");
            opt.value = m.id;
            opt.textContent = m.label;
            group.appendChild(opt);
          }
          modelSelect.appendChild(group);
        }
      }
      if (modelSelect.value !== this.selectedModel) {
        modelSelect.value = this.selectedModel;
      }
    }

    const effortSelect = this.root.querySelector<HTMLSelectElement>("#mgr-effort-select");
    if (effortSelect && effortSelect.value !== this.selectedEffort) {
      effortSelect.value = this.selectedEffort;
    }
    const modeSelect = this.root.querySelector<HTMLSelectElement>("#mgr-mode-select");
    if (modeSelect && modeSelect.value !== this.selectedMode) {
      modeSelect.value = this.selectedMode;
    }
  }

  private computeMessagesSignature(): string {
    const active = this.getActiveSession();
    if (!active) {
      return JSON.stringify([this.selectedConversationId ?? null, null]);
    }
    const subs = this.agents.filter((a) => a.parentId === active.conversationId);
    return JSON.stringify([
      this.selectedConversationId ?? null,
      active.conversationId,
      active.model,
      active.messages.map((m) => [
        m.id,
        m.role,
        m.streaming ? 1 : 0,
        m.text,
        m.model ?? "",
      ]),
      subs.map((s) => [s.id, s.role]),
    ]);
  }

  private renderMessages(): void {
    const feed = this.chatFeedEl;
    if (!feed) return;

    const active = this.getActiveSession();
    // Adopt the newest session only when no explicit choice was made.
    if (active && this.selectedConversationId === null) {
      this.selectedConversationId = active.conversationId;
      this.syncControls();
    }

    const signature = this.computeMessagesSignature();
    if (signature === this.messagesSignature) return;
    this.messagesSignature = signature;
    this.msgNodes.clear();

    const sessionChanged =
      (active?.conversationId ?? "") !== this.lastRenderedSession;
    this.lastRenderedSession = active?.conversationId ?? "";
    const nearBottom = this.isNearBottom();

    const fragment = document.createDocumentFragment();

    if (!active) {
      const empty = document.createElement("p");
      empty.className = "field-label";
      empty.textContent =
        "Send a prompt below to start a Manager session in the selected project, or use Demo in the top bar to preview 50 agents.";
      fragment.appendChild(empty);
      feed.replaceChildren(fragment);
      if (sessionChanged || nearBottom) feed.scrollTop = feed.scrollHeight;
      return;
    }

    // Adopt the newest session only when no explicit choice was made.
    if (this.selectedConversationId === null) {
      this.syncControls();
    }

    for (const msg of active.messages) {
      const card = document.createElement("div");
      card.className = `chat-msg ${msg.role}`;

      const meta = document.createElement("div");
      meta.className = "chat-msg-meta";
      meta.textContent =
        msg.role === "user"
          ? `You (${msg.model ?? active.model})`
          : msg.streaming
          ? "Manager (working...)"
          : "Manager";
      card.appendChild(meta);

      const body = document.createElement("div");
      body.appendChild(renderMarkdownToFragment(document, msg.text || "..."));
      card.appendChild(body);
      fragment.appendChild(card);
      this.msgNodes.set(msg.id, { card, body });
    }

    // Show clickable subagent badges belonging to this manager
    const subs = this.agents.filter((a) => a.parentId === active.conversationId);
    if (subs.length > 0) {
      const row = document.createElement("div");
      row.className = "skill-chips";
      for (const sub of subs) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chip-btn";
        btn.textContent = `Focus ${sub.role}`;
        btn.addEventListener("click", () => this.callbacks.onFocusAgent(sub.id));
        row.appendChild(btn);
      }
      fragment.appendChild(row);
    }

    feed.replaceChildren(fragment);

    // Only auto-scroll when the user is already near the bottom.
    if (sessionChanged || nearBottom) {
      feed.scrollTop = feed.scrollHeight;
    }
  }

  private getCatalog(): SlashCommandCatalogItem[] {
    const seen = new Set<string>();
    const items: SlashCommandCatalogItem[] = [];
    for (const item of BUILTIN_CLIENT_COMMANDS) {
      seen.add(item.command);
      items.push(item);
    }
    for (const sk of this.skills) {
      const cmd = `/${sk.name}`;
      if (seen.has(cmd)) continue;
      seen.add(cmd);
      items.push({
        command: cmd,
        description: sk.description || `Run ${sk.name}`,
        category: sk.kind === "agent" ? "agent" : "skill",
      });
    }
    return items;
  }

  private updateSlashMenu(value: string): void {
    if (!value.startsWith("/") || value.includes("\n") || value.includes(" ")) {
      this.hideSlashMenu();
      return;
    }
    const q = value.toLowerCase();
    this.slashMatches = this.getCatalog()
      .filter(
        (item) =>
          item.command.toLowerCase().startsWith(q) ||
          item.command.toLowerCase().includes(q.slice(1))
      )
      .slice(0, 8);
    this.slashActiveIdx = 0;
    if (this.slashMatches.length === 0) {
      this.hideSlashMenu();
      return;
    }
    this.renderSlashMenu();
  }

  private hideSlashMenu(): void {
    if (this.slashMenuEl) {
      this.slashMenuEl.hidden = true;
      this.slashMenuEl.replaceChildren();
    }
    this.slashMatches = [];
  }

  private renderSlashMenu(): void {
    if (!this.slashMenuEl) return;
    this.slashMenuEl.hidden = false;
    this.slashMenuEl.replaceChildren();
    const active: { btn?: HTMLButtonElement } = {};

    this.slashMatches.forEach((item, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(idx === this.slashActiveIdx));
      btn.className = `slash-item${idx === this.slashActiveIdx ? " active" : ""}`;

      const left = document.createElement("div");
      const cmd = document.createElement("strong");
      cmd.textContent = item.command;
      const desc = document.createElement("span");
      desc.className = "slash-desc";
      desc.textContent = ` ${item.description}`;
      left.append(cmd, desc);

      const cat = document.createElement("span");
      cat.className = "slash-cat";
      cat.textContent = item.category;

      btn.append(left, cat);
      // preventDefault on mousedown keeps focus in the textarea until click fires.
      btn.addEventListener("mousedown", (e) => e.preventDefault());
      btn.addEventListener("click", () => {
        if (!this.promptEl) return;
        this.promptEl.value = `${item.command} `;
        this.hideSlashMenu();
        this.promptEl.focus();
      });
      if (idx === this.slashActiveIdx) {
        active.btn = btn;
      }
      this.slashMenuEl!.appendChild(btn);
    });

    // Keep the highlighted row inside the scroll viewport.
    active.btn?.scrollIntoView?.({ block: "nearest" });

    // Flip the menu below the composer when there is not enough room above.
    const menu = this.slashMenuEl;
    const composer = menu.parentElement;
    const panel = this.root;
    if (menu && composer && panel) {
      const menuRect = menu.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      const spaceAbove = composer.getBoundingClientRect().top - panelRect.top;
      menu.classList.toggle("below", spaceAbove < Math.min(menuRect.height, 200));
    }
  }
}
