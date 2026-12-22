// SPEAR3 status widget (Scriptable)
// Supports: small, medium, large, accessoryCircular / Rectangular / Inline
const BASE = "https://www-ssrl.slac.stanford.edu/spear_status/";
const API = BASE + "getpvs.php?pvs=talk_display";
const PREVIEW = "large";        // layout used when you run the script inside the app
const RESET_HISTORY = false;    // set true for one run to clear the recorded history

// chart settings
const Y_MIN = 0;                // set e.g. 400 to zoom in on the top-off ripple
const Y_MAX_MIN = 520;          // chart top is at least this (nominal beam is 500 mA)
const HIST_HOURS = 24;
const GAP_MS = 30 * 60 * 1000;  // break the line if samples are further apart than this
const ACCENT = "#4da3ff";

const BEAMLINES = ["01","02","04","05","06","07","08","09","10","11","12","13","14","15","16","17"];

const GOOD = new Color("#34c759"), WARN = new Color("#ff9f0a"), BAD = new Color("#ff453a");
const DIM = Color.gray(), BG = new Color("#10151c");

// ---- colour rules (tweak these) ----
function statusColor(s) {
  if (/^beams?$|deliver|top/i.test(s)) return GOOD;
  if (/no beam|down|off|fault|dump|lost/i.test(s)) return BAD;
  return WARN;
}
function currentColor(mA) {
  if (isNaN(mA) || mA < 1) return BAD;
  if (mA < 450) return WARN;
  return GOOD;
}
function blColor(v) {
  if (/open/i.test(v)) return GOOD;
  if (/clos|shut|disab|off/i.test(v)) return BAD;
  return WARN;
}

// ---- history storage ----
const fm = FileManager.local();
const HIST_PATH = fm.joinPath(fm.documentsDirectory(), "spear_history.json");

function loadHist() {
  try { if (fm.fileExists(HIST_PATH)) return JSON.parse(fm.readString(HIST_PATH)); } catch (e) {}
  return [];
}
function record(mA) {
  let h = RESET_HISTORY ? [] : loadHist();
  const now = Date.now();
  h = h.filter(p => now - p.t < HIST_HOURS * 3600e3);
  if (!isNaN(mA) && (!h.length || now - h[h.length - 1].t > 60e3)) {
    h.push({ t: now, mA: Math.round(mA * 100) / 100 });
  }
  try { fm.writeString(HIST_PATH, JSON.stringify(h)); } catch (e) {}
  return h;
}

// ---- custom chart ----
function drawChart(hist, W, H) {
  const dc = new DrawContext();
  dc.size = new Size(W, H);
  dc.opaque = false;
  dc.respectScreenScale = true;

  const L = 26, R = 6, T = 6, B = 16;
  const pw = W - L - R, ph = H - T - B;
  const now = Date.now();
  const span = hist.length ? now - hist[0].t : 0;
  const win = Math.min(Math.max(span, 3600e3), HIST_HOURS * 3600e3);
  const t0 = now - win;

  const peak = Math.max(0, ...hist.map(p => p.mA));
  const yMax = Math.max(Y_MAX_MIN, Math.ceil(peak / 50) * 50);
  const X = t => L + ((t - t0) / win) * pw;
  const Y = v => T + ph - ((Math.min(Math.max(v, Y_MIN), yMax) - Y_MIN) / (yMax - Y_MIN)) * ph;

  // grid lines + y labels
  dc.setFont(Font.systemFont(9));
  dc.setTextColor(DIM);
  dc.setTextAlignedLeft();
  const mid = Math.round((Y_MIN + yMax) / 2 / 10) * 10;
  for (const v of [Y_MIN, mid, yMax]) {
    dc.setFillColor(new Color("#2a3340"));
    dc.fillRect(new Rect(L, Y(v), pw, 0.5));
    dc.drawText(String(Math.round(v)), new Point(0, Y(v) - 6));
  }

  // x labels
  const winLabel = win < 2 * 3600e3 ? `-${Math.round(win / 60e3)}m` : `-${Math.round(win / 3600e3)}h`;
  dc.setTextAlignedLeft();
  dc.drawTextInRect(winLabel, new Rect(L, H - 13, 50, 12));
  dc.setTextAlignedRight();
  dc.drawTextInRect("now", new Rect(W - R - 50, H - 13, 50, 12));

  // split into segments at gaps
  const segs = [];
  let cur = [];
  for (const p of hist) {
    if (cur.length && p.t - cur[cur.length - 1].t > GAP_MS) { segs.push(cur); cur = []; }
    cur.push(p);
  }
  if (cur.length) segs.push(cur);

  for (const seg of segs) {
    if (seg.length < 2) continue;
    // fill
    const fill = new Path();
    fill.move(new Point(X(seg[0].t), Y(Y_MIN)));
    for (const p of seg) fill.addLine(new Point(X(p.t), Y(p.mA)));
    fill.addLine(new Point(X(seg[seg.length - 1].t), Y(Y_MIN)));
    fill.closeSubpath();
    dc.addPath(fill);
    dc.setFillColor(new Color(ACCENT, 0.18));
    dc.fillPath();
    // line
    const line = new Path();
    line.move(new Point(X(seg[0].t), Y(seg[0].mA)));
    for (const p of seg.slice(1)) line.addLine(new Point(X(p.t), Y(p.mA)));
    dc.addPath(line);
    dc.setStrokeColor(new Color(ACCENT));
    dc.setLineWidth(1.6);
    dc.strokePath();
  }

  // latest-value dot
  if (hist.length) {
    const last = hist[hist.length - 1];
    dc.setFillColor(currentColor(last.mA));
    dc.fillEllipse(new Rect(X(last.t) - 3, Y(last.mA) - 3, 6, 6));
  } else {
    dc.setTextColor(DIM);
    dc.setTextAlignedCenter();
    dc.drawTextInRect("collecting history…", new Rect(L, T + ph / 2 - 6, pw, 12));
  }
  return dc.getImage();
}

// ---- data ----
async function getStatus() {
  const res = await new Request(API).loadJSON();
  if (res.error) throw new Error(res.error);
  const pv = {};
  for (const i of res.data) pv[i.name] = i.value;

  const fmt = (v, d) => {
    const n = parseFloat(v);
    if (isNaN(n)) return String(v ?? "n/a");
    return Math.abs(n) < 0.01 && n !== 0 ? n.toExponential(1) : n.toFixed(d);
  };

  const beamlines = BEAMLINES.map(n => ({
    name: String(parseInt(n, 10)),
    state: String(pv[`BL${n}:OpenState`] ?? "n/a").trim(),
  }));
  console.log("Beamline states: " + beamlines.map(b => `${b.name}=${b.state}`).join(", "));

  const mA = parseFloat(pv["SPEAR:BeamCurrAvg"]);
  return {
    mA,
    current: fmt(pv["SPEAR:BeamCurrAvg"], 2),
    status: String(pv["SPEAR:State"] ?? "n/a").trim(),
    loss: fmt(pv["SPEAR:BeamLossRate60S"], 2),
    topoff: String(pv["BCS:Enable"] ?? "n/a").trim(),
    integral: fmt(pv["BeamIntegral:RunCurrIntegral"], 3),
    time: res.TIME ? String(res.TIME) : new Date().toLocaleTimeString(),
    beamlines,
    hist: record(mA),
  };
}

// ---- helpers ----
function txt(parent, text, size, color, bold) {
  const t = parent.addText(String(text));
  t.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.minimumScaleFactor = 0.6;
  t.lineLimit = 1;
  return t;
}
function line(parent, label, value, color) {
  const r = parent.addStack();
  r.centerAlignContent();
  txt(r, label + "  ", 11, DIM, false);
  r.addSpacer();
  txt(r, value, 11, color || Color.white(), true);
}
function base() {
  const w = new ListWidget();
  w.backgroundColor = BG;
  w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);
  return w;
}

// ---- layouts ----
function small(s) {
  const w = base();
  txt(w, "SPEAR3", 12, DIM, true);
  txt(w, `${s.current} mA`, 28, currentColor(s.mA), true);
  txt(w, s.status, 13, statusColor(s.status), true);
  txt(w, `Loss: ${s.loss} mA/min`, 11, DIM, false);
  txt(w, s.time, 9, DIM, false);
  return w;
}

function medium(s) {
  const w = base();
  const row = w.addStack();
  row.centerAlignContent();
  const left = row.addStack();
  left.layoutVertically();
  txt(left, "SPEAR3", 12, DIM, true);
  txt(left, `${s.current} mA`, 30, currentColor(s.mA), true);
  txt(left, s.status, 14, statusColor(s.status), true);
  row.addSpacer(18);
  const right = row.addStack();
  right.layoutVertically();
  right.spacing = 4;
  line(right, "Top-off", s.topoff);
  line(right, "Loss", `${s.loss} mA/min`);
  line(right, "Run integral", `${s.integral} Ah`);
  line(right, "Updated", s.time, DIM);
  return w;
}

function large(s) {
  const w = base();
  w.setPadding(12, 14, 10, 14);

  // header
  const head = w.addStack();
  head.centerAlignContent();
  const left = head.addStack();
  left.layoutVertically();
  txt(left, "SPEAR3", 11, DIM, true);
  txt(left, `${s.current} mA`, 28, currentColor(s.mA), true);
  head.addSpacer();
  const right = head.addStack();
  right.layoutVertically();
  right.spacing = 2;
  txt(right, s.status, 15, statusColor(s.status), true).rightAlignText();
  txt(right, `Loss ${s.loss} mA/min`, 10, DIM, false).rightAlignText();
  txt(right, `Top-off: ${s.topoff}`, 10, DIM, false).rightAlignText();

  w.addSpacer(6);

  // custom chart
  const img = w.addImage(drawChart(s.hist, 300, 110));
  img.centerAlignImage();

  w.addSpacer(8);
  txt(w, "BEAMLINES", 10, DIM, true);
  w.addSpacer(3);

  // beamline grid: 4 columns x 4 rows
  const cols = 4;
  for (let r = 0; r < s.beamlines.length; r += cols) {
    const rowStack = w.addStack();
    rowStack.spacing = 4;
    for (const b of s.beamlines.slice(r, r + cols)) {
      const cell = rowStack.addStack();
      cell.centerAlignContent();
      cell.size = new Size(72, 18);
      cell.backgroundColor = new Color("#1c232d");
      cell.cornerRadius = 5;
      cell.setPadding(2, 6, 2, 6);
      txt(cell, "● ", 10, blColor(b.state), true);
      txt(cell, b.name, 11, Color.white(), true);
    }
    w.addSpacer(3);
  }

  w.addSpacer();
  txt(w, `Updated ${s.time}`, 9, DIM, false).centerAlignText();
  return w;
}

function circular(s) {
  const w = base();
  const st = w.addStack();
  st.layoutVertically();
  st.centerAlignContent();
  txt(st, Math.round(s.mA), 22, Color.white(), true);
  txt(st, "mA", 10, Color.white(), false);
  return w;
}

function rectangular(s) {
  const w = base();
  txt(w, `SPEAR3 · ${s.status}`, 12, Color.white(), true);
  txt(w, `${s.current} mA`, 18, Color.white(), true);
  txt(w, `Loss ${s.loss} mA/min`, 11, Color.white(), false);
  return w;
}

function inline(s) {
  const w = base();
  w.addText(`SPEAR ${s.current} mA · ${s.status}`);
  return w;
}

function errorWidget(e) {
  const w = base();
  txt(w, "SPEAR3", 12, DIM, true);
  const t = w.addText("Error: " + e.message);
  t.font = Font.systemFont(10);
  t.textColor = BAD;
  return w;
}

// ---- main ----
const family = config.runsInWidget ? config.widgetFamily : PREVIEW;
const layouts = {
  small, medium, large,
  accessoryCircular: circular,
  accessoryRectangular: rectangular,
  accessoryInline: inline,
};

let widget;
try {
  const s = await getStatus();
  widget = (layouts[family] || small)(s);
} catch (e) {
  widget = errorWidget(e);
}

if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  const present = {
    small: "presentSmall", medium: "presentMedium", large: "presentLarge",
    accessoryCircular: "presentAccessoryCircular",
    accessoryRectangular: "presentAccessoryRectangular",
    accessoryInline: "presentAccessoryInline",
  }[family] || "presentSmall";
  await widget[present]();
}
Script.complete();
