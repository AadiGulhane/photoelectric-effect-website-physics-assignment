/**
 * ══════════════════════════════════════════════════════
 * QUANTUM PHOTOELECTRIC EFFECT VIRTUAL LAB
 * simulation.js — Physics Engine + UI Controller
 * ══════════════════════════════════════════════════════
 *
 * Architecture:
 *  PHYSICS   — constants, quantum equations
 *  STATE     — reactive experiment state
 *  ANIMATION — canvas rendering loops
 *  CHARTS    — Chart.js graph management
 *  CONTROLS  — slider/input binding
 *  GUIDED    — step-by-step workflow
 *  AUTO RUN  — frequency sweep automation
 *  LOG       — reading management, export
 *  COMPTON   — scattering companion
 *  TOOLTIPS  — educational overlays
 */

'use strict';

/* ════════════════════════════════════════════════════
   PHYSICS CONSTANTS
════════════════════════════════════════════════════ */
const PHYS = {
  h:       6.626e-34,   // Planck's constant (J·s)
  h_eV:    4.136e-15,   // Planck's constant (eV·s)
  e:       1.602e-19,   // Elementary charge (C)
  c:       2.998e8,     // Speed of light (m/s)
  k_B:     1.381e-23,   // Boltzmann constant (J/K)
  m_e:     9.109e-31,   // Electron mass (kg)
  lambdaC: 2.426e-12,   // Compton wavelength (m)
};

/* ════════════════════════════════════════════════════
   METAL DATABASE
   phi: work function (eV), A: Richardson constant (A/m²K²),
   qeScale: quantum efficiency scale factor, color: display color
════════════════════════════════════════════════════ */
const METALS = {
  sodium:    { name: 'Sodium (Na)',    phi: 2.28, A: 60,  qeS: 0.22, color: '#f0c040', f0color: '#ff9900' },
  potassium: { name: 'Potassium (K)', phi: 2.29, A: 55,  qeS: 0.20, color: '#cc88ff', f0color: '#aa44ff' },
  calcium:   { name: 'Calcium (Ca)',  phi: 2.87, A: 60,  qeS: 0.18, color: '#66ccff', f0color: '#0099ff' },
  aluminum:  { name: 'Aluminum (Al)', phi: 4.08, A: 120, qeS: 0.15, color: '#99bbcc', f0color: '#667788' },
  zinc:      { name: 'Zinc (Zn)',     phi: 4.31, A: 320, qeS: 0.14, color: '#88ccff', f0color: '#44aacc' },
  copper:    { name: 'Copper (Cu)',   phi: 4.65, A: 120, qeS: 0.10, color: '#ff8833', f0color: '#cc5500' },
  gold:      { name: 'Gold (Au)',     phi: 5.10, A: 170, qeS: 0.08, color: '#ffd700', f0color: '#cc9900' },
  platinum:  { name: 'Platinum (Pt)',phi: 5.65, A: 170, qeS: 0.06, color: '#d0d0d0', f0color: '#888888' },
  custom:    { name: 'Custom Metal',  phi: 3.00, A: 100, qeS: 0.16, color: '#cc88ff', f0color: '#aa44ff' },
};

/* ════════════════════════════════════════════════════
   HELPERS
════════════════════════════════════════════════════ */
/** Slider value (1–20) → frequency (3–12 × 10¹⁴ Hz) */
const sv2f  = v => (3 + (v - 1) * (9 / 19)) * 1e14;
/** Frequency → slider value (inverse) */
const f2sv  = f => (f / 1e14 - 3) * (19 / 9) + 1;

/** Frequency → approximate visible/UV color string */
function freqToColor(f) {
  const nm = PHYS.c / f * 1e9;
  if (nm < 380) return '#c000ff';
  if (nm < 450) return '#6600ff';
  if (nm < 485) return '#0055ff';
  if (nm < 500) return '#0099ff';
  if (nm < 565) return '#00cc00';
  if (nm < 590) return '#aadd00';
  if (nm < 625) return '#ffaa00';
  if (nm < 700) return '#ff2200';
  return '#880000';
}

/**
 * Simplified Fowler–DuBridge quantum efficiency model.
 * QE rises steeply above threshold, capped at 35%.
 */
function quantumEfficiency(f, metalKey) {
  const m  = METALS[metalKey];
  const f0 = m.phi / PHYS.h_eV;
  if (f <= f0) return 0;
  const excess = PHYS.h_eV * (f - f0); // eV above threshold
  return Math.min(m.qeS * (excess * excess) / (1 + 0.6 * excess), 0.35);
}

/**
 * Richardson–Dushman thermionic emission model.
 * J = A·T²·exp(−φ/kT), returned in μA (scaled for display).
 */
function thermionicCurrent(T, metalKey) {
  if (T < 400) return 0;
  const m   = METALS[metalKey];
  const phi = m.phi * PHYS.e;
  return Math.min(m.A * T * T * Math.exp(-phi / (PHYS.k_B * T)) * 2e-20, 500);
}

/** Apply Gaussian noise to a value: σ = value × noiseLevel / 100 */
function addNoise(value, noiseLevel) {
  if (noiseLevel === 0) return value;
  const sigma = Math.abs(value) * (noiseLevel / 100);
  // Box-Muller transform for Gaussian noise
  const u1 = Math.random() || 1e-10, u2 = Math.random();
  const z  = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return value + sigma * z;
}

/* ════════════════════════════════════════════════════
   EXPERIMENT STATE
════════════════════════════════════════════════════ */
const S = {
  metal:     'sodium',
  sv:        7,         // freq slider raw value
  intensity: 50,
  voltage:   0,
  temp:      300,
  noise:     0,
  waveMode:  false,
  pmtMode:   false,
  diagMode:  false,     // false=schematic, true=realistic
  showTrend: true,
  activeTab: 'sim',     // sim | diagram | compton
  activeChart: 'iv',    // iv | ke | qe
  emitting:  false,     // previous emission state (for threshold notification)
};

/** Computed physics snapshot */
let P = {};

/** Compute all derived quantities from current state */
function compute() {
  const m   = METALS[S.metal];
  const f   = sv2f(S.sv);
  const phi = m.phi;
  const lnm = PHYS.c / f * 1e9;
  const Eph = PHYS.h_eV * f;
  const f0  = phi / PHYS.h_eV;
  const ke  = Math.max(0, Eph - phi);
  const vs  = ke; // stopping potential (V) = KE_max (eV) / e
  const em  = Eph > phi;
  const qe  = quantumEfficiency(f, S.metal);
  const Ith = thermionicCurrent(S.temp, S.metal);
  const thermEmits = Ith > 0.01;

  // Photoelectric current (μA) with voltage dependence
  let Iph = 0;
  if (em) {
    const V = S.voltage;
    if (V >= -vs) {
      const frac = Math.min(1, (V + vs) / (vs + 0.5));
      Iph = (S.intensity / 100) * qe * frac * 200;
    }
  }

  P = { f, f0, phi, lnm, Eph, ke, vs, em, qe, Iph, Ith, thermEmits };

  // Threshold crossing notification
  if (em && !S.emitting) {
    showThresholdToast();
    glowCanvas(true);
  } else if (!em && S.emitting) {
    glowCanvas(false);
  }
  S.emitting = em;
}

/* ════════════════════════════════════════════════════
   UI UPDATE — syncs all DOM outputs
════════════════════════════════════════════════════ */
function updateUI() {
  const f4  = (P.f / 1e14).toFixed(2);
  const f04 = (P.f0 / 1e14).toFixed(2);
  const m   = METALS[S.metal];
  const col = freqToColor(P.f);

  // Header controls display
  document.getElementById('freqDisp').textContent = f4 + ' ×10¹⁴ Hz';
  document.getElementById('intDisp').textContent  = S.intensity + '%';
  document.getElementById('voltDisp').textContent = S.voltage.toFixed(2) + ' V';
  document.getElementById('tempDisp').textContent = S.temp + ' K';
  document.getElementById('noiseDisp').textContent = S.noise.toFixed(1) + '%';

  // Color strip
  document.getElementById('colorStrip').style.background =
    `linear-gradient(90deg, transparent, ${col}99, ${col}, ${col}99, transparent)`;

  // Emission status
  const dot  = document.getElementById('emitDot');
  const etxt = document.getElementById('emitText');
  dot.className  = 'emit-dot';
  etxt.className = '';
  if (P.em) {
    dot.classList.add('active-emit');
    etxt.classList.add('active-emit');
    etxt.textContent = '● PHOTOELECTRIC EMISSION';
  } else if (P.thermEmits) {
    dot.classList.add('active-therm');
    etxt.classList.add('active-therm');
    etxt.textContent = '⚡ THERMIONIC EMISSION';
  } else {
    etxt.textContent = '✕ NO EMISSION';
  }

  // Threshold bar
  const ratio = P.f / P.f0;
  const pct   = Math.min(100, ratio * 100).toFixed(1);
  document.getElementById('thrBar').style.width   = Math.min(100, ratio * 100) + '%';
  document.getElementById('thrVal').textContent   = f4 + ' / ' + f04 + ' ×10¹⁴';
  document.getElementById('thrMarker').style.left = '100%';

  // Temperature warning
  document.getElementById('twarn').style.display = S.temp > 700 ? 'block' : 'none';

  // Metal info bar
  document.getElementById('metalInfoBar').innerHTML =
    `φ = ${m.phi} eV &nbsp;·&nbsp; f₀ = ${f04} ×10¹⁴ Hz &nbsp;·&nbsp; λ₀ = ${(PHYS.c / P.f0 * 1e9).toFixed(0)} nm`;

  // Live measurements (with optional noise)
  const noisy = v => addNoise(v, S.noise);
  const nfmt  = (v, d) => v.toFixed(d);

  document.getElementById('rFreq').textContent   = nfmt(noisy(P.f / 1e14), 2);
  document.getElementById('rWave').textContent   = nfmt(noisy(P.lnm), 1);
  document.getElementById('rEnergy').textContent = nfmt(noisy(P.Eph), 3);
  document.getElementById('rWork').textContent   = nfmt(noisy(P.phi), 2);
  document.getElementById('rKE').textContent     = P.em  ? nfmt(noisy(P.ke), 3) : '0.000';
  document.getElementById('rVstop').textContent  = P.em  ? nfmt(noisy(P.vs), 3) : '0.000';
  document.getElementById('rCurr').textContent   = nfmt(noisy(P.Iph), 2);
  document.getElementById('rQE').textContent     = nfmt(noisy(P.qe * 100), 2);
  document.getElementById('rTemp').textContent   = S.temp;
  document.getElementById('rTherm').textContent  = nfmt(P.Ith, 3);

  // Mode pills
  document.getElementById('wavePill').textContent = S.waveMode ? 'WAVE' : 'PARTICLE';
  document.getElementById('pmtPill').style.opacity = S.pmtMode ? '1' : '0.3';
  document.getElementById('pmtPill').textContent   = S.pmtMode ? 'PMT ON' : 'PMT OFF';

  // Live formula card
  const hfStr = P.Eph.toFixed(3);
  const phiStr = P.phi.toFixed(2);
  const keStr  = P.em ? P.ke.toFixed(3) : '0.000';
  document.getElementById('fNumerical').innerHTML = `${hfStr} = ${phiStr} + ${keStr}`;
  const lhs = parseFloat(hfStr), rhs = parseFloat(phiStr) + parseFloat(keStr);
  const ok  = Math.abs(lhs - rhs) < 0.002;
  document.getElementById('fResult').innerHTML  = ok
    ? `<span style="color:var(--accent-green)">✓ Balanced</span>`
    : `<span style="color:var(--accent-orange)">≈ ${lhs.toFixed(3)} ≈ ${rhs.toFixed(3)}</span>`;
  document.getElementById('fStatus').textContent = P.em
    ? `KE_max = ${P.ke.toFixed(3)} eV (emission)`
    : 'No emission — hf < φ';

  // Update active diagram if visible
  if (S.activeTab === 'diagram') drawDiagram();
}

/* ════════════════════════════════════════════════════
   CANVAS SIMULATION
════════════════════════════════════════════════════ */
const simCanvas  = document.getElementById('simCanvas');
const simCtx     = simCanvas.getContext('2d');

function resizeSim() {
  simCanvas.width  = simCanvas.offsetWidth;
  simCanvas.height = simCanvas.offsetHeight;
}
resizeSim();
window.addEventListener('resize', () => { resizeSim(); resizeDiag(); updateCompton(); });

let photons = [], electrons = [], sparks = [];
let pTimer = 0, tTimer = 0;

/* ── Photon particle class ─────────────────────── */
class Photon {
  constructor() {
    this.x  = 0;
    this.y  = 55 + Math.random() * (simCanvas.height * 0.55);
    this.vx = 3.2 + Math.random() * 1.8;
    this.vy = (Math.random() - 0.5) * 0.55;
    this.a  = 0.8 + Math.random() * 0.2;
    this.r  = 2.5 + Math.random() * 1.8;
    this.alive = true;
    this.color = freqToColor(P.f || sv2f(S.sv));
    this.phase = Math.random() * Math.PI * 2;
    this.wt    = 0;
    this.wa    = 3.5 + Math.random() * 4;
  }
  update() {
    this.phase += 0.07; this.wt += 0.18;
    this.x += this.vx;
    this.y += this.vy + Math.sin(this.phase) * this.wa * 0.12;
    const mx = simCanvas.width * 0.52;
    if (this.x >= mx) {
      this.alive = false;
      if (P.em && Math.random() < 0.82) spawnElec(mx, this.y, false);
      spawnSpark(mx, this.y, this.color);
    }
  }
  draw() { S.waveMode ? this._drawWave() : this._drawParticle(); }
  _drawParticle() {
    simCtx.save();
    simCtx.globalAlpha = this.a;
    simCtx.shadowBlur  = 14; simCtx.shadowColor = this.color;
    simCtx.beginPath(); simCtx.arc(this.x, this.y, this.r, 0, Math.PI * 2);
    simCtx.fillStyle = this.color; simCtx.fill();
    simCtx.restore();
  }
  _drawWave() {
    const L = 58;
    simCtx.save();
    simCtx.globalAlpha = this.a * 0.88;
    simCtx.strokeStyle = this.color; simCtx.lineWidth = 2;
    simCtx.shadowBlur = 12; simCtx.shadowColor = this.color;
    simCtx.beginPath();
    for (let dx = -L / 2; dx <= L / 2; dx++) {
      const env = Math.exp(-0.5 * (dx / (L / 4)) ** 2);
      const yy  = this.y + Math.sin(dx / 22 * Math.PI * 2 + this.wt) * this.wa * env;
      dx === -L / 2 ? simCtx.moveTo(this.x + dx, yy) : simCtx.lineTo(this.x + dx, yy);
    }
    simCtx.stroke();
    simCtx.restore();
  }
}

/* ── Electron class ──────────────────────────── */
class Electron {
  constructor(x, y, thermal) {
    this.x = x; this.y = y; this.thermal = thermal;
    const spd = thermal ? (0.8 + Math.random() * 1.2) : (1.5 + P.ke * 0.85);
    this.vx = spd + S.voltage * 0.45;
    this.vy = (Math.random() - 0.5) * 2.2;
    this.a  = 1; this.r = thermal ? 2.4 : 3;
    this.alive = true;
    this.trail = [];
    this.color = thermal ? '#ffcc00' : '#00d4ff';
  }
  update() {
    this.vx += S.voltage * 0.036;
    this.x  += this.vx; this.y += this.vy;
    this.a  -= this.thermal ? 0.018 : 0.013;
    this.trail.push({ x: this.x, y: this.y });
    if (this.trail.length > 14) this.trail.shift();
    if (this.a <= 0 || this.x > simCanvas.width + 30 || this.x < -20) this.alive = false;
  }
  draw() {
    // Trail
    this.trail.forEach((t, i) => {
      simCtx.save();
      simCtx.globalAlpha = (i / this.trail.length) * this.a * 0.28;
      simCtx.shadowBlur = 6; simCtx.shadowColor = this.color;
      simCtx.beginPath(); simCtx.arc(t.x, t.y, this.r * 0.45, 0, Math.PI * 2);
      simCtx.fillStyle = this.color; simCtx.fill();
      simCtx.restore();
    });
    // Core
    simCtx.save();
    simCtx.globalAlpha = this.a;
    simCtx.shadowBlur = 18; simCtx.shadowColor = this.color;
    simCtx.beginPath(); simCtx.arc(this.x, this.y, this.r, 0, Math.PI * 2);
    simCtx.fillStyle = this.thermal ? '#ffe066' : '#7bfff5';
    simCtx.fill();
    simCtx.restore();
  }
}

/* ── Spark burst class ─────────────────────── */
class Spark {
  constructor(x, y, color) {
    this.pts = Array.from({ length: 7 }, () => {
      const a = Math.random() * Math.PI * 2;
      return { x, y, vx: Math.cos(a) * (1 + Math.random() * 3), vy: Math.sin(a) * (1 + Math.random() * 3), a: 1, r: 1.5 + Math.random() * 2, color };
    });
    this.alive = true;
  }
  update() {
    this.pts.forEach(p => { p.x += p.vx; p.y += p.vy; p.vx *= 0.9; p.vy *= 0.9; p.a -= 0.045; });
    this.alive = this.pts.some(p => p.a > 0);
  }
  draw() {
    this.pts.forEach(p => {
      if (p.a <= 0) return;
      simCtx.save();
      simCtx.globalAlpha = p.a; simCtx.shadowBlur = 10; simCtx.shadowColor = p.color;
      simCtx.beginPath(); simCtx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      simCtx.fillStyle = p.color; simCtx.fill();
      simCtx.restore();
    });
  }
}

function spawnElec(x, y, thermal) { if (electrons.length < 110) electrons.push(new Electron(x, y, thermal)); }
function spawnSpark(x, y, c)      { if (sparks.length < 55)    sparks.push(new Spark(x, y, c)); }

/** Main simulation render loop */
function drawSim() {
  const W = simCanvas.width, H = simCanvas.height;
  simCtx.clearRect(0, 0, W, H);
  simCtx.fillStyle = '#030810'; simCtx.fillRect(0, 0, W, H);

  const mx    = W * 0.52, collX = W * 0.88;
  const top   = H * 0.07, bot   = H * 0.93;
  const col   = freqToColor(P.f || sv2f(S.sv));
  const mCol  = METALS[S.metal].color;

  // ── Light source glow ──
  const lg = simCtx.createRadialGradient(40, H / 2, 3, 40, H / 2, 75);
  lg.addColorStop(0, col + 'cc'); lg.addColorStop(1, 'transparent');
  simCtx.fillStyle = lg; simCtx.fillRect(0, H * 0.05, 120, H * 0.9);
  simCtx.save();
  simCtx.shadowBlur = 36; simCtx.shadowColor = col;
  simCtx.beginPath(); simCtx.arc(40, H / 2, 18, 0, Math.PI * 2);
  simCtx.fillStyle = col; simCtx.fill();
  simCtx.restore();

  // Source label
  simCtx.font = '11px "JetBrains Mono"';
  simCtx.fillStyle = '#4a7a9b'; simCtx.textAlign = 'center';
  simCtx.fillText('LIGHT SOURCE', 40, H - 15);
  simCtx.fillStyle = col;
  simCtx.fillText((P.f / 1e14).toFixed(2) + ' ×10¹⁴Hz', 40, H - 3);

  // ── Metal plate ──
  const mg = simCtx.createLinearGradient(mx - 28, 0, mx + 10, 0);
  mg.addColorStop(0, 'transparent'); mg.addColorStop(0.5, mCol + '44'); mg.addColorStop(1, mCol + 'cc');
  simCtx.fillStyle = mg; simCtx.fillRect(mx - 28, top, 36, bot - top);

  // Heat glow at high temp
  if (S.temp > 700) {
    const heat = Math.min((S.temp - 700) / 1800, 1);
    const hg = simCtx.createRadialGradient(mx, H / 2, 0, mx, H / 2, 85);
    hg.addColorStop(0, `rgba(255,130,0,${heat * 0.38})`); hg.addColorStop(1, 'transparent');
    simCtx.fillStyle = hg; simCtx.fillRect(mx - 62, top, 90, bot - top);
  }

  simCtx.save();
  simCtx.shadowBlur = 22; simCtx.shadowColor = mCol;
  simCtx.fillStyle  = mCol; simCtx.fillRect(mx, top, 7, bot - top);
  simCtx.restore();

  // Metal label
  simCtx.save(); simCtx.translate(mx + 16, H / 2); simCtx.rotate(Math.PI / 2);
  simCtx.font = '10px "JetBrains Mono"'; simCtx.fillStyle = '#4a7a9b'; simCtx.textAlign = 'center';
  simCtx.fillText(METALS[S.metal].name.toUpperCase(), 0, 0); simCtx.restore();

  // ── Collector plate ──
  simCtx.fillStyle = '#0d2040'; simCtx.fillRect(collX, top, 8, bot - top);
  simCtx.save(); simCtx.translate(collX + 18, H / 2); simCtx.rotate(Math.PI / 2);
  simCtx.font = '10px "JetBrains Mono"'; simCtx.fillStyle = '#4a7a9b'; simCtx.textAlign = 'center';
  simCtx.fillText('COLLECTOR', 0, 0); simCtx.restore();

  // ── Electric field lines ──
  if (Math.abs(S.voltage) > 0.05) {
    const vc = S.voltage > 0 ? 'rgba(57,255,138,.22)' : 'rgba(255,107,53,.22)';
    simCtx.setLineDash([3, 9]); simCtx.strokeStyle = vc; simCtx.lineWidth = 1;
    for (let y = top + 24; y < bot; y += 32) {
      simCtx.beginPath(); simCtx.moveTo(mx + 9, y); simCtx.lineTo(collX, y); simCtx.stroke();
    }
    simCtx.setLineDash([]);
  }

  // Voltage label between plates
  const vc2 = S.voltage > 0 ? '#39ff8a' : S.voltage < 0 ? '#ff6b35' : '#4a7a9b';
  simCtx.font = 'bold 12px "JetBrains Mono"'; simCtx.fillStyle = vc2; simCtx.textAlign = 'center';
  simCtx.fillText('V = ' + S.voltage.toFixed(2) + ' V', (mx + collX) / 2, H - 5);

  // ── Particles ──
  photons.forEach(p => p.draw());
  sparks.forEach(s => s.draw());
  electrons.forEach(e => e.draw());

  // ── HUD overlay ──
  simCtx.textAlign = 'left';
  simCtx.font = '11px "JetBrains Mono"';
  const hudColor = P.em ? '#39ff8a' : P.thermEmits ? '#ffd700' : '#ff6b35';
  simCtx.fillStyle = hudColor;
  simCtx.fillText(P.em ? '▲ PHOTOELECTRIC' : P.thermEmits ? '⚡ THERMIONIC' : '✕ NO EMISSION', 8, 20);
  simCtx.fillStyle = '#3a6080';
  simCtx.fillText(`KE = ${P.em ? P.ke.toFixed(3) : '0.000'} eV`, 8, 36);
  simCtx.fillText(`I  = ${P.Iph.toFixed(1)} μA`, 8, 52);
  simCtx.fillText(`QE = ${(P.qe * 100).toFixed(1)}%`, 8, 68);
  if (S.waveMode) { simCtx.fillStyle = '#c77dff'; simCtx.textAlign = 'right'; simCtx.fillText('∿ WAVE MODE', W - 10, 20); }
  if (S.pmtMode)  { simCtx.fillStyle = '#00d4ff'; simCtx.textAlign = 'right'; simCtx.fillText('◉ PMT', W - 10, 36); }
}

/** Animation tick: spawn + draw */
function simTick() {
  // Spawn photons
  pTimer += (S.intensity / 100) * 1.3;
  while (pTimer >= 1) {
    if (photons.length < 140) photons.push(new Photon());
    pTimer -= 1;
  }
  // Spawn thermionic electrons
  if (P.thermEmits) {
    tTimer += Math.min(P.Ith / 25, 2.5);
    const mx = simCanvas.width * 0.52;
    while (tTimer >= 1) {
      spawnElec(mx, simCanvas.height * 0.08 + Math.random() * simCanvas.height * 0.84, true);
      tTimer -= 1;
    }
  }

  photons.forEach(p => p.update());
  electrons.forEach(e => e.update());
  sparks.forEach(s => s.update());
  photons   = photons.filter(p => p.alive);
  electrons = electrons.filter(e => e.alive);
  sparks    = sparks.filter(s => s.alive);

  drawSim();
  requestAnimationFrame(simTick);
}

/* ════════════════════════════════════════════════════
   APPARATUS DIAGRAM
════════════════════════════════════════════════════ */
const diagCanvas = document.getElementById('diagCanvas');
const diagCtx    = diagCanvas.getContext('2d');

function resizeDiag() {
  diagCanvas.width  = diagCanvas.offsetWidth;
  diagCanvas.height = diagCanvas.offsetHeight;
}

let diagElectrons = [], diagPhoTime = 0;

function drawDiagram() {
  const W = diagCanvas.width, H = diagCanvas.height;
  if (!W || !H) return;

  diagCtx.clearRect(0, 0, W, H);
  diagCtx.fillStyle = '#030810'; diagCtx.fillRect(0, 0, W, H);

  const cx   = W / 2, cy = H / 2;
  const tubeW = W * 0.5, tubeH = H * 0.5;
  const tubeL = cx - tubeW / 2, tubeR = cx + tubeW / 2;
  const tubeT = cy - tubeH / 2, tubeB = cy + tubeH / 2;

  // ── VACUUM TUBE ──
  diagCtx.save();
  diagCtx.strokeStyle = '#1e4060'; diagCtx.lineWidth = 2;
  diagCtx.fillStyle   = 'rgba(0,20,50,.6)';
  diagCtx.beginPath();
  // Rounded rect for tube
  const r = 16;
  diagCtx.moveTo(tubeL + r, tubeT);
  diagCtx.lineTo(tubeR - r, tubeT); diagCtx.arcTo(tubeR, tubeT, tubeR, tubeT + r, r);
  diagCtx.lineTo(tubeR, tubeB - r); diagCtx.arcTo(tubeR, tubeB, tubeR - r, tubeB, r);
  diagCtx.lineTo(tubeL + r, tubeB); diagCtx.arcTo(tubeL, tubeB, tubeL, tubeB - r, r);
  diagCtx.lineTo(tubeL, tubeT + r); diagCtx.arcTo(tubeL, tubeT, tubeL + r, tubeT, r);
  diagCtx.closePath();
  diagCtx.fill(); diagCtx.stroke();
  diagCtx.restore();

  // Tube label
  diagCtx.font = '11px "JetBrains Mono"'; diagCtx.fillStyle = '#1e4060'; diagCtx.textAlign = 'center';
  diagCtx.fillText('VACUUM TUBE', cx, tubeT - 8);

  // ── UV LIGHT SOURCE (left) ──
  const srcX = tubeL - 80, srcY = cy;
  // Source body
  diagCtx.save();
  diagCtx.shadowBlur = 24; diagCtx.shadowColor = '#f0c040';
  diagCtx.fillStyle = '#f0c040';
  diagCtx.beginPath(); diagCtx.arc(srcX, srcY, 20, 0, Math.PI * 2);
  diagCtx.fill(); diagCtx.restore();
  // Source label
  diagCtx.fillStyle = '#f0c040'; diagCtx.textAlign = 'center'; diagCtx.font = '11px "JetBrains Mono"';
  diagCtx.fillText('UV LAMP', srcX, srcY - 28);
  diagCtx.fillText((P.f / 1e14).toFixed(2) + ' ×10¹⁴', srcX, srcY + 36);

  // Light rays toward cathode
  const col = freqToColor(P.f);
  const cathX = tubeL + 22, cathY = cy;
  for (let i = -2; i <= 2; i++) {
    const ty = cathY + i * (tubeH * 0.12);
    diagCtx.save();
    diagCtx.strokeStyle = col; diagCtx.lineWidth = 1.8;
    diagCtx.shadowBlur  = 10; diagCtx.shadowColor = col;
    diagCtx.setLineDash([4, 3]);
    diagCtx.beginPath(); diagCtx.moveTo(srcX + 22, srcY + i * 4); diagCtx.lineTo(cathX, ty);
    diagCtx.stroke(); diagCtx.restore();
  }

  // ── CATHODE (left inside tube) ──
  diagCtx.save();
  const mCol = METALS[S.metal].color;
  diagCtx.shadowBlur = 18; diagCtx.shadowColor = mCol;
  diagCtx.fillStyle  = mCol;
  diagCtx.fillRect(cathX, tubeT + 12, 10, tubeH - 24);
  diagCtx.restore();
  diagCtx.font = '10px "JetBrains Mono"'; diagCtx.fillStyle = mCol; diagCtx.textAlign = 'left';
  diagCtx.fillText('CATHODE', cathX + 14, tubeT + 22);
  diagCtx.fillStyle = '#4a7a9b';
  diagCtx.fillText(METALS[S.metal].name, cathX + 14, tubeT + 36);

  // ── ANODE (right inside tube) ──
  const anodeX = tubeR - 32;
  diagCtx.save();
  diagCtx.shadowBlur = 12; diagCtx.shadowColor = '#ff6b35';
  diagCtx.fillStyle  = '#ff6b35';
  diagCtx.fillRect(anodeX, tubeT + 18, 10, tubeH - 36);
  diagCtx.restore();
  diagCtx.fillStyle = '#ff6b35'; diagCtx.textAlign = 'right';
  diagCtx.fillText('ANODE', anodeX - 4, tubeT + 30);

  // ── DYNAMIC ELECTRONS ──
  if (P.em || P.thermEmits) {
    diagPhoTime++;
    if (diagPhoTime % 8 === 0) {
      diagElectrons.push({ x: cathX + 12, y: tubeT + 20 + Math.random() * (tubeH - 40), vx: 2, vy: (Math.random() - 0.5) * 0.5, a: 1 });
    }
  }
  diagElectrons.forEach(el => {
    el.x += el.vx; el.y += el.vy; el.a -= 0.012;
    diagCtx.save();
    diagCtx.globalAlpha = el.a;
    diagCtx.shadowBlur  = 10; diagCtx.shadowColor = '#39ff8a';
    diagCtx.beginPath(); diagCtx.arc(el.x, el.y, 4, 0, Math.PI * 2);
    diagCtx.fillStyle = '#39ff8a'; diagCtx.fill();
    diagCtx.restore();
    // Arrow direction
    if (el.x > cathX + 30) {
      diagCtx.save(); diagCtx.globalAlpha = el.a * 0.6;
      diagCtx.strokeStyle = '#39ff8a'; diagCtx.lineWidth = 1; diagCtx.setLineDash([2, 4]);
      diagCtx.beginPath(); diagCtx.moveTo(el.x - 14, el.y); diagCtx.lineTo(el.x, el.y);
      diagCtx.stroke(); diagCtx.restore();
    }
  });
  diagElectrons = diagElectrons.filter(e => e.a > 0 && e.x < anodeX + 5);

  // ── AMMETER ──
  const ammX = cx, ammY = tubeB + 55;
  diagCtx.save();
  diagCtx.strokeStyle = '#39ff8a'; diagCtx.lineWidth = 1.5;
  // Wire: anode → ammeter → battery → cathode
  diagCtx.beginPath();
  diagCtx.moveTo(anodeX + 5, tubeB);
  diagCtx.lineTo(anodeX + 5, tubeB + 40);
  diagCtx.lineTo(ammX + 26, tubeB + 40);
  diagCtx.stroke();
  diagCtx.beginPath();
  diagCtx.moveTo(ammX - 26, tubeB + 40);
  diagCtx.lineTo(cathX + 5, tubeB + 40);
  diagCtx.lineTo(cathX + 5, tubeB);
  diagCtx.stroke();
  diagCtx.restore();
  // Ammeter circle
  diagCtx.save();
  diagCtx.shadowBlur = 12; diagCtx.shadowColor = '#39ff8a';
  diagCtx.strokeStyle = '#39ff8a'; diagCtx.lineWidth = 2;
  diagCtx.fillStyle   = 'rgba(3,8,16,.9)';
  diagCtx.beginPath(); diagCtx.arc(ammX, tubeB + 40, 25, 0, Math.PI * 2);
  diagCtx.fill(); diagCtx.stroke(); diagCtx.restore();
  diagCtx.font = 'bold 14px "JetBrains Mono"'; diagCtx.fillStyle = '#39ff8a'; diagCtx.textAlign = 'center';
  diagCtx.fillText('A', ammX, tubeB + 45);
  // Current reading
  diagCtx.font = '10px "JetBrains Mono"'; diagCtx.fillStyle = '#39ff8a';
  diagCtx.fillText(P.Iph.toFixed(1) + ' μA', ammX, tubeB + 68);

  // ── VARIABLE VOLTAGE SUPPLY ──
  const batX = cx, batY = tubeT - 65;
  // Wire: cathode → battery → anode (top)
  diagCtx.save();
  diagCtx.strokeStyle = '#bb88ff'; diagCtx.lineWidth = 1.5;
  diagCtx.beginPath();
  diagCtx.moveTo(cathX + 5, tubeT);
  diagCtx.lineTo(cathX + 5, tubeT - 40);
  diagCtx.lineTo(batX - 35, tubeT - 40);
  diagCtx.stroke();
  diagCtx.beginPath();
  diagCtx.moveTo(batX + 35, tubeT - 40);
  diagCtx.lineTo(anodeX + 5, tubeT - 40);
  diagCtx.lineTo(anodeX + 5, tubeT);
  diagCtx.stroke();
  diagCtx.restore();
  // Battery symbol
  diagCtx.save();
  diagCtx.shadowBlur = 10; diagCtx.shadowColor = '#bb88ff';
  diagCtx.strokeStyle = '#bb88ff'; diagCtx.lineWidth = 2;
  diagCtx.fillStyle   = 'rgba(3,8,16,.9)';
  diagCtx.fillRect(batX - 34, tubeT - 52, 68, 30); diagCtx.strokeRect(batX - 34, tubeT - 52, 68, 30);
  diagCtx.restore();
  diagCtx.font = '10px "JetBrains Mono"'; diagCtx.fillStyle = '#bb88ff'; diagCtx.textAlign = 'center';
  diagCtx.fillText('VAR. VOLTAGE', batX, tubeT - 36);
  const vc = S.voltage >= 0 ? '#39ff8a' : '#ff6b35';
  diagCtx.fillStyle = vc; diagCtx.font = 'bold 11px "JetBrains Mono"';
  diagCtx.fillText(S.voltage.toFixed(2) + ' V', batX, tubeT - 28);

  // Emission indicator
  if (P.em) {
    diagCtx.save();
    diagCtx.shadowBlur  = 30; diagCtx.shadowColor = '#39ff8a';
    diagCtx.font = '12px "JetBrains Mono"'; diagCtx.fillStyle = '#39ff8a'; diagCtx.textAlign = 'center';
    diagCtx.fillText('⚡ EMISSION ACTIVE', cx, tubeB + 90);
    diagCtx.restore();
  } else {
    diagCtx.font = '11px "JetBrains Mono"'; diagCtx.fillStyle = '#ff6b35'; diagCtx.textAlign = 'center';
    diagCtx.fillText('✕ NO EMISSION (f < f₀)', cx, tubeB + 90);
  }
}

/* ════════════════════════════════════════════════════
   CHART SYSTEM
════════════════════════════════════════════════════ */
Chart.defaults.color          = '#5a8aaa';
Chart.defaults.borderColor    = 'rgba(0,180,255,.08)';
Chart.defaults.font.family    = "'JetBrains Mono', monospace";
Chart.defaults.font.size      = 11;

// Chart.js zoom plugin registration (if loaded)
if (window.ChartZoom) Chart.register(window.ChartZoom);

let mainChart = null;

/** Build axis config helper */
const mkAxis = (label, col = '#5a8aaa') => ({
  title:  { display: true, text: label, color: col, font: { size: 11 } },
  grid:   { color: 'rgba(0,180,255,.06)' },
  ticks:  { color: '#5a8aaa' },
});

/** QE chart colors per metal */
const QE_COLS = {
  sodium: '#f0c040', potassium: '#cc88ff', calcium: '#66ccff',
  aluminum: '#99bbcc', zinc: '#88ccff', copper: '#ff8833', gold: '#ffd700', platinum: '#d0d0d0', custom: '#dd88ff'
};

/** Create / switch to the I–V chart */
function buildIVChart() {
  if (mainChart) { mainChart.destroy(); mainChart = null; }
  const ctx = document.getElementById('mainChart').getContext('2d');
  const vs = [], is = [], trend = [];

  for (let v = -3; v <= 3.01; v += 0.1) {
    vs.push(v.toFixed(2));
    let I = 0;
    if (P.em) {
      const V = parseFloat(v.toFixed(2));
      if (V >= -P.vs) { const fr = Math.min(1, (V + P.vs) / (P.vs + 0.5)); I = (S.intensity / 100) * P.qe * fr * 200; }
    }
    I += P.Ith * Math.min(1, (parseFloat(v.toFixed(2)) + 3) / 6 + 0.5);
    is.push(parseFloat(I.toFixed(2)));
    trend.push(parseFloat(I.toFixed(2))); // same as is for I-V
  }

  mainChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: vs,
      datasets: [{
        label: 'Photo Current',
        data: is, borderColor: '#00d4ff', backgroundColor: 'rgba(0,212,255,.07)',
        fill: true, tension: 0.35, pointRadius: 0, borderWidth: 2,
      }],
    },
    options: {
      animation: false, responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => `I = ${ctx.parsed.y.toFixed(2)} μA`,
            title: ctx => `V = ${ctx[0].label} V`,
          }
        },
        zoom: {
          zoom: { wheel: { enabled: true }, pinch: { enabled: true }, mode: 'xy' },
          pan:  { enabled: true, mode: 'xy' },
        }
      },
      scales: {
        x: mkAxis('Applied Voltage (V)'),
        y: { ...mkAxis('Current (μA)'), min: 0, suggestedMax: 220 },
      },
    },
  });
  document.getElementById('regressionDisp').style.display = 'none';
}

/** Create KE–f chart */
function buildKEChart() {
  if (mainChart) { mainChart.destroy(); mainChart = null; }
  const ctx = document.getElementById('mainChart').getContext('2d');
  const fs = [], ks = [], pts = [];

  for (let sv = 1; sv <= 20; sv += 0.4) {
    const f = sv2f(sv);
    fs.push((f / 1e14).toFixed(2));
    ks.push(parseFloat(Math.max(0, PHYS.h_eV * f - P.phi).toFixed(4)));
  }

  // Current point marker
  pts.push({ x: (P.f / 1e14).toFixed(2), y: P.em ? parseFloat(P.ke.toFixed(4)) : 0 });

  // Log regression from readings
  let trendDataset = null;
  if (S.showTrend && readings.length >= 2) {
    const reg = linReg(readings.map(r => r.f * 1e14), readings.map(r => r.ke));
    if (reg) {
      const td = fs.map(f => parseFloat((reg.slope * (parseFloat(f) * 1e14) + reg.intercept).toFixed(4)));
      trendDataset = { label: 'Trend', data: td, borderColor: 'rgba(255,215,0,.5)', borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0, fill: false };
    }
  }

  const datasets = [
    { label: 'KE_max', data: ks, borderColor: '#39ff8a', backgroundColor: 'rgba(57,255,138,.06)', fill: true, tension: 0.1, pointRadius: 0, borderWidth: 2 },
    { label: 'Current', data: [], borderColor: '#ff6b35', pointBackgroundColor: '#ff6b35', showLine: false, pointRadius: 8, type: 'scatter', data: pts },
  ];
  if (trendDataset) datasets.push(trendDataset);

  mainChart = new Chart(ctx, {
    type: 'line',
    data: { labels: fs, datasets },
    options: {
      animation: false, responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => `KE = ${ctx.parsed.y.toFixed(3)} eV`,
            title: ctx => `f = ${ctx[0].label} ×10¹⁴ Hz`,
          }
        },
        zoom: {
          zoom: { wheel: { enabled: true }, pinch: { enabled: true }, mode: 'xy' },
          pan:  { enabled: true, mode: 'xy' },
        }
      },
      scales: {
        x: mkAxis('Frequency (×10¹⁴ Hz)'),
        y: { ...mkAxis('KE_max (eV)'), min: -0.3 },
      },
    },
  });

  // Show regression stats
  if (readings.length >= 2) {
    const reg = linReg(readings.map(r => r.f * 1e14), readings.map(r => r.vstop));
    if (reg) {
      const hm  = reg.slope * PHYS.e;
      const err = Math.abs((hm - PHYS.h) / PHYS.h) * 100;
      document.getElementById('regressionDisp').style.display = 'block';
      document.getElementById('regressionDisp').innerHTML =
        `Linear Fit: slope = ${reg.slope.toExponential(3)} V·s &nbsp;·&nbsp; h_meas = <strong style="color:#39ff8a">${hm.toExponential(3)} J·s</strong> &nbsp;·&nbsp; Error = <strong style="color:${err < 5 ? '#39ff8a' : '#ff6b35'}">${err.toFixed(2)}%</strong> &nbsp;·&nbsp; R² = ${reg.r2.toFixed(4)}`;
    }
  } else {
    document.getElementById('regressionDisp').style.display = 'none';
  }
}

/** Create QE chart */
function buildQEChart() {
  if (mainChart) { mainChart.destroy(); mainChart = null; }
  const ctx = document.getElementById('mainChart').getContext('2d');
  const fs  = [];
  for (let sv = 1; sv <= 20; sv += 0.4) fs.push((sv2f(sv) / 1e14).toFixed(2));

  const datasets = Object.keys(METALS).map(k => ({
    label: METALS[k].name,
    data: fs.map(f => parseFloat((quantumEfficiency(parseFloat(f) * 1e14, k) * 100).toFixed(3))),
    borderColor: QE_COLS[k], backgroundColor: 'transparent',
    tension: 0.3, pointRadius: 0,
    borderWidth: k === S.metal ? 2.5 : 1,
    borderDash: k === S.metal ? [] : [5, 4],
  }));

  mainChart = new Chart(ctx, {
    type: 'line',
    data: { labels: fs, datasets },
    options: {
      animation: false, responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { display: true, position: 'bottom', labels: { font: { size: 9 }, padding: 6, boxWidth: 18 } },
        tooltip: {
          callbacks: { title: ctx => `f = ${ctx[0].label} ×10¹⁴ Hz` }
        },
        zoom: {
          zoom: { wheel: { enabled: true }, pinch: { enabled: true }, mode: 'xy' },
          pan:  { enabled: true, mode: 'xy' },
        }
      },
      scales: {
        x: mkAxis('Frequency (×10¹⁴ Hz)'),
        y: { ...mkAxis('Quantum Efficiency (%)'), min: 0 },
      },
    },
  });
  document.getElementById('regressionDisp').style.display = 'none';
}

/** Rebuild the active chart */
function updateCharts() {
  if (S.activeChart === 'iv')   buildIVChart();
  else if (S.activeChart === 'ke') buildKEChart();
  else if (S.activeChart === 'qe') buildQEChart();
}

/* ════════════════════════════════════════════════════
   COMPTON SCATTERING
════════════════════════════════════════════════════ */
const compCanvas = document.getElementById('comptonCanvas');
const compCtx    = compCanvas.getContext('2d');

function updateCompton() {
  const deg   = parseInt(document.getElementById('cAngSlider').value);
  const theta = deg * Math.PI / 180;
  document.getElementById('cAngDisp').textContent = deg + '°';
  document.getElementById('cAngBox').value = deg;

  const f     = P.f || sv2f(S.sv);
  const l0m   = PHYS.c / f, l0nm = l0m * 1e9;
  const dL_pm = PHYS.lambdaC * (1 - Math.cos(theta)) * 1e12;
  const lS_nm = (l0m * 1e9 + dL_pm / 1000);
  const E0    = PHYS.h_eV * f;
  const ES    = PHYS.h_eV * (PHYS.c / (lS_nm * 1e-9));
  const dE    = Math.max(0, E0 - ES);

  document.getElementById('cL0').textContent = l0nm.toFixed(3);
  document.getElementById('cDL').textContent = dL_pm.toFixed(4);
  document.getElementById('cLS').textContent = lS_nm.toFixed(3);
  document.getElementById('cEL').textContent = dE.toFixed(4);
  document.getElementById('cEK').textContent = dE.toFixed(4);

  drawComptonDiagram(theta, l0nm, lS_nm, freqToColor(f));
}

function drawComptonDiagram(theta, l0nm, lSnm, incCol) {
  const W = compCanvas.offsetWidth || 420;
  const H = 280;
  compCanvas.width  = W;
  compCanvas.height = H;
  compCtx.fillStyle = '#030810'; compCtx.fillRect(0, 0, W, H);

  const ox = W * 0.38, oy = H * 0.55;

  // Incident photon arrow
  const iLen = ox - 35;
  compCtx.save();
  compCtx.strokeStyle = incCol; compCtx.lineWidth = 2.5;
  compCtx.shadowBlur = 14; compCtx.shadowColor = incCol;
  compCtx.beginPath(); compCtx.moveTo(ox - iLen, oy); compCtx.lineTo(ox - 5, oy);
  compCtx.stroke();
  compCtx.fillStyle = incCol;
  compCtx.beginPath(); compCtx.moveTo(ox, oy); compCtx.lineTo(ox - 10, oy - 5); compCtx.lineTo(ox - 10, oy + 5);
  compCtx.closePath(); compCtx.fill();
  compCtx.restore();
  compCtx.font = '11px "JetBrains Mono"'; compCtx.fillStyle = incCol; compCtx.textAlign = 'center';
  compCtx.fillText(`γ  λ₀ = ${l0nm.toFixed(2)} nm`, ox - iLen / 2, oy - 13);

  // Electron at rest
  compCtx.save();
  compCtx.shadowBlur = 18; compCtx.shadowColor = '#00d4ff';
  compCtx.beginPath(); compCtx.arc(ox, oy, 9, 0, Math.PI * 2);
  compCtx.fillStyle = '#7bfff5'; compCtx.fill(); compCtx.restore();
  compCtx.fillStyle = '#7aadcc'; compCtx.font = '11px "JetBrains Mono"'; compCtx.textAlign = 'left';
  compCtx.fillText('e⁻', ox + 13, oy - 11);

  // Scattered photon
  const sLen = Math.min(W - ox - 20, 150);
  const sx   = ox + Math.cos(-theta) * sLen;
  const sy   = oy + Math.sin(-theta) * sLen;
  const scCol = freqToColor(PHYS.c / (lSnm * 1e-9));
  compCtx.save();
  compCtx.strokeStyle = scCol; compCtx.lineWidth = 2.5;
  compCtx.shadowBlur  = 12; compCtx.shadowColor = scCol; compCtx.setLineDash([5, 4]);
  compCtx.beginPath(); compCtx.moveTo(ox, oy); compCtx.lineTo(sx, sy);
  compCtx.stroke(); compCtx.restore();
  compCtx.fillStyle = scCol; compCtx.textAlign = 'center'; compCtx.font = '11px "JetBrains Mono"';
  compCtx.fillText(`γ'  λ' = ${lSnm.toFixed(3)} nm`, (ox + sx) / 2 + 12, (oy + sy) / 2 - 12);

  // Recoil electron
  const phi2 = Math.PI - theta / 2;
  const ex2  = ox + Math.cos(phi2) * 80, ey2 = oy + Math.sin(phi2) * 80;
  compCtx.save();
  compCtx.strokeStyle = '#ffcc00'; compCtx.lineWidth = 2;
  compCtx.shadowBlur  = 10; compCtx.shadowColor = '#ffcc00'; compCtx.setLineDash([4, 5]);
  compCtx.beginPath(); compCtx.moveTo(ox, oy); compCtx.lineTo(ex2, ey2);
  compCtx.stroke(); compCtx.restore();
  compCtx.fillStyle = '#ffcc00'; compCtx.textAlign = 'center'; compCtx.font = '11px "JetBrains Mono"';
  compCtx.fillText('e⁻ recoil', (ox + ex2) / 2, (oy + ey2) / 2 + 14);

  // Angle arc
  compCtx.save();
  compCtx.strokeStyle = '#3a6080'; compCtx.lineWidth = 1; compCtx.setLineDash([2, 4]);
  compCtx.beginPath(); compCtx.arc(ox, oy, 30, -theta, 0); compCtx.stroke(); compCtx.restore();
  compCtx.fillStyle = '#7aadcc'; compCtx.textAlign = 'left'; compCtx.font = '11px "JetBrains Mono"';
  compCtx.fillText(`θ = ${Math.round(theta * 180 / Math.PI)}°`, ox + 33, oy - 8);

  compCtx.fillStyle = '#3a6080'; compCtx.font = '10px "JetBrains Mono"'; compCtx.textAlign = 'left';
  compCtx.fillText('Δλ = λ_C(1−cosθ)   λ_C = 2.426 pm', 8, H - 8);
}

/* ════════════════════════════════════════════════════
   PHOTOMULTIPLIER MODE
════════════════════════════════════════════════════ */
let pmtPh = 0, pmtEl = 0, pmtEvts = [];
const pmtCanvas = document.getElementById('pmtCanvas');
const pmtCtx    = pmtCanvas.getContext('2d');

function pmtTick() {
  if (!S.pmtMode) return;
  if (Math.random() < (S.intensity / 100) * 0.4) {
    pmtPh++;
    const x       = 20 + Math.random() * (pmtCanvas.offsetWidth - 40);
    const ejected = Math.random() < P.qe && P.em;
    if (ejected) pmtEl++;
    pmtEvts.push({ x, y: 30, type: ejected ? 'e' : 'p', alpha: 1 });
    document.getElementById('pmtPh').textContent = pmtPh;
    document.getElementById('pmtEl').textContent = pmtEl;
    document.getElementById('pmtQE').textContent = pmtPh > 0 ? ((pmtEl / pmtPh * 100).toFixed(1) + '%') : '—';
  }
}

function drawPMT() {
  if (!S.pmtMode) return;
  const W = pmtCanvas.offsetWidth || 400;
  pmtCanvas.width  = W; pmtCanvas.height = 60;
  pmtCtx.clearRect(0, 0, W, 60);
  pmtCtx.fillStyle = '#020609'; pmtCtx.fillRect(0, 0, W, 60);
  pmtCtx.strokeStyle = '#0a2040'; pmtCtx.lineWidth = 1;
  pmtCtx.beginPath(); pmtCtx.moveTo(0, 30); pmtCtx.lineTo(W, 30); pmtCtx.stroke();
  pmtEvts.forEach(ev => {
    const c = ev.type === 'e' ? '#39ff8a' : '#ff6b35';
    pmtCtx.save(); pmtCtx.globalAlpha = ev.alpha;
    pmtCtx.shadowBlur = 12; pmtCtx.shadowColor = c;
    pmtCtx.beginPath(); pmtCtx.arc(ev.x, 30, ev.type === 'e' ? 5 : 3, 0, Math.PI * 2);
    pmtCtx.fillStyle = c; pmtCtx.fill(); pmtCtx.restore();
    ev.alpha -= 0.007;
  });
  pmtEvts = pmtEvts.filter(e => e.alpha > 0);
}

function resetPMT() { pmtPh = 0; pmtEl = 0; pmtEvts = []; document.getElementById('pmtPh').textContent = '0'; document.getElementById('pmtEl').textContent = '0'; document.getElementById('pmtQE').textContent = '—'; }

setInterval(() => { pmtTick(); drawPMT(); }, 80);

/* ════════════════════════════════════════════════════
   GUIDED EXPERIMENT MODE
════════════════════════════════════════════════════ */
const GUIDE_STEPS = [
  { title: '1. Select Metal',       text: 'Choose a target metal from the Material Properties panel. Each metal has a unique <strong>work function φ</strong> — the energy required to eject an electron. Try Sodium (low φ) or Copper (high φ).' },
  { title: '2. Increase Frequency', text: 'Raise the light frequency using the slider in Light Properties. Watch the threshold bar — when <strong>f > f₀</strong>, photoelectric emission starts (green glow = success!).' },
  { title: '3. Adjust Voltage',     text: 'Apply a negative voltage to find the <strong>stopping potential V_stop</strong> — the voltage that just stops all electrons. The stopping potential equals KE_max / e.' },
  { title: '4. Record Readings',    text: 'Click <strong>⊕ Record</strong> in the Results panel. Repeat with 3–5 different frequencies above threshold. This builds your V_stop vs f dataset.' },
  { title: '5. Calculate h',        text: 'Click <strong>⟨h⟩ Calc h</strong>. The slope of V_stop vs f equals h/e by Einstein\'s equation. Compare your measured h to the accepted value: 6.626 × 10⁻³⁴ J·s!' },
];

let guideStep = 0;
const guidePanel = document.getElementById('guidedPanel');

function openGuide() {
  guideStep = 0;
  guidePanel.style.display = 'block';
  document.getElementById('guidedModeBtn').classList.add('active');
  renderGuideStep();
}
function closeGuide() {
  guidePanel.style.display = 'none';
  document.getElementById('guidedModeBtn').classList.remove('active');
}

function renderGuideStep() {
  const stepsEl = document.getElementById('guideSteps');
  stepsEl.innerHTML = GUIDE_STEPS.map((s, i) => `
    <div class="guide-step ${i < guideStep ? 'done' : i === guideStep ? 'active' : ''}">${s.title}</div>
  `).join('');
  document.getElementById('guideBar').style.width = ((guideStep / (GUIDE_STEPS.length - 1)) * 100) + '%';
  document.getElementById('guideInstruction').innerHTML = GUIDE_STEPS[guideStep].text;
  document.getElementById('guidePrev').disabled = guideStep === 0;
  document.getElementById('guideNext').textContent = guideStep === GUIDE_STEPS.length - 1 ? '✓ Finish' : 'Next →';
}

document.getElementById('guidedModeBtn').onclick = () =>
  guidePanel.style.display === 'none' ? openGuide() : closeGuide();
document.getElementById('guideClose').onclick  = closeGuide;
document.getElementById('guidePrev').onclick   = () => { if (guideStep > 0) { guideStep--; renderGuideStep(); } };
document.getElementById('guideNext').onclick   = () => {
  if (guideStep < GUIDE_STEPS.length - 1) { guideStep++; renderGuideStep(); }
  else { closeGuide(); showToast('🎉 Guided experiment complete! Great work.', 'success'); }
};

/* ════════════════════════════════════════════════════
   AUTO EXPERIMENT SWEEP
════════════════════════════════════════════════════ */
let autoRunning = false, autoTimer = null;

function startAutoRun() {
  if (autoRunning) return stopAutoRun();
  autoRunning = true;
  document.getElementById('autoBanner').style.display = 'block';
  document.getElementById('autoRunBtn').classList.add('active');
  clearReadings(true);

  let sv = 1; const maxSv = 20;
  const step = () => {
    if (!autoRunning || sv > maxSv) return stopAutoRun();
    S.sv = sv;
    document.getElementById('freqSlider').value = sv;
    const fval = (sv2f(sv) / 1e14).toFixed(2);
    document.getElementById('freqBox').value = fval;
    refresh();
    if (P.em) recordReading(true);

    const pct = Math.round((sv - 1) / (maxSv - 1) * 100);
    document.getElementById('autoProgress').textContent = pct + '%';
    document.getElementById('autoBar').style.width = pct + '%';

    sv += 0.5;
    autoTimer = setTimeout(step, 120);
  };
  step();
}

function stopAutoRun() {
  autoRunning = false;
  if (autoTimer) clearTimeout(autoTimer);
  document.getElementById('autoBanner').style.display = 'none';
  document.getElementById('autoRunBtn').classList.remove('active');
  if (readings.length >= 2) {
    showToast(`Auto sweep complete — ${readings.length} readings recorded.`, 'success');
    S.activeChart = 'ke';
    document.querySelectorAll('.ctab').forEach(b => b.classList.toggle('active', b.dataset.chart === 'ke'));
    updateCharts();
  }
}

document.getElementById('autoRunBtn').onclick = () => autoRunning ? stopAutoRun() : startAutoRun();

/* ════════════════════════════════════════════════════
   EXPERIMENT LOG & READINGS
════════════════════════════════════════════════════ */
let readings  = []; // array of reading objects
let logFilter = 'all', logSort = 'time';

function recordReading(silent = false) {
  if (!P.em && !silent) { showToast('No emission — raise frequency above threshold.', 'error'); return; }
  if (!P.em) return;

  const noisy = v => addNoise(v, S.noise);
  const ts    = new Date();
  const r = {
    n:      readings.length + 1,
    time:   ts.toLocaleTimeString(),
    metal:  METALS[S.metal].name,
    metalKey: S.metal,
    f:      parseFloat((P.f / 1e14).toFixed(3)),
    lnm:    parseFloat(P.lnm.toFixed(1)),
    vstop:  parseFloat(noisy(P.vs).toFixed(4)),
    ke:     parseFloat(noisy(P.ke).toFixed(4)),
    I:      parseFloat(noisy(P.Iph).toFixed(2)),
    qe:     parseFloat((P.qe * 100).toFixed(2)),
    T:      S.temp,
    noise:  S.noise,
  };

  readings.push(r);
  renderLog();
  renderTimeline();
  updateCharts(); // refresh regression
  if (!silent) showToast(`Reading #${r.n} recorded (${r.metal}, f=${r.f} ×10¹⁴ Hz)`, 'success');
  updateGuideHint();

  // Update metal filter dropdown
  updateMetalFilter();
}

function updateMetalFilter() {
  const sel  = document.getElementById('logFilterMetal');
  const used = [...new Set(readings.map(r => r.metalKey))];
  const prev = sel.value;
  sel.innerHTML = '<option value="all">All Metals</option>' +
    used.map(k => `<option value="${k}">${METALS[k].name}</option>`).join('');
  sel.value = used.includes(prev) ? prev : 'all';
}

function renderLog() {
  let data = [...readings];

  // Filter
  if (logFilter !== 'all') data = data.filter(r => r.metalKey === logFilter);

  // Sort
  if (logSort === 'freq')  data.sort((a, b) => a.f - b.f);
  if (logSort === 'vstop') data.sort((a, b) => a.vstop - b.vstop);
  if (logSort === 'ke')    data.sort((a, b) => a.ke - b.ke);

  const tbody = document.getElementById('logBody');
  if (!data.length) {
    tbody.innerHTML = '<tr class="log-empty"><td colspan="11">No readings recorded yet.</td></tr>';
    return;
  }
  tbody.innerHTML = data.map(r => `
    <tr>
      <td>${r.n}</td>
      <td style="color:var(--text3)">${r.time}</td>
      <td style="color:${METALS[r.metalKey]?.color||'#aaa'}">${r.metal}</td>
      <td style="color:var(--accent-cyan)">${r.f}</td>
      <td style="color:var(--text3)">${r.lnm}</td>
      <td style="color:#ff6b35">${r.vstop}</td>
      <td style="color:#39ff8a">${r.ke}</td>
      <td style="color:#00d4ff">${r.I}</td>
      <td style="color:#c77dff">${r.qe}%</td>
      <td style="color:#ffd700">${r.T}</td>
      <td style="color:var(--text4)">${r.noise}%</td>
    </tr>`).join('');
}

function renderTimeline() {
  const tl = document.getElementById('logTimeline');
  tl.innerHTML = readings.map((r, i) => `
    <div class="timeline-dot ${i === readings.length - 1 ? 'latest' : ''}"
         style="border-color:${METALS[r.metalKey]?.color||'#aaa'}55"
         title="#${r.n} — ${r.metal} — ${r.f} ×10¹⁴ Hz — ${r.time}"
         onclick="highlightReading(${i})">
      ${r.n}
    </div>`).join('');
}

function highlightReading(idx) {
  const r = readings[idx];
  if (!r) return;
  showToast(`#${r.n}: ${r.metal}, f=${r.f}, V_stop=${r.vstop} V, KE=${r.ke} eV`, 'success');
}

function clearReadings(silent = false) {
  readings = [];
  renderLog(); renderTimeline();
  updateCharts();
  document.getElementById('planckBox').style.display = 'none';
  updateMetalFilter();
  if (!silent) showToast('Log cleared.', 'warning');
}

function clearLog() { clearReadings(); }

/* ── Linear Regression ─────────────────────── */
function linReg(xs, ys) {
  const n = xs.length;
  if (n < 2) return null;
  const sx  = xs.reduce((a, b) => a + b, 0), sy = ys.reduce((a, b) => a + b, 0);
  const sxy = xs.reduce((a, x, i) => a + x * ys[i], 0), sx2 = xs.reduce((a, x) => a + x * x, 0);
  const slope = (n * sxy - sx * sy) / (n * sx2 - sx * sx);
  const inter = (sy - slope * sx) / n;
  const ym    = sy / n;
  const sst   = ys.reduce((a, y) => a + (y - ym) ** 2, 0);
  const ssr   = xs.reduce((a, x, i) => a + (ys[i] - (slope * x + inter)) ** 2, 0);
  return { slope, intercept: inter, r2: sst === 0 ? 1 : 1 - ssr / sst };
}

function calculatePlanck() {
  if (readings.length < 2) { showToast('Record at least 2 readings first.', 'error'); return; }
  const xs  = readings.map(r => r.f * 1e14);
  const ys  = readings.map(r => r.vstop);
  const reg = linReg(xs, ys);
  if (!reg) return;

  const hm  = reg.slope * PHYS.e;
  const err = Math.abs((hm - PHYS.h) / PHYS.h) * 100;
  const unc = err * 0.6; // rough uncertainty estimate from scatter

  // Interpretation
  let interp = '';
  if (err < 2) interp = '🏆 Excellent accuracy! Publication-grade result.';
  else if (err < 5) interp = '✓ Good result — typical for a careful lab measurement.';
  else if (err < 15) interp = '△ Moderate accuracy — increase data points or reduce noise.';
  else interp = '✕ High error — ensure f > f₀ and spread frequencies widely.';

  const box = document.getElementById('planckBox');
  box.style.display = 'block';
  document.getElementById('planckBody').innerHTML = `
    <div>Slope (h/e) = <span class="pv">${reg.slope.toExponential(4)} V·s</span></div>
    <div>Measured h = <span class="pv">${hm.toExponential(4)} J·s</span></div>
    <div>Accepted h = <span class="pd">6.626 × 10⁻³⁴ J·s</span></div>
    <div>Uncertainty ≈ <span class="pe">±${unc.toFixed(1)}%</span> &nbsp;·&nbsp; Error = <span class="pe">${err.toFixed(2)}%</span></div>
    <div>R² = <span style="color:var(--accent-cyan)">${reg.r2.toFixed(5)}</span> &nbsp;·&nbsp; N = ${readings.length} points</div>
    <div class="pi">${interp}</div>`;

  // Switch to KE chart to show trendline
  S.activeChart = 'ke';
  document.querySelectorAll('.ctab').forEach(b => b.classList.toggle('active', b.dataset.chart === 'ke'));
  updateCharts();
  showToast(`Planck's constant measured: h = ${hm.toExponential(3)} J·s (${err.toFixed(1)}% error)`, err < 10 ? 'success' : 'warning');
}

/* ── Export functions ─────────────────────── */
function exportCSV() {
  if (!readings.length) { showToast('No readings to export.', 'error'); return; }
  const header = '#,Time,Metal,f (Hz),λ (nm),V_stop (V),KE (eV),I (μA),QE (%),T (K),Noise (%)';
  const rows   = readings.map(r =>
    `${r.n},${r.time},${r.metal},${(r.f * 1e14).toFixed(0)},${r.lnm},${r.vstop},${r.ke},${r.I},${r.qe},${r.T},${r.noise}`);
  const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `photoelectric_data_${Date.now()}.csv`; a.click();
  showToast('CSV exported successfully.', 'success');
}

function exportFullLog() { exportCSV(); }

function exportChart() {
  if (!mainChart) return;
  const a = document.createElement('a');
  a.href     = mainChart.toBase64Image('image/png', 1);
  a.download = `photolab_chart_${S.activeChart}_${Date.now()}.png`;
  a.click();
  showToast('Chart exported as PNG.', 'success');
}

function resetZoom() { if (mainChart) { mainChart.resetZoom && mainChart.resetZoom(); } }

/* ── Session save/load ────────────────────── */
function saveSession() {
  if (!readings.length) { showToast('No readings to save.', 'error'); return; }
  const session = { version: 1, date: new Date().toISOString(), state: { ...S }, readings };
  const blob = new Blob([JSON.stringify(session, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `photolab_session_${Date.now()}.json`; a.click();
  showToast('Session saved.', 'success');
}

function loadSession() { document.getElementById('sessionFileInput').click(); }

function handleSessionLoad(event) {
  const file = event.target.files[0]; if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    try {
      const session = JSON.parse(e.target.result);
      if (!session.readings) throw new Error('Invalid session file');
      readings = session.readings;
      renderLog(); renderTimeline(); updateCharts(); updateMetalFilter();
      showToast(`Session loaded — ${readings.length} readings restored.`, 'success');
    } catch(err) { showToast('Failed to load session file.', 'error'); }
  };
  reader.readAsText(file);
  event.target.value = '';
}

/* ════════════════════════════════════════════════════
   CONTROLS BINDING — all sliders + number inputs
════════════════════════════════════════════════════ */

/** Bind a slider and number box together, calling onUpdate when either changes */
function bindControl(sliderId, boxId, getVal, setVal, onUpdate) {
  const sl = document.getElementById(sliderId);
  const nb = document.getElementById(boxId);
  sl.addEventListener('input', () => {
    setVal(parseFloat(sl.value));
    nb.value = getVal().toFixed(nb.step < 1 ? 2 : 0);
    onUpdate();
  });
  nb.addEventListener('input', () => {
    let v = parseFloat(nb.value);
    if (isNaN(v)) return;
    v = Math.max(parseFloat(nb.min || '-Infinity'), Math.min(parseFloat(nb.max || 'Infinity'), v));
    setVal(v);
    sl.value = v;
    onUpdate();
  });
  nb.addEventListener('keydown', e => { if (e.key === 'Enter') { nb.blur(); onUpdate(); } });
}

// Frequency — special: slider is 1-20, box is ×10¹⁴ Hz
(function bindFreq() {
  const sl = document.getElementById('freqSlider');
  const nb = document.getElementById('freqBox');
  const update = () => { refresh(); photons.forEach(p => p.color = freqToColor(P.f)); updateCompton(); };
  sl.addEventListener('input', () => { S.sv = parseFloat(sl.value); nb.value = (sv2f(S.sv) / 1e14).toFixed(2); update(); });
  nb.addEventListener('input', () => {
    let v = parseFloat(nb.value);
    if (isNaN(v)) return;
    v = Math.max(3, Math.min(12, v));
    S.sv = f2sv(v * 1e14); sl.value = S.sv; update();
  });
  nb.addEventListener('keydown', e => { if (e.key === 'Enter') { nb.blur(); update(); } });
})();

// Intensity
bindControl('intSlider', 'intBox', () => S.intensity, v => S.intensity = Math.round(v), refresh);
// Voltage
(function bindVolt() {
  const sl = document.getElementById('voltSlider'), nb = document.getElementById('voltBox');
  const upd = () => refresh();
  sl.addEventListener('input', () => { S.voltage = parseFloat(sl.value); nb.value = S.voltage.toFixed(2); upd(); });
  nb.addEventListener('input', () => { let v = parseFloat(nb.value); if (isNaN(v)) return; v = Math.max(-3, Math.min(3, v)); S.voltage = v; sl.value = v; upd(); });
  nb.addEventListener('keydown', e => { if (e.key === 'Enter') { nb.blur(); upd(); } });
})();
// Temperature
(function bindTemp() {
  const sl = document.getElementById('tempSlider'), nb = document.getElementById('tempBox');
  const upd = () => refresh();
  sl.addEventListener('input', () => { S.temp = parseInt(sl.value); nb.value = S.temp; upd(); });
  nb.addEventListener('input', () => { let v = parseInt(nb.value); if (isNaN(v)) return; v = Math.max(100, Math.min(2500, v)); S.temp = v; sl.value = v; upd(); });
  nb.addEventListener('keydown', e => { if (e.key === 'Enter') { nb.blur(); upd(); } });
})();
// Noise
(function bindNoise() {
  const sl = document.getElementById('noiseSlider'), nb = document.getElementById('noiseBox');
  const upd = () => refresh();
  sl.addEventListener('input', () => { S.noise = parseFloat(sl.value); nb.value = S.noise.toFixed(1); upd(); });
  nb.addEventListener('input', () => { let v = parseFloat(nb.value); if (isNaN(v)) return; v = Math.max(0, Math.min(20, v)); S.noise = v; sl.value = v; upd(); });
  nb.addEventListener('keydown', e => { if (e.key === 'Enter') { nb.blur(); upd(); } });
})();

// Metal select
document.getElementById('metalSelect').addEventListener('change', e => {
  S.metal = e.target.value;
  document.getElementById('customPhiRow').style.display = S.metal === 'custom' ? 'flex' : 'none';
  refresh(); updateCompton();
});

function applyCustomPhi() {
  const v = parseFloat(document.getElementById('customPhiBox').value);
  if (isNaN(v) || v < 0.5 || v > 8) { showToast('Enter work function 0.5–8 eV', 'error'); return; }
  METALS.custom.phi = v; refresh(); updateCompton();
}

// Toggles
document.getElementById('waveToggle').addEventListener('change', e => { S.waveMode = e.target.checked; });
document.getElementById('pmtToggle').addEventListener('change', e => {
  S.pmtMode = e.target.checked;
  document.getElementById('pmtOverlay').style.display = e.target.checked ? 'block' : 'none';
  if (!e.target.checked) resetPMT();
});
document.getElementById('diagToggle').addEventListener('change', e => { S.diagMode = e.target.checked; });
document.getElementById('trendToggle').addEventListener('change', e => { S.showTrend = e.target.checked; updateCharts(); });

// Chart tabs
document.querySelectorAll('.ctab').forEach(b => {
  b.addEventListener('click', () => {
    S.activeChart = b.dataset.chart;
    document.querySelectorAll('.ctab').forEach(x => x.classList.remove('active'));
    b.classList.add('active');
    updateCharts();
  });
});

// Simulation / Diagram / Compton tabs
document.querySelectorAll('.tab').forEach(b => {
  b.addEventListener('click', () => {
    S.activeTab = b.dataset.tab;
    document.querySelectorAll('.tab').forEach(x => x.classList.remove('active'));
    b.classList.add('active');
    document.getElementById('tabSim').style.display     = S.activeTab === 'sim'     ? 'block' : 'none';
    document.getElementById('tabDiagram').style.display  = S.activeTab === 'diagram'  ? 'block' : 'none';
    document.getElementById('tabCompton').style.display  = S.activeTab === 'compton'  ? 'block' : 'none';
    if (S.activeTab === 'diagram') { resizeDiag(); drawDiagram(); }
    if (S.activeTab === 'compton') updateCompton();
  });
});

// Compton slider
(function bindCompton() {
  const sl = document.getElementById('cAngSlider'), nb = document.getElementById('cAngBox');
  sl.addEventListener('input', () => { nb.value = sl.value; updateCompton(); });
  nb.addEventListener('input', () => { let v = parseInt(nb.value); if (isNaN(v)) return; v = Math.max(0, Math.min(180, v)); sl.value = v; updateCompton(); });
  nb.addEventListener('keydown', e => { if (e.key === 'Enter') { nb.blur(); updateCompton(); } });
})();

// Log filters / sort
document.getElementById('logFilterMetal').addEventListener('change', e => { logFilter = e.target.value; renderLog(); });
document.getElementById('logSortBy').addEventListener('change', e => { logSort = e.target.value; renderLog(); });

// Section collapse
function toggleSection(id) {
  document.getElementById(id).classList.toggle('collapsed');
}

// Dark/Light mode
document.getElementById('themeToggle').addEventListener('click', () => {
  const html = document.documentElement;
  html.dataset.theme = html.dataset.theme === 'dark' ? 'light' : 'dark';
  Chart.defaults.color = html.dataset.theme === 'dark' ? '#5a8aaa' : '#3a6080';
  updateCharts();
});

/* ════════════════════════════════════════════════════
   NOTIFICATIONS
════════════════════════════════════════════════════ */
let toastId = 0;
function showToast(msg, type = 'success') {
  const container = document.getElementById('toastContainer');
  const id = ++toastId;
  const icons = { success: '✓', warning: '⚠', error: '✕' };
  const div = document.createElement('div');
  div.className = `toast ${type}`;
  div.innerHTML = `<span style="color:${type === 'success' ? 'var(--accent-green)' : type === 'warning' ? 'var(--accent-gold)' : 'var(--accent-red)'}">${icons[type]}</span> ${msg}`;
  container.appendChild(div);
  setTimeout(() => { div.style.opacity = '0'; div.style.transition = 'opacity .4s'; setTimeout(() => div.remove(), 400); }, 3000);
}

let thresholdShown = false;
function showThresholdToast() {
  const el = document.getElementById('thresholdToast');
  el.style.display = 'flex';
  setTimeout(() => {
    el.style.opacity = '0'; el.style.transition = 'opacity .5s';
    setTimeout(() => { el.style.display = 'none'; el.style.opacity = ''; }, 500);
  }, 2800);
}

function glowCanvas(on) {
  const card = document.querySelector('.canvas-card');
  if (card) card.classList.toggle('emitting', on);
}

/* ════════════════════════════════════════════════════
   GUIDED MODE HINTS — auto advance hints on actions
════════════════════════════════════════════════════ */
function updateGuideHint() {
  if (guidePanel.style.display === 'none') return;
  if (guideStep === 1 && P.em) {
    guideStep = 2; renderGuideStep();
    showToast('🎯 Step 2 complete! Emission started.', 'success');
  }
  if (guideStep === 3 && readings.length >= 3) {
    guideStep = 4; renderGuideStep();
    showToast('📊 Step 4 complete! Ready to calculate h.', 'success');
  }
}

/* ════════════════════════════════════════════════════
   MAIN REFRESH
════════════════════════════════════════════════════ */
function refresh() {
  compute();
  updateUI();
  updateCharts();
  if (S.activeTab === 'diagram') drawDiagram();
}

/* ════════════════════════════════════════════════════
   INIT
════════════════════════════════════════════════════ */
(function init() {
  // Set initial box values
  document.getElementById('freqBox').value = (sv2f(S.sv) / 1e14).toFixed(2);
  document.getElementById('intBox').value  = S.intensity;
  document.getElementById('voltBox').value = S.voltage.toFixed(2);
  document.getElementById('tempBox').value = S.temp;
  document.getElementById('noiseBox').value = S.noise;

  // First compute + render
  compute();
  updateUI();
  updateCharts();
  updateCompton();
  resizeDiag();

  // Start simulation loop
  requestAnimationFrame(simTick);

  // Diagram refresh loop (only when visible)
  setInterval(() => { if (S.activeTab === 'diagram') drawDiagram(); }, 50);

  showToast('Quantum Lab initialized. Welcome!', 'success');
})();
