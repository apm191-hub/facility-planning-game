/**
 * Scoring module.
 * Called at the end of each shift to compute throughput, distance penalty, and shift score.
 */

/**
 * Calculate per-region throughput totals (only machines with operators, not broken).
 * Returns { r1, r2, r3 }
 */
function calcRegionThroughputs() {
  const totals = { 1: 0, 2: 0, 3: 0 };

  for (const [id, m] of gameState.machines) {
    const region = gameState.getRegion(m.col);   // ← col-based after grid rotation
    if (!region) continue;
    if (!gameState.isMachineOperational(id)) continue;
    totals[region] += MACHINE_THROUGHPUT[m.level];
  }

  return { r1: totals[1], r2: totals[2], r3: totals[3] };
}

/**
 * Apply line-balancing cap rules (R1 ≤ R2 ≤ R3).
 */
function applyLineBalancing(r1, r2, r3) {
  const warnings = [];
  let eR1 = r1, eR2 = r2, eR3 = r3;

  if (eR1 > eR2) {
    warnings.push(`R1 overflow: ${eR1} > ${eR2}. Excess ${eR1 - eR2} units discarded.`);
    eR1 = eR2;
  }
  if (eR2 > eR3) {
    warnings.push(`R2 overflow: ${eR2} > ${eR3}. Excess ${eR2 - eR3} units discarded.`);
    eR2 = eR3;
  }

  const systemThroughput = Math.min(eR1, eR2, eR3);
  return { effectiveR1: eR1, effectiveR2: eR2, effectiveR3: eR3, systemThroughput, warnings };
}

/**
 * Full connectivity check: strict ENTRY → R1 → R2 → R3 → EXIT path tracing.
 *
 * A machine contributes throughput ONLY if it lies on at least one complete,
 * unbroken path from ENTRY to EXIT. This prevents isolated machines from
 * inflating regional throughput (the "funnel" fix).
 *
 * Forward-backward propagation:
 *   1. Forward pass  — mark which machines are reachable from ENTRY
 *   2. Backward pass — mark which machines can reach EXIT
 *   3. Intersection  — a machine counts only if BOTH flags are set
 */
function calcFlowConnectivity() {
  const blenders = gameState.getMachinesByRegion(1).filter(m => gameState.isMachineOperational(m.id));
  const packers  = gameState.getMachinesByRegion(2).filter(m => gameState.isMachineOperational(m.id));
  const labelers = gameState.getMachinesByRegion(3).filter(m => gameState.isMachineOperational(m.id));

  const links = {};
  const graph = buildExplicitGraph();

  // ── Step 1: compute all pairwise link flow results ─────────────
  const reachesFromBegin = {};
  for (const b of blenders) reachesFromBegin[b.id] = canFlowFromBegin(b, graph).canFlow;

  const bpFlow = {};
  for (const b of blenders) {
    for (const p of packers) {
      const flow = canMaterialFlow(b, p, graph);
      bpFlow[`${b.id}→${p.id}`] = flow.canFlow;
      links[`${b.id}→${p.id}`] = flow;
    }
  }

  const plFlow = {};
  for (const p of packers) {
    for (const l of labelers) {
      const flow = canMaterialFlow(p, l, graph);
      plFlow[`${p.id}→${l.id}`] = flow.canFlow;
      links[`${p.id}→${l.id}`] = flow;
    }
  }

  const reachesToEnd = {};
  for (const l of labelers) reachesToEnd[l.id] = canFlowToEnd(l, graph).canFlow;

  const reachesQA = {};
  if (gameState.qaArea) {
    const qa = gameState.qaArea;
    for (const l of labelers) {
      const flow = canMaterialFlow(l, qa, graph);
      links[`${l.id}→qa`] = flow;
      reachesQA[l.id] = flow.canFlow;
    }
  }

  // ── Step 2: forward pass (reachable from ENTRY) ────────────────
  const fwdBlender = {};  // blender reachable from ENTRY
  for (const b of blenders) fwdBlender[b.id] = !!reachesFromBegin[b.id];

  const fwdPacker = {};   // packer reachable from a valid blender
  for (const p of packers) {
    fwdPacker[p.id] = blenders.some(b => fwdBlender[b.id] && bpFlow[`${b.id}→${p.id}`]);
  }

  const fwdLabeler = {};  // labeler reachable from a valid packer
  for (const l of labelers) {
    fwdLabeler[l.id] = packers.some(p => fwdPacker[p.id] && plFlow[`${p.id}→${l.id}`]);
  }

  // ── Step 3: backward pass (can reach EXIT) ─────────────────────
  // QA connection is now optional (affects per-labeler multiplier only).
  // A labeler is valid as long as it can reach EXIT regardless of QA.
  const bwdLabeler = {};
  for (const l of labelers) {
    bwdLabeler[l.id] = !!reachesToEnd[l.id];
  }

  const bwdPacker = {};   // packer can reach a valid labeler
  for (const p of packers) {
    bwdPacker[p.id] = labelers.some(l => bwdLabeler[l.id] && plFlow[`${p.id}→${l.id}`]);
  }

  const bwdBlender = {};  // blender can reach a valid packer
  for (const b of blenders) {
    bwdBlender[b.id] = packers.some(p => bwdPacker[p.id] && bpFlow[`${b.id}→${p.id}`]);
  }

  // ── Step 4: intersection — machine on a complete path ──────────
  const validBlender = {};
  for (const b of blenders) validBlender[b.id] = fwdBlender[b.id] && bwdBlender[b.id];

  const validPacker = {};
  for (const p of packers) validPacker[p.id] = fwdPacker[p.id] && bwdPacker[p.id];

  const validLabeler = {};
  for (const l of labelers) validLabeler[l.id] = fwdLabeler[l.id] && bwdLabeler[l.id];

  // ── Step 5: connected throughput (only valid machines count) ────
  let r1Connected = 0;
  for (const b of blenders) { if (validBlender[b.id]) r1Connected += MACHINE_THROUGHPUT[b.level]; }

  let r2Connected = 0;
  for (const p of packers) { if (validPacker[p.id]) r2Connected += MACHINE_THROUGHPUT[p.level]; }

  // Per-labeler QA multiplier: default is 90% penalty for EVERY path. A path
  // is upgraded to 100% only if its labeler explicitly routes through the QA
  // area before EXIT. If no QA area exists on the board, every path stays at 90%.
  let r3Connected = 0;
  for (const l of labelers) {
    if (!validLabeler[l.id]) continue;
    const routesThroughQA = !!(gameState.qaArea && reachesQA[l.id] && !gameState.isQAContaminated());
    const labelerQaMult = routesThroughQA ? 1.0 : QA_PENALTY;
    r3Connected += MACHINE_THROUGHPUT[l.level] * labelerQaMult;
  }

  // Legacy compat maps used by calcTotalDistance and validateLayout
  const reachesAnyPacker  = {};
  for (const b of blenders) reachesAnyPacker[b.id] = validBlender[b.id];
  const reachesAnyLabeler = {};
  for (const p of packers) reachesAnyLabeler[p.id] = validPacker[p.id];

  // Summary flags for UI
  const anyBeginR1 = blenders.some(b => reachesFromBegin[b.id]);
  const anyR1R2    = Object.values(bpFlow).some(v => v);
  const anyR2R3    = Object.values(plFlow).some(v => v);
  const anyR3End   = labelers.some(l => reachesToEnd[l.id]);

  return {
    blenders, packers, labelers,
    r1Connected, r2Connected, r3Connected,
    reachesFromBegin, reachesAnyPacker, reachesAnyLabeler, reachesToEnd, reachesQA,
    anyBeginR1, anyR1R2, anyR2R3, anyR3End,
    links
  };
}

/**
 * Calculate total distance penalty for active links.
 * Only counts links between machines that are on a valid complete path.
 */
function calcTotalDistance(connectivity) {
  const { blenders, packers, labelers, reachesAnyPacker, reachesAnyLabeler, reachesQA } = connectivity;
  let totalDistance = 0;
  const breakdown   = [];

  for (const b of blenders) {
    if (!reachesAnyPacker[b.id]) continue;
    for (const p of packers) {
      if (!reachesAnyLabeler[p.id]) continue;
      const ld = linkDistance(b, p);
      if (ld.hasPath) {
        totalDistance += ld.distance;
        breakdown.push({ from: b.id, to: p.id, dist: ld.distance, raw: ld.rawLength, covered: ld.coveredByConveyor });
      }
    }
  }

  for (const p of packers) {
    if (!reachesAnyLabeler[p.id]) continue;
    for (const l of labelers) {
      const lKey = l.id;
      if (!connectivity.reachesToEnd[lKey]) continue;
      const ld = linkDistance(p, l);
      if (ld.hasPath) {
        totalDistance += ld.distance;
        breakdown.push({ from: p.id, to: l.id, dist: ld.distance, raw: ld.rawLength, covered: ld.coveredByConveyor });
      }
    }
  }

  if (gameState.qaArea) {
    const qa = gameState.qaArea;
    for (const l of labelers) {
      if (!reachesQA || !reachesQA[l.id]) continue;
      const ld = linkDistance(l, qa);
      if (ld.hasPath) {
        totalDistance += ld.distance;
        breakdown.push({ from: l.id, to: 'qa', dist: ld.distance, raw: ld.rawLength, covered: ld.coveredByConveyor });
      }
    }
  }

  return { totalDistance, breakdown };
}

/**
 * Single source of truth: penalized effective flow rate (units/s) after
 * per-labeler QA multipliers and R1≤R2≤R3 line balancing.
 * Dashboard Flow Rate, throughput accumulation, and Current Score ticks must
 * all use this value (never raw region sums).
 */
function getLiveFlowRatePerSecond() {
  const connectivity = calcFlowConnectivity();
  const lb = applyLineBalancing(connectivity.r1Connected, connectivity.r2Connected, connectivity.r3Connected);
  return Math.round(lb.systemThroughput * 10) / 10;
}

function calcCurrentThroughputRate() {
  return getLiveFlowRatePerSecond();
}

/**
 * Count the total number of grid cells covered by all active transporter workers.
 * Each worker's BFS path length is counted independently (per-worker, not deduplicated).
 */
function calcTransporterSquares() {
  let total = 0;
  for (const w of gameState.workers) {
    if (w.status !== 'transporter' || !w.transportLink) continue;
    const { fromId, toId } = w.transportLink;
    const starts = entityBfsPoints(fromId);
    const ends   = entityBfsPoints(toId);
    if (!starts.length || !ends.length) continue;
    const excludeIds = [fromId, toId].filter(id => id !== 'begin' && id !== 'end');
    const obstacles  = gameState.getWorkerWalkObstacleSet(excludeIds);
    const path = bfsPath(starts, ends, obstacles);
    if (path) total += path.length;
  }
  return total;
}

/**
 * Calculate the raw distance for the current layout (unscaled).
 */
function calcRawDistance() {
  const connectivity = calcFlowConnectivity();
  return calcTotalDistance(connectivity).totalDistance;
}

/**
 * Master scoring function for one shift.
 */
function calcShiftScore() {
  const { r1, r2, r3 } = calcRegionThroughputs();
  const connectivity = calcFlowConnectivity();

  const connR1 = connectivity.r1Connected;
  const connR2 = connectivity.r2Connected;
  const connR3 = connectivity.r3Connected;

  const lb = applyLineBalancing(connR1, connR2, connR3);

  const hasQA = gameState.qaArea !== null;
  // Per-labeler QA mult is already baked into connR3 / systemThroughput.
  const finalThroughput = Math.round(lb.systemThroughput * 10) / 10;

  const { totalDistance, breakdown } = calcTotalDistance(connectivity);

  return {
    shift           : gameState.currentShift,
    rawR1           : r1,
    rawR2           : r2,
    rawR3           : r3,
    connR1, connR2, connR3,
    effectiveR1     : lb.effectiveR1,
    effectiveR2     : lb.effectiveR2,
    effectiveR3     : lb.effectiveR3,
    systemThroughput: lb.systemThroughput,
    hasQA,
    finalThroughput,
    totalDistance,
    distBreakdown   : breakdown,
    shiftScore      : 0,  // overridden in _endShift with new formula
    lbWarnings      : lb.warnings,
    tokens          : gameState.tokens
  };
}

/**
 * Aggregate all shift history into final totals.
 */
function calcFinalTotals() {
  const history = gameState.shiftHistory;
  const totalThroughput = history.reduce((s, r) => s + r.finalThroughput, 0);
  const totalDistance   = history.reduce((s, r) => s + r.totalDistance,   0);
  const finalScore      = history.reduce((s, r) => s + r.shiftScore,      0);
  return { totalThroughput, totalDistance, finalScore, history };
}

/**
 * Quick validation for the UI.
 * Returns { issues[], warnings[], r1, r2, r3, canStart }
 */
function validateLayout() {
  const issues   = [];
  const warnings = [];

  // Minimum machine count
  for (let region = 1; region <= 3; region++) {
    const machines = gameState.getMachinesByRegion(region);
    if (machines.length < MIN_MACHINES_PER_REGION)
      issues.push(`Region ${region}: needs at least ${MIN_MACHINES_PER_REGION} machine.`);
  }

  // Operator coverage
  const unoperated = [...gameState.machines.values()].filter(m => m.operatorId === null);
  if (unoperated.length > 0)
    warnings.push(`${unoperated.length} machine(s) have no operator — they produce 0 throughput.`);

  // Flow connectivity (only run when enough machines exist)
  const blenders = gameState.getMachinesByRegion(1);
  const packers  = gameState.getMachinesByRegion(2);
  const labelers = gameState.getMachinesByRegion(3);

  const opBlenders = blenders.filter(m => gameState.isMachineOperational(m.id));
  const opPackers  = packers.filter(m  => gameState.isMachineOperational(m.id));
  const opLabelers = labelers.filter(m => gameState.isMachineOperational(m.id));

  const graph = buildExplicitGraph();

  // BEGIN → R1
  if (opBlenders.length > 0) {
    const anyBeginR1 = opBlenders.some(b => canFlowFromBegin(b, graph).canFlow);
    if (!anyBeginR1)
      warnings.push('No ENTRY → R1 link: connect a Conveyor or Transporter from the ENTRY area to a Blender.');
  }

  // R1 → R2
  if (opBlenders.length > 0 && opPackers.length > 0) {
    let anyR1R2 = false;
    for (const b of opBlenders) {
      for (const p of opPackers) {
        if (canMaterialFlow(b, p, graph).canFlow) { anyR1R2 = true; break; }
      }
      if (anyR1R2) break;
    }
    if (!anyR1R2)
      warnings.push('No R1 → R2 link: place a Conveyor or assign a Transporter between a Blender and a Packer.');
  }

  // R2 → R3
  if (opPackers.length > 0 && opLabelers.length > 0) {
    let anyR2R3 = false;
    for (const p of opPackers) {
      for (const l of opLabelers) {
        if (canMaterialFlow(p, l, graph).canFlow) { anyR2R3 = true; break; }
      }
      if (anyR2R3) break;
    }
    if (!anyR2R3)
      warnings.push('No R2 → R3 link: place a Conveyor or assign a Transporter between a Packer and a Labeler.');
  }

  // R3 → END
  if (opLabelers.length > 0) {
    const anyR3End = opLabelers.some(l => canFlowToEnd(l, graph).canFlow);
    if (!anyR3End)
      warnings.push('No R3 → EXIT link: connect a Conveyor or Transporter from a Labeler to the EXIT area.');
  }

  // Line-balancing imbalance
  const { r1, r2, r3 } = calcRegionThroughputs();
  if (r1 > r2 && r2 > 0) warnings.push(`R1 throughput (${r1}) > R2 (${r2}) — excess R1 output will be discarded.`);
  if (r2 > r3 && r3 > 0) warnings.push(`R2 throughput (${r2}) > R3 (${r3}) — excess R2 output will be discarded.`);

  return { issues, warnings, r1, r2, r3, canStart: issues.length === 0 };
}
