import type { AfkIncident, AgentRecord, ShiftLogEntry } from "../../../shared/types.js";
import { drawAgentSprite } from "../canvas/sprite-renderer.js";

export interface ActionResult {
  ok: boolean;
  error?: string;
}

export interface InspectorCallbacks {
  onWhisper: (agentId: string, text: string) => Promise<ActionResult>;
  onAskNext: (agentId: string) => Promise<ActionResult>;
  onHardStop: (agentId: string) => Promise<ActionResult>;
}

const QUICK_NUDGES = [
  "Try a different approach",
  "Read the full error first",
  "Summarize blocker for Manager",
];

interface InspectorShell {
  title: HTMLElement;
  sub: HTMLElement;
  statusLine: HTMLElement;
  portrait: HTMLCanvasElement;
  banner: HTMLElement;
  bannerStrong: HTMLElement;
  bannerMsg: HTMLElement;
  whisperLabel: HTMLElement;
  input: HTMLInputElement;
  sendBtn: HTMLButtonElement;
  askBtn: HTMLButtonElement;
  stopBtn: HTMLButtonElement;
  pathRow: HTMLElement;
  pathCode: HTMLElement;
  feedTitle: HTMLElement;
  feed: HTMLElement;
}

export class InspectorDrawer {
  private root: HTMLElement;
  private shiftsRoot: HTMLElement;
  private callbacks: InspectorCallbacks;

  private currentAgentId: string | null = null;
  private shell: InspectorShell | null = null;
  private emptyEl: HTMLElement | null = null;

  private agentDirty = false;
  private pendingAgent: AgentRecord | undefined;

  private shiftsDirty = false;
  private pendingShiftLog: ShiftLogEntry[] = [];
  private pendingIncidents: AfkIncident[] = [];

  private openToolIds = new Set<string>();
  private feedSignature = "";
  private shiftsSignature = "";
  private lastTranscriptPath: string | undefined;

  constructor(
    root: HTMLElement,
    shiftsRoot: HTMLElement,
    callbacks: InspectorCallbacks
  ) {
    this.root = root;
    this.shiftsRoot = shiftsRoot;
    this.callbacks = callbacks;
    this.emptyEl = this.buildEmptyMessage();
  }

  private buildEmptyMessage(): HTMLElement {
    const empty = document.createElement("p");
    empty.className = "field-label";
    empty.textContent =
      "Click any agent desk in the office (or a Radar alert) to inspect live tool calls, whisper hints, or stop a loop.";
    return empty;
  }

  renderAgent(agent: AgentRecord | undefined): void {
    // Defer work for a hidden panel until it is revealed.
    if (this.root.hidden) {
      this.pendingAgent = agent;
      this.agentDirty = true;
      return;
    }
    this.paintAgent(agent);
  }

  renderShiftLog(shiftLog: ShiftLogEntry[], afkIncidents: AfkIncident[]): void {
    if (this.shiftsRoot.hidden) {
      this.pendingShiftLog = shiftLog;
      this.pendingIncidents = afkIncidents;
      this.shiftsDirty = true;
      return;
    }
    this.paintShiftLog(shiftLog, afkIncidents);
  }

  /** Render any deferred (hidden) panel that is now visible. */
  flush(): void {
    if (!this.root.hidden && this.agentDirty) {
      this.agentDirty = false;
      this.paintAgent(this.pendingAgent);
    }
    if (!this.shiftsRoot.hidden && this.shiftsDirty) {
      this.shiftsDirty = false;
      this.paintShiftLog(this.pendingShiftLog, this.pendingIncidents);
    }
  }

  private paintAgent(agent: AgentRecord | undefined): void {
    if (!agent) {
      this.currentAgentId = null;
      this.shell = null;
      this.feedSignature = "";
      this.lastTranscriptPath = undefined;
      if (this.emptyEl && this.root.firstChild !== this.emptyEl) {
        this.root.replaceChildren(this.emptyEl);
      } else if (!this.emptyEl) {
        this.root.replaceChildren(this.buildEmptyMessage());
      }
      return;
    }

    if (agent.id !== this.currentAgentId || !this.shell) {
      this.buildShell();
      this.currentAgentId = agent.id;
      this.feedSignature = "";
      this.lastTranscriptPath = agent.transcriptPath;
    }

    const s = this.shell;
    if (!s) return;

    // Portable shell: patch only the text that changed.
    const titleText = `${agent.role} (${agent.avatar.nickname})`;
    if (s.title.textContent !== titleText) s.title.textContent = titleText;

    const subText = `${agent.projectName} | Floor ${
      agent.desk.floorIndex + 1
    } | ${agent.modelName}`;
    if (s.sub.textContent !== subText) s.sub.textContent = subText;

    const statusText = `Status: ${agent.activityText} | Calls: ${agent.invocationNum}`;
    if (s.statusLine.textContent !== statusText) s.statusLine.textContent = statusText;

    this.paintPortrait(s.portrait, agent);

    if (agent.loopAlert.severity !== "none") {
      s.banner.hidden = false;
      s.banner.className = `alert-banner${
        agent.loopAlert.severity === "amber" ? " amber" : ""
      }`;
      s.bannerStrong.textContent =
        agent.loopAlert.severity === "red"
          ? "Loop alert (Warn-only): "
          : "Spinning notice: ";
      const msg = agent.loopAlert.reason ?? "";
      if (s.bannerMsg.textContent !== msg) s.bannerMsg.textContent = msg;
    } else {
      s.banner.hidden = true;
    }

    const whisperLabelText = `Whisper to ${agent.role}`;
    if (s.whisperLabel.textContent !== whisperLabelText) {
      s.whisperLabel.textContent = whisperLabelText;
    }

    const stopText = agent.stopRequested ? "Stop queued" : "Hard stop";
    if (s.stopBtn.textContent !== stopText) s.stopBtn.textContent = stopText;
    if (s.stopBtn.disabled !== agent.stopRequested) {
      s.stopBtn.disabled = agent.stopRequested;
    }

    if (agent.transcriptPath !== this.lastTranscriptPath) {
      this.lastTranscriptPath = agent.transcriptPath;
      if (agent.transcriptPath) {
        s.pathCode.textContent = agent.transcriptPath;
        s.pathRow.hidden = false;
      } else {
        s.pathRow.hidden = true;
      }
    }

    const feedTitleText = `Live tool calls (${agent.toolHistory.length})`;
    if (s.feedTitle.textContent !== feedTitleText) {
      s.feedTitle.textContent = feedTitleText;
    }
    this.paintFeed(agent);
  }

  private paintPortrait(portrait: HTMLCanvasElement, agent: AgentRecord): void {
    const pctx = portrait.getContext("2d");
    if (!pctx) return;
    const dpr =
      typeof window !== "undefined"
        ? Math.max(1, window.devicePixelRatio || 1)
        : 1;
    const cssSize = 64;
    const target = Math.round(cssSize * dpr);
    if (portrait.width !== target || portrait.height !== target) {
      portrait.width = target;
      portrait.height = target;
    }
    // 48x48 logical frame, feet anchor at (20, 42): sprite, props, dizzy stars,
    // flaming trashcan, thought bubble and confetti all fit without clipping.
    const logical = 48;
    const scale = target / logical;
    pctx.setTransform(1, 0, 0, 1, 0, 0);
    pctx.clearRect(0, 0, target, target);
    pctx.imageSmoothingEnabled = false;
    pctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawAgentSprite(pctx, agent, 20, 42, 0, false, false);
  }

  private paintFeed(agent: AgentRecord): void {
    const s = this.shell;
    if (!s) return;

    const signature = JSON.stringify(
      agent.toolHistory.map((c) => [
        c.id,
        c.name,
        c.argsSummary,
        c.rawArgsPreview,
        c.error ?? "",
        c.isLoopRepeat ? 1 : 0,
      ])
    );
    if (signature === this.feedSignature) return;
    this.feedSignature = signature;

    // Remember which tool details were expanded before rebuilding the feed.
    for (const el of Array.from(s.feed.querySelectorAll<HTMLDetailsElement>("details.tool-item"))) {
      const callId = el.dataset.callId;
      if (!callId) continue;
      if (el.open) this.openToolIds.add(callId);
      else this.openToolIds.delete(callId);
    }

    const fragment = document.createDocumentFragment();
    for (const call of [...agent.toolHistory].reverse()) {
      const item = document.createElement("details");
      item.className = `tool-item${call.error ? " is-error" : ""}${
        call.isLoopRepeat ? " is-repeat" : ""
      }`;
      item.dataset.callId = call.id;
      if (this.openToolIds.has(call.id)) item.open = true;
      item.addEventListener("toggle", () => {
        if (item.open) this.openToolIds.add(call.id);
        else this.openToolIds.delete(call.id);
      });

      const summary = document.createElement("summary");
      summary.textContent = `${call.name}: ${call.argsSummary || "(no args)"}`;

      if (call.error) {
        const errBadge = document.createElement("span");
        errBadge.className = "tool-badge danger-text";
        errBadge.textContent = "Error";
        summary.appendChild(errBadge);
      }
      if (call.isLoopRepeat) {
        const repBadge = document.createElement("span");
        repBadge.className = "tool-badge";
        repBadge.textContent = "Repeat";
        summary.appendChild(repBadge);
      }

      const pre = document.createElement("pre");
      pre.textContent = call.error
        ? `Args: ${call.rawArgsPreview}\nError: ${call.error}`
        : `Args: ${call.rawArgsPreview}`;
      item.append(summary, pre);
      fragment.appendChild(item);
    }
    s.feed.replaceChildren(fragment);
  }

  private buildShell(): void {
    const root = this.root;
    root.replaceChildren();

    // Header + 4x Pixel Portrait
    const header = document.createElement("div");
    header.className = "inspector-header";

    const portrait = document.createElement("canvas");
    portrait.className = "portrait-canvas";
    portrait.width = 64;
    portrait.height = 64;

    const info = document.createElement("div");
    const title = document.createElement("strong");
    const sub = document.createElement("div");
    sub.className = "field-label";
    const statusLine = document.createElement("div");
    statusLine.className = "field-label";
    info.append(title, sub, statusLine);

    header.append(portrait, info);
    root.appendChild(header);

    // Loop Alert Banner (visibility toggled in place)
    const banner = document.createElement("div");
    banner.className = "alert-banner";
    banner.hidden = true;
    const bannerStrong = document.createElement("strong");
    const bannerMsg = document.createElement("span");
    banner.append(bannerStrong, bannerMsg);
    root.appendChild(banner);

    // Whisper + Intervention Controls
    const whisperBox = document.createElement("div");
    whisperBox.className = "control-col";
    const whisperLabel = document.createElement("label");
    whisperLabel.className = "field-label";
    whisperLabel.htmlFor = "whisper-input";

    const whisperRow = document.createElement("div");
    whisperRow.className = "whisper-row";
    const input = document.createElement("input");
    input.id = "whisper-input";
    input.type = "text";
    input.placeholder = "Send a steering hint on next model call...";
    const sendBtn = document.createElement("button");
    sendBtn.type = "button";
    sendBtn.className = "primary-btn";
    sendBtn.textContent = "Send whisper";

    const errorEl = document.createElement("p");
    errorEl.className = "error-msg";
    errorEl.hidden = true;

    const sendWhisper = () => {
      const agentId = this.currentAgentId;
      if (!agentId) return;
      const txt = input.value.trim();
      if (!txt || sendBtn.disabled) return;
      errorEl.hidden = true;
      sendBtn.disabled = true;
      // Keep the text in the box until the server confirms the whisper.
      void this.callbacks
        .onWhisper(agentId, txt)
        .then((result) => {
          sendBtn.disabled = false;
          if (result.ok) {
            if (input.value.trim() === txt) input.value = "";
          } else {
            if (!input.value.trim()) input.value = txt;
            errorEl.textContent = result.error ?? "Could not send whisper.";
            errorEl.hidden = false;
          }
        })
        .catch(() => {
          sendBtn.disabled = false;
          if (!input.value.trim()) input.value = txt;
          errorEl.textContent = "Could not send whisper.";
          errorEl.hidden = false;
        });
    };
    sendBtn.addEventListener("click", sendWhisper);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") sendWhisper();
    });
    whisperRow.append(input, sendBtn);

    const quickRow = document.createElement("div");
    quickRow.className = "skill-chips";
    for (const nudge of QUICK_NUDGES) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip-btn";
      chip.textContent = nudge;
      chip.addEventListener("click", () => {
        const agentId = this.currentAgentId;
        if (agentId) void this.callbacks.onWhisper(agentId, nudge);
      });
      quickRow.appendChild(chip);
    }

    const actionRow = document.createElement("div");
    actionRow.className = "control-row";
    const askBtn = document.createElement("button");
    askBtn.type = "button";
    askBtn.className = "hud-btn";
    askBtn.textContent = "Ask me next";
    askBtn.addEventListener("click", () => {
      const agentId = this.currentAgentId;
      if (!agentId || askBtn.disabled) return;
      askBtn.disabled = true;
      void this.callbacks
        .onAskNext(agentId)
        .catch(() => undefined)
        .then(() => {
          askBtn.disabled = false;
        });
    });

    const stopBtn = document.createElement("button");
    stopBtn.type = "button";
    stopBtn.className = "danger-btn";
    stopBtn.textContent = "Hard stop";
    stopBtn.addEventListener("click", () => {
      const agentId = this.currentAgentId;
      if (!agentId || stopBtn.disabled) return;
      stopBtn.disabled = true;
      void this.callbacks
        .onHardStop(agentId)
        .catch(() => undefined)
        .then(() => {
          stopBtn.disabled = false;
        });
    });

    actionRow.append(askBtn, stopBtn);
    whisperBox.append(whisperLabel, whisperRow, errorEl, quickRow, actionRow);
    root.appendChild(whisperBox);

    // Transcript path
    const pathRow = document.createElement("div");
    pathRow.className = "control-row";
    pathRow.hidden = true;
    const pathCode = document.createElement("code");
    pathCode.style.fontSize = "11px";
    pathCode.style.overflowWrap = "anywhere";
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "hud-btn compact";
    copyBtn.textContent = "Copy path";
    copyBtn.addEventListener("click", () => {
      void navigator.clipboard?.writeText(pathCode.textContent ?? "");
      copyBtn.textContent = "Copied";
    });
    pathRow.append(pathCode, copyBtn);
    root.appendChild(pathRow);

    // Live Tool Feed
    const feedTitle = document.createElement("div");
    feedTitle.className = "field-label";
    root.appendChild(feedTitle);

    const feed = document.createElement("div");
    feed.className = "tool-feed";
    root.appendChild(feed);

    this.shell = {
      title,
      sub,
      statusLine,
      portrait,
      banner,
      bannerStrong,
      bannerMsg,
      whisperLabel,
      input,
      sendBtn,
      askBtn,
      stopBtn,
      pathRow,
      pathCode,
      feedTitle,
      feed,
    };

    // Fresh agent selection starts with a clean feed signature.
    this.feedSignature = "";
    this.openToolIds.clear();
  }

  private paintShiftLog(shiftLog: ShiftLogEntry[], afkIncidents: AfkIncident[]): void {
    const signature = JSON.stringify([
      shiftLog.map((e) => [e.id, e.finalStatus, e.stepCount, e.summary ?? ""]),
      afkIncidents.map((i) => [i.id, i.action, i.reason]),
    ]);
    if (signature === this.shiftsSignature) return;
    this.shiftsSignature = signature;

    this.shiftsRoot.replaceChildren();

    if (afkIncidents.length > 0) {
      const incTitle = document.createElement("div");
      incTitle.className = "field-label";
      incTitle.textContent = "Step-Away (AFK) incidents";
      this.shiftsRoot.appendChild(incTitle);

      for (const inc of afkIncidents) {
        const card = document.createElement("div");
        card.className = `alert-banner${
          inc.action === "auto_whisper" ? " amber" : ""
        }`;
        const head = document.createElement("strong");
        head.textContent = `${inc.agentLabel} (${inc.projectName}) — ${
          inc.action === "emergency_stop" ? "AFK Brake Triggered" : "AFK Nudge"
        }: `;
        const body = document.createElement("span");
        body.textContent = inc.reason;
        card.append(head, body);
        this.shiftsRoot.appendChild(card);
      }
    }

    if (shiftLog.length === 0) {
      const empty = document.createElement("p");
      empty.className = "field-label";
      empty.textContent =
        "Finished agents who celebrate in the Break Room and walk out appear here.";
      this.shiftsRoot.appendChild(empty);
      return;
    }

    for (const entry of shiftLog) {
      const item = document.createElement("details");
      item.className = "tool-item";
      const summary = document.createElement("summary");
      summary.textContent = `${entry.role} (${entry.nickname}) — ${entry.projectName} [${entry.finalStatus}]`;
      const meta = document.createElement("div");
      meta.className = "field-label";
      meta.textContent = `Model: ${entry.modelName} | Steps: ${entry.stepCount}`;
      item.append(summary, meta);
      this.shiftsRoot.appendChild(item);
    }
  }
}
