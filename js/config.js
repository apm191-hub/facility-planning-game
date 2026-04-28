// ─── Grid ────────────────────────────────────────────────────────
// Flow direction: LEFT → RIGHT  (Region 1 → 2 → 3)
const CELL_SIZE   = 32;   // pixels per cell (used by ui.js for positioning)
const GRID_ROWS   = 10;
const GRID_COLS   = 21;
const MACHINE_SIZE = 2;   // 2×2 cells

// ─── Regions (column-based, left to right) ───────────────────────
//   Region 1 Pre-Assembly : cols  0–6
//   Region 2 Assembly      : cols  7–13
//   Region 3 Finishing     : cols 14–20
const REGION_CONFIG = {
  1: { startCol:  0, endCol:  6, name: 'Pre-Assembly', machineType: 'blender' },
  2: { startCol:  7, endCol: 13, name: 'Assembly',     machineType: 'packer'  },
  3: { startCol: 14, endCol: 20, name: 'Finishing',    machineType: 'labeler' }
};

// ─── Machines ────────────────────────────────────────────────────
const MACHINE_CONFIG = {
  blender: { region: 1, label: 'BL', displayName: 'Blender' },
  packer:  { region: 2, label: 'PK', displayName: 'Packer'  },
  labeler: { region: 3, label: 'LB', displayName: 'Labeler' }
};
const MACHINE_THROUGHPUT  = { 1: 3, 2: 4, 3: 6 };
const MACHINE_BASE_COST   = 1;
const MACHINE_UPGRADE_COST = 1;
const MAX_MACHINES_PER_REGION = 3;
const MIN_MACHINES_PER_REGION = 1;

// ─── QA Area ─────────────────────────────────────────────────────
const QA_CONFIG = { label: 'QA', displayName: 'QA Area', cost: 1, region: 3 };

// ─── Conveyor Belts ───────────────────────────────────────────────
const CONVEYOR_CONFIG = { displayName: 'Conveyor', cost: 1, length: 3 };

// ─── Economy & Workers ────────────────────────────────────────────
const STARTING_TOKENS    = 20;
const STARTING_WORKERS   = 8;
const WORKER_MAX_DISTANCE = 7;
const QA_PENALTY          = 0.9;

// ─── Game Loop ────────────────────────────────────────────────────
const SHIFT_DURATION_SEC = 60;     // 60 s = 1 minute per shift
const NUM_SHIFTS         = 6;
const DISTANCE_SCALE     = 60;     // penalty multiplier: scaled to 60-second shifts
