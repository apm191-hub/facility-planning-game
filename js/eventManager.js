/**
 * Random Events — pool of 7 event types, one fires each shift boundary.
 */

const EVENT_TYPES = [
  {
    id: 'blender_break',
    name: 'Blender Breakdown!',
    description: 'One of your Blenders has malfunctioned. It will produce 0 throughput until repaired.',
    icon: '🔧',
    choices: [
      { id: 'fix',   label: 'Repair  (–2 Tokens)', cost: 2 },
      { id: 'leave', label: 'Leave it broken',       cost: 0 }
    ],
    apply(choice) {
      const blenders = gameState.getMachinesByRegion(1);
      const working  = blenders.filter(m => !gameState.brokenMachines.has(m.id));
      if (working.length === 0) return { message: 'No working blenders to break.' };
      const target = working[Math.floor(Math.random() * working.length)];
      if (choice === 'fix') {
        if (gameState.tokens < 2) return { message: 'Not enough tokens!' };
        gameState.tokens -= 2;
        return { message: `Blender ${target.id} repaired.`, brokenId: null };
      }
      gameState.markMachineBroken(target.id);
      return { message: `Blender is now broken.`, brokenId: target.id };
    }
  },
  {
    id: 'packer_break',
    name: 'Packer Breakdown!',
    description: 'One of your Packers has malfunctioned. It will produce 0 throughput until repaired.',
    icon: '🔧',
    choices: [
      { id: 'fix',   label: 'Repair  (–2 Tokens)', cost: 2 },
      { id: 'leave', label: 'Leave it broken',       cost: 0 }
    ],
    apply(choice) {
      const packers = gameState.getMachinesByRegion(2);
      const working = packers.filter(m => !gameState.brokenMachines.has(m.id));
      if (working.length === 0) return { message: 'No working packers to break.' };
      const target = working[Math.floor(Math.random() * working.length)];
      if (choice === 'fix') {
        if (gameState.tokens < 2) return { message: 'Not enough tokens!' };
        gameState.tokens -= 2;
        return { message: `Packer repaired.`, brokenId: null };
      }
      gameState.markMachineBroken(target.id);
      return { message: `Packer is now broken.`, brokenId: target.id };
    }
  },
  {
    id: 'labeler_break',
    name: 'Labeler Breakdown!',
    description: 'One of your Labelers has malfunctioned. It will produce 0 throughput until repaired.',
    icon: '🔧',
    choices: [
      { id: 'fix',   label: 'Repair  (–2 Tokens)', cost: 2 },
      { id: 'leave', label: 'Leave it broken',       cost: 0 }
    ],
    apply(choice) {
      const labelers = gameState.getMachinesByRegion(3);
      const working  = labelers.filter(m => !gameState.brokenMachines.has(m.id));
      if (working.length === 0) return { message: 'No working labelers to break.' };
      const target = working[Math.floor(Math.random() * working.length)];
      if (choice === 'fix') {
        if (gameState.tokens < 2) return { message: 'Not enough tokens!' };
        gameState.tokens -= 2;
        return { message: `Labeler repaired.`, brokenId: null };
      }
      gameState.markMachineBroken(target.id);
      return { message: `Labeler is now broken.`, brokenId: target.id };
    }
  },
  {
    id: 'conveyor_break',
    name: 'Conveyor Belt Snapped!',
    description: 'A conveyor belt has broken. Repair it immediately, leave it broken for later repair, or scrap it entirely (no refund).',
    icon: '⚠️',
    choices: [
      { id: 'fix',    label: 'Repair  (–1 Token)',                cost: 1 },
      { id: 'leave',  label: 'Leave it broken',                   cost: 0 },
      { id: 'remove', label: 'Scrap conveyor  (0T, no refund)',   cost: 0 }
    ],
    apply(choice) {
      const working = [...gameState.conveyors.values()].filter(c => !gameState.brokenConveyors.has(c.id));
      if (working.length === 0) return { message: 'No working conveyors to break.' };
      const target = working[Math.floor(Math.random() * working.length)];

      // The conveyor has already broken — mark it before handling player choice.
      gameState.markConveyorBroken(target.id);

      if (choice === 'fix') {
        if (gameState.tokens < 1) return { message: 'Not enough tokens!' };
        gameState.tokens -= 1;
        gameState.repairConveyor(target.id);
        return { message: 'Conveyor repaired immediately.' };
      }
      if (choice === 'remove') {
        // Conveyor is broken → removeConveyor gives 0 refund per economy rules.
        gameState.removeConveyor(target.id);
        return { message: 'Conveyor scrapped (no refund).', removedId: target.id };
      }
      // 'leave': already marked broken, nothing more to do.
      return { message: 'Conveyor left broken — repair via right-click during setup.', brokenId: target.id };
    }
  },
  {
    id: 'budget_increase',
    name: 'Emergency Funding!',
    description: 'Corporate has sent emergency funds. You receive 3 Tokens!',
    icon: '💰',
    choices: [
      { id: 'accept', label: 'Accept (+3 Tokens)', cost: 0 }
    ],
    apply() {
      gameState.tokens += 3;
      return { message: 'Received 3 Tokens.' };
    }
  },
  {
    id: 'chemical_spill',
    name: 'Chemical Spill!',
    description: 'A 3×3 section of your facility is contaminated. Everything inside is unusable for this shift.',
    icon: '☣️',
    choices: [
      { id: 'hazmat', label: 'Call Hazmat Team  (–3 Tokens)', cost: 3 },
      { id: 'wait',   label: 'Wait it out (lasts 1 shift)',    cost: 0 }
    ],
    apply(choice, spillRow, spillCol) {
      if (choice === 'hazmat') {
        if (gameState.tokens < 3) return { message: 'Not enough tokens!' };
        gameState.tokens -= 3;
        gameState.chemSpill = null;
        return { message: 'Hazmat team cleaned the spill immediately.' };
      }
      // Spill lasts until end of next shift
      gameState.chemSpill = {
        row: spillRow, col: spillCol,
        endShift: gameState.currentShift + 1
      };
      return { message: `Spill at (${spillRow},${spillCol}) for 1 shift.`, spillRow, spillCol };
    }
  },
  {
    id: 'workers_strike',
    name: 'Workers Strike!',
    description: 'Workers are demanding better conditions. Remove 2 workers from the board OR pay 2 Tokens to resolve.',
    icon: '✊',
    choices: [
      { id: 'pay',    label: 'Resolve Strike  (–2 Tokens)', cost: 2 },
      { id: 'remove', label: 'Remove 2 workers for 1 shift', cost: 0 }
    ],
    apply(choice) {
      if (choice === 'pay') {
        if (gameState.tokens < 2) return { message: 'Not enough tokens!' };
        gameState.tokens -= 2;
        return { message: 'Strike resolved.' };
      }
      // Return list of workers that CAN be removed (not already removed)
      const active = gameState.workers.filter(w => w.status !== 'removed');
      return {
        message: 'Select 2 workers to remove.',
        requiresWorkerSelection: true,
        count: 2,
        eligibleWorkers: active
      };
    }
  }
];

/**
 * Pick a random event from the pool (uniform random, repeats allowed).
 */
function getRandomEvent() {
  const idx = Math.floor(Math.random() * EVENT_TYPES.length);
  return EVENT_TYPES[idx];
}

/**
 * Generate a random spill position (top-left of 3×3 area).
 * Ensures the entire 3×3 fits inside the grid.
 */
function randomSpillPosition() {
  const row = Math.floor(Math.random() * (GRID_ROWS - 2));
  const col = Math.floor(Math.random() * (GRID_COLS - 2));
  return { row, col };
}

/**
 * Clear expired chemical spills at the start of a new shift.
 */
function tickSpill() {
  if (gameState.chemSpill && gameState.currentShift > gameState.chemSpill.endShift) {
    gameState.chemSpill = null;
  }
}

/**
 * Clear strike-removed workers at the start of a new shift (they return after 1 shift).
 */
function tickStrike() {
  for (const w of gameState.workers) {
    if (w.status === 'removed' && w.removedUntilShift !== null &&
        gameState.currentShift >= w.removedUntilShift) {
      w.status = 'unassigned';
      w.removedUntilShift = null;
    }
  }
}
