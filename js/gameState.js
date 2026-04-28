// Central game state — a single global instance used by all scenes.

class GameState {
  constructor() { this.reset(); }

  reset() {
    this.tokens        = STARTING_TOKENS;
    this.phase         = 'setup';   // 'setup' | 'playing' | 'event' | 'ended'
    this.currentShift  = 0;         // 0 = setup, 1-6 = active shifts
    this.shiftTimeLeft = SHIFT_DURATION_SEC;

    // 2-D grid: grid[row][col] = null | { type:'machine'|'conveyor'|'qa', id }
    this.grid = Array.from({ length: GRID_ROWS }, () => Array(GRID_COLS).fill(null));

    this.machines  = new Map();  // id → machine object
    this.conveyors = new Map();  // id → conveyor object
    this.qaArea    = null;       // { id, row, col } | null

    // Workers – 8 total, free to use (no monetary cost)
    this.workers = Array.from({ length: STARTING_WORKERS }, (_, i) => ({
      id: `w${i}`,
      status: 'unassigned',     // 'unassigned' | 'operator' | 'transporter' | 'removed'
      assignedMachineId: null,  // set when status === 'operator'
      transportLink: null,      // { fromId, toId } when status === 'transporter'
      removedUntilShift: null   // shift number when they return (strike mechanic)
    }));

    this.chemSpill       = null;  // { row, col, endShift } — 3×3 contamination zone
    this.brokenMachines  = new Set();   // machine IDs currently broken
    this.brokenConveyors = new Set();   // conveyor IDs currently broken

    this.shiftHistory  = [];  // [ { shift, throughput, distance, score, tokens } ]
    this.currentEvent  = null;

    // Live scoring state (per-second accumulation)
    this.liveTotalThroughput = 0;   // total units produced across all seconds
    this.liveTotalScore      = 0;   // running score (throughput*2 minus penalties)
    this.liveShiftThroughput = 0;   // throughput accumulated in current shift only

    this._nextId = 1;
  }

  // ── ID factory ─────────────────────────────────────────────────────────────
  _id() { return `e${this._nextId++}`; }

  // ── Region helpers ─────────────────────────────────────────────────────────
  // Regions are column-based (flow: left → right).
  getRegion(col) {
    if (col >= 0  && col <= 6)  return 1;
    if (col >= 7  && col <= 13) return 2;
    if (col >= 14 && col <= 20) return 3;
    return null;
  }

  // ── Grid cell utilities ────────────────────────────────────────────────────
  inBounds(row, col) {
    return row >= 0 && row < GRID_ROWS && col >= 0 && col < GRID_COLS;
  }

  isCellFree(row, col) {
    if (!this.inBounds(row, col)) return false;
    return this.grid[row][col] === null;
  }

  _occupy(cells, type, id) {
    for (const { row, col } of cells) {
      if (this.inBounds(row, col)) this.grid[row][col] = { type, id };
    }
  }

  _free(cells) {
    for (const { row, col } of cells) {
      if (this.inBounds(row, col)) this.grid[row][col] = null;
    }
  }

  // ── Cell footprint helpers ─────────────────────────────────────────────────
  machineCells(row, col) {
    return [
      { row, col }, { row, col: col + 1 },
      { row: row + 1, col }, { row: row + 1, col: col + 1 }
    ];
  }

  conveyorCells(row, col, orientation) {
    const cells = [];
    if (orientation === 'H') {
      for (let c = col; c < col + CONVEYOR_CONFIG.length; c++) cells.push({ row, col: c });
    } else {
      for (let r = row; r < row + CONVEYOR_CONFIG.length; r++) cells.push({ row: r, col });
    }
    return cells;
  }

  // ── Placement validation ───────────────────────────────────────────────────

  // Returns { ok, reason } for placing a 2×2 entity at (row, col)
  canPlace2x2(row, col, requiredRegion) {
    // Must fit within grid
    if (!this.inBounds(row + 1, col + 1))
      return { ok: false, reason: 'Out of grid bounds.' };

    // Region check — based on columns (flow is left→right)
    if (requiredRegion !== null) {
      for (let c = col; c <= col + 1; c++) {
        if (this.getRegion(c) !== requiredRegion)
          return { ok: false, reason: `Must be placed in Region ${requiredRegion}.` };
      }
    }

    // All 4 cells must be free
    for (let r = row; r <= row + 1; r++) {
      for (let c = col; c <= col + 1; c++) {
        if (!this.isCellFree(r, c))
          return { ok: false, reason: 'Cell is already occupied.' };
      }
    }

    // 1-cell gap from every other machine / QA.
    // rowGap = number of empty rows between the two 2×2 footprints (< 1 means touching/overlapping).
    // colGap = same for columns. Both must be >= 1 OR one axis must have >= 1 gap.
    const _gap = (a, b) => Math.max(a, b) - Math.min(a + MACHINE_SIZE - 1, b + MACHINE_SIZE - 1) - 1;
    const allFixed = [...this.machines.values(), ...(this.qaArea ? [this.qaArea] : [])];
    for (const m of allFixed) {
      const rowGap = _gap(row, m.row);
      const colGap = _gap(col, m.col);
      if (rowGap < 1 && colGap < 1) {
        return { ok: false, reason: 'Must leave at least 1 empty cell gap between machines.' };
      }
    }

    return { ok: true, reason: '' };
  }

  canPlaceConveyor(row, col, orientation) {
    const cells = this.conveyorCells(row, col, orientation);
    for (const { row: r, col: c } of cells) {
      if (!this.inBounds(r, c))  return { ok: false, reason: 'Conveyor extends out of grid bounds.' };
      if (!this.isCellFree(r, c)) return { ok: false, reason: 'A cell is already occupied.' };
    }
    return { ok: true, reason: '' };
  }

  // ── Add entities ───────────────────────────────────────────────────────────
  addMachine(type, row, col) {
    const id = this._id();
    const machine = { id, type, level: 1, row, col, isBroken: false, operatorId: null, committed: false };
    this.machines.set(id, machine);
    this._occupy(this.machineCells(row, col), 'machine', id);
    this.tokens -= MACHINE_BASE_COST;
    return machine;
  }

  addConveyor(orientation, row, col) {
    const id = this._id();
    const conveyor = { id, orientation, row, col, isBroken: false, committed: false };
    this.conveyors.set(id, conveyor);
    this._occupy(this.conveyorCells(row, col, orientation), 'conveyor', id);
    this.tokens -= CONVEYOR_CONFIG.cost;
    return conveyor;
  }

  addQA(row, col) {
    const id = this._id();
    this.qaArea = { id, row, col, committed: false };
    this._occupy(this.machineCells(row, col), 'qa', id);
    this.tokens -= QA_CONFIG.cost;
    return this.qaArea;
  }

  commitAll() {
    for (const [, m] of this.machines) m.committed = true;
    for (const [, c] of this.conveyors) c.committed = true;
    if (this.qaArea) this.qaArea.committed = true;
  }

  // ── Remove / sell entities ─────────────────────────────────────────────────
  _unassignWorkersOf(machineId) {
    for (const w of this.workers) {
      if (w.status === 'operator' && w.assignedMachineId === machineId) {
        w.status = 'unassigned'; w.assignedMachineId = null;
      }
      if (w.status === 'transporter' && w.transportLink &&
          (w.transportLink.fromId === machineId || w.transportLink.toId === machineId)) {
        w.status = 'unassigned'; w.transportLink = null;
      }
    }
  }

  removeMachine(id) {
    const m = this.machines.get(id); if (!m) return;
    const totalCost = MACHINE_BASE_COST + (m.level - 1) * MACHINE_UPGRADE_COST;
    if (!m.committed) this.tokens += totalCost;
    else              this.tokens += totalCost * 0.5;
    this._free(this.machineCells(m.row, m.col));
    this._unassignWorkersOf(id);
    this.machines.delete(id);
    this.brokenMachines.delete(id);
  }

  upgradeMachine(id) {
    const m = this.machines.get(id);
    if (!m || m.level >= 3 || this.tokens < MACHINE_UPGRADE_COST) return false;
    m.level++;
    this.tokens -= MACHINE_UPGRADE_COST;
    return true;
  }

  removeConveyor(id) {
    const c = this.conveyors.get(id); if (!c) return;
    const isBroken = c.isBroken || this.brokenConveyors.has(id);
    if (!isBroken) {
      // Only working conveyors give a refund
      if (!c.committed) this.tokens += CONVEYOR_CONFIG.cost;
      else              this.tokens += CONVEYOR_CONFIG.cost * 0.5;
    }
    // Broken conveyors are scrapped for 0 tokens
    this._free(this.conveyorCells(c.row, c.col, c.orientation));
    this._unassignWorkersOf(id);
    this.conveyors.delete(id);
    this.brokenConveyors.delete(id);
  }

  removeQA() {
    if (!this.qaArea) return;
    if (!this.qaArea.committed) this.tokens += QA_CONFIG.cost;
    else                        this.tokens += QA_CONFIG.cost * 0.5;
    this._free(this.machineCells(this.qaArea.row, this.qaArea.col));
    this.qaArea = null;
  }

  // ── Break / repair helpers ────────────────────────────────────────────────
  /**
   * Mark a machine as broken: persists across shifts until repaired.
   * Also unassigns its operator back to the free pool (operator cannot work
   * on a broken machine).
   */
  markMachineBroken(id) {
    const m = this.machines.get(id);
    if (!m) return;
    this.brokenMachines.add(id);
    m.isBroken = true;
    if (m.operatorId) {
      const w = this.workers.find(w => w.id === m.operatorId);
      if (w && w.status === 'operator') {
        w.status = 'unassigned';
        w.assignedMachineId = null;
      }
      m.operatorId = null;
    }
  }

  /**
   * Repair a broken machine (restores functionality). Caller is responsible
   * for charging the token cost.
   */
  repairMachine(id) {
    const m = this.machines.get(id);
    if (!m) return;
    this.brokenMachines.delete(id);
    m.isBroken = false;
  }

  /**
   * Mark a conveyor as broken: persists across shifts until repaired.
   */
  markConveyorBroken(id) {
    const c = this.conveyors.get(id);
    if (!c) return;
    this.brokenConveyors.add(id);
    c.isBroken = true;
  }

  /**
   * Repair a broken conveyor. Caller is responsible for charging the cost.
   */
  repairConveyor(id) {
    const c = this.conveyors.get(id);
    if (!c) return;
    this.brokenConveyors.delete(id);
    c.isBroken = false;
  }

  // ── Worker assignment ──────────────────────────────────────────────────────
  assignOperator(workerId, machineId) {
    const w = this.workers.find(w => w.id === workerId);
    const m = this.machines.get(machineId);
    if (!w || !m || w.status !== 'unassigned' || m.operatorId !== null) return false;
    w.status = 'operator'; w.assignedMachineId = machineId;
    m.operatorId = workerId;
    return true;
  }

  unassignWorker(workerId) {
    const w = this.workers.find(w => w.id === workerId);
    if (!w) return;
    if (w.status === 'operator') {
      const m = this.machines.get(w.assignedMachineId);
      if (m) m.operatorId = null;
      w.assignedMachineId = null;
    }
    if (w.status === 'transporter') w.transportLink = null;
    w.status = 'unassigned';
  }

  assignTransporter(workerId, fromId, toId) {
    const w = this.workers.find(w => w.id === workerId);
    if (!w || w.status !== 'unassigned') return false;
    w.status = 'transporter';
    w.transportLink = { fromId, toId };
    return true;
  }

  // ── Utility queries ────────────────────────────────────────────────────────
  getMachinesByRegion(regionNum) {
    return [...this.machines.values()].filter(m => this.getRegion(m.col) === regionNum);
  }

  isMachineOperational(machineId) {
    const m = this.machines.get(machineId);
    if (!m) return false;
    if (m.isBroken || this.brokenMachines.has(machineId)) return false;
    if (m.operatorId === null) return false;
    if (this.isMachineContaminated(machineId)) return false;
    return true;
  }

  isSpillCell(row, col) {
    if (!this.chemSpill) return false;
    const { row: sr, col: sc } = this.chemSpill;
    return row >= sr && row <= sr + 2 && col >= sc && col <= sc + 2;
  }

  /**
   * Returns true if any cell of the given footprint overlaps the 3x3 spill zone.
   */
  _entityOverlapsSpill(cells) {
    if (!this.chemSpill) return false;
    for (const { row, col } of cells) {
      if (this.isSpillCell(row, col)) return true;
    }
    return false;
  }

  /**
   * Check if a machine is contaminated by the chemical spill.
   */
  isMachineContaminated(machineId) {
    const m = this.machines.get(machineId);
    if (!m) return false;
    return this._entityOverlapsSpill(this.machineCells(m.row, m.col));
  }

  /**
   * Check if a conveyor is contaminated by the chemical spill.
   */
  isConveyorContaminated(conveyorId) {
    const c = this.conveyors.get(conveyorId);
    if (!c) return false;
    return this._entityOverlapsSpill(this.conveyorCells(c.row, c.col, c.orientation));
  }

  /**
   * Check if the QA area is contaminated by the chemical spill.
   */
  isQAContaminated() {
    if (!this.qaArea) return false;
    return this._entityOverlapsSpill(this.machineCells(this.qaArea.row, this.qaArea.col));
  }

  // Obstacle set for pathfinding: machines + chem spill; conveyors are passable for material flow
  getObstacleSet(excludeIds = []) {
    const obs = new Set();
    for (const [id, m] of this.machines) {
      if (excludeIds.includes(id)) continue;
      for (let r = m.row; r <= m.row + 1; r++)
        for (let c = m.col; c <= m.col + 1; c++) obs.add(`${r},${c}`);
    }
    if (this.qaArea && !excludeIds.includes(this.qaArea.id)) {
      const { row, col } = this.qaArea;
      for (let r = row; r <= row + 1; r++)
        for (let c = col; c <= col + 1; c++) obs.add(`${r},${c}`);
    }
    if (this.chemSpill) {
      const { row, col } = this.chemSpill;
      for (let r = row; r <= row + 2; r++)
        for (let c = col; c <= col + 2; c++) obs.add(`${r},${c}`);
    }
    return obs;
  }

  /**
   * Obstacles transporter workers cannot walk through: machines, QA area,
   * chemical spill, and ALL conveyor footprints (workers cannot traverse
   * conveyor belts — use material flow / conveyors only for shipped goods).
   * Excluded entity IDs omit that footprint from the obstacle set (for BFS endpoints).
   */
  getWorkerWalkObstacleSet(excludeIds = []) {
    const obs = this.getObstacleSet(excludeIds);
    for (const [id, conv] of this.conveyors) {
      if (excludeIds.includes(id)) continue;
      for (const { row, col } of this.conveyorCells(conv.row, conv.col, conv.orientation))
        obs.add(`${row},${col}`);
    }
    return obs;
  }

  /**
   * Build a contiguous conveyor chain starting from a given conveyor.
   * Two conveyors link if an endpoint cell of one is orthogonally adjacent
   * to an endpoint cell of the other (supports L-shapes).
   */
  getConveyorChain(startConvId) {
    const visited = new Set();
    const queue = [startConvId];
    visited.add(startConvId);
    while (queue.length > 0) {
      const cId = queue.shift();
      const conv = this.conveyors.get(cId);
      if (!conv) continue;
      const ends = this._conveyorEndpoints(conv);
      for (const [, nbr] of this.conveyors) {
        if (visited.has(nbr.id)) continue;
        const nbrEnds = this._conveyorEndpoints(nbr);
        if (this._endpointsAdjacent(ends, nbrEnds)) {
          visited.add(nbr.id);
          queue.push(nbr.id);
        }
      }
    }
    return visited;
  }

  /**
   * Returns the two endpoint cells for a conveyor
   * (first and last cells in its footprint).
   */
  _conveyorEndpoints(conv) {
    const cells = this.conveyorCells(conv.row, conv.col, conv.orientation);
    return [cells[0], cells[cells.length - 1]];
  }

  /**
   * True if any endpoint of group A is orthogonally adjacent to any endpoint of group B.
   */
  _endpointsAdjacent(endsA, endsB) {
    for (const a of endsA) {
      for (const b of endsB) {
        if (Math.abs(a.row - b.row) + Math.abs(a.col - b.col) === 1) return true;
      }
    }
    return false;
  }

  /**
   * Returns the two extreme endpoint cells of an entire conveyor chain.
   * These are endpoints that have NO adjacent conveyor endpoint from another
   * conveyor in the chain (i.e. they face outward).
   */
  getChainExtremeEndpoints(chainConvIds) {
    const allEndpoints = [];
    for (const cId of chainConvIds) {
      const conv = this.conveyors.get(cId);
      if (!conv) continue;
      const ends = this._conveyorEndpoints(conv);
      for (const ep of ends) {
        allEndpoints.push({ ...ep, convId: cId });
      }
    }
    const extremes = [];
    for (const ep of allEndpoints) {
      const dirs = [[-1,0],[1,0],[0,-1],[0,1]];
      let touchesOtherConvInChain = false;
      for (const [dr, dc] of dirs) {
        const nr = ep.row + dr, nc = ep.col + dc;
        const cell = this.inBounds(nr, nc) ? this.grid[nr][nc] : null;
        if (cell && cell.type === 'conveyor' && cell.id !== ep.convId && chainConvIds.has(cell.id)) {
          touchesOtherConvInChain = true;
          break;
        }
      }
      if (!touchesOtherConvInChain) extremes.push(ep);
    }
    return extremes;
  }

  // Cells covered by working conveyors (excludes broken & contaminated)
  getConveyorCellSet() {
    const cells = new Set();
    for (const [id, conv] of this.conveyors) {
      if (conv.isBroken || this.brokenConveyors.has(id)) continue;
      if (this.isConveyorContaminated(id)) continue;
      for (const { row, col } of this.conveyorCells(conv.row, conv.col, conv.orientation))
        cells.add(`${row},${col}`);
    }
    return cells;
  }

  // Workers assigned as transporters to a specific link (from→to)
  transportersOnLink(fromId, toId) {
    return this.workers.filter(w =>
      w.status === 'transporter' && w.transportLink &&
      w.transportLink.fromId === fromId && w.transportLink.toId === toId
    );
  }

  // Total transport capacity (workers) covering a machine→machine link
  linkWorkerCapacity(fromId, toId) {
    return this.transportersOnLink(fromId, toId).length * WORKER_MAX_DISTANCE;
  }

  availableWorkers() {
    return this.workers.filter(w => w.status === 'unassigned');
  }
}

const gameState = new GameState();
