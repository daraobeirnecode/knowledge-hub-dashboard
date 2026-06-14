/**
 * Command Center - a "data big-screen" view (FineReport style) built entirely
 * from the vault's real metrics. Hand-drawn SVG charts (no chart lib) plus a
 * radial knowledge tree that animates its growth outward, ring by ring.
 */
const Command = (() => {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const SERIES = ['#2fe0ff', '#38bdf8', '#5eead4', '#a78bfa', '#f472b6', '#fbbf24', '#34d399', '#60a5fa', '#f87171', '#c084fc'];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (s) => document.querySelector(s);
  function svg(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  const polar = (cx, cy, r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];

  let engineRef = null;
  let openNoteRef = null;
  let clockTimer = null;

  // ── public ──
  function render(engine, openNote) {
    engineRef = engine; openNoteRef = openNote;
    $('#cc-vault').textContent = (engine.vault || 'VAULT').toUpperCase();
    startClock();
    renderKpis(engine);
    renderDonut(engine);
    renderGauge(engine);
    renderBars(engine);
    renderSpark(engine);
    renderFeed(engine);
    buildTree(engine);
  }
  function stop() { if (clockTimer) { clearInterval(clockTimer); clockTimer = null; } }

  function startClock() {
    const tick = () => {
      const d = new Date();
      const p = (n) => String(n).padStart(2, '0');
      $('#cc-clock').textContent = `${d.getFullYear()}·${p(d.getMonth() + 1)}·${p(d.getDate())}  ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    };
    tick(); stop(); clockTimer = setInterval(tick, 1000);
  }

  // ── KPI cards ──
  function renderKpis(e) {
    const ins = e.insights();
    const links = e.graphData().links.length;
    const cards = [
      { val: e.files.size.toLocaleString(), label: 'Total Notes', c: '#2fe0ff' },
      { val: ins.openCount.toLocaleString(), label: 'Open Tasks', c: '#fbbf24' },
      { val: `${ins.donePct}%`, label: 'Completion', c: '#34d399' },
      { val: links.toLocaleString(), label: 'Connections', c: '#a78bfa' },
    ];
    $('#cc-kpis').innerHTML = cards.map((k) =>
      `<div class="cc-kpi" style="--k:${k.c}"><div class="cc-kpi-val" data-target="${k.val}">${k.val}</div><div class="cc-kpi-label">${k.label}</div></div>`).join('');
  }

  // ── Donut: notes by type ──
  function annular(cx, cy, r0, r1, a0, a1) {
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const [x0, y0] = polar(cx, cy, r1, a0), [x1, y1] = polar(cx, cy, r1, a1);
    const [x2, y2] = polar(cx, cy, r0, a1), [x3, y3] = polar(cx, cy, r0, a0);
    return `M${x0} ${y0} A${r1} ${r1} 0 ${large} 1 ${x1} ${y1} L${x2} ${y2} A${r0} ${r0} 0 ${large} 0 ${x3} ${y3} Z`;
  }
  function renderDonut(e) {
    const types = e.notesByType().types;
    const top = types.slice(0, 6);
    const otherN = types.slice(6).reduce((s, t) => s + t.count, 0);
    const data = top.map((t, i) => ({ label: t.type, value: t.count, color: SERIES[i] }));
    if (otherN) data.push({ label: 'other', value: otherN, color: '#5b7494' });
    const total = data.reduce((s, d) => s + d.value, 0) || 1;
    const size = 138, cx = 69, cy = 69, r1 = 60, r0 = 38, gap = 0.03;
    const root = $('#cc-donut'); root.innerHTML = '';
    const s = svg('svg', { width: size, height: size, viewBox: `0 0 ${size} ${size}` }, root);
    let a = -Math.PI / 2;
    data.forEach((d, i) => {
      const span = (d.value / total) * (Math.PI * 2);
      const path = svg('path', { d: annular(cx, cy, r0, r1, a + gap, a + span - gap), fill: d.color, opacity: 0 }, s);
      path.style.transition = 'opacity .5s ease'; path.style.transitionDelay = `${i * 70}ms`;
      requestAnimationFrame(() => { path.style.opacity = 0.92; });
      a += span;
    });
    svg('text', { x: cx, y: cy - 4, 'text-anchor': 'middle', fill: '#eaf6ff', 'font-size': 22, 'font-weight': 800 }, s).textContent = total.toLocaleString();
    svg('text', { x: cx, y: cy + 13, 'text-anchor': 'middle', fill: '#6f90b6', 'font-size': 9, 'letter-spacing': 1 }, s).textContent = 'TYPED';
    $('#cc-donut-legend').innerHTML = data.map((d) =>
      `<div class="cc-legend-row"><span class="cc-legend-dot" style="background:${d.color};box-shadow:0 0 6px ${d.color}"></span><span class="cc-legend-name">${esc(d.label)}</span><span class="cc-legend-n">${d.value}</span></div>`).join('');
  }

  // ── Gauge: completion ──
  function renderGauge(e) {
    const ins = e.insights();
    const pct = ins.donePct;
    const root = $('#cc-gauge'); root.innerHTML = '';
    const size = 180, cx = 90, cy = 96, r = 66;
    const s = svg('svg', { width: size, height: size, viewBox: `0 0 ${size} 168` }, root);
    const start = Math.PI * 0.75, sweep = Math.PI * 1.5; // 270° gauge
    const arc = (a0, a1) => { const [x0, y0] = polar(cx, cy, r, a0), [x1, y1] = polar(cx, cy, r, a1); const large = a1 - a0 > Math.PI ? 1 : 0; return `M${x0} ${y0} A${r} ${r} 0 ${large} 1 ${x1} ${y1}`; };
    svg('path', { d: arc(start, start + sweep), fill: 'none', stroke: 'rgba(56,189,248,0.15)', 'stroke-width': 10, 'stroke-linecap': 'round' }, s);
    const val = svg('path', { d: arc(start, start + sweep), fill: 'none', stroke: '#2fe0ff', 'stroke-width': 10, 'stroke-linecap': 'round', filter: 'drop-shadow(0 0 6px #2fe0ff)' }, s);
    const len = val.getTotalLength();
    val.style.strokeDasharray = len; val.style.strokeDashoffset = len;
    val.style.transition = 'stroke-dashoffset 1.3s cubic-bezier(.2,.8,.2,1)';
    requestAnimationFrame(() => { val.style.strokeDashoffset = len * (1 - pct / 100); });
    svg('text', { x: cx, y: cy + 2, 'text-anchor': 'middle', fill: '#eaf6ff', 'font-size': 34, 'font-weight': 800 }, s).textContent = `${pct}%`;
    svg('text', { x: cx, y: cy + 22, 'text-anchor': 'middle', fill: '#6f90b6', 'font-size': 9.5, 'letter-spacing': 2 }, s).textContent = 'COMPLETE';
    svg('text', { x: cx, y: cy + 52, 'text-anchor': 'middle', fill: '#9fc4e6', 'font-size': 11 }, s).textContent =
      `${ins.doneCount.toLocaleString()} done · ${ins.openCount.toLocaleString()} open`;
  }

  // ── Bars: open tasks by folder ──
  function renderBars(e) {
    const bars = e.insights().folderBars.slice(0, 7);
    const max = Math.max(...bars.map((b) => b.n), 1);
    const root = $('#cc-bars'); root.innerHTML = '';
    bars.forEach((b, i) => {
      const row = document.createElement('div'); row.className = 'cc-bar-row';
      const color = SERIES[i % SERIES.length];
      row.innerHTML = `<span class="cc-bar-label" title="${esc(b.folder)}">${esc(b.folder)}</span>` +
        `<span class="cc-bar-track"><span class="cc-bar-fill" style="background:linear-gradient(90deg,${color}99,${color})"></span></span>` +
        `<span class="cc-bar-n">${b.n}</span>`;
      root.appendChild(row);
      const fill = row.querySelector('.cc-bar-fill');
      requestAnimationFrame(() => { setTimeout(() => { fill.style.width = `${(b.n / max) * 100}%`; }, i * 90); });
    });
  }

  // ── Sparkline / area: activity ──
  function renderSpark(e) {
    const act = e.activity(91);
    const root = $('#cc-spark'); root.innerHTML = '';
    const w = root.clientWidth || 460, h = root.clientHeight || 110;
    const pad = 6, max = Math.max(...act.map((a) => a.count), 1);
    const s = svg('svg', { width: '100%', height: '100%', viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: 'none' }, root);
    const X = (i) => pad + (i / (act.length - 1)) * (w - pad * 2);
    const Y = (v) => h - pad - (v / max) * (h - pad * 2 - 6);
    const pts = act.map((a, i) => [X(i), Y(a.count)]);
    const defs = svg('defs', {}, s);
    const grad = svg('linearGradient', { id: 'ccspark', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    svg('stop', { offset: '0%', 'stop-color': '#2fe0ff', 'stop-opacity': 0.5 }, grad);
    svg('stop', { offset: '100%', 'stop-color': '#2fe0ff', 'stop-opacity': 0 }, grad);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
    svg('path', { d: `${line} L${X(act.length - 1)} ${h - pad} L${X(0)} ${h - pad} Z`, fill: 'url(#ccspark)' }, s);
    const lp = svg('path', { d: line, fill: 'none', stroke: '#2fe0ff', 'stroke-width': 1.8, filter: 'drop-shadow(0 0 4px #2fe0ff)' }, s);
    const len = lp.getTotalLength();
    lp.style.strokeDasharray = len; lp.style.strokeDashoffset = len;
    lp.style.transition = 'stroke-dashoffset 1.4s ease'; requestAnimationFrame(() => { lp.style.strokeDashoffset = 0; });
    const last = pts[pts.length - 1];
    svg('circle', { cx: last[0], cy: last[1], r: 3, fill: '#fff', filter: 'drop-shadow(0 0 5px #2fe0ff)' }, s);
  }

  // ── Feed: top priorities ──
  function renderFeed(e) {
    const tasks = e.tasks().filter((t) => !t.done).sort((a, b) => b.score - a.score || b.mtime - a.mtime).slice(0, 8);
    const root = $('#cc-feed'); root.innerHTML = '';
    tasks.forEach((t, i) => {
      const row = document.createElement('div'); row.className = 'cc-feed-row';
      row.innerHTML = `<span class="cc-feed-rank">${String(i + 1).padStart(2, '0')}</span><div class="cc-feed-txt"><div class="cc-feed-name">${esc(t.text)}</div><div class="cc-feed-meta">${esc(t.note)}${t.reasons[0] ? ' · ' + esc(t.reasons[0]) : ''}</div></div>`;
      row.addEventListener('click', () => openNoteRef(t.path));
      root.appendChild(row);
    });
    if (!tasks.length) root.innerHTML = '<div style="color:#6f90b6;font-size:12px;padding:10px">No open tasks.</div>';
  }

  // ── Radial knowledge tree (animated growth) ──
  let treeData = null;

  function buildTreeModel(engine) {
    const g = engine.graphData();
    const adj = new Map();
    for (const n of g.nodes) adj.set(n.id, []);
    for (const l of g.links) {
      const s = typeof l.source === 'object' ? l.source.id : l.source;
      const t = typeof l.target === 'object' ? l.target.id : l.target;
      if (adj.has(s) && adj.has(t)) { adj.get(s).push(t); adj.get(t).push(s); }
    }
    const byId = new Map(g.nodes.map((n) => [n.id, n]));
    // root = most-connected node
    let root = g.nodes[0];
    for (const n of g.nodes) if ((n.links || 0) > (root.links || 0)) root = n;
    if (!root) return null;
    // BFS tree with a capped fan-out so it BRANCHES (a tree, not a hub star).
    // The root may take more branches; deeper nodes keep only their strongest few.
    const MAX = 130, MAXDEPTH = 5, ROOT_FANOUT = 8, FANOUT = 5;
    const parent = new Map([[root.id, null]]);
    const depth = new Map([[root.id, 0]]);
    const order = [root.id];
    const queue = [root.id];
    while (queue.length && order.length < MAX) {
      const id = queue.shift();
      const d = depth.get(id);
      if (d >= MAXDEPTH) continue;
      const cap = d === 0 ? ROOT_FANOUT : FANOUT;
      // strongest unclaimed neighbours first, capped, so the tree fans out evenly
      const kids = adj.get(id)
        .filter((k) => !parent.has(k))
        .sort((a, b) => (byId.get(b)?.links || 0) - (byId.get(a)?.links || 0))
        .slice(0, cap);
      for (const k of kids) {
        if (parent.has(k) || order.length >= MAX) continue;
        parent.set(k, id); depth.set(k, d + 1); order.push(k); queue.push(k);
      }
    }
    const children = new Map(order.map((id) => [id, []]));
    for (const id of order) { const p = parent.get(id); if (p != null) children.get(p).push(id); }
    // radial layout: assign angle by leaf count
    let leafCursor = 0;
    const leaves = order.filter((id) => children.get(id).length === 0).length || 1;
    const angle = new Map();
    (function assign(id) {
      const kids = children.get(id);
      if (!kids.length) { angle.set(id, (leafCursor / leaves) * Math.PI * 2); leafCursor += 1; return; }
      let sum = 0; for (const k of kids) { assign(k); sum += angle.get(k); }
      angle.set(id, sum / kids.length);
    })(root.id);
    return { root: root.id, order, parent, depth, children, angle, byId };
  }

  function buildTree(engine) {
    treeData = buildTreeModel(engine);
    $('#cc-tree-count').textContent = treeData ? `${treeData.order.length} NODES` : '';
    drawTreeInto($('#cc-tree'), treeData, openNoteRef, true);
  }
  function replay() { drawTreeInto($('#cc-tree'), treeData, openNoteRef, true); }

  function folderHue(folder, palette = SERIES) {
    if (!folderHue._m) folderHue._m = new Map();
    if (!folderHue._m.has(folder)) folderHue._m.set(folder, palette[folderHue._m.size % palette.length]);
    return folderHue._m.get(folder);
  }

  // Generic animated radial-tree renderer into any host element.
  function drawTreeInto(host, model, openNote, animate) {
    if (!host || !model) return;
    host.innerHTML = '';
    const W = host.clientWidth || 600, H = host.clientHeight || 500;
    const cx = W / 2, cy = H / 2;
    const maxDepth = Math.max(...model.order.map((id) => model.depth.get(id)));
    const ring = (Math.min(W, H) / 2 - 40) / Math.max(maxDepth, 1);
    const pos = new Map();
    for (const id of model.order) {
      const r = model.depth.get(id) * ring;
      pos.set(id, polar(cx, cy, r, model.angle.get(id) - Math.PI / 2));
    }
    const s = svg('svg', { viewBox: `0 0 ${W} ${H}` }, host);
    const gLinks = svg('g', {}, s), gNodes = svg('g', {}, s);

    model.order.forEach((id) => {
      const p = model.parent.get(id);
      if (p == null) return;
      const [x0, y0] = pos.get(p), [x1, y1] = pos.get(id);
      const mr = ((model.depth.get(p) + model.depth.get(id)) / 2) * ring;
      const [cxg, cyg] = polar(cx, cy, mr, model.angle.get(id) - Math.PI / 2);
      const d = `M${x0.toFixed(1)} ${y0.toFixed(1)} Q${cxg.toFixed(1)} ${cyg.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
      const depthChild = model.depth.get(id);
      const path = svg('path', { d, class: 'cc-tree-link', 'stroke-width': Math.max(1.5 - depthChild * 0.22, 0.5) }, gLinks);
      if (animate) {
        const len = path.getTotalLength();
        path.style.strokeDasharray = len; path.style.strokeDashoffset = len;
        path.style.transition = 'stroke-dashoffset .6s ease';
        path.style.transitionDelay = `${depthChild * 280}ms`;
        requestAnimationFrame(() => { path.style.strokeDashoffset = 0; });
      }
    });

    model.order.forEach((id) => {
      const n = model.byId.get(id);
      const [x, y] = pos.get(id);
      const dep = model.depth.get(id);
      const rad = dep === 0 ? 9 : Math.max(5.5 - dep * 0.8, 2.4);
      const color = dep === 0 ? '#ffffff' : folderHue(n.folder);
      const g = svg('g', { class: 'cc-tree-node' }, gNodes);
      svg('circle', { cx: x, cy: y, r: rad, fill: color, stroke: dep === 0 ? '#2fe0ff' : 'rgba(255,255,255,0.25)', 'stroke-width': dep === 0 ? 2 : 0.6, filter: 'drop-shadow(0 0 5px ' + color + ')' }, g);
      g.addEventListener('click', () => openNote && openNote(id));
      svg('title', {}, g).textContent = `${n.name} · ${n.links} links`;
      if (dep <= 1) {
        const lbl = svg('text', { x: x + (x >= cx ? rad + 3 : -(rad + 3)), y: y + 3, 'text-anchor': x >= cx ? 'start' : 'end', class: 'cc-tree-label', 'font-size': dep === 0 ? 12 : 9.5, 'font-weight': dep === 0 ? 700 : 400 }, g);
        lbl.textContent = n.name.length > 24 ? n.name.slice(0, 23) + '…' : n.name;
      }
      if (animate) {
        g.style.opacity = 0; g.style.transition = 'opacity .4s ease';
        g.style.transitionDelay = `${dep * 280 + 220}ms`;
        requestAnimationFrame(() => { g.style.opacity = 1; });
      }
    });
  }

  // Public: render the animated tree into an arbitrary container (Graph page).
  function growTree(host, engine, openNote) {
    const model = buildTreeModel(engine);
    drawTreeInto(host, model, openNote, true);
    return {
      replay: () => drawTreeInto(host, model, openNote, true),
      redraw: () => drawTreeInto(host, model, openNote, false),
      count: model ? model.order.length : 0,
    };
  }

  // re-fit the Command Center tree on resize (static; no animation)
  let rT = null;
  window.addEventListener('resize', () => {
    if ($('#view-command') && !$('#view-command').classList.contains('hidden') && treeData) {
      clearTimeout(rT); rT = setTimeout(() => { drawTreeInto($('#cc-tree'), treeData, openNoteRef, false); renderSpark(engineRef); }, 200);
    }
  });

  return { render, stop, replay, growTree };
})();
