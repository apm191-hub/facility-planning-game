// BFS-based pathfinder for the game grid.
// Used for:
//   1. Scoring distance between machines (material path, obstacle-aware)
//   2. Transport coverage checks (worker distance)

/**
 * Multi-source → multi-destination BFS.
 * Returns the shortest path (array of {row,col}) from any start to any end,
 * or null if no path exists.
 *
 * @param {Array<{row,col}>} starts  - starting cell candidates
 * @param {Array<{row,col}>} ends    - destination cell candidates
 * @param {Set<string>}      obstacles - blocked cells as "row,col" strings
 */
function bfsPath(starts, ends, obstacles) {
  const endSet = new Set(ends.map(e => `${e.row},${e.col}`));
  const queue  = [];
  const visited = new Set();
  const dirs = [[-1,0],[1,0],[0,-1],[0,1]];

  for (const s of starts) {
    const key = `${s.row},${s.col}`;
    if (!obstacles.has(key) && gameState.inBounds(s.row, s.col)) {
      if (endSet.has(key)) return [s];          // start IS end (adjacent)
      visited.add(key);
      queue.push({ row: s.row, col: s.col, path: [s] });
    }
  }

  while (queue.length > 0) {
    const { row, col, path } = queue.shift();

    for (const [dr, dc] of dirs) {
      const nr = row + dr, nc = col + dc;
      const key = `${nr},${nc}`;
      if (!gameState.inBounds(nr, nc)) continue;
      if (visited.has(key))            continue;
      if (obstacles.has(key))          continue;

      const newPath = [...path, { row: nr, col: nc }];
      if (endSet.has(key)) return newPath;

      visited.add(key);
      queue.push({ row: nr, col: nc, path: newPath });
    }
  }

  return null;  // no path exists
}

/**
 * Returns the 8 cells that are directly adjacent (orthogonally) to a 2×2 block,
 * filtered to be in-bounds.
 */
function adjacentCells2x2(row, col) {
  const cells = [];
  // Top and bottom edges
  for (let c = col; c <= col + 1; c++) {
    cells.push({ row: row - 1, col: c });   // top
    cells.push({ row: row + 2, col: c });   // bottom
  }
  // Left and right edges
  for (let r = row; r <= row + 1; r++) {
    cells.push({ row: r, col: col - 1 });   // left
    cells.push({ row: r, col: col + 2 });   // right
  }
  return cells.filter(c => gameState.inBounds(c.row, c.col));
}

/**
 * Returns the 4 "corner-adjacent" cells of a 2×2 block.
 * These are used for finding the nearest-corner distance.
 */
function cornerCells2x2(row, col) {
  return [
    { row: row - 1, col: col - 1 },
    { row: row - 1, col: col + 2 },
    { row: row + 2, col: col - 1 },
    { row: row + 2, col: col + 2 }
  ].filter(c => gameState.inBounds(c.row, c.col));
}

/**
 * Find the shortest obstacle-aware path between two machines.
 * Uses orthogonal-adjacent cells for start/end so the path naturally
 * traverses through conveyors placed next to machines.
 */
function pathBetweenMachines(machineA, machineB, obstacles) {
  const starts = adjacentCells2x2(machineA.row, machineA.col);
  const ends   = adjacentCells2x2(machineB.row, machineB.col);

  const path = bfsPath(starts, ends, obstacles);
  if (!path) return null;
  return { path, length: path.length };
}

/**
 * Returns BFS-compatible start/end cells for any entity type.
 * Machines / QA → orthogonal adjacent cells of their 2×2 block
 * Conveyors → the conveyor cells themselves (passable for BFS)
 * begin / end → full grid-edge column
 */
function entityBfsPoints(entityId) {
  if (entityId === 'begin') {
    const cells = [];
    for (let r = 0; r < GRID_ROWS; r++) cells.push({ row: r, col: 0 });
    return cells;
  }
  if (entityId === 'end') {
    const cells = [];
    for (let r = 0; r < GRID_ROWS; r++) cells.push({ row: r, col: GRID_COLS - 1 });
    return cells;
  }
  const m = gameState.machines.get(entityId);
  if (m) return adjacentCells2x2(m.row, m.col);
  const c = gameState.conveyors.get(entityId);
  if (c) return gameState.conveyorCells(c.row, c.col, c.orientation);
  const qa = gameState.qaArea;
  if (qa && qa.id === entityId) return adjacentCells2x2(qa.row, qa.col);
  return [];
}

/**
 * Compute total coverage (conveyor cells + worker capacity) for a BFS path.
 * Also finds conveyors on the path and counts workers linked to/from them.
 */
function pathCoverage(path, fromId, toId) {
  const convCells = gameState.getConveyorCellSet();
  let convCoverage = 0;
  const conveyorsOnPath = new Set();
  for (const cell of path) {
    const key = `${cell.row},${cell.col}`;
    if (convCells.has(key)) {
      convCoverage++;
      const gridCell = gameState.grid[cell.row][cell.col];
      if (gridCell && gridCell.type === 'conveyor') conveyorsOnPath.add(gridCell.id);
    }
  }

  let workerCov = gameState.linkWorkerCapacity(fromId, toId);
  for (const cId of conveyorsOnPath) {
    workerCov += gameState.linkWorkerCapacity(fromId, cId);
    workerCov += gameState.linkWorkerCapacity(cId, toId);
    for (const cId2 of conveyorsOnPath) {
      if (cId !== cId2) workerCov += gameState.linkWorkerCapacity(cId, cId2);
    }
  }

  return { convCoverage, workerCoverage: workerCov, total: convCoverage + workerCov, conveyorsOnPath };
}

/**
 * Check whether a conveyor chain's extreme endpoints touch two machines.
 * Only the outward-facing endpoint cells count (not side cells).
 * Returns true if one extreme is adjacent to machineA and another to machineB.
 */
/**
 * Check if every conveyor in a chain set is functional (not broken, not contaminated).
 */
function _chainFullyFunctional(chainIds) {
  for (const cId of chainIds) {
    const c = gameState.conveyors.get(cId);
    if (!c) return false;
    if (c.isBroken || gameState.brokenConveyors.has(cId)) return false;
    if (gameState.isConveyorContaminated(cId)) return false;
  }
  return true;
}

function chainLinksMachines(machineA, machineB) {
  const checked = new Set();
  for (const [cId] of gameState.conveyors) {
    if (checked.has(cId)) continue;
    const chain = gameState.getConveyorChain(cId);
    for (const id of chain) checked.add(id);
    if (!_chainFullyFunctional(chain)) continue;

    const extremes = gameState.getChainExtremeEndpoints(chain);
    const aCells = new Set(gameState.machineCells(machineA.row, machineA.col)
      .map(c => `${c.row},${c.col}`));
    const bCells = new Set(gameState.machineCells(machineB.row, machineB.col)
      .map(c => `${c.row},${c.col}`));

    let touchesA = false, touchesB = false;
    for (const ep of extremes) {
      const dirs = [[-1,0],[1,0],[0,-1],[0,1]];
      for (const [dr, dc] of dirs) {
        const key = `${ep.row + dr},${ep.col + dc}`;
        if (aCells.has(key)) touchesA = true;
        if (bCells.has(key)) touchesB = true;
      }
    }
    if (touchesA && touchesB) return { linked: true, chain };
  }
  return { linked: false, chain: null };
}

/**
 * Calculate the distance-penalty contribution for one machine→machine link.
 * Distance counts only non-conveyor cells. Conveyor cells on the path reduce
 * the penalty, and distance counting starts from the cell AFTER the conveyor
 * endpoint (not from the last conveyor cell itself).
 */
function linkDistance(machineA, machineB) {
  const obstacles = gameState.getObstacleSet([machineA.id, machineB.id]);
  const result    = pathBetweenMachines(machineA, machineB, obstacles);

  if (!result) {
    return { distance: 0, coveredByConveyor: 0, rawLength: 0, hasPath: false, path: [] };
  }

  const convCells = gameState.getConveyorCellSet();
  let covered = 0;
  for (const cell of result.path) {
    if (convCells.has(`${cell.row},${cell.col}`)) covered++;
  }

  const distance = Math.max(0, result.length - covered);
  return { distance, coveredByConveyor: covered, rawLength: result.length, hasPath: true, path: result.path };
}

/**
 * Whether a worker can legally walk orthogonally from entity `fromId` to `toId`,
 * using only traversable grid cells — never crossing conveyor footprints or machines
 * except at the endpoints. If no route exists (boxed in), transport is invalid.
 */
function isTransporterWalkValid(fromId, toId) {
  const excludeIds = [fromId, toId].filter(id => id !== 'begin' && id !== 'end');
  const obstacles  = gameState.getWorkerWalkObstacleSet(excludeIds);
  const starts     = entityBfsPoints(fromId);
  const ends       = entityBfsPoints(toId);
  if (!starts.length || !ends.length) return false;
  return !!bfsPath(starts, ends, obstacles);
}

// ═══════════════════════════════════════════════════════════════════
//  EXPLICIT CONNECTION GRAPH
//  Material flow is determined ONLY by explicit connections:
//    1. Conveyor chain endpoints physically adjacent to an entity
//    2. Transporter workers assigned between two entities
//  NO implicit BFS-through-empty-cells. NO free coverage from proximity.
// ═══════════════════════════════════════════════════════════════════

/**
 * Build the explicit connection graph. Nodes = entity IDs + 'begin' + 'end'.
 * Edges exist ONLY for conveyor chain endpoint adjacencies and transporter assignments.
 * Returns a Map<string, Set<string>> adjacency list.
 *
 * Mixed-mode bridging: when a transporter worker's endpoint is a conveyor, the
 * endpoint is resolved to the conveyor's chain representative. This lets
 * sequential Worker ↔ Conveyor ↔ Worker chains count as a single continuous
 * link (e.g. ENTRY → Worker → Conveyor → Blender or Labeler → Conveyor →
 * Worker → EXIT are both valid).
 */
function buildExplicitGraph() {
  const adj = new Map();
  const ensure = (id) => { if (!adj.has(id)) adj.set(id, new Set()); };
  const link = (a, b) => { ensure(a); ensure(b); adj.get(a).add(b); adj.get(b).add(a); };

  // 1. Conveyor chain endpoint adjacencies (built first so we can resolve
  //    transporter endpoints that land on a conveyor to its chain rep).
  const convToChainRep = new Map();
  const checked = new Set();
  for (const [cId] of gameState.conveyors) {
    if (checked.has(cId)) continue;
    const chain = gameState.getConveyorChain(cId);
    for (const id of chain) checked.add(id);
    if (!_chainFullyFunctional(chain)) continue;

    const chainRepId = `_chain_${[...chain][0]}`;
    for (const id of chain) {
      link(chainRepId, id);
      convToChainRep.set(id, chainRepId);
    }

    const extremes = gameState.getChainExtremeEndpoints(chain);
    for (const ep of extremes) {
      if (ep.col === 0) link(chainRepId, 'begin');
      if (ep.col === GRID_COLS - 1) link(chainRepId, 'end');

      const dirs = [[-1,0],[1,0],[0,-1],[0,1]];
      for (const [dr, dc] of dirs) {
        const nr = ep.row + dr, nc = ep.col + dc;
        if (nc < 0) { link(chainRepId, 'begin'); continue; }
        if (nc >= GRID_COLS) { link(chainRepId, 'end'); continue; }
        if (!gameState.inBounds(nr, nc)) continue;
        const cell = gameState.grid[nr][nc];
        if (cell && (cell.type === 'machine' || cell.type === 'qa')) {
          link(chainRepId, cell.id);
        }
      }
    }
  }

  // 2. Transporter worker links — resolve conveyor endpoints to their
  //    functional chain rep so mixed Worker/Conveyor bridging works.
  const resolveEndpoint = (id) => {
    if (convToChainRep.has(id)) return convToChainRep.get(id);
    return id;
  };
  for (const w of gameState.workers) {
    if (w.status !== 'transporter' || !w.transportLink) continue;
    const { fromId, toId } = w.transportLink;
    if (!isTransporterWalkValid(fromId, toId)) continue;
    link(resolveEndpoint(fromId), resolveEndpoint(toId));
  }

  return adj;
}

/**
 * BFS over the explicit connection graph.
 * Only traverses through conveyor chain internal nodes (_chain_*) as
 * intermediaries. Never routes through other machines or begin/end,
 * ensuring connections must be DIRECT (shared conveyor chain or transporter).
 */
function explicitReachable(graph, fromId, toId) {
  if (fromId === toId) return true;
  const visited = new Set();
  const queue = [fromId];
  visited.add(fromId);
  while (queue.length > 0) {
    const curr = queue.shift();
    const neighbors = graph.get(curr);
    if (!neighbors) continue;
    for (const n of neighbors) {
      if (n === toId) return true;
      if (visited.has(n)) continue;
      if (n.startsWith('_chain_')) {
        visited.add(n);
        queue.push(n);
      }
    }
  }
  return false;
}

/**
 * Check whether material can flow from the BEGIN area to a machine.
 * Requires an explicit connection (conveyor chain or transporter).
 */
function canFlowFromBegin(machine, graph) {
  const g = graph || buildExplicitGraph();
  return { canFlow: explicitReachable(g, 'begin', machine.id), rawLength: 0 };
}

/**
 * Check whether material can flow from a machine to the END area.
 */
function canFlowToEnd(machine, graph) {
  const g = graph || buildExplicitGraph();
  return { canFlow: explicitReachable(g, machine.id, 'end'), rawLength: 0 };
}

/**
 * Check whether material can flow from machineA to machineB.
 * Requires an explicit connection (conveyor chain or transporter).
 */
function canMaterialFlow(machineA, machineB, graph) {
  const g = graph || buildExplicitGraph();
  const canFlow = explicitReachable(g, machineA.id, machineB.id);
  return { canFlow, rawLength: 0, conveyorCoverage: 0, workerCoverage: 0, shortage: canFlow ? 0 : Infinity };
}
