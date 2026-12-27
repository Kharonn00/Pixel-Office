import {
  getSuitesForFloor,
  MANAGER_DESK_POINT,
} from "../shared/layout.js";
import type {
  AgentKind,
  DeskAssignment,
  FloorState,
  ProjectSuiteState,
} from "../shared/types.js";

interface SuiteOccupancy {
  suiteIndex: number;
  suiteId: string;
  projectId: string | null;
  projectName: string | null;
  occupants: (string | null)[];
  /** Real project of each occupant (differs from the suite when shared). */
  occupantProjectIds: (string | null)[];
  occupantProjectNames: (string | null)[];
}

interface FloorData {
  floorIndex: number;
  managerOccupant: string | null;
  suites: SuiteOccupancy[];
}

export class FloorAllocator {
  private floors: FloorData[] = [];
  private agentToDesk = new Map<string, DeskAssignment>();

  constructor() {
    this.createFloor(0);
  }

  private createFloor(floorIndex: number): FloorData {
    const geom = getSuitesForFloor(floorIndex);
    const floor: FloorData = {
      floorIndex,
      managerOccupant: null,
      suites: geom.map((s) => ({
        suiteIndex: s.suiteIndex,
        suiteId: s.id,
        projectId: null,
        projectName: null,
        occupants: new Array(s.desks.length).fill(null),
        occupantProjectIds: new Array(s.desks.length).fill(null),
        occupantProjectNames: new Array(s.desks.length).fill(null),
      })),
    };
    this.floors.push(floor);
    return floor;
  }

  assignDesk(
    agentId: string,
    projectId: string,
    projectName: string,
    kind: AgentKind
  ): DeskAssignment {
    const existing = this.agentToDesk.get(agentId);
    if (existing) return existing;

    // 1. Manager gets F1 Manager Office if vacant
    if (kind === "manager" && this.floors[0].managerOccupant === null) {
      this.floors[0].managerOccupant = agentId;
      const desk: DeskAssignment = {
        floorIndex: 0,
        suiteId: "f1-manager",
        suiteName: "Manager Office",
        deskIndex: 0,
        tileX: MANAGER_DESK_POINT.x,
        tileY: MANAGER_DESK_POINT.y,
      };
      this.agentToDesk.set(agentId, desk);
      return desk;
    }

    // 2. Try existing suite for this project with a free desk
    for (const floor of this.floors) {
      for (const suite of floor.suites) {
        if (suite.projectId === projectId) {
          const freeIdx = suite.occupants.indexOf(null);
          if (freeIdx !== -1) {
            return this.claimSuiteDesk(
              agentId,
              floor.floorIndex,
              suite,
              freeIdx,
              projectId,
              projectName
            );
          }
        }
      }
    }

    // 3. Try an unclaimed suite on any existing floor
    for (const floor of this.floors) {
      for (const suite of floor.suites) {
        if (suite.projectId === null) {
          return this.claimSuiteDesk(
            agentId,
            floor.floorIndex,
            suite,
            0,
            projectId,
            projectName
          );
        }
      }
    }

    // 4. Try any free desk in any suite (overflow sharing)
    for (const floor of this.floors) {
      for (const suite of floor.suites) {
        const freeIdx = suite.occupants.indexOf(null);
        if (freeIdx !== -1) {
          // Record the occupant's own project so signage can be recomputed
          // when the suite's original project departs.
          return this.claimSuiteDesk(
            agentId,
            floor.floorIndex,
            suite,
            freeIdx,
            projectId,
            projectName
          );
        }
      }
    }

    // 5. All existing floors full -> open a new upper floor
    const newFloor = this.createFloor(this.floors.length);
    return this.claimSuiteDesk(
      agentId,
      newFloor.floorIndex,
      newFloor.suites[0],
      0,
      projectId,
      projectName
    );
  }

  private claimSuiteDesk(
    agentId: string,
    floorIndex: number,
    suite: SuiteOccupancy,
    deskIndex: number,
    projectId: string,
    projectName: string
  ): DeskAssignment {
    suite.projectId ??= projectId;
    suite.projectName ??= projectName;
    suite.occupants[deskIndex] = agentId;
    suite.occupantProjectIds[deskIndex] = projectId;
    suite.occupantProjectNames[deskIndex] = projectName;

    const geom = getSuitesForFloor(floorIndex)[suite.suiteIndex];
    const point = geom.desks[deskIndex];
    const desk: DeskAssignment = {
      floorIndex,
      suiteId: suite.suiteId,
      suiteName: suite.projectName,
      deskIndex,
      tileX: point.x,
      tileY: point.y,
    };
    this.agentToDesk.set(agentId, desk);
    return desk;
  }

  /** Move a desk assignment from one agent id to another (Manager re-keying). */
  renameAgent(oldId: string, newId: string): void {
    if (oldId === newId) return;
    const desk = this.agentToDesk.get(oldId);
    if (!desk) return;
    this.agentToDesk.delete(oldId);
    this.agentToDesk.set(newId, desk);

    const floor = this.floors[desk.floorIndex];
    if (!floor) return;
    if (desk.suiteId === "f1-manager") {
      if (floor.managerOccupant === oldId) floor.managerOccupant = newId;
      return;
    }
    const suite = floor.suites.find((s) => s.suiteId === desk.suiteId);
    if (suite && suite.occupants[desk.deskIndex] === oldId) {
      suite.occupants[desk.deskIndex] = newId;
    }
  }

  releaseDesk(agentId: string): void {
    const desk = this.agentToDesk.get(agentId);
    if (!desk) return;
    this.agentToDesk.delete(agentId);

    const floor = this.floors[desk.floorIndex];
    if (!floor) return;

    if (desk.suiteId === "f1-manager") {
      if (floor.managerOccupant === agentId) {
        floor.managerOccupant = null;
      }
    } else {
      const suite = floor.suites.find((s) => s.suiteId === desk.suiteId);
      if (suite) {
        suite.occupants[desk.deskIndex] = null;
        suite.occupantProjectIds[desk.deskIndex] = null;
        suite.occupantProjectNames[desk.deskIndex] = null;
        const nextOccupant = suite.occupants.findIndex((o) => o !== null);
        if (nextOccupant === -1) {
          suite.projectId = null;
          suite.projectName = null;
        } else {
          // Recompute signage from the remaining occupants.
          suite.projectId =
            suite.occupantProjectIds[nextOccupant] ?? suite.projectId;
          suite.projectName =
            suite.occupantProjectNames[nextOccupant] ?? suite.projectName;
        }
      }
    }

    // Collapse trailing empty upper floors (keep F1 always)
    while (this.floors.length > 1) {
      const last = this.floors[this.floors.length - 1];
      const hasAny = last.suites.some((s) => s.occupants.some((o) => o !== null));
      if (hasAny) break;
      this.floors.pop();
    }
  }

  getFloors(): FloorState[] {
    return this.floors.map((floor) => {
      const suites: ProjectSuiteState[] = floor.suites.map((s) => ({
        suiteId: s.suiteId,
        floorIndex: floor.floorIndex,
        projectId: s.projectId ?? "",
        projectName: s.projectName ?? "Open Suite",
        capacity: s.occupants.length,
        occupiedCount: s.occupants.filter((o) => o !== null).length,
      }));
      if (floor.floorIndex === 0) {
        suites.unshift({
          suiteId: "f1-manager",
          floorIndex: 0,
          projectId: "hq",
          projectName: "Manager Office",
          capacity: 1,
          occupiedCount: floor.managerOccupant ? 1 : 0,
          isManagerOffice: true,
        });
      }
      const capacity =
        floor.suites.reduce((sum, s) => sum + s.occupants.length, 0) +
        (floor.floorIndex === 0 ? 1 : 0); // +1 Manager Office on F1
      const occupiedCount = floor.suites.reduce(
        (sum, s) => sum + s.occupants.filter((o) => o !== null).length,
        0
      );
      return {
        floorIndex: floor.floorIndex,
        label: floor.floorIndex === 0 ? "F1: HQ" : `F${floor.floorIndex + 1}`,
        suites,
        capacity,
        occupiedCount:
          occupiedCount + (floor.floorIndex === 0 && floor.managerOccupant ? 1 : 0),
      };
    });
  }
}
