'use strict';
// ═══════════════════════════════════════════════════════════════
//  ui.js  –  Complete vanilla-JS / HTML / CSS UI for the game.
//  No external libraries.  Works from file:// without a server.
// ═══════════════════════════════════════════════════════════════

// ─── Module State ──────────────────────────────────────────────
let _mode       = null;    // placement mode ('blender'|'packer'|…) or null
let _selWorker  = null;    // selected worker id or null
let _wkMode     = 'operator'; // 'operator' | 'transporter'
let _trFrom     = null;    // first machine click for transporter link
let _shiftTimer = null;    // setInterval handle
let _strikeLeft = 0;       // workers still to be removed (strike event)
let _spillPos   = null;    // pending spill {row,col} for chemical_spill event
let _curEvent   = null;    // current event object

// entity id → DOM element
const _ents = new Map();
// worker DOM elements (indexed 0-7)
let _wkEls = [];

// DOM refs (set in init())
let _grid, _entLayer, _prevLayer, _ovlLayer, _gridWrap;

// ─── Helpers ───────────────────────────────────────────────────
const $  = (id) => document.getElementById(id);
const px = (n)  => `${n}px`;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ─── SCREEN MANAGEMENT ─────────────────────────────────────────
function _showScreen(name) {
  ['menu', 'game', 'end'].forEach(s => {
    const el = $(`screen-${s}`);
    if (el) el.hidden = (s !== name);
  });
}

// ─── GRID BUILDING ─────────────────────────────────────────────
function _buildGrid() {
  _grid.innerHTML = '';
  for (let row = 0; row < GRID_ROWS; row++) {
    for (let col = 0; col < GRID_COLS; col++) {
      const cell = document.createElement('div');
      const region = gameState.getRegion(col);   // col-based region
      cell.className = `grid-cell r${region}`;
      cell.dataset.row = row;
      cell.dataset.col = col;
      // Vertical region boundaries at cols 6 and 13
      if (col === 6 || col === 13) cell.classList.add('region-border');
      _grid.appendChild(cell);
    }
  }
}

// ─── ENTITY RENDERING ──────────────────────────────────────────
function _makeEl(entity, type) {
  const el = document.createElement('div');
  el.className = `entity entity-${type}`;
  el.dataset.entityId   = entity.id;
  el.dataset.entityType = type;

  const cs = CELL_SIZE;

  if (type === 'machine') {
    el.classList.add(entity.type);
    if (!entity.committed) el.classList.add('uncommitted');
    el.style.left   = px(entity.col * cs + 1);
    el.style.top    = px(entity.row * cs + 1);
    el.style.width  = px(MACHINE_SIZE * cs - 2);
    el.style.height = px(MACHINE_SIZE * cs - 2);
    const crowns = '♛'.repeat(entity.level - 1);
    el.innerHTML =
      (crowns ? `<span class="upgrade-crowns">${crowns}</span>` : '') +
      (!entity.committed ? `<span class="new-badge">NEW</span>` : '') +
      `<span class="e-label">${MACHINE_CONFIG[entity.type].label}</span>` +
      `<span class="e-sub">Lv${entity.level}</span>`;
    if (gameState.brokenMachines.has(entity.id)) el.classList.add('broken');
    if (entity.operatorId) {
      const dot = document.createElement('div');
      dot.className = 'operator-dot';
      el.appendChild(dot);
    }
  } else if (type === 'conveyor') {
    const isH = entity.orientation === 'H';
    el.classList.add('conveyor');
    if (!entity.committed) el.classList.add('uncommitted');
    el.style.left   = px(entity.col * cs + 1);
    el.style.top    = px(entity.row * cs + 1);
    el.style.width  = isH ? px(CONVEYOR_CONFIG.length * cs - 2) : px(cs - 2);
    el.style.height = isH ? px(cs - 2) : px(CONVEYOR_CONFIG.length * cs - 2);
    el.innerHTML =
      (!entity.committed ? `<span class="new-badge">NEW</span>` : '') +
      `<span class="e-label">${isH ? '↔' : '↕'}</span>`;
    if (gameState.brokenConveyors.has(entity.id)) el.classList.add('broken');
  } else if (type === 'qa') {
    el.classList.add('qa-area');
    if (!entity.committed) el.classList.add('uncommitted');
    el.style.left   = px(entity.col * cs + 1);
    el.style.top    = px(entity.row * cs + 1);
    el.style.width  = px(MACHINE_SIZE * cs - 2);
    el.style.height = px(MACHINE_SIZE * cs - 2);
    el.innerHTML =
      (!entity.committed ? `<span class="new-badge">NEW</span>` : '') +
      `<span class="e-label">QA</span>`;
  }

  // Right-click → context menu
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (gameState.phase === 'setup' || gameState.phase === 'event') {
      _showCtx(e.clientX, e.clientY, entity.id, type);
    }
  });

  // Left-click → worker assignment OR remove/upgrade menu
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    if (_mode) return;
    if (_selWorker) {
      if (type === 'machine' || type === 'qa') {
        _assignWorkerTo(entity.id);
      } else if (type === 'conveyor' && _wkMode === 'transporter') {
        _assignWorkerTo(entity.id);
      } else if (type === 'conveyor' && _wkMode === 'operator') {
        _toast('Operators can only be assigned to machines, not conveyors.');
      }
    } else if (gameState.phase === 'setup' || gameState.phase === 'event') {
      _showCtx(e.clientX, e.clientY, entity.id, type);
    }
  });

  return el;
}

function _renderEntity(entity, type) {
  if (_ents.has(entity.id)) { _ents.get(entity.id).remove(); _ents.delete(entity.id); }
  const el = _makeEl(entity, type);
  _entLayer.appendChild(el);
  _ents.set(entity.id, el);
}

function _removeEntEl(id) {
  if (_ents.has(id)) { _ents.get(id).remove(); _ents.delete(id); }
}

function _renderAll() {
  _entLayer.innerHTML = '';
  _ents.clear();
  for (const [, m] of gameState.machines)  _renderEntity(m,  'machine');
  for (const [, c] of gameState.conveyors)  _renderEntity(c, 'conveyor');
  if (gameState.qaArea) _renderEntity(gameState.qaArea, 'qa');
  _renderOverlays();
}

function _renderOverlays() {
  _ovlLayer.innerHTML = '';

  // Transporter path highlights (workers only, not conveyors)
  _renderTransporterPaths();

  // Chemical spill
  if (gameState.chemSpill) {
    const { row, col } = gameState.chemSpill;
    const div = document.createElement('div');
    div.className = 'chem-spill';
    div.style.left   = px(col * CELL_SIZE);
    div.style.top    = px(row * CELL_SIZE);
    div.style.width  = px(3 * CELL_SIZE);
    div.style.height = px(3 * CELL_SIZE);
    div.textContent  = '☣';
    _ovlLayer.appendChild(div);
  }
  // Broken / contaminated highlights via CSS classes
  for (const [id, el] of _ents) {
    const isBroken = gameState.brokenMachines.has(id) || gameState.brokenConveyors.has(id);
    const isContaminated = gameState.isMachineContaminated(id) ||
                           gameState.isConveyorContaminated(id) ||
                           (gameState.qaArea && gameState.qaArea.id === id && gameState.isQAContaminated());
    el.classList.toggle('broken', isBroken);
    el.classList.toggle('contaminated', isContaminated);
  }
}

function _renderTransporterPaths() {
  const transporters = gameState.workers.filter(w => w.status === 'transporter' && w.transportLink);
  const seen = new Set();

  for (const w of transporters) {
    const { fromId, toId } = w.transportLink;
    const key = `${fromId}→${toId}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const starts = entityBfsPoints(fromId);
    const ends   = entityBfsPoints(toId);
    if (!starts.length || !ends.length) continue;

    const excludeIds = [fromId, toId].filter(id => id !== 'begin' && id !== 'end');
    const obstacles = gameState.getWorkerWalkObstacleSet(excludeIds);

    const path = bfsPath(starts, ends, obstacles);
    if (!path) continue;

    for (const cell of path) {
      const dot = document.createElement('div');
      dot.className = 'transport-path-dot';
      dot.style.left = px(cell.col * CELL_SIZE);
      dot.style.top  = px(cell.row * CELL_SIZE);
      _ovlLayer.appendChild(dot);
    }
  }
}

// ─── PLACEMENT ─────────────────────────────────────────────────
function _setMode(mode) {
  if (_mode === mode) { _exitMode(); return; }
  _mode = mode;
  // Disable the entire entity layer so clicks pass through to the grid cells
  _entLayer.style.pointerEvents = 'none';
  document.querySelectorAll('.shop-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.mode === mode));
  _prevLayer.innerHTML = '';
}

function _exitMode() {
  _mode = null;
  // Re-enable entity layer so entities are clickable again
  _entLayer.style.pointerEvents = '';
  document.querySelectorAll('.shop-btn').forEach(b => b.classList.remove('active'));
  _prevLayer.innerHTML = '';
}

function _updatePreview(row, col) {
  _prevLayer.innerHTML = '';
  if (!_mode) return;

  let rSpan = 1, cSpan = 1, valid = false;

  if (_mode === 'blender' || _mode === 'packer' || _mode === 'labeler') {
    const region = _mode === 'blender' ? 1 : _mode === 'packer' ? 2 : 3;
    const check  = gameState.canPlace2x2(row, col, region);
    const count  = gameState.getMachinesByRegion(region).length;
    valid  = check.ok && count < MAX_MACHINES_PER_REGION && gameState.tokens >= MACHINE_BASE_COST;
    rSpan = 2; cSpan = 2;
  } else if (_mode === 'qa') {
    const check = gameState.canPlace2x2(row, col, 3);
    valid  = check.ok && !gameState.qaArea && gameState.tokens >= QA_CONFIG.cost;
    rSpan = 2; cSpan = 2;
  } else if (_mode === 'conveyorH') {
    valid  = gameState.canPlaceConveyor(row, col, 'H').ok && gameState.tokens >= CONVEYOR_CONFIG.cost;
    rSpan = 1; cSpan = CONVEYOR_CONFIG.length;
  } else if (_mode === 'conveyorV') {
    valid  = gameState.canPlaceConveyor(row, col, 'V').ok && gameState.tokens >= CONVEYOR_CONFIG.cost;
    rSpan = CONVEYOR_CONFIG.length; cSpan = 1;
  }

  const prev = document.createElement('div');
  prev.className = `preview-el ${valid ? 'valid' : 'invalid'}`;
  prev.style.left   = px(col * CELL_SIZE);
  prev.style.top    = px(row * CELL_SIZE);
  prev.style.width  = px(cSpan * CELL_SIZE);
  prev.style.height = px(rSpan * CELL_SIZE);
  _prevLayer.appendChild(prev);
}

function _tryPlace(row, col) {
  if (!_mode) return;

  if (_mode === 'blender' || _mode === 'packer' || _mode === 'labeler') {
    const region = _mode === 'blender' ? 1 : _mode === 'packer' ? 2 : 3;
    if (gameState.getMachinesByRegion(region).length >= MAX_MACHINES_PER_REGION)
      { _toast(`Max ${MAX_MACHINES_PER_REGION} machines per region!`); return; }
    const check = gameState.canPlace2x2(row, col, region);
    if (!check.ok) { _toast(check.reason); return; }
    if (gameState.tokens < MACHINE_BASE_COST) { _toast('Not enough tokens!'); return; }
    const m = gameState.addMachine(_mode, row, col);
    _renderEntity(m, 'machine');
  } else if (_mode === 'qa') {
    if (gameState.qaArea) { _toast('Only one QA area allowed!'); return; }
    const check = gameState.canPlace2x2(row, col, 3);
    if (!check.ok) { _toast(check.reason); return; }
    if (gameState.tokens < QA_CONFIG.cost) { _toast('Not enough tokens!'); return; }
    _renderEntity(gameState.addQA(row, col), 'qa');
  } else if (_mode === 'conveyorH') {
    const check = gameState.canPlaceConveyor(row, col, 'H');
    if (!check.ok) { _toast(check.reason); return; }
    if (gameState.tokens < CONVEYOR_CONFIG.cost) { _toast('Not enough tokens!'); return; }
    _renderEntity(gameState.addConveyor('H', row, col), 'conveyor');
  } else if (_mode === 'conveyorV') {
    const check = gameState.canPlaceConveyor(row, col, 'V');
    if (!check.ok) { _toast(check.reason); return; }
    if (gameState.tokens < CONVEYOR_CONFIG.cost) { _toast('Not enough tokens!'); return; }
    _renderEntity(gameState.addConveyor('V', row, col), 'conveyor');
  }

  _prevLayer.innerHTML = '';
  _refreshAll();
}

// ─── WORKERS ───────────────────────────────────────────────────
function _buildWorkerTokens() {
  const cont = $('worker-tokens');
  cont.innerHTML = '';
  _wkEls = [];
  gameState.workers.forEach((w, i) => {
    const el = document.createElement('div');
    el.className = 'wk-token';
    el.textContent = i + 1;
    _styleWorkerEl(el, w);
    el.addEventListener('click', () => _onWorkerClick(w.id));
    cont.appendChild(el);
    _wkEls.push(el);
  });
}

function _styleWorkerEl(el, w) {
  el.classList.remove('op', 'tr', 'removed', 'selected');
  if (w.status === 'operator')    el.classList.add('op');
  if (w.status === 'transporter') el.classList.add('tr');
  if (w.status === 'removed')     el.classList.add('removed');
  if (_selWorker === w.id)        el.classList.add('selected');
}

function _refreshWorkers() {
  gameState.workers.forEach((w, i) => {
    if (_wkEls[i]) _styleWorkerEl(_wkEls[i], w);
  });
  const free = gameState.workers.filter(w => w.status === 'unassigned').length;
  $('worker-count-label').textContent = `(${free} free)`;
}

function _onWorkerClick(wId) {
  if (gameState.phase !== 'setup' && gameState.phase !== 'event') return;
  if (_mode) _exitMode();
  const w = gameState.workers.find(w => w.id === wId);
  if (!w) return;

  // Strike selection
  if (_strikeLeft > 0) {
    if (w.status === 'removed') return;
    gameState.unassignWorker(wId);
    w.status = 'removed';
    w.removedUntilShift = gameState.currentShift + 1;
    _strikeLeft--;
    _toast(_strikeLeft > 0
      ? `Select ${_strikeLeft} more worker(s) to remove.`
      : 'Workers removed. Resume when ready.');
    _renderAll(); _refreshAll();
    return;
  }

  // Unassign if already assigned
  if (w.status !== 'unassigned' && w.status !== 'removed') {
    gameState.unassignWorker(wId);
    _selWorker = null;
    _trFrom = null;
    _renderAll(); _refreshAll();
    return;
  }

  // Select / deselect
  _selWorker = (_selWorker === wId) ? null : wId;
  _trFrom = null;
  _refreshWorkers();

  if (_selWorker) {
    $('worker-hint-text').textContent =
      _wkMode === 'operator'
        ? 'Now click a machine to assign as Operator.'
        : 'Click SOURCE machine, then DESTINATION machine.';
  } else {
    $('worker-hint-text').textContent = 'Click a worker, then click a machine.';
  }
}

function _entityName(id) {
  if (id === 'begin') return 'ENTRY';
  if (id === 'end')   return 'EXIT';
  const m = gameState.machines.get(id);
  if (m) return `${MACHINE_CONFIG[m.type].displayName} (${id})`;
  const c = gameState.conveyors.get(id);
  if (c) return `Conveyor ${c.orientation === 'H' ? '↔' : '↕'} (${id})`;
  if (gameState.qaArea && gameState.qaArea.id === id) return `QA Area (${id})`;
  return id;
}

function _assignWorkerTo(entityId) {
  if (!_selWorker) return;
  const w = gameState.workers.find(w => w.id === _selWorker);
  if (!w || w.status !== 'unassigned') {
    _toast('Worker is already assigned — click it again to unassign first.');
    _selWorker = null; _refreshWorkers(); return;
  }

  if (_wkMode === 'operator') {
    if (entityId === 'begin' || entityId === 'end') {
      _toast('Operators can only be assigned to machines, not to entry/exit areas.'); return;
    }
    if (gameState.conveyors.has(entityId)) {
      _toast('Operators can only be assigned to machines, not to conveyors.'); return;
    }
    const m = gameState.machines.get(entityId);
    if (m && m.operatorId !== null) { _toast('That machine already has an operator!'); return; }
    if (gameState.assignOperator(_selWorker, entityId)) {
      _toast('Operator assigned ✓');
      _selWorker = null;
      _renderAll(); _refreshAll();
    }
  } else {
    // Transporter — two-click: source then destination
    if (!_trFrom) {
      _trFrom = entityId;
      $('worker-hint-text').textContent = `Source: ${_entityName(entityId)}. Now click the DESTINATION.`;
    } else {
      if (_trFrom === entityId) { _toast('Source and destination must differ.'); return; }
      if (gameState.assignTransporter(_selWorker, _trFrom, entityId)) {
        _toast(`Transporter: ${_entityName(_trFrom)} → ${_entityName(entityId)} ✓`);
        _selWorker = null; _trFrom = null;
        $('worker-hint-text').textContent = 'Click a worker, then click a machine.';
        _renderAll(); _refreshAll();
      }
    }
  }
  _refreshWorkers();
}

// ─── CONTEXT MENU ──────────────────────────────────────────────
function _showCtx(x, y, entityId, entityType) {
  const menu = $('context-menu');
  menu.innerHTML = '';

  const items = [];

  if (entityType === 'machine') {
    const m = gameState.machines.get(entityId);
    if (m && (gameState.brokenMachines.has(m.id) || m.isBroken)) {
      items.push({
        label: `🔧 Repair machine  (–2 Tokens)`,
        fn: () => {
          if (gameState.tokens < 2) { _toast('Not enough tokens!'); return; }
          gameState.tokens -= 2;
          gameState.repairMachine(m.id);
          _renderAll(); _refreshAll();
          _toast('Machine repaired ✓');
        }
      });
    }
    if (m && m.operatorId) {
      const wk = gameState.workers.find(w => w.id === m.operatorId);
      const wkNum = wk ? gameState.workers.indexOf(wk) + 1 : '?';
      items.push({
        label: `👷 Remove Worker #${wkNum}`,
        fn: () => {
          gameState.unassignWorker(m.operatorId);
          _renderAll(); _refreshAll();
          _toast(`Worker #${wkNum} returned to free pool.`);
        }
      });
    }
    if (m && m.level < 3) {
      items.push({
        label: `Upgrade to Level ${m.level + 1}  (–1 Token)`,
        fn: () => {
          if (gameState.tokens < MACHINE_UPGRADE_COST) { _toast('Not enough tokens!'); return; }
          if (gameState.upgradeMachine(entityId)) { _renderAll(); _refreshAll(); _toast('Machine upgraded!'); }
        }
      });
    }
    if (m) {
      const totalCost = MACHINE_BASE_COST + (m.level - 1) * MACHINE_UPGRADE_COST;
      const refund = m.committed ? totalCost * 0.5 : totalCost;
      const label = m.committed
        ? `🗑 Sell machine (+${refund.toFixed(1)} T, 50% refund)`
        : `🗑 Remove machine (+${refund.toFixed(1)} T, full refund)`;
      items.push({ label, fn: () => { gameState.removeMachine(entityId); _renderAll(); _refreshAll(); _toast(m.committed ? 'Machine sold.' : 'Machine removed.'); } });
    }
  } else if (entityType === 'conveyor') {
    const c = gameState.conveyors.get(entityId);
    if (c) {
      const isBroken = gameState.brokenConveyors.has(c.id) || c.isBroken;
      if (isBroken) {
        // Broken: offer Repair or Scrap (0 refund — no selling a broken conveyor)
        items.push({
          label: `🔧 Repair conveyor  (–1 Token)`,
          fn: () => {
            if (gameState.tokens < 1) { _toast('Not enough tokens!'); return; }
            gameState.tokens -= 1;
            gameState.repairConveyor(c.id);
            _renderAll(); _refreshAll();
            _toast('Conveyor repaired ✓');
          }
        });
        items.push({
          label: `🗑 Scrap conveyor (+0 T — broken, no refund)`,
          fn: () => { gameState.removeConveyor(entityId); _renderAll(); _refreshAll(); _toast('Conveyor scrapped.'); }
        });
      } else {
        // Working: normal sell/remove with appropriate refund
        const refund = c.committed ? CONVEYOR_CONFIG.cost * 0.5 : CONVEYOR_CONFIG.cost;
        const label = c.committed
          ? `🗑 Sell conveyor (+${refund.toFixed(1)} T, 50% refund)`
          : `🗑 Remove conveyor (+${refund.toFixed(1)} T, full refund)`;
        items.push({ label, fn: () => { gameState.removeConveyor(entityId); _renderAll(); _refreshAll(); _toast(c.committed ? 'Conveyor sold.' : 'Conveyor removed.'); } });
      }
    }
  } else if (entityType === 'qa') {
    const qa = gameState.qaArea;
    if (qa) {
      const refund = qa.committed ? QA_CONFIG.cost * 0.5 : QA_CONFIG.cost;
      const label = qa.committed
        ? `🗑 Sell QA area (+${refund.toFixed(1)} T, 50% refund)`
        : `🗑 Remove QA area (+${refund.toFixed(1)} T, full refund)`;
      items.push({ label, fn: () => { gameState.removeQA(); _renderAll(); _refreshAll(); _toast(qa.committed ? 'QA area sold.' : 'QA area removed.'); } });
    }
  }
  items.push({ label: '✕ Cancel', fn: () => {} });

  items.forEach(item => {
    const btn = document.createElement('button');
    btn.className = 'ctx-item';
    btn.textContent = item.label;
    btn.addEventListener('click', (e) => { e.stopPropagation(); _hideCtx(); item.fn(); });
    menu.appendChild(btn);
  });

  const vw = window.innerWidth, vh = window.innerHeight;
  menu.style.left = px(clamp(x, 4, vw - 210));
  menu.style.top  = px(clamp(y, 4, vh - items.length * 38 - 4));
  menu.hidden = false;
}

function _hideCtx() { $('context-menu').hidden = true; }

// ─── GAME FLOW ─────────────────────────────────────────────────
function _lockShop(locked) {
  document.querySelectorAll('.shop-btn, #btn-unassign-all, #btn-op-mode, #btn-tr-mode')
    .forEach(el => { el.disabled = locked; });
  if (locked) _exitMode();
}

function _startGame() {
  const v = validateLayout();
  if (!v.canStart) { _toast(v.issues[0]); return; }
  gameState.commitAll();
  gameState.currentShift = 1;
  gameState.phase = 'playing';
  _lockShop(true);
  _updateActionBtn();
  _startShiftTimer();
  _renderAll();
  _refreshAll();
  _toast('Shift 1 started! 1:00 remaining.');
}

function _startShiftTimer() {
  gameState.shiftTimeLeft = SHIFT_DURATION_SEC;
  gameState.liveShiftThroughput = 0;
  clearInterval(_shiftTimer);
  _shiftTimer = setInterval(() => {
    gameState.shiftTimeLeft = Math.max(0, gameState.shiftTimeLeft - 1);

    // Live tick: accumulate throughput AND grow Current Score in real time.
    // Score grows by `rate` per second (so by end of shift, += rate × 60).
    // The shift's distance penalty is subtracted in _endShift.
    const flowRate = getLiveFlowRatePerSecond();
    gameState.liveTotalThroughput += flowRate;
    gameState.liveShiftThroughput += flowRate;
    gameState.liveTotalScore      += flowRate;

    _updateTimerEl();
    _refreshLiveDashboard(flowRate);

    if (gameState.shiftTimeLeft <= 0) { clearInterval(_shiftTimer); _endShift(); }
  }, 1000);
}

function _updateTimerEl() {
  const el = $('timer-display');
  const t  = gameState.shiftTimeLeft;
  if (gameState.phase === 'playing') {
    const m = Math.floor(t / 60), s = (t % 60).toString().padStart(2, '0');
    el.textContent = `${m}:${s}`;
    el.className = t <= 30 ? 'timer-warn' : 'timer-ok';
    $('shift-label').textContent = `Shift ${gameState.currentShift} / ${NUM_SHIFTS}`;
    $('phase-label').textContent = `SHIFT ${gameState.currentShift} — RUNNING`;
  } else if (gameState.phase === 'setup') {
    el.textContent = 'SETUP'; el.className = 'timer-ok';
    $('phase-label').textContent = 'SETUP PHASE';
    $('shift-label').textContent = 'Shifts: 0 / 6';
  } else if (gameState.phase === 'event') {
    el.textContent = '⏸ PAUSED'; el.className = 'timer-paused';
    $('phase-label').textContent = 'EVENT WINDOW';
  }
}

function _endShift() {
  // Scoring formula (rate snapshotted at shift end):
  //   Shift_Throughput = Rate × 60         (already accumulated tick-by-tick)
  //   Distance_Penalty = Transporter_Squares × Rate × 3
  //   Shift_Score      = Shift_Throughput − Distance_Penalty
  // Throughput is added live each second; here we only deduct the penalty.
  const rate            = getLiveFlowRatePerSecond();
  const shiftThroughput = rate * SHIFT_DURATION_SEC;
  const transporterSq   = calcTransporterSquares();
  const penalty         = transporterSq * rate * 3;
  const shiftScore      = shiftThroughput - penalty;
  gameState.liveTotalScore -= penalty;
  _flashScorePenalty(penalty);

  // Shift revenue: +1 token at the end of shifts 1-5 (not the final shift)
  let shiftRevenue = 0;
  if (gameState.currentShift < NUM_SHIFTS) {
    shiftRevenue = 1;
    gameState.tokens += shiftRevenue;
  }

  const report = calcShiftScore();
  report.shiftThroughput = shiftThroughput;
  report.distancePenalty = penalty;
  report.rawDistance     = transporterSq;
  report.liveScoreAfter  = gameState.liveTotalScore;
  report.shiftRevenue    = shiftRevenue;
  report.shiftScore      = shiftScore;
  gameState.shiftHistory.push(report);

  _refreshAll();
  _showPenaltyPopup(penalty, transporterSq, shiftRevenue);

  if (gameState.currentShift >= NUM_SHIFTS) {
    setTimeout(_endGame, 2400);
  } else {
    gameState.phase = 'event';
    _updateTimerEl();
    setTimeout(_triggerEvent, 1800);
  }
}

function _showPenaltyPopup(penalty, transporterSq, shiftRevenue) {
  const popup = document.createElement('div');
  popup.className = 'penalty-popup';
  popup.innerHTML =
    `<div class="penalty-title">⚠ SHIFT SUMMARY</div>` +
    `<div class="penalty-amount">−${penalty.toFixed(0)} pts penalty</div>` +
    `<div class="penalty-detail">Transporter cells: ${transporterSq} × Rate × 3</div>` +
    (shiftRevenue > 0 ? `<div class="penalty-detail" style="color:#69f0ae">+${shiftRevenue} Token (factory revenue)</div>` : '') +
    `<div class="penalty-score">Score: ${gameState.liveTotalScore.toFixed(0)}</div>`;
  document.body.appendChild(popup);
  setTimeout(() => popup.classList.add('show'), 50);
  setTimeout(() => { popup.classList.remove('show'); setTimeout(() => popup.remove(), 400); }, 2800);
}

function _triggerEvent() {
  tickSpill();
  tickStrike();   // workers with removedUntilShift <= currentShift return here
  _strikeLeft = 0; // safety: clear any stale strike selection state
  _spillPos = null;
  _curEvent = getRandomEvent();
  if (_curEvent.id === 'chemical_spill') _spillPos = randomSpillPosition();
  _showEventModal(_curEvent);
}

function _showEventModal(event) {
  const modal = $('event-modal');
  modal.querySelector('.ev-icon').textContent  = event.icon || '⚡';
  modal.querySelector('.ev-title').textContent = event.name;
  modal.querySelector('.ev-desc').textContent  = event.description;

  const choicesEl = modal.querySelector('.ev-choices');
  choicesEl.innerHTML = '';
  event.choices.forEach(ch => {
    const btn = document.createElement('button');
    btn.className = 'ev-choice-btn';
    btn.textContent = ch.label;
    btn.addEventListener('click', () => _resolveChoice(event, ch.id));
    choicesEl.appendChild(btn);
  });

  modal.hidden = false;
}

function _hideEventModal() { $('event-modal').hidden = true; }

function _resolveChoice(event, choiceId) {
  let result;
  if (event.id === 'chemical_spill') {
    result = event.apply(choiceId, _spillPos ? _spillPos.row : 0, _spillPos ? _spillPos.col : 0);
    _spillPos = null;
  } else {
    result = event.apply(choiceId);
  }

  if (result && result.message === 'Not enough tokens!') { _toast('Not enough tokens for this!'); return; }

  _hideEventModal();

  if (result && result.requiresWorkerSelection) {
    _strikeLeft = result.count;
    _toast(`Strike: click ${result.count} worker token(s) to remove them for 1 shift.`);
  }

  // Unlock shop for layout editing between shifts
  _lockShop(false);
  _renderAll();
  _refreshAll();
  _showResumePrompt();
}

function _showResumePrompt() {
  $('resume-shift-num').textContent = `Shift ${gameState.currentShift + 1}`;
  $('resume-prompt').hidden = false;
}

function _resumeGame() {
  if (_strikeLeft > 0) { _toast(`Still need to remove ${_strikeLeft} more worker(s).`); return; }
  $('resume-prompt').hidden = true;
  gameState.commitAll();
  gameState.currentShift++;
  gameState.phase = 'playing';
  tickSpill();
  // tickStrike is intentionally NOT called here: strike-removed workers return
  // at the START of the next event window (via _triggerEvent), not at shift start.
  _lockShop(true);
  _exitMode();
  _selWorker = null; _trFrom = null;
  _updateActionBtn();
  _startShiftTimer();
  _renderAll();
  _refreshAll();
  _toast(`Shift ${gameState.currentShift} started!`);
}

function _endGame() {
  clearInterval(_shiftTimer);
  gameState.phase = 'ended';
  _showEndScreen();
}

// ─── END SCREEN ────────────────────────────────────────────────
function _showEndScreen() {
  const finalScore      = gameState.liveTotalScore;
  const totalThroughput = gameState.liveTotalThroughput;
  const totalPenalty    = gameState.shiftHistory.reduce((s, r) => s + (r.distancePenalty || 0), 0);

  $('final-score-val').textContent      = finalScore.toFixed(0);
  $('final-throughput-val').textContent = totalThroughput.toFixed(1);
  $('final-distance-val').textContent   = totalPenalty.toFixed(0);
  $('final-tokens-val').textContent     = gameState.tokens.toFixed(1);

  const tbody = $('history-table-body');
  tbody.innerHTML = '';
  gameState.shiftHistory.forEach(row => {
    const tr = document.createElement('tr');
    const pen = row.distancePenalty || 0;
    const netScore = row.shiftScore || 0;
    const sc = netScore >= 0 ? 'pos' : 'neg';
    tr.innerHTML = `
      <td>Shift ${row.shift}</td>
      <td class="green">${(row.shiftThroughput || 0).toFixed(1)}</td>
      <td class="orange">${pen.toFixed(0)}</td>
      <td class="${sc}">${netScore.toFixed(0)}</td>
      <td class="gold">${row.tokens.toFixed(1)} T</td>
      <td>${row.hasQA ? '✓' : '✗'}</td>
      <td style="font-size:11px;color:#8899aa">${row.lbWarnings.length ? row.lbWarnings[0].substring(0, 50) : '—'}</td>
    `;
    tbody.appendChild(tr);
  });
  _showScreen('end');
}

// ─── UI REFRESH ────────────────────────────────────────────────
function _refreshAll() {
  _refreshShop();
  _refreshDashboard();
  _refreshWorkers();
  _updateActionBtn();
}

function _refreshShop() {
  $('token-count').textContent = gameState.tokens.toFixed(1);
}

function _updateActionBtn() {
  const btn = $('btn-action');
  const p = gameState.phase;
  if (p === 'setup') {
    btn.textContent = '▶  START SHIFT 1'; btn.className = 'btn-action start'; btn.disabled = false;
  } else if (p === 'playing') {
    btn.textContent = `⏳  Shift ${gameState.currentShift} in progress…`; btn.className = 'btn-action in-progress'; btn.disabled = true;
  } else if (p === 'event') {
    btn.textContent = '⏸  Event Window Active'; btn.className = 'btn-action event-phase'; btn.disabled = true;
  }
}

// Sets CSS class and inner text for a chain node/arrow element
function _chainEl(id, ok, label, sub) {
  const el = $(id);
  if (!el) return;
  el.className = el.className.replace(/\b(ok|bad)\b/g, '').trim() + (ok ? ' ok' : ' bad');
  if (sub !== undefined) el.querySelector('span').textContent = sub;
  if (label !== undefined) el.childNodes[0].textContent = label;
}
function _chainArrow(id, ok) {
  const el = $(id);
  if (!el) return;
  el.className = 'chain-arrow' + (ok ? ' ok' : ' bad');
  el.textContent = ok ? '→' : '✗';
}

function _refreshChainStatus(r1, r2, r3) {
  const conn = calcFlowConnectivity();

  const beginOk = conn.anyBeginR1;  // ENTRY → at least one Blender
  const r1r2ok  = conn.anyR1R2;     // at least one Blender → Packer
  const r2r3ok  = conn.anyR2R3;     // at least one Packer  → Labeler
  const endOk   = conn.anyR3End;    // at least one Labeler → EXIT

  const hasR1 = r1 > 0;
  const hasR2 = r2 > 0;
  const hasR3 = r3 > 0;

  // Update chain node elements
  _chainEl('cn-entry', beginOk, 'ENTRY', beginOk ? '✓ linked' : '✗ no link');
  _chainArrow('ca-r1', beginOk && hasR1);
  _chainEl('cn-r1', hasR1, 'R1', `${r1} thru`);
  _chainArrow('ca-r2', r1r2ok);
  _chainEl('cn-r2', hasR2, 'R2', `${r2} thru`);
  _chainArrow('ca-r3', r2r3ok);
  _chainEl('cn-r3', hasR3, 'R3', `${r3} thru`);
  _chainArrow('ca-exit', endOk && hasR3);
  _chainEl('cn-exit', endOk, 'EXIT', endOk ? '✓ linked' : '✗ no link');

  // Update begin/end area visual state
  const ba = $('begin-area'), ea = $('end-area');
  if (ba) { ba.classList.toggle('zone-ok', beginOk); ba.classList.toggle('zone-bad', !beginOk); }
  if (ea) { ea.classList.toggle('zone-ok', endOk);   ea.classList.toggle('zone-bad', !endOk);   }

  // Overall label
  const labelEl = $('chain-label');
  if (!labelEl) return;
  const fullyOnline = beginOk && hasR1 && r1r2ok && hasR2 && r2r3ok && hasR3 && endOk;
  const partiallyOn = (hasR1 || hasR2 || hasR3) && !fullyOnline;
  if (fullyOnline) {
    labelEl.textContent = '✓ System ONLINE — full chain active';
    labelEl.className   = 'chain-online';
  } else if (partiallyOn) {
    const issues = [];
    if (!beginOk) issues.push('ENTRY unlinked');
    if (!r1r2ok)  issues.push('R1→R2 gap');
    if (!r2r3ok)  issues.push('R2→R3 gap');
    if (!endOk)   issues.push('EXIT unlinked');
    if (!hasR1)   issues.push('R1 idle');
    if (!hasR2)   issues.push('R2 idle');
    if (!hasR3)   issues.push('R3 idle');
    labelEl.textContent = `⚠ Partial — ${issues.join(', ')}`;
    labelEl.className   = 'chain-partial';
  } else {
    labelEl.textContent = '⛔ OFFLINE — build chain: ENTRY→R1→R2→R3→EXIT';
    labelEl.className   = 'chain-offline';
  }
}

function _refreshLiveDashboard(flowRateThisTick) {
  const thrEl   = $('live-throughput');
  const rateEl  = $('live-rate');
  const scoreEl = $('live-score');
  if (thrEl)   thrEl.textContent   = gameState.liveTotalThroughput.toFixed(1);
  // Same value as tick increment: use passed-in rate during the 1s timer to
  // avoid a double calc + guarantee score/Flow Rate stay mathematically tethered.
  const flow = (typeof flowRateThisTick === 'number')
    ? flowRateThisTick
    : getLiveFlowRatePerSecond();
  if (rateEl)  rateEl.textContent  = flow.toFixed(1) + '/s';
  if (scoreEl) scoreEl.textContent = gameState.liveTotalScore.toFixed(1);
}

/**
 * Flash the Current Score red briefly and float a "-N penalty" label up,
 * so the player notices the end-of-shift deduction.
 */
function _flashScorePenalty(penalty) {
  const scoreEl = $('live-score');
  if (!scoreEl) return;

  // Force-restart the flash animation (drop & re-add the class)
  scoreEl.classList.remove('score-flash');
  // Reading offsetWidth flushes the animation removal so it can replay.
  void scoreEl.offsetWidth;
  scoreEl.classList.add('score-flash');
  setTimeout(() => scoreEl.classList.remove('score-flash'), 1100);

  if (penalty > 0) {
    const float = document.createElement('span');
    float.className = 'score-penalty-float';
    float.textContent = `−${penalty.toFixed(0)} penalty`;
    // Position the float just to the left of the score value
    const rect = scoreEl.getBoundingClientRect();
    float.style.left = `${rect.left - 110}px`;
    float.style.top  = `${rect.top + window.scrollY}px`;
    document.body.appendChild(float);
    setTimeout(() => float.remove(), 1500);
  }
}

function _refreshDashboard() {
  const raw  = calcRegionThroughputs();
  const conn = calcFlowConnectivity();
  const r1 = conn.r1Connected, r2 = conn.r2Connected, r3 = conn.r3Connected;

  const ws = gameState.workers;
  const assigned = ws.filter(w => w.status !== 'unassigned' && w.status !== 'removed').length;
  const removed  = ws.filter(w => w.status === 'removed').length;
  const free     = ws.filter(w => w.status === 'unassigned').length;

  $('dash-phase').textContent   = gameState.phase.toUpperCase();
  $('dash-tokens').textContent  = gameState.tokens.toFixed(1) + ' T';
  $('dash-workers').textContent =
    `${assigned} assigned, ${free} free${removed ? `, ${removed} on strike` : ''}`;

  const r1El = $('dash-r1'), r2El = $('dash-r2'), r3El = $('dash-r3');
  const _thrLabel = (label, connected, rawVal) =>
    connected < rawVal ? `${label}: ${connected} / ${rawVal}` : `${label}: ${connected}`;
  r1El.textContent = _thrLabel('R1 Pre-Assembly', r1, raw.r1);
  r2El.textContent = _thrLabel('R2 Assembly',     r2, raw.r2);
  r3El.textContent = _thrLabel('R3 Finishing',    r3, raw.r3);
  r1El.className = `dash-thr r1-color${r1 > r2 && r2 > 0 ? ' warn' : ''}`;
  r2El.className = `dash-thr r2-color${r2 > r3 && r3 > 0 ? ' warn' : ''}`;
  r3El.className = 'dash-thr r3-color';

  // ── Live scoring counters ──────────────────────────────────────
  _refreshLiveDashboard();

  // ── Production chain status ──────────────────────────────────────
  _refreshChainStatus(r1, r2, r3);

  // Validation
  const v = validateLayout();
  const vCont = $('dash-validation');
  vCont.innerHTML = '';
  const allMsgs = [
    ...v.issues.map(m => ({ txt: `⛔ ${m}`, cls: 'v-err' })),
    ...v.warnings.map(m => ({ txt: `⚠ ${m}`, cls: 'v-warn' }))
  ];
  if (allMsgs.length === 0) {
    vCont.innerHTML = '<p class="v-ok">✓ Layout looks valid</p>';
  } else {
    allMsgs.forEach(msg => {
      const p = document.createElement('p'); p.className = msg.cls; p.textContent = msg.txt;
      vCont.appendChild(p);
    });
  }

  // History
  const hCont = $('dash-history');
  hCont.innerHTML = '';
  for (let i = 0; i < NUM_SHIFTS; i++) {
    const rec = gameState.shiftHistory[i];
    const div = document.createElement('div');
    if (rec) {
      div.className = 'history-entry';
      const sc = rec.shiftScore >= 0 ? 'pos' : 'neg';
      div.innerHTML =
        `<div class="hist-row">` +
        `<span class="hist-shift">Shift ${rec.shift}</span>` +
        `<span class="hist-thr">Thr:${rec.finalThroughput.toFixed(1)}</span>` +
        `<span class="hist-dist">Dist:${rec.totalDistance}</span>` +
        `<span class="hist-score ${sc}">Score:${rec.shiftScore.toFixed(1)}</span>` +
        `</div>` +
        `<div class="hist-detail">R1=${rec.connR1} R2=${rec.connR2} R3=${rec.connR3} QA=${rec.hasQA?'✓':'✗'}${rec.lbWarnings.length?' ⚠LB':''}</div>`;
    } else {
      div.className = 'history-entry pending';
      div.innerHTML = `<div class="hist-row"><span class="hist-shift">Shift ${i+1}</span><span style="color:#334">—</span></div>`;
    }
    hCont.appendChild(div);
  }
}

// ─── TOAST ─────────────────────────────────────────────────────
let _toastTmr = null;
function _toast(msg, ms = 3200) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(_toastTmr);
  _toastTmr = setTimeout(() => el.classList.remove('show'), ms);
}

// ─── EVENT LISTENERS ───────────────────────────────────────────
function _setupListeners() {

  // Grid: placement clicks (entity layer is pointer-events:none during placement)
  _grid.addEventListener('click', (e) => {
    if (!_mode) return;
    const cell = e.target.closest('.grid-cell');
    if (!cell) return;
    _tryPlace(parseInt(cell.dataset.row), parseInt(cell.dataset.col));
  });

  // Grid: hover preview
  _gridWrap.addEventListener('mousemove', (e) => {
    if (!_mode) { _prevLayer.innerHTML = ''; return; }
    const rect = _grid.getBoundingClientRect();
    const col  = Math.floor((e.clientX - rect.left)  / CELL_SIZE);
    const row  = Math.floor((e.clientY - rect.top)   / CELL_SIZE);
    if (gameState.inBounds(row, col)) _updatePreview(row, col);
    else _prevLayer.innerHTML = '';
  });
  _gridWrap.addEventListener('mouseleave', () => { _prevLayer.innerHTML = ''; });

  // BEGIN / END area clicks
  $('begin-area').addEventListener('click', () => {
    if (_mode) { _toast('Cannot place items in the ENTRY area.'); return; }
    if (_selWorker && _wkMode === 'transporter') {
      _assignWorkerTo('begin');
    } else if (_selWorker && _wkMode === 'operator') {
      _toast('Operators can only be assigned to machines, not to the ENTRY area.');
    } else {
      _toast('ENTRY area — assign a Transporter from here to a Blender, or connect with a Conveyor touching column 1.');
    }
  });

  $('end-area').addEventListener('click', () => {
    if (_mode) { _toast('Cannot place items in the EXIT area.'); return; }
    if (_selWorker && _wkMode === 'transporter') {
      _assignWorkerTo('end');
    } else if (_selWorker && _wkMode === 'operator') {
      _toast('Operators can only be assigned to machines, not to the EXIT area.');
    } else {
      _toast('EXIT area — assign a Transporter from a Labeler to here, or connect with a Conveyor touching column 21.');
    }
  });

  // Shop buttons
  document.querySelectorAll('.shop-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (gameState.phase !== 'setup' && gameState.phase !== 'event') return;
      _setMode(btn.dataset.mode);
    });
  });

  // Worker mode toggle
  $('btn-op-mode').addEventListener('click', () => {
    if (_mode) _exitMode();
    _wkMode = 'operator'; _trFrom = null;
    $('btn-op-mode').classList.add('active');
    $('btn-tr-mode').classList.remove('active');
    $('worker-hint-text').textContent = 'Click a worker, then click a machine.';
  });
  $('btn-tr-mode').addEventListener('click', () => {
    if (_mode) _exitMode();
    _wkMode = 'transporter';
    $('btn-tr-mode').classList.add('active');
    $('btn-op-mode').classList.remove('active');
    $('worker-hint-text').textContent = 'Select worker, then click source → destination.';
  });

  // Unassign all
  $('btn-unassign-all').addEventListener('click', () => {
    gameState.workers.forEach(w => { if (w.status !== 'removed') gameState.unassignWorker(w.id); });
    _renderAll(); _refreshAll();
  });

  // Action button
  $('btn-action').addEventListener('click', () => {
    if (gameState.phase === 'setup') _startGame();
  });

  // Quick Guide modal
  const guideModal = $('guide-modal');
  $('btn-quick-guide').addEventListener('click', () => { guideModal.hidden = false; });
  $('btn-guide-close').addEventListener('click', () => { guideModal.hidden = true; });
  guideModal.querySelector('.modal-backdrop').addEventListener('click', () => { guideModal.hidden = true; });

  // Resume button
  $('btn-resume').addEventListener('click', _resumeGame);

  // Menu start
  $('btn-menu-start').addEventListener('click', () => {
    gameState.reset();
    _buildGrid();
    _buildWorkerTokens();
    _renderAll();
    _refreshAll();
    _updateTimerEl();
    $('resume-prompt').hidden = true;
    _showScreen('game');
  });

  // Play again
  $('btn-play-again').addEventListener('click', () => { _showScreen('menu'); });

  // Close context menu on outside click
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#context-menu')) _hideCtx();
  });

  // ESC key: exit placement / deselect worker
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const gm = $('guide-modal');
      if (gm && !gm.hidden) { gm.hidden = true; return; }
      _exitMode();
      _selWorker = null; _trFrom = null;
      _refreshWorkers();
      _hideCtx();
      $('worker-hint-text').textContent = 'Click a worker, then click a machine.';
    }
  });
}

// ─── INIT ──────────────────────────────────────────────────────
function init() {
  _grid     = $('game-grid');
  _entLayer  = $('entity-layer');
  _prevLayer = $('preview-layer');
  _ovlLayer  = $('overlay-layer');
  _gridWrap  = $('grid-wrapper');

  _buildGrid();
  _buildWorkerTokens();
  _setupListeners();
  _showScreen('menu');
}
