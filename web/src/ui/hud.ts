import type { AgentRecord, FloorState } from "../../../shared/types.js";

export interface HudCallbacks {
  onSelectFloor: (floorIndex: number) => void;
  onJumpToAgent: (agentId: string) => void;
  onToggleAfk: () => void;
  onToggleSound: () => void;
  onDemoAction: (action: string) => void;
}

/** Last rendered content signature per container, to skip redundant rebuilds. */
const renderedSignatures = new WeakMap<HTMLElement, string>();

export function renderFloorTabs(
  container: HTMLElement,
  floors: FloorState[],
  currentFloor: number,
  onSelect: (floorIndex: number) => void
): void {
  const signature = JSON.stringify([
    currentFloor,
    floors.map((f) => [f.floorIndex, f.label, f.occupiedCount]),
  ]);
  if (renderedSignatures.get(container) === signature) return;
  renderedSignatures.set(container, signature);

  container.replaceChildren();
  for (const floor of floors) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `floor-tab${floor.floorIndex === currentFloor ? " active" : ""}`;
    btn.textContent = `${floor.label} (${floor.occupiedCount})`;
    btn.setAttribute("aria-pressed", String(floor.floorIndex === currentFloor));
    btn.addEventListener("click", () => onSelect(floor.floorIndex));
    container.appendChild(btn);
  }
}

export function renderRadarStrip(
  container: HTMLElement,
  agents: AgentRecord[],
  onJumpToAgent: (agentId: string) => void
): void {
  const alerted = agents.filter((a) => a.loopAlert.severity !== "none");
  const signature = JSON.stringify(
    alerted.map((a) => [a.id, a.role, a.loopAlert.severity, a.desk.floorIndex])
  );
  if (renderedSignatures.get(container) === signature) return;
  renderedSignatures.set(container, signature);

  container.replaceChildren();
  if (alerted.length === 0) {
    const span = document.createElement("span");
    span.className = "radar-calm";
    span.textContent = "All clear";
    container.appendChild(span);
    return;
  }

  for (const agent of alerted) {
    const btn = document.createElement("button");
    btn.type = "button";
    const isAmber = agent.loopAlert.severity === "amber";
    btn.className = `radar-pill${isAmber ? " amber" : ""}`;
    btn.textContent = `${isAmber ? "Spinning" : "Looping"}: ${agent.role} (F${
      agent.desk.floorIndex + 1
    })`;
    btn.addEventListener("click", () => onJumpToAgent(agent.id));
    container.appendChild(btn);
  }
}
