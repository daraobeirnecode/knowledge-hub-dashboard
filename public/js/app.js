/* Knowledge Hub Dashboard - frontend app.
 * All vault intelligence comes from VaultEngine (js/engine.js); files come
 * from a pluggable source (js/sources.js): the local server or a browser-
 * picked folder, so the same app works locally or hosted on the web. */
(() => {
  'use strict';

  // ── State ────────────────────────────────────────────────────────────
  const state = {
    source: null,          // ServerSource | FolderSource
    engine: null,          // VaultEngine.Engine
    currentPath: null,
    currentNote: null,
    editing: false,
    graph: null,
    graphMode: '3d',
    graphDirty: true,
    spin: true,
    graphData: null,
    neighbors: new Map(),
    linkIndex: new Map(),
    folderColors: new Map(),
    hiddenFolders: new Set(),
    graphFilter: '',
    showOrphans: false,
    includeArchive: false,
    ageLens: false,
  };

  const PALETTE = [
    '#7c8cf8', '#4ade80', '#fbbf24', '#f87171', '#38bdf8',
    '#c084fc', '#fb923c', '#2dd4bf', '#f472b6', '#a3e635',
    '#818cf8', '#fcd34d', '#67e8f9', '#fda4af', '#86efac',
    '#d8b4fe', '#fdba74', '#7dd3fc', '#bef264', '#f9a8d4',
  ];

  const $ = (sel) => document.querySelector(sel);

  // ── Theme ────────────────────────────────────────────────────────────
  const GRAPH_THEMES = {
    dark: {
      bg: '#0e1116',
      link3d: '#5d6b8a',
      linkDim2d: 'rgba(150,165,200,0.32)',
      label: 'rgba(221,227,238,0.92)',
      nodeDim: 'rgba(70,80,100,0.18)',
      hover: '#ffffff',
    },
    light: {
      bg: '#eef1f7',
      link3d: '#94a2bd',
      linkDim2d: 'rgba(75,90,125,0.38)',
      label: 'rgba(29,36,51,0.92)',
      nodeDim: 'rgba(185,195,215,0.4)',
      hover: '#1d2433',
    },
  };
  // 'command' and 'dark' both use the dark graph palette; only 'light' differs.
  const currentTheme = () => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  const graphTheme = () => GRAPH_THEMES[currentTheme()];

  const THEME_CYCLE = ['command', 'dark', 'light'];
  function toggleTheme() {
    const cur = document.documentElement.dataset.theme || 'command';
    const next = THEME_CYCLE[(THEME_CYCLE.indexOf(cur) + 1) % THEME_CYCLE.length];
    document.documentElement.dataset.theme = next;
    localStorage.setItem('khub-theme', next);
    toast(`Theme: ${next}`);
    if (state.graph && state.graphData) {
      createGraph(state.graphMode);
      applyGraphFilter();
      resizeGraph();
    }
  }

  function toast(msg, kind = 'ok') {
    const el = $('#toast');
    el.textContent = msg;
    el.className = `toast ${kind}`;
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add('hidden'), 2800);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const escapeAttr = escapeHtml;

  // ── Connect flow ─────────────────────────────────────────────────────
  async function setupConnectScreen() {
    const status = await VaultSources.serverStatus();
    const pref = localStorage.getItem('khub-source');

    if (status.serverVault) {
      $('#btn-server-vault').classList.remove('hidden');
      $('#server-vault-sub').textContent = `“${status.vault}” · ${status.fileCount.toLocaleString()} notes on this machine`;
      $('#btn-server-vault').addEventListener('click', () =>
        connectWith(new VaultSources.ServerSource(status.vault), 'server'));
    }

    if (VaultSources.supportsFolderPicker()) {
      const remembered = await VaultSources.rememberedFolderName();
      if (remembered) {
        $('#btn-reconnect').classList.remove('hidden');
        $('#reconnect-sub').textContent = `Last used: “${remembered}”`;
        $('#btn-reconnect').addEventListener('click', async () => {
          const source = await VaultSources.restoreFolder();
          if (source) connectWith(source, 'folder');
          else toast('Could not reconnect - pick the folder again', 'err');
        });
      }
      $('#btn-pick-folder').addEventListener('click', async () => {
        try {
          const source = await VaultSources.pickFolder();
          connectWith(source, 'folder');
        } catch (err) {
          if (err.name !== 'AbortError') toast(`Folder access failed: ${err.message}`, 'err');
        }
      });
    } else {
      $('#btn-pick-folder').disabled = true;
      $('#pick-folder-sub').textContent = 'Not supported in this browser - use Chrome or Edge';
      const note = $('#connect-note');
      note.classList.remove('hidden');
      note.textContent = 'Browser folder access needs the File System Access API (Chrome, Edge, Opera). Safari and Firefox users can run the bundled local server instead.';
    }

    // auto-connect to the server vault when running locally, unless the user
    // previously chose folder mode
    if (status.serverVault && pref !== 'folder' && pref !== 'ask') {
      connectWith(new VaultSources.ServerSource(status.vault), 'server');
    }
  }

  async function connectWith(source, prefKey) {
    const progress = $('#connect-progress');
    progress.classList.remove('hidden');
    progress.textContent = 'Reading vault…';
    try {
      const { name, files } = await source.load((n) => {
        progress.textContent = `Reading vault… ${n.toLocaleString()} notes`;
      });
      state.source = source;
      state.engine = new VaultEngine.Engine(files, name);
      localStorage.setItem('khub-source', prefKey);
      progress.classList.add('hidden');
      onVaultReady();
    } catch (err) {
      progress.classList.add('hidden');
      toast(`Could not load vault: ${err.message}`, 'err');
    }
  }

  function onVaultReady() {
    const e = state.engine;
    $('#note-count').textContent = `${e.files.size.toLocaleString()} notes`;
    $('#source-label').textContent = `${state.source.kind === 'server' ? '🖥' : '🗂'} ${e.vault}`;
    $('#source-pill').classList.remove('hidden');
    $('#search-input').disabled = false;
    state.graphDirty = true;
    renderTreeView();
    renderDashboard();
    renderInsights();
    renderFocus();
    populateModeSelect();
    renderHome();
    fillFolderList();
    updateWinsChip();
    if (!location.hash || location.hash === '#/connect') location.hash = '#/home';
    route();
    // warm the similarity index while the user reads the Focus view
    const warm = () => { try { if (!e._sim) e.buildSimilarity(); if (!e._searchIdx) e.buildSearchIndex(); } catch { /* non-critical */ } };
    'requestIdleCallback' in window ? requestIdleCallback(warm, { timeout: 4000 }) : setTimeout(warm, 1500);
  }

  async function refreshVault() {
    if (!state.source) return;
    toast('Rescanning vault…');
    try {
      const { name, files } = await state.source.load();
      state.engine = new VaultEngine.Engine(files, name);
      state.graphDirty = true;
      $('#note-count').textContent = `${state.engine.files.size.toLocaleString()} notes`;
      renderTreeView();
      renderDashboard();
      renderInsights();
      renderFocus();
      renderHome();
      fillFolderList();
      if (state.currentPath && !state.editing) loadNote(state.currentPath);
      toast('Vault rescanned ✓');
      const warm = () => { try { if (!state.engine._sim) state.engine.buildSimilarity(); } catch { /* non-critical */ } };
      'requestIdleCallback' in window ? requestIdleCallback(warm, { timeout: 4000 }) : setTimeout(warm, 1500);
    } catch (err) {
      toast(`Rescan failed: ${err.message}`, 'err');
    }
  }

  function switchSource() {
    localStorage.setItem('khub-source', 'ask');
    location.hash = '';
    location.reload();
  }

  // ── Router ───────────────────────────────────────────────────────────
  function navigate(hash) {
    if (location.hash === hash) route();
    else location.hash = hash;
  }
  const openNote = (path) => navigate(`#/note/${encodeURIComponent(path)}`);

  function route() {
    if (!state.engine) { showView('connect'); return; }
    const hash = location.hash || '#/focus';
    if (hash.startsWith('#/note/')) {
      showView('note');
      loadNote(decodeURIComponent(hash.slice('#/note/'.length)));
    } else if (hash === '#/home') {
      showView('home');
      renderHome();
    } else if (hash === '#/command') {
      showView('command');
      Command.render(state.engine, openNote);
    } else if (hash === '#/ask') {
      showView('ask');
      renderAsk();
    } else if (hash === '#/board') {
      showView('board');
      renderBoard();
    } else if (hash === '#/graph') {
      showView('graph');
      initGraph();
    } else if (hash === '#/insights') {
      showView('insights');
      renderInsights();
    } else if (hash === '#/now') {
      showView('now');
      renderNow();
    } else if (hash === '#/review') {
      showView('review');
      renderReview();
    } else if (hash === '#/dashboard') {
      showView('dashboard');
    } else {
      showView('focus');
      renderFocus();
    }
  }

  function showView(name) {
    for (const v of ['connect', 'home', 'command', 'ask', 'board', 'focus', 'dashboard', 'insights', 'graph', 'note', 'now', 'review']) {
      $(`#view-${v}`).classList.toggle('hidden', v !== name);
    }
    document.querySelectorAll('.nav-tab').forEach((t) =>
      t.classList.toggle('active', t.dataset.view === name));
    if (name === 'graph' && state.graph) requestAnimationFrame(() => resizeGraph());
    if (name !== 'note') stopReadAloud();
    if (name !== 'command') Command.stop();
    updateTimerUI();
  }

  // ── File tree ────────────────────────────────────────────────────────
  function renderTreeView() {
    const container = $('#file-tree');
    container.innerHTML = '';
    renderTree(state.engine.tree(), container);
    if (state.currentPath) highlightTreeSelection(state.currentPath);
  }

  function renderTree(nodes, container, depth = 0) {
    for (const node of nodes) {
      if (node.type === 'dir') {
        const dir = document.createElement('div');
        dir.className = 'tree-dir' + (depth === 0 ? ' open' : '');
        const row = document.createElement('div');
        row.className = 'tree-row';
        row.innerHTML = `<span class="tree-chevron">▶</span><span class="tree-icon">🗂</span><span class="tree-label"></span>`;
        row.querySelector('.tree-label').textContent = node.name;
        row.addEventListener('click', () => dir.classList.toggle('open'));
        const children = document.createElement('div');
        children.className = 'tree-children';
        renderTree(node.children, children, depth + 1);
        dir.append(row, children);
        container.appendChild(dir);
      } else {
        const row = document.createElement('div');
        row.className = 'tree-row tree-file';
        row.dataset.path = node.path;
        row.innerHTML = `<span class="tree-icon">📄</span><span class="tree-label"></span>`;
        row.querySelector('.tree-label').textContent = node.name.replace(/\.md$/i, '');
        row.addEventListener('click', () => openNote(node.path));
        container.appendChild(row);
      }
    }
  }

  function highlightTreeSelection(path) {
    document.querySelectorAll('.tree-file.active').forEach((el) => el.classList.remove('active'));
    const el = document.querySelector(`.tree-file[data-path="${CSS.escape(path)}"]`);
    if (el) {
      el.classList.add('active');
      let p = el.parentElement;
      while (p && p.id !== 'file-tree') {
        if (p.classList.contains('tree-dir')) p.classList.add('open');
        p = p.parentElement;
      }
    }
  }

  // ── Dashboard ────────────────────────────────────────────────────────
  function renderDashboard() {
    const data = state.engine.topics();
    $('#dash-stats').innerHTML =
      `<b>${data.noteCount.toLocaleString()}</b> notes · <b>${data.linkCount.toLocaleString()}</b> connections · vault “${escapeHtml(data.vault)}”`;
    const grid = $('#topic-grid');
    grid.innerHTML = '';
    for (const topic of data.topics) {
      const card = document.createElement('div');
      card.className = 'topic-card';
      const tagsHtml = topic.tags.map((t) => `<span class="tag-chip">#${escapeHtml(t.tag)}</span>`).join('');
      card.innerHTML = `
        <div class="topic-card-head">
          <h3>${escapeHtml(topic.name)}</h3>
          <span class="topic-count">${topic.count} notes</span>
        </div>
        ${tagsHtml ? `<div class="topic-tags">${tagsHtml}</div>` : ''}
        ${topic.mostLinked ? `
          <div class="topic-section-label">Hub note</div>
          <a class="topic-note-link" data-path="${escapeAttr(topic.mostLinked.path)}">
            ${escapeHtml(topic.mostLinked.name)}<span class="hub-badge">★ ${topic.mostLinked.links} links</span>
          </a>` : ''}
        <div class="topic-section-label">Recently edited</div>
        ${topic.recent.map((n) => `
          <a class="topic-note-link" data-path="${escapeAttr(n.path)}" title="${escapeAttr(n.name)}">${escapeHtml(n.name)}</a>`).join('')}
      `;
      card.querySelectorAll('.topic-note-link').forEach((a) =>
        a.addEventListener('click', () => openNote(a.dataset.path)));
      grid.appendChild(card);
    }
  }

  // ── Insights / task intelligence ─────────────────────────────────────
  function renderInsights() {
    if (!state.engine) return;
    const ins = state.engine.insights();
    $('#insights-summary').textContent = ins.summary;

    $('#stat-row').innerHTML = `
      <div class="stat-card"><div class="stat-num">${ins.openCount.toLocaleString()}</div><div class="stat-label">Open tasks</div></div>
      <div class="stat-card ${ins.overdueCount ? 'stat-warn' : ''}"><div class="stat-num">${ins.overdueCount}</div><div class="stat-label">Overdue</div></div>
      <div class="stat-card">
        <div class="stat-num">${ins.donePct}%</div><div class="stat-label">Completed</div>
        <div class="stat-bar"><div class="stat-bar-fill" style="width:${ins.donePct}%"></div></div>
      </div>
      <div class="stat-card"><div class="stat-num">${ins.active7.toLocaleString()}</div><div class="stat-label">Notes active (7d)</div></div>
      <div class="stat-card"><div class="stat-num">${ins.orphans.toLocaleString()}</div><div class="stat-label">Unlinked notes</div></div>
      <div class="stat-card"><div class="stat-num">${(state.engine.totalWords() / 1000).toFixed(0)}k</div><div class="stat-label">Words (~${Math.round(state.engine.totalWords() / 80000)} books)</div></div>
    `;
    renderDoctor();

    // top priorities (recompute with archive toggle)
    const tasks = state.engine.tasks({ includeArchive: state.includeArchive })
      .filter((t) => !t.done)
      .sort((a, b) => b.score - a.score || b.mtime - a.mtime)
      .slice(0, 18);
    const list = $('#priority-list');
    list.innerHTML = tasks.length ? '' : '<div class="empty-msg">No open tasks found 🎉</div>';
    for (const t of tasks) list.appendChild(buildTaskRow(t));

    const maxBar = ins.folderBars[0]?.n || 1;
    $('#folder-bars').innerHTML = ins.folderBars.map((b) => `
      <div class="folder-bar-row">
        <span class="folder-bar-label" title="${escapeAttr(b.folder)}">${escapeHtml(b.folder)}</span>
        <div class="folder-bar"><div class="folder-bar-fill" style="width:${Math.round((b.n / maxBar) * 100)}%"></div></div>
        <span class="folder-bar-n">${b.n}</span>
        <span class="folder-bar-pct" title="${b.done} done of ${b.done + b.n}">${b.pct}% done</span>
      </div>`).join('') || '<div class="empty-msg">No open tasks</div>';

    const recent = $('#recent-notes');
    recent.innerHTML = '';
    for (const n of ins.recent) {
      const a = document.createElement('a');
      a.className = 'topic-note-link';
      a.textContent = n.name;
      a.title = `${n.folder} · ${new Date(n.mtime).toLocaleString()}`;
      a.addEventListener('click', () => openNote(n.path));
      recent.appendChild(a);
    }
  }

  function renderDoctor() {
    const d = state.engine.doctor();
    const el = $('#vault-doctor');
    const row = (icon, label, count, detailHtml) => `
      <div class="doctor-row">
        <div class="doctor-head"><span>${icon}</span><span>${label}</span>
          <span class="doctor-count ${count ? 'bad' : 'ok'}">${count}</span></div>
        ${count && detailHtml ? `<div class="doctor-detail">${detailHtml}</div>` : ''}
      </div>`;
    const brokenDetail = d.brokenNotes.map((b) =>
      `<a data-path="${escapeAttr(b.path)}">${escapeHtml(b.name)}</a> → ${b.samples.map(escapeHtml).join(', ')}`).join('<br>');
    const stubDetail = d.stubs.map((s) => `<a data-path="${escapeAttr(s.path)}">${escapeHtml(s.name)}</a>`).join(', ');
    const dupDetail = d.dups.map((x) => `${escapeHtml(x.name)} (×${x.n})`).join(', ');
    el.innerHTML =
      row('🔗', 'Broken wikilinks', d.brokenTotal, brokenDetail) +
      row('📄', 'Empty stubs', d.stubCount, stubDetail) +
      row('🏷', 'Untagged notes', d.untagged, '') +
      row('👯', 'Duplicate titles', d.dupTotal, dupDetail);
    el.querySelectorAll('a[data-path]').forEach((a) =>
      a.addEventListener('click', () => openNote(a.dataset.path)));
  }

  function buildTaskRow(t, { maxBadges = 99 } = {}) {
    const row = document.createElement('div');
    row.className = 'task-row';
    row.innerHTML = `
      <input type="checkbox" class="task-check" title="Mark done (writes to the note)" />
      <div class="task-body">
        <div class="task-text">${escapeHtml(t.text)}</div>
        <div class="task-meta">
          <a class="task-note" data-path="${escapeAttr(t.path)}">${escapeHtml(t.note)}</a>
          ${t.reasons.slice(0, maxBadges).map((r) => `<span class="task-badge ${badgeClass(r)}">${escapeHtml(r)}</span>`).join('')}
        </div>
      </div>
      <button class="task-focus-btn" title="Focus on this - Now Mode">🎯</button>
      <span class="task-score" title="Priority score">${t.score}</span>
    `;
    row.querySelector('.task-note').addEventListener('click', () => openNote(t.path));
    row.querySelector('.task-check').addEventListener('change', (e) => toggleTask(t, e.target, row));
    row.querySelector('.task-focus-btn').addEventListener('click', () => enterNow(t));
    return row;
  }

  function badgeClass(reason) {
    if (reason.startsWith('Overdue') || reason === 'Due today') return 'badge-red';
    if (reason.startsWith('Due')) return 'badge-amber';
    if (reason.includes('priority')) return 'badge-purple';
    return 'badge-dim';
  }

  async function toggleTask(task, checkbox, row) {
    checkbox.disabled = true;
    const newContent = state.engine.toggleTask(task.path, task.line);
    if (newContent === null) {
      checkbox.checked = false;
      checkbox.disabled = false;
      toast('Task line changed on disk - rescan and retry', 'err');
      return;
    }
    try {
      await state.source.write(task.path, newContent);
      state.engine.updateFile(task.path, newContent);
      state.graphDirty = true;
      row.classList.add('task-done');
      confettiBurst(18);
      recordWin();
      toast(`Done ✓ - “${task.text.slice(0, 50)}”`);
      setTimeout(() => { renderInsights(); renderFocus(); }, 700);
    } catch (err) {
      checkbox.checked = false;
      checkbox.disabled = false;
      toast(`Could not update task: ${err.message}`, 'err');
    }
  }

  // ── Focus view ───────────────────────────────────────────────────────
  function renderFocus() {
    if (!state.engine) return;
    const f = state.engine.focus();
    const hour = new Date().getHours();
    $('#focus-greeting').textContent =
      hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    $('#focus-date').textContent = new Date().toLocaleDateString(undefined,
      { weekday: 'long', month: 'long', day: 'numeric' }) + ` · vault “${state.engine.vault}”`;
    $('#focus-suggestion').textContent = f.suggestion;

    // top priorities (the todo list stays first-class)
    const tasks = state.engine.tasks()
      .filter((t) => !t.done)
      .sort((a, b) => b.score - a.score || b.mtime - a.mtime)
      .slice(0, 8);
    const list = $('#focus-task-list');
    list.innerHTML = tasks.length ? '' : '<div class="empty-msg">No open tasks 🎉</div>';
    for (const t of tasks) list.appendChild(buildTaskRow(t, { maxBadges: 2 }));

    // quick wins: small low-friction tasks for momentum
    const qw = $('#focus-quickwins');
    const wins = state.engine.quickWins(6);
    qw.innerHTML = wins.length ? '' : '<div class="empty-msg">No bite-sized tasks right now</div>';
    for (const t of wins) {
      const row = document.createElement('div');
      row.className = 'qw-row';
      row.innerHTML = `
        <input type="checkbox" class="task-check" title="Mark done" />
        <span class="qw-text" title="${escapeAttr(t.text)} - ${escapeAttr(t.note)}">${escapeHtml(t.text)}</span>
        <button class="qw-go">Go →</button>`;
      row.querySelector('.task-check').addEventListener('change', (e) => toggleTask(t, e.target, row));
      row.querySelector('.qw-go').addEventListener('click', () => enterNow(t));
      qw.appendChild(row);
    }

    // momentum: where editing energy went this week
    const momentum = $('#focus-momentum');
    momentum.innerHTML = f.momentum.length ? '' : '<div class="empty-msg">No notes edited in the last 7 days</div>';
    for (const m of f.momentum) {
      const row = document.createElement('div');
      row.className = 'momentum-row';
      row.innerHTML = `
        <div class="momentum-head">
          <span class="momentum-folder">${escapeHtml(m.folder)}</span>
          <span class="momentum-count">${m.count} note${m.count > 1 ? 's' : ''} this week</span>
        </div>
        <div class="momentum-notes">
          ${m.notes.map((n) => `<span class="note-pill" data-path="${escapeAttr(n.path)}" title="${escapeAttr(n.name)}">${escapeHtml(n.name)}</span>`).join('')}
        </div>`;
      row.querySelectorAll('.note-pill').forEach((p) =>
        p.addEventListener('click', () => openNote(p.dataset.path)));
      momentum.appendChild(row);
    }

    // emerging themes: tags trending in the last 14 days
    const themes = $('#focus-themes');
    themes.innerHTML = f.themes.length ? '' : '<div class="empty-msg">No tagged notes edited recently</div>';
    for (const t of f.themes) {
      const chip = document.createElement('span');
      chip.className = 'theme-chip';
      chip.innerHTML = `#${escapeHtml(t.tag)} <span class="chip-n">×${t.recent}</span>${t.rising ? '<span class="chip-rising">▲ rising</span>' : ''}`;
      chip.title = `${t.recent} recent of ${t.total} total - click to search`;
      chip.addEventListener('click', () => {
        const input = $('#search-input');
        input.value = t.tag;
        input.focus();
        input.dispatchEvent(new Event('input'));
      });
      themes.appendChild(chip);
    }

    // needs attention: stale hubs, inbox buildup, overdue
    const att = $('#focus-attention');
    att.innerHTML = '';
    if (f.overdue > 0) {
      att.insertAdjacentHTML('beforeend', `
        <div class="attention-row"><span class="attention-icon">⏰</span>
          <span class="attention-link" data-view="insights">${f.overdue} overdue task${f.overdue > 1 ? 's' : ''}</span>
          <span class="attention-meta">see Insights</span></div>`);
    }
    if (f.inboxCount > 0) {
      att.insertAdjacentHTML('beforeend', `
        <div class="attention-row"><span class="attention-icon">📥</span>
          <span class="attention-link">${f.inboxCount} notes sitting in the inbox</span>
          <span class="attention-meta">file or archive them</span></div>`);
    }
    for (const h of f.staleHubs) {
      att.insertAdjacentHTML('beforeend', `
        <div class="attention-row"><span class="attention-icon">🕸</span>
          <span class="attention-link" data-path="${escapeAttr(h.path)}">${escapeHtml(h.name)}</span>
          <span class="attention-meta">${h.links} links · quiet ${h.days}d</span></div>`);
    }
    if (!att.children.length) att.innerHTML = '<div class="empty-msg">Nothing needs attention 🎉</div>';
    att.querySelectorAll('.attention-link[data-path]').forEach((a) =>
      a.addEventListener('click', () => openNote(a.dataset.path)));
    att.querySelectorAll('.attention-link[data-view]').forEach((a) =>
      a.addEventListener('click', () => navigate('#/insights')));

    renderHeatmap();
    renderNudges(f);
    renderPinned();
    renderOnThisDay();
  }

  // ── Board (kanban by status) ─────────────────────────────────────────
  let boardDragPath = null;

  function renderBoard() {
    if (!state.engine) return;
    const scope = $('#board-scope').value;
    const tsel = $('#board-target');
    tsel.classList.toggle('hidden', scope === 'status');
    if (scope === 'type') {
      tsel.innerHTML = state.engine.notesByType().types.map((t) =>
        `<option value="${escapeAttr(t.type)}">${escapeHtml(t.type)} (${t.count})</option>`).join('');
    } else if (scope === 'folder') {
      tsel.innerHTML = state.engine.folders().map((f) => `<option value="${escapeAttr(f)}">${escapeHtml(f)}</option>`).join('');
    }
    const target = tsel.value;
    const group = $('#board-group').value;
    const data = state.engine.boardData({ scope, target, group });
    $('#board-sub').textContent = `${data.withStatus.toLocaleString()} notes with a status · ${data.columns.length} columns`;
    const cont = $('#board-columns');
    cont.innerHTML = '';
    if (!data.columns.length) {
      cont.innerHTML = '<div class="empty-msg">No notes match. Add <code>status: in-progress</code> (etc.) to frontmatter, or pick another scope.</div>';
      return;
    }
    for (const col of data.columns) {
      const colEl = document.createElement('div');
      colEl.className = 'board-col';
      colEl.dataset.status = col.status;
      colEl.innerHTML = `<div class="board-col-head"><span>${escapeHtml(col.status)}</span><span class="col-n">${col.notes.length}</span></div><div class="board-col-body"></div>`;
      const body = colEl.querySelector('.board-col-body');
      for (const n of col.notes) {
        const card = document.createElement('div');
        card.className = 'board-card';
        card.draggable = true;
        card.dataset.path = n.path;
        card.innerHTML = `<div class="bc-name">${escapeHtml(n.name)}</div><div class="bc-meta">${n.type ? `<span class="bc-type">${escapeHtml(n.type)}</span>` : ''}<span>${escapeHtml(n.folder)}</span></div>`;
        card.addEventListener('click', () => openNote(n.path));
        card.addEventListener('dragstart', (e) => { boardDragPath = n.path; card.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
        card.addEventListener('dragend', () => card.classList.remove('dragging'));
        body.appendChild(card);
      }
      // columns with a canonical write value accept drops (not "(no status)" / "Other")
      if (col.writeValue) {
        colEl.addEventListener('dragover', (e) => { e.preventDefault(); colEl.classList.add('drop-target'); });
        colEl.addEventListener('dragleave', () => colEl.classList.remove('drop-target'));
        colEl.addEventListener('drop', (e) => { e.preventDefault(); colEl.classList.remove('drop-target'); moveCardTo(col.writeValue); });
      }
      cont.appendChild(colEl);
    }
  }

  async function moveCardTo(status) {
    if (!boardDragPath) return;
    const path = boardDragPath; boardDragPath = null;
    if (state.engine.statusOf(path) === status) return;
    const content = state.engine.withFrontmatter(path, 'status', status);
    if (!content) { toast('Could not update status', 'err'); return; }
    try {
      await state.source.write(path, content);
      state.engine.updateFile(path, content);
      state.graphDirty = true;
      toast(`“${state.engine.files.get(path).name}” → ${status} ✓`);
      renderBoard();
      renderHome();
    } catch (err) {
      toast(`Save failed: ${err.message}`, 'err');
    }
  }

  // ── Read aloud (TTS) ─────────────────────────────────────────────────
  function toggleReadAloud() {
    const synth = window.speechSynthesis;
    if (!synth) { toast('Text-to-speech not supported in this browser', 'err'); return; }
    const btn = $('#btn-read');
    if (synth.speaking) { synth.cancel(); btn.classList.remove('reading'); btn.textContent = '🔊 Read'; return; }
    const text = $('#note-content').textContent.trim();
    if (!text) return;
    const u = new SpeechSynthesisUtterance(text.slice(0, 32000));
    u.rate = 1.05;
    u.onend = () => { btn.classList.remove('reading'); btn.textContent = '🔊 Read'; };
    u.onerror = () => { btn.classList.remove('reading'); btn.textContent = '🔊 Read'; };
    synth.speak(u);
    btn.classList.add('reading'); btn.textContent = '⏹ Stop';
  }
  function stopReadAloud() {
    if (window.speechSynthesis && window.speechSynthesis.speaking) window.speechSynthesis.cancel();
    const btn = $('#btn-read'); if (btn) { btn.classList.remove('reading'); btn.textContent = '🔊 Read'; }
  }

  // ── Wikilink autocomplete in the editor ──────────────────────────────
  const wl = { open: false, active: 0, items: [], start: -1 };

  function caretCoords(ta, pos) {
    const mirror = document.createElement('div');
    const st = getComputedStyle(ta);
    ['boxSizing','width','paddingTop','paddingRight','paddingBottom','paddingLeft',
     'borderTopWidth','borderLeftWidth','fontFamily','fontSize','fontWeight','lineHeight','letterSpacing','textTransform'].forEach((p) => { mirror.style[p] = st[p]; });
    mirror.style.position = 'absolute'; mirror.style.visibility = 'hidden';
    mirror.style.whiteSpace = 'pre-wrap'; mirror.style.wordWrap = 'break-word';
    mirror.style.width = ta.clientWidth + 'px';
    mirror.textContent = ta.value.slice(0, pos);
    const marker = document.createElement('span');
    marker.textContent = ta.value.slice(pos) || '.';
    mirror.appendChild(marker);
    document.body.appendChild(mirror);
    const r = ta.getBoundingClientRect();
    const top = r.top + marker.offsetTop - ta.scrollTop;
    const left = r.left + marker.offsetLeft - ta.scrollLeft;
    const lh = parseFloat(st.lineHeight) || 18;
    document.body.removeChild(mirror);
    return { top, left, lh };
  }

  function updateWlAutocomplete() {
    const ta = $('#note-editor');
    const pos = ta.selectionStart;
    const before = ta.value.slice(0, pos);
    const open = before.lastIndexOf('[[');
    const close = before.lastIndexOf(']]');
    if (open === -1 || open < close) { hideWl(); return; }
    const query = before.slice(open + 2);
    if (/[\]\n]/.test(query)) { hideWl(); return; }
    const q = query.toLowerCase();
    const items = [...state.engine.files.values()]
      .filter((f) => f.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.length - b.name.length).slice(0, 8);
    if (!items.length) { hideWl(); return; }
    wl.open = true; wl.active = 0; wl.items = items; wl.start = open;
    const box = $('#wl-autocomplete');
    box.innerHTML = items.map((f, i) =>
      `<div class="wl-item ${i === 0 ? 'active' : ''}" data-i="${i}">${escapeHtml(f.name)}<span class="wl-folder">${escapeHtml(f.folder)}</span></div>`).join('');
    box.querySelectorAll('.wl-item').forEach((el) =>
      el.addEventListener('mousedown', (e) => { e.preventDefault(); insertWl(Number(el.dataset.i)); }));
    const c = caretCoords(ta, pos);
    box.style.position = 'fixed';
    box.style.top = `${Math.min(c.top + c.lh + 2, window.innerHeight - 250)}px`;
    box.style.left = `${Math.min(c.left, window.innerWidth - 350)}px`;
    box.classList.remove('hidden');
  }
  function hideWl() { wl.open = false; $('#wl-autocomplete').classList.add('hidden'); }
  function insertWl(i) {
    const ta = $('#note-editor');
    const f = wl.items[i]; if (!f) return;
    const pos = ta.selectionStart;
    const before = ta.value.slice(0, wl.start);
    const after = ta.value.slice(pos);
    const insert = `[[${f.name}]]`;
    ta.value = before + insert + after;
    const caret = before.length + insert.length;
    ta.setSelectionRange(caret, caret);
    ta.focus();
    hideWl();
    saveDraft();
  }
  function wlKeydown(e) {
    if (!wl.open) return false;
    const box = $('#wl-autocomplete');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      wl.active = e.key === 'ArrowDown' ? (wl.active + 1) % wl.items.length : (wl.active - 1 + wl.items.length) % wl.items.length;
      box.querySelectorAll('.wl-item').forEach((el, i) => el.classList.toggle('active', i === wl.active));
      return true;
    }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); insertWl(wl.active); return true; }
    if (e.key === 'Escape') { e.preventDefault(); hideWl(); return true; }
    return false;
  }

  // ── Workflow modes (round 9) ─────────────────────────────────────────
  const MODES = {
    all: { label: '🌐 All', sub: 'Everything in your vault', types: null },
    writer: { label: '✍️ Writer', sub: 'Drafts, outlines, references, publishing',
      types: ['draft','outline','article','article-capture','blog','essay','newsletter','content','social-post-capture','social-post-note','social-media-index','social-media-capture','youtube-video-transcript','youtube-video-note','youtube-transcript-guide','youtube-playlist-index','reddit-capture','x-post','presentation-outline'] },
    founder: { label: '🚀 Founder', sub: 'Ideas, products, experiments, pricing',
      types: ['idea','idea-bank','business-idea','business-idea-analysis','business-idea-social-post','business-opportunity-brief','business-operating-plan','business-plan','business-recommendation','product-research','product-description','project','experiment','proposal','demo-project-brief','demo-packet','demo-handoff','pricing'] },
    consultant: { label: '🤝 Consultant', sub: 'Clients, meetings, deliverables, decisions',
      types: ['person','people','client','contact','meeting','meeting-notes','deliverable','decision','proposal','agency-reference','ai-agency-reference','operating-policy','operations-log','review-note','update-summary','status'] },
    research: { label: '🔬 Research', sub: 'Sources, summaries, concepts, citations',
      types: ['paper','summary','source','notebooklm-source-pack','notebooklm-raw-url-list','notebooklm-source','concept','reference','research-summary','research-synthesis','topic-index','curriculum','learning-curriculum','certification-study-guide'] },
    personal: { label: '🌱 Personal', sub: 'Goals, habits, journal, health, finances',
      types: ['daily','journal','diary','goal','habit','health','finance','personal-finance-guide','personal-growth-outline','personal-growth-practice-plan','personal-operating-system','therapy-resource','therapy-note','therapy-practice-loop','couples-therapy-resource','household-workflow','work-log'] },
  };
  const currentMode = () => (MODES[localStorage.getItem('khub-mode')] ? localStorage.getItem('khub-mode') : 'all');

  function populateModeSelect() {
    const sel = $('#mode-select');
    sel.innerHTML = Object.entries(MODES).map(([k, m]) =>
      `<option value="${k}">${m.label}</option>`).join('');
    sel.value = currentMode();
  }
  function setMode(m) {
    localStorage.setItem('khub-mode', m);
    $('#mode-select').value = m;
    renderHome();
    if (location.hash !== '#/home') navigate('#/home');
  }

  // ── Publish / export (rounds: #4 core + #7) ──────────────────────────
  function downloadFile(name, content, mime) {
    const blob = new Blob([content], { type: mime || 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

  // render one note to bundle HTML, rewriting wikilinks to in-bundle anchors
  function bundleHtml(content, slugByPath) {
    const div = document.createElement('div');
    div.innerHTML = renderMarkdown(content);
    div.querySelectorAll('a.wikilink').forEach((a) => {
      const resolved = state.engine.resolve(a.dataset.target);
      const slug = resolved && slugByPath.get(resolved);
      if (slug) {
        const x = document.createElement('a');
        x.className = 'xref'; x.setAttribute('data-slug', slug);
        x.textContent = a.textContent.replace(/^📎\s*/, '');
        a.replaceWith(x);
      } else {
        const span = document.createElement('span');
        span.textContent = a.textContent.replace(/^📎\s*/, '');
        a.replaceWith(span);
      }
    });
    div.querySelectorAll('a:not(.xref)').forEach((a) => { a.target = '_blank'; a.rel = 'noopener'; });
    return div.innerHTML;
  }

  function publishPaths(scope, target) {
    const e = state.engine;
    if (scope === 'note') return state.currentPath ? [state.currentPath] : [];
    if (scope === 'type') return [...e.files.keys()].filter((p) => e.explicitType(p) === target);
    if (scope === 'folder') return [...e.files.keys()].filter((p) => p === target || p.startsWith(target + '/') || e.files.get(p).folder === target);
    return [];
  }

  function openPublishModal() {
    if (!state.engine) return;
    const scope = $('#publish-scope');
    scope.value = state.currentPath ? 'note' : 'type';
    $('#publish-title').value = state.currentPath ? state.engine.files.get(state.currentPath).name : state.engine.vault;
    $('#publish-password').value = '';
    syncPublishScope();
    $('#publish-modal').classList.remove('hidden');
  }
  const closePublishModal = () => $('#publish-modal').classList.add('hidden');

  function syncPublishScope() {
    const scope = $('#publish-scope').value;
    const wrap = $('#publish-target-wrap');
    const tsel = $('#publish-target');
    wrap.classList.toggle('hidden', scope === 'note');
    if (scope === 'type') {
      $('#publish-target-label').textContent = 'Type';
      const types = state.engine.notesByType().types;
      tsel.innerHTML = types.map((t) => `<option value="${escapeAttr(t.type)}">${escapeHtml(t.type)} (${t.count})</option>`).join('');
    } else if (scope === 'folder') {
      $('#publish-target-label').textContent = 'Folder';
      tsel.innerHTML = state.engine.folders().map((f) => `<option value="${escapeAttr(f)}">${escapeHtml(f)}</option>`).join('');
    }
    updatePublishCount();
  }
  function updatePublishCount() {
    const n = publishPaths($('#publish-scope').value, $('#publish-target').value).length;
    $('#publish-count').textContent = n ? `${n} note${n > 1 ? 's' : ''} will be included.` : 'Nothing matches - pick another scope.';
  }

  async function doPublish() {
    const scope = $('#publish-scope').value;
    const target = $('#publish-target').value;
    const title = $('#publish-title').value.trim() || 'Shared notes';
    const password = $('#publish-password').value;
    const paths = publishPaths(scope, target);
    if (!paths.length) { toast('Nothing to publish for that scope', 'err'); return; }
    if (paths.length > 400) { toast('That is a lot of notes - narrow the scope (max 400)', 'err'); return; }
    toast('Generating page…');
    const slugByPath = new Map();
    paths.forEach((p, i) => slugByPath.set(p, `${slugify(state.engine.files.get(p).name)}-${i}`));
    const notes = paths.map((p) => ({
      slug: slugByPath.get(p), name: state.engine.files.get(p).name,
      html: bundleHtml(state.engine.files.get(p).content, slugByPath),
    }));
    try {
      const html = await Publish.generate({ title, notes, password });
      downloadFile(`${slugify(title) || 'vault'}.html`, html, 'text/html');
      closePublishModal();
      toast(`Published ${notes.length} note${notes.length > 1 ? 's' : ''} → downloaded ${password ? '🔒 encrypted' : ''}`);
    } catch (err) {
      toast(`Publish failed: ${err.message}`, 'err');
    }
  }

  function downloadCurrentMarkdown() {
    if (!state.currentPath) { toast('Open a note first', 'err'); return; }
    downloadFile(state.currentPath.split('/').pop(), state.currentNote.content, 'text/markdown');
    toast('Downloaded .md (your originals never move - no lock-in)');
  }

  // ── Home view (vault overview) ───────────────────────────────────────
  function lastOpenedNote() {
    const o = opensData();
    const entries = Object.entries(o)
      .filter(([p]) => state.engine.files.has(p) && p !== state.currentPath)
      .sort((a, b) => b[1] - a[1]);
    return entries.length ? { path: entries[0][0], ts: entries[0][1] } : null;
  }

  const TYPE_ICON = { project: '🚀', person: '🧑', people: '🧑', meeting: '🤝', idea: '💡',
    decision: '🧩', resource: '📚', daily: '📅', note: '📄', area: '🗺', moc: '🧭', review: '📝' };
  const typeIcon = (t) => TYPE_ICON[t] || '🏷';

  function homeItem(name, path, metaHtml, typeLabel) {
    const el = document.createElement('div');
    el.className = 'home-item';
    el.innerHTML = `<span class="hi-name">${escapeHtml(name)}</span>` +
      (typeLabel ? `<span class="hi-type">${escapeHtml(typeLabel)}</span>` : '') +
      (metaHtml ? `<span class="hi-meta">${metaHtml}</span>` : '');
    el.addEventListener('click', () => openNote(path));
    return el;
  }

  const relTime = (ms) => {
    const s = (Date.now() - ms) / 1000;
    if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
    if (s < 86400) return `${Math.round(s / 3600)}h ago`;
    return `${Math.round(s / 86400)}d ago`;
  };

  function renderHome() {
    if (!state.engine) return;
    const e = state.engine;
    const hour = new Date().getHours();
    $('#home-greeting').textContent =
      (hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening');
    const mode = currentMode();
    const modeDef = MODES[mode];
    const modeTypes = modeDef.types ? new Set(modeDef.types) : null;
    const banner = $('#mode-banner');
    if (mode === 'all') banner.classList.add('hidden');
    else {
      banner.classList.remove('hidden');
      banner.innerHTML = `<span><b>${escapeHtml(modeDef.label)} mode</b> · <span class="mode-sub">${escapeHtml(modeDef.sub)}</span></span><span class="mode-clear">Show all →</span>`;
      banner.querySelector('.mode-clear').addEventListener('click', () => setMode('all'));
    }
    const ins = e.insights();
    $('#home-stats').innerHTML =
      `<b>${e.files.size.toLocaleString()}</b> notes · <b>${ins.openCount.toLocaleString()}</b> open tasks · ` +
      `<b>${ins.active7.toLocaleString()}</b> touched this week · vault “${escapeHtml(e.vault)}”`;

    const last = lastOpenedNote();
    const resume = $('#resume-card');
    if (last) {
      resume.classList.remove('hidden');
      $('#resume-title').textContent = e.files.get(last.path).name;
      $('#resume-meta').textContent = `${e.files.get(last.path).folder} · last opened ${relTime(last.ts)}`;
      resume.onclick = () => openNote(last.path);
    } else resume.classList.add('hidden');

    let byType = e.notesByType();
    let shownTypes = byType.types;
    if (modeTypes) shownTypes = byType.types.filter((t) => modeTypes.has(t.type));
    $('#types-counter').textContent = modeTypes
      ? `${shownTypes.length} ${modeDef.label.replace(/^\S+\s/, '')} type${shownTypes.length === 1 ? '' : 's'}`
      : `${byType.typedCount} tagged with type:`;
    const tg = $('#home-types');
    tg.innerHTML = '';
    $('#type-notes').innerHTML = '';
    if (!shownTypes.length && !modeTypes) {
      tg.innerHTML = '<div class="empty-msg">No typed notes yet - add <code>type: project</code> to frontmatter.</div>';
    }
    const CAP = 18;
    const addPill = (grp) => {
      const pill = document.createElement('div');
      pill.className = 'type-pill';
      pill.innerHTML = `<span class="type-icon">${typeIcon(grp.type)}</span>${escapeHtml(grp.type)} <span class="type-n">${grp.count}</span>`;
      pill.addEventListener('click', () => {
        document.querySelectorAll('#home-types .type-pill').forEach((x) => x.classList.toggle('active', x === pill));
        const box = $('#type-notes');
        box.innerHTML = '';
        for (const n of grp.recent) box.appendChild(homeItem(n.name, n.path, relTime(n.mtime)));
      });
      tg.appendChild(pill);
    };
    shownTypes.slice(0, CAP).forEach(addPill);
    if (shownTypes.length > CAP) {
      const more = document.createElement('div');
      more.className = 'type-pill type-more';
      const hidden = shownTypes.length - CAP;
      more.innerHTML = `+${hidden} more`;
      more.addEventListener('click', () => { more.remove(); shownTypes.slice(CAP).forEach(addPill); });
      tg.appendChild(more);
    }
    if (modeTypes && !shownTypes.length) tg.innerHTML = '<div class="empty-msg">No notes of these types yet. Add e.g. <code>type: ' + (modeDef.types[0]) + '</code> to frontmatter.</div>';

    const recent = $('#home-recent');
    recent.innerHTML = '';
    let recents = e.recentNotes(40);
    if (modeTypes) {
      const filtered = recents.filter((n) => n.type && modeTypes.has(n.type));
      if (filtered.length >= 3) recents = filtered;
    }
    for (const n of recents.slice(0, 8))
      recent.appendChild(homeItem(n.name, n.path, relTime(n.mtime), n.type || ''));

    const tasks = e.tasks().filter((t) => !t.done)
      .sort((a, b) => b.score - a.score || b.mtime - a.mtime).slice(0, 6);
    const ht = $('#home-tasks');
    ht.innerHTML = tasks.length ? '' : '<div class="empty-msg">No open tasks 🎉</div>';
    for (const t of tasks) {
      const el = document.createElement('div');
      el.className = 'home-item';
      el.innerHTML = `<span class="hi-name">${escapeHtml(t.text)}</span><span class="hi-meta">${escapeHtml(t.note)}</span>`;
      el.addEventListener('click', () => openNote(t.path));
      ht.appendChild(el);
    }

    const hp = $('#home-pinned');
    const pins = pinsData().filter((p) => e.files.has(p));
    hp.innerHTML = pins.length ? '' : '<div class="empty-msg">Nothing pinned. Open a note and hit 📌 Pin.</div>';
    for (const p of pins) hp.appendChild(homeItem(e.files.get(p).name, p, ''));

    const dec = $('#home-decisions');
    const decisions = e.decisions(8);
    dec.innerHTML = decisions.length ? '' : '<div class="empty-msg">No decisions detected. Write “Decision: …” or set <code>type: decision</code>.</div>';
    for (const d of decisions) {
      const el = document.createElement('div');
      el.className = 'signal-line';
      el.innerHTML = `<span class="signal-text">${escapeHtml(d.text)}</span><span class="signal-note" data-path="${escapeAttr(d.path)}">${escapeHtml(d.note)} · ${relTime(d.mtime)}</span>`;
      el.querySelector('.signal-note').addEventListener('click', () => openNote(d.path));
      dec.appendChild(el);
    }

    const sig = $('#home-signals');
    sig.innerHTML = '';
    const blockers = e.blockers(5), follows = e.followups(5);
    for (const b of blockers) {
      const el = document.createElement('div');
      el.className = 'signal-line';
      el.innerHTML = `<span class="signal-tag block">blocked</span><span class="signal-text">${escapeHtml(b.text)}</span><span class="signal-note" data-path="${escapeAttr(b.path)}">${escapeHtml(b.note)}</span>`;
      el.querySelector('.signal-note').addEventListener('click', () => openNote(b.path));
      sig.appendChild(el);
    }
    for (const fu of follows) {
      const el = document.createElement('div');
      el.className = 'signal-line';
      el.innerHTML = `<span class="signal-tag follow">follow-up</span><span class="signal-text">${escapeHtml(fu.text)}</span><span class="signal-note" data-path="${escapeAttr(fu.path)}">${escapeHtml(fu.note)}</span>`;
      el.querySelector('.signal-note').addEventListener('click', () => openNote(fu.path));
      sig.appendChild(el);
    }
    if (!sig.children.length) sig.innerHTML = '<div class="empty-msg">No blockers or follow-ups detected 🎉</div>';

    const f = e.focus();
    let weekWins = 0;
    for (let i = 0; i < 7; i++) weekWins += (winsData()[new Date(Date.now() - i * 86400000).toISOString().slice(0, 10)] || 0);
    const rising = f.themes.find((t) => t.rising);
    $('#home-week').innerHTML =
      `<div class="week-stat"><span>Notes touched</span><b>${ins.active7}</b></div>` +
      `<div class="week-stat"><span>Tasks completed (local)</span><b>${weekWins}</b></div>` +
      `<div class="week-stat"><span>Top folder</span><b>${f.momentum[0] ? escapeHtml(f.momentum[0].folder) : '-'}</b></div>` +
      `<div class="week-stat"><span>Rising theme</span><b>${rising ? '#' + escapeHtml(rising.tag) : '-'}</b></div>`;
  }

  // ── Ask (AI search with citations) ───────────────────────────────────
  let askInited = false;

  function renderAsk() {
    if (!state.engine) return;
    $('#ask-backend-label').textContent = AI.backendLabel();
    if (askInited) return;
    askInited = true;
    const f = state.engine.focus();
    const theme = f.themes[0] ? `#${f.themes[0].tag}` : 'my projects';
    const suggestions = [
      'What are my open tasks across all projects?',
      "Summarize what I've been working on this week",
      `What have I written about ${theme}?`,
      'What decisions have I made recently?',
    ];
    const box = $('#ask-suggestions');
    box.innerHTML = '';
    for (const s of suggestions) {
      const chip = document.createElement('span');
      chip.className = 'ask-chip';
      chip.textContent = s;
      chip.addEventListener('click', () => { $('#ask-input').value = s; runAsk(s); });
      box.appendChild(chip);
    }
  }

  function citeHtml(html) {
    // turn [Note Title] into a clickable citation if it resolves to a note
    return html.replace(/\[([^\[\]]{2,80})\]/g, (m, name) => {
      const resolved = state.engine.resolve(name);
      if (!resolved) return m;
      return `<span class="cite" data-path="${escapeAttr(resolved)}">${escapeHtml(name)}</span>`;
    });
  }

  function renderAnswerBody(el, text) {
    marked.setOptions({ gfm: true, breaks: true });
    const html = DOMPurify.sanitize(marked.parse(text), { ADD_ATTR: ['data-path'] });
    el.innerHTML = citeHtml(html);
    el.querySelectorAll('.cite').forEach((c) =>
      c.addEventListener('click', () => openNote(c.dataset.path)));
  }

  async function runAsk(question) {
    question = (question || $('#ask-input').value).trim();
    if (!question) return;
    $('#ask-input').value = '';
    const thread = $('#ask-thread');
    const turn = document.createElement('div');
    turn.className = 'ask-turn';
    turn.innerHTML = `<div class="ask-q"></div><div class="ask-a"><div class="ask-thinking">Searching your notes…</div></div>`;
    turn.querySelector('.ask-q').textContent = question;
    thread.prepend(turn);
    const aBox = turn.querySelector('.ask-a');

    // retrieval is always local
    let hits;
    try { hits = state.engine.retrieve(question, 6); }
    catch (err) { aBox.innerHTML = `<div class="empty-msg">Search failed: ${escapeHtml(err.message)}</div>`; return; }

    if (!hits.length) {
      aBox.innerHTML = '<div class="empty-msg">No notes matched. Try different words.</div>';
      return;
    }

    const cfg = AI.getConfig();
    if (cfg.backend !== 'local') aBox.querySelector('.ask-thinking').textContent = `Asking ${AI.backendLabel()}…`;

    let result;
    try {
      result = await AI.answer(question, hits);
    } catch (err) {
      // fall back to local digest so the user still gets value
      const local = await AI.answer(question, hits).catch(() => null);
      result = { text: `⚠️ ${err.message}\n\nFalling back to a local digest:\n\n` +
        hits.map((h) => `**[${h.name}]** - ${h.passage}`).join('\n\n'), backend: 'local (fallback)' };
    }

    aBox.innerHTML = '<div class="ask-a-body"></div>';
    renderAnswerBody(aBox.querySelector('.ask-a-body'), result.text);

    // sources panel
    const src = document.createElement('div');
    src.className = 'ask-sources';
    src.innerHTML = '<div class="ask-sources-label">Sources</div>' +
      hits.map((h) => `<div class="ask-source" data-path="${escapeAttr(h.path)}">
        <div class="ask-source-name">${escapeHtml(h.name)}</div>
        <div class="ask-source-snip">${escapeHtml(h.passage.slice(0, 180))}…</div></div>`).join('');
    src.querySelectorAll('.ask-source').forEach((s) =>
      s.addEventListener('click', () => openNote(s.dataset.path)));
    aBox.appendChild(src);
    const tag = document.createElement('div');
    tag.className = 'ask-backend-tag';
    tag.textContent = `Answered by: ${result.backend} · retrieval: local BM25`;
    aBox.appendChild(tag);
  }

  // ── AI settings modal ────────────────────────────────────────────────
  function openAiModal() {
    const c = AI.getConfig();
    document.querySelector(`input[name="ai-backend"][value="${c.backend}"]`).checked = true;
    $('#ai-ollama-url').value = c.ollamaUrl;
    $('#ai-ollama-model').value = c.ollamaModel;
    $('#ai-provider').value = c.provider;
    $('#ai-api-key').value = c.apiKey;
    $('#ai-api-model').value = c.apiModel;
    $('#ai-base-url').value = c.apiBaseUrl;
    syncAiFields();
    $('#ai-modal').classList.remove('hidden');
  }
  const closeAiModal = () => $('#ai-modal').classList.add('hidden');
  function syncAiFields() {
    const v = document.querySelector('input[name="ai-backend"]:checked')?.value || 'local';
    $('#ai-fields-ollama').classList.toggle('hidden', v !== 'ollama');
    $('#ai-fields-api').classList.toggle('hidden', v !== 'api');
  }
  function saveAiModal() {
    AI.setConfig({
      backend: document.querySelector('input[name="ai-backend"]:checked')?.value || 'local',
      ollamaUrl: $('#ai-ollama-url').value.trim() || AI.DEFAULTS.ollamaUrl,
      ollamaModel: $('#ai-ollama-model').value.trim() || AI.DEFAULTS.ollamaModel,
      provider: $('#ai-provider').value,
      apiKey: $('#ai-api-key').value.trim(),
      apiModel: $('#ai-api-model').value.trim() || AI.DEFAULTS.apiModel,
      apiBaseUrl: $('#ai-base-url').value.trim(),
    });
    closeAiModal();
    $('#ask-backend-label').textContent = AI.backendLabel();
    toast(`AI answer engine: ${AI.backendLabel()}`);
  }

  // ── Streak-aware nudges ──────────────────────────────────────────────
  function renderNudges(f) {
    const el = $('#focus-nudges');
    el.innerHTML = '';
    const add = (cls, text, onClick) => {
      const n = document.createElement('span');
      n.className = `nudge ${cls}${onClick ? ' clickable' : ''}`;
      n.textContent = text;
      if (onClick) n.addEventListener('click', onClick);
      el.appendChild(n);
    };
    const streak = winStreak();
    const todayWins = winsData()[isoToday()] || 0;
    if (streak >= 2) add('good', `🔥 ${streak}-day streak - ${todayWins ? "kept alive today" : "finish one task to keep it"}`);
    else if (todayWins > 0) add('good', `✅ ${todayWins} done today - nice start`);
    // streak at risk: had a streak through yesterday, nothing done today yet
    const y = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    if (streak === 0 && (winsData()[y] || 0) > 0 && todayWins === 0)
      add('warn', '⚠️ Streak at risk - one task today keeps it going');
    // triage pace
    const stale = state.engine.staleTasks(45).length;
    if (stale > 0) add('info', `🧹 ${stale} stale tasks to triage`, () => navigate('#/review'));
    const learn = state.engine.learningQueue(99).length;
    if (learn > 0) add('info', `📚 ${learn} notes waiting in your learning queue`, () => navigate('#/review'));
  }

  // ── Pinned notes (working memory) ────────────────────────────────────
  const pinsData = () => JSON.parse(localStorage.getItem('khub-pins') || '[]');
  const isPinned = (p) => pinsData().includes(p);
  function togglePin(path) {
    let pins = pinsData();
    pins = pins.includes(path) ? pins.filter((x) => x !== path) : [...pins, path];
    localStorage.setItem('khub-pins', JSON.stringify(pins.slice(-12)));
    updatePinButton();
    renderPinned();
  }
  function updatePinButton() {
    const btn = $('#btn-pin');
    if (!btn || !state.currentPath) return;
    const on = isPinned(state.currentPath);
    btn.classList.toggle('pinned', on);
    btn.textContent = on ? '📌 Pinned' : '📌 Pin';
  }
  function renderPinned() {
    const strip = $('#pinned-strip');
    const items = $('#pinned-items');
    const pins = pinsData().filter((p) => state.engine.files.has(p));
    if (!pins.length) { strip.classList.add('hidden'); return; }
    strip.classList.remove('hidden');
    items.innerHTML = '';
    for (const p of pins) {
      const el = document.createElement('span');
      el.className = 'pinned-item';
      el.innerHTML = `<span class="pin-name">${escapeHtml(state.engine.files.get(p).name)}</span><span class="pin-x" title="Unpin">✕</span>`;
      el.querySelector('.pin-name').addEventListener('click', () => openNote(p));
      el.querySelector('.pin-x').addEventListener('click', (e) => { e.stopPropagation(); togglePin(p); });
      items.appendChild(el);
    }
  }

  // ── On this day ──────────────────────────────────────────────────────
  function renderOnThisDay() {
    const el = $('#focus-onthisday');
    const items = state.engine.onThisDay();
    if (!items.length) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    el.innerHTML = '<div class="onthisday-label">📅 On this day</div>' +
      items.map((i) => `<a data-path="${escapeAttr(i.path)}">${escapeHtml(i.name)} <span class="years">· ${i.years}y ago</span></a>`).join('');
    el.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => openNote(a.dataset.path)));
  }

  // ── Copy vault brief (for pasting into an AI assistant) ──────────────
  async function copyBrief() {
    const e = state.engine;
    const ins = e.insights();
    const f = e.focus();
    const top = e.tasks().filter((t) => !t.done)
      .sort((a, b) => b.score - a.score || b.mtime - a.mtime).slice(0, 8);
    const brief = `# Vault brief - ${e.vault} (${new Date().toLocaleDateString()})

Notes: ${e.files.size.toLocaleString()} · Words: ${e.totalWords().toLocaleString()} · Open tasks: ${ins.openCount} (${ins.overdueCount} overdue) · Completion: ${ins.donePct}%

## Top priorities right now
${top.map((t, i) => `${i + 1}. ${t.text} - from "${t.note}"`).join('\n')}

## What I've been working on this week
${f.momentum.map((m) => `- ${m.folder}: ${m.count} notes`).join('\n') || '- (quiet week)'}

## Emerging themes
${f.themes.slice(0, 6).map((t) => `- #${t.tag}${t.rising ? ' (rising)' : ''}`).join('\n') || '- (none)'}

Help me decide what to focus on and what to let go.`;
    try {
      await navigator.clipboard.writeText(brief);
      toast('Vault brief copied to clipboard ✓');
    } catch {
      // clipboard unavailable (e.g. sandboxed/non-secure context) - persist it instead
      const path = 'Reviews/Vault Brief.md';
      try {
        await state.source.write(path, `---\ntitle: Vault Brief\ntags: [brief]\n---\n\n${brief}\n`);
        state.engine.updateFile(path, brief);
        renderTreeView();
        openNote(path);
        toast('Clipboard blocked - saved brief to Reviews/ instead', 'err');
      } catch (err) {
        toast(`Could not produce brief: ${err.message}`, 'err');
      }
    }
  }

  // ── New note ─────────────────────────────────────────────────────────
  function fillFolderList() {
    $('#folder-list').innerHTML = state.engine.folders()
      .map((f) => `<option value="${escapeAttr(f)}"></option>`).join('');
    const tsel = $('#new-note-template');
    if (tsel) {
      const tpls = state.engine.templates();
      tsel.innerHTML = '<option value="">Blank note</option>' +
        tpls.map((t) => `<option value="${escapeAttr(t.path)}">${escapeHtml(t.name)}</option>`).join('');
    }
  }

  function openNewNoteModal() {
    if (!state.engine) return;
    $('#new-note-title').value = '';
    $('#new-note-folder').value = '00 Inbox';
    $('#new-note-modal').classList.remove('hidden');
    $('#new-note-title').focus();
  }

  const closeNewNoteModal = () => $('#new-note-modal').classList.add('hidden');

  async function createNote() {
    const title = $('#new-note-title').value.trim().replace(/[\\/:|#^[\]]/g, '-');
    let folder = $('#new-note-folder').value.trim().replace(/^\/+|\/+$/g, '');
    if (!title) { toast('Give the note a title', 'err'); return; }
    const path = folder ? `${folder}/${title}.md` : `${title}.md`;
    if (state.engine.files.has(path)) {
      closeNewNoteModal();
      toast('Note already exists - opening it');
      openNote(path);
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    const tplPath = $('#new-note-template').value;
    let content;
    if (tplPath && state.engine.files.has(tplPath)) {
      // fill the chosen template, substituting common Obsidian/Templater-ish tokens
      content = state.engine.files.get(tplPath).content
        .replace(/\{\{\s*title\s*\}\}/gi, title)
        .replace(/\{\{\s*(date|today)[^}]*\}\}/gi, today);
    } else {
      content = `---\ntitle: ${title}\ndate: ${today}\ntags: []\n---\n\n# ${title}\n\n`;
    }
    try {
      await state.source.write(path, content);
      state.engine.updateFile(path, content);
      state.graphDirty = true;
      closeNewNoteModal();
      renderTreeView();
      renderDashboard();
      fillFolderList();
      toast(`Created “${title}” ✓`);
      openNote(path);
      setTimeout(() => setEditing(true), 50);
    } catch (err) {
      toast(`Could not create note: ${err.message}`, 'err');
    }
  }

  // ── Wins, streaks, confetti (dopamine engineering) ───────────────────
  const winsData = () => JSON.parse(localStorage.getItem('khub-wins') || '{}');

  function recordWin() {
    const d = winsData();
    const today = isoToday();
    d[today] = (d[today] || 0) + 1;
    localStorage.setItem('khub-wins', JSON.stringify(d));
    updateWinsChip();
  }

  function winStreak() {
    const d = winsData();
    let streak = 0;
    const day = new Date();
    while (d[day.toISOString().slice(0, 10)] > 0) {
      streak += 1;
      day.setDate(day.getDate() - 1);
    }
    return streak;
  }

  function updateWinsChip() {
    const today = winsData()[isoToday()] || 0;
    const streak = winStreak();
    const chip = $('#wins-chip');
    if (!today && !streak) { chip.classList.add('hidden'); return; }
    chip.textContent = `✅ ${today} today${streak > 1 ? ` · 🔥 ${streak}d` : ''}`;
    chip.classList.remove('hidden');
  }

  function confettiBurst(n = 24) {
    for (let i = 0; i < n; i++) {
      const c = document.createElement('div');
      c.className = 'confetti';
      c.style.left = `${5 + Math.random() * 90}vw`;
      c.style.background = PALETTE[i % PALETTE.length];
      c.style.animationDuration = `${0.9 + Math.random() * 0.9}s`;
      c.style.animationDelay = `${Math.random() * 0.25}s`;
      c.style.transform = `rotate(${Math.random() * 360}deg)`;
      document.body.appendChild(c);
      setTimeout(() => c.remove(), 2200);
    }
  }

  // ── Focus timer (Pomodoro) ───────────────────────────────────────────
  const timer = { total: 25 * 60, left: 25 * 60, running: false, interval: null, phase: 'work' };

  function timerSet(minutes) {
    timer.total = timer.left = minutes * 60;
    timer.phase = 'work';
    updateTimerUI();
  }

  function timerToggle() {
    if (timer.running) {
      clearInterval(timer.interval);
      timer.running = false;
    } else {
      timer.running = true;
      timer.interval = setInterval(timerTick, 1000);
    }
    updateTimerUI();
  }

  function timerTick() {
    timer.left -= 1;
    if (timer.left <= 0) timerPhaseEnd();
    updateTimerUI();
  }

  function timerPhaseEnd() {
    clearInterval(timer.interval);
    timer.running = false;
    if (timer.phase === 'work') {
      confettiBurst(36);
      toast('⏰ Time! Take a 5-minute break - you earned it');
      timer.phase = 'break';
      timer.total = timer.left = 5 * 60;
      timer.running = true;
      timer.interval = setInterval(timerTick, 1000);
    } else {
      toast('Break over - pick your next thing when ready');
      timer.phase = 'work';
      timer.total = timer.left = 25 * 60;
    }
  }

  const fmtTime = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

  function updateTimerUI() {
    const pct = ((timer.total - timer.left) / timer.total) * 100;
    const ring = $('#timer-ring');
    if (ring) {
      ring.style.background = `conic-gradient(var(--accent) ${pct}%, var(--bg-hover) 0)`;
      $('#timer-display').textContent = fmtTime(timer.left);
    }
    $('#now-start').textContent = timer.running ? '⏸ Pause' : '▶ Start';
    $('#view-now').classList.toggle('now-break', timer.phase === 'break');
    // topbar chip + tab title keep time visible outside Now Mode (time blindness)
    const chip = $('#timer-chip');
    const onNow = !$('#view-now').classList.contains('hidden');
    if (timer.running && !onNow) {
      chip.textContent = `⏱ ${fmtTime(timer.left)}`;
      chip.classList.remove('hidden');
    } else {
      chip.classList.add('hidden');
    }
    document.title = timer.running
      ? `(${fmtTime(timer.left)}) ${timer.phase === 'break' ? '☕' : '⚡'} Knowledge Hub`
      : 'Knowledge Hub';
  }

  // ── Now Mode: one thing only ─────────────────────────────────────────
  let nowTask = null;
  const skippedNow = new Set();

  function pickNowTask() {
    const open = state.engine.tasks()
      .filter((t) => !t.done && !skippedNow.has(`${t.path}:${t.line}`))
      .sort((a, b) => b.score - a.score || b.mtime - a.mtime);
    if (!open.length) { skippedNow.clear(); return null; }
    // weighted random among the top 5 - novelty beats a static #1 for ADHD brains
    const pool = open.slice(0, 5);
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function enterNow(task) {
    nowTask = task || pickNowTask();
    navigate('#/now');
    renderNow();
  }

  function renderNow() {
    if (!state.engine) return;
    if (!nowTask) nowTask = pickNowTask();
    if (!nowTask) {
      $('#now-task-text').textContent = 'No open tasks - capture one with ⌘K, or just rest.';
      $('#now-note-link').textContent = '';
      return;
    }
    $('#now-task-text').textContent = nowTask.text;
    const link = $('#now-note-link');
    link.textContent = `from “${nowTask.note}”`;
    link.onclick = () => openNote(nowTask.path);
    updateTimerUI();
  }

  async function completeNowTask() {
    if (!nowTask) return;
    const newContent = state.engine.toggleTask(nowTask.path, nowTask.line);
    if (newContent === null) {
      toast('Task line moved on disk - picking a fresh one', 'err');
      nowTask = pickNowTask();
      renderNow();
      return;
    }
    try {
      await state.source.write(nowTask.path, newContent);
      state.engine.updateFile(nowTask.path, newContent);
      state.graphDirty = true;
      confettiBurst(44);
      recordWin();
      toast(`Done ✓ - “${nowTask.text.slice(0, 50)}”`);
      renderFocus();
      renderInsights();
      nowTask = pickNowTask();
      renderNow();
    } catch (err) {
      toast(`Could not save: ${err.message}`, 'err');
    }
  }

  function skipNowTask() {
    if (nowTask) skippedNow.add(`${nowTask.path}:${nowTask.line}`);
    nowTask = pickNowTask();
    renderNow();
  }


  // ── Note-open tracking (local only) - powers Rediscover ─────────────
  const opensData = () => JSON.parse(localStorage.getItem('khub-opens') || '{}');

  function recordOpen(path) {
    const o = opensData();
    o[path] = Date.now();
    let entries = Object.entries(o);
    if (entries.length > 800) entries = entries.sort((a, b) => b[1] - a[1]).slice(0, 800);
    localStorage.setItem('khub-opens', JSON.stringify(Object.fromEntries(entries)));
  }

  // ── Review: rediscover deck + task triage + weekly review ────────────
  const review = { deck: [], deckIdx: 0, queue: [], queueIdx: 0 };

  function renderReview() {
    if (!state.engine) return;
    review.deck = state.engine.resurface(15, opensData());
    review.deckIdx = 0;
    review.queue = state.engine.staleTasks(45);
    review.queueIdx = 0;
    $('#review-sub').textContent =
      `${review.deck.length} notes worth a re-read · ${review.queue.length.toLocaleString()} stale tasks to triage`;
    renderRedisCard();
    renderTriageCard();
    renderLearnQueue();
  }

  function renderLearnQueue() {
    const list = $('#learn-list');
    const items = state.engine.learningQueue(8);
    $('#learn-count').textContent = items.length ? `${items.length}` : '';
    list.innerHTML = items.length ? '' : '<div class="empty-msg">Nothing tagged for learning. Tag notes #toread or #learn to build a queue.</div>';
    for (const it of items) {
      const row = document.createElement('div');
      row.className = 'learn-row';
      row.innerHTML = `
        <div class="learn-body">
          <div class="learn-name">${escapeHtml(it.name)}</div>
          <div class="learn-meta">#${escapeHtml(it.tag)} · waiting <span class="learn-age">${it.days}d</span> · ${escapeHtml(it.folder)}</div>
        </div>
        <button class="qw-go">Read →</button>`;
      row.querySelector('.learn-name').addEventListener('click', () => openNote(it.path));
      row.querySelector('.qw-go').addEventListener('click', () => openNote(it.path));
      list.appendChild(row);
    }
  }

  function renderRedisCard() {
    const card = $('#redis-card');
    const item = review.deck[review.deckIdx];
    if (!item) {
      card.innerHTML = '<div class="review-done-msg">Nothing to resurface right now - you\'re caught up 🎉</div>';
      $('#redis-count').textContent = '';
      return;
    }
    $('#redis-count').textContent = `${review.deckIdx + 1} / ${review.deck.length}`;
    card.innerHTML = `
      <div class="redis-reason">${escapeHtml(item.reason)}</div>
      <div class="redis-title">${escapeHtml(item.name)}</div>
      <div class="redis-folder">${escapeHtml(item.folder)}</div>
      <div class="redis-excerpt">${escapeHtml(item.excerpt)}${item.excerpt.length >= 240 ? '…' : ''}</div>`;
  }

  function currentTriage() { return review.queue[review.queueIdx]; }

  function renderTriageCard() {
    const card = $('#triage-card');
    const t = currentTriage();
    if (!t) {
      card.innerHTML = '<div class="review-done-msg">Triage queue clear - your backlog is honest again 🎉</div>';
      $('#triage-count').textContent = '';
      return;
    }
    $('#triage-count').textContent = `${review.queueIdx + 1} / ${review.queue.length}`;
    card.innerHTML = `
      <div class="triage-text">${escapeHtml(t.text)}</div>
      <div class="triage-meta">
        from <a class="task-note" data-path="${escapeAttr(t.path)}">${escapeHtml(t.note)}</a>
        · note untouched <span class="triage-age">${t.daysOld}d</span>
      </div>`;
    card.querySelector('.task-note').addEventListener('click', () => openNote(t.path));
  }

  async function triageAction(kind) {
    const t = currentTriage();
    if (!t) return;
    if (kind === 'skip') {
      review.queueIdx += 1;
      renderTriageCard();
      return;
    }
    const e = state.engine;
    const content =
      kind === 'done' ? e.toggleTask(t.path, t.line)
      : kind === 'drop' ? e.cancelTask(t.path, t.line)
      : e.prioritizeTask(t.path, t.line);
    if (content === null) {
      toast('Task line changed on disk - skipping it', 'err');
      review.queueIdx += 1;
      renderTriageCard();
      return;
    }
    try {
      await state.source.write(t.path, content);
      e.updateFile(t.path, content);
      state.graphDirty = true;
      if (kind === 'done') { confettiBurst(16); recordWin(); }
      toast(kind === 'done' ? 'Done ✓' : kind === 'drop' ? 'Dropped - text kept, noise gone' : 'Bumped to high priority ⏫');
      review.queueIdx += 1;
      renderTriageCard();
      renderFocus();
      renderInsights();
    } catch (err) {
      toast(`Could not save: ${err.message}`, 'err');
    }
  }

  const isoWeek = (d) => {
    const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const day = t.getUTCDay() || 7;
    t.setUTCDate(t.getUTCDate() + 4 - day);
    const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
    return [t.getUTCFullYear(), Math.ceil(((t - y0) / 86400000 + 1) / 7)];
  };

  async function generateWeeklyReview() {
    const e = state.engine;
    const now = new Date();
    const [year, week] = isoWeek(now);
    const path = `Reviews/${year}-W${String(week).padStart(2, '0')} Review.md`;
    if (e.files.has(path)) {
      toast("This week's review already exists - opening it");
      openNote(path);
      return;
    }
    const DAY = 86400000;
    const weekAgo = Date.now() - 7 * DAY;
    const wd = winsData();
    let winsWeek = 0;
    for (let i = 0; i < 7; i++) {
      winsWeek += wd[new Date(Date.now() - i * DAY).toISOString().slice(0, 10)] || 0;
    }
    const editedByFolder = new Map();
    const newNotes = [];
    for (const [p, f] of e.files) {
      if (f.mtime >= weekAgo) editedByFolder.set(f.folder, (editedByFolder.get(f.folder) || 0) + 1);
      const fmDate = e.parsed.get(p).fm.date;
      if (fmDate && new Date(fmDate + 'T12:00:00').getTime() >= weekAgo) newNotes.push(f.name);
    }
    const activity = [...editedByFolder.entries()].sort((a, b) => b[1] - a[1]);
    const f = e.focus();
    const topTasks = e.tasks().filter((t) => !t.done)
      .sort((a, b) => b.score - a.score || b.mtime - a.mtime).slice(0, 10);
    const ins = e.insights();

    const md = `---
title: Weekly Review - ${year}-W${week}
date: ${isoToday()}
tags: [review, weekly]
---

# Weekly Review - ${year}-W${week}

> Generated by the Knowledge Hub dashboard on ${now.toLocaleDateString()}.

## Wins
- ${winsWeek} task${winsWeek === 1 ? '' : 's'} completed via the dashboard this week
- ${ins.donePct}% of all tracked tasks complete (${ins.doneCount.toLocaleString()} done / ${ins.openCount.toLocaleString()} open)

## Activity
${activity.slice(0, 6).map(([folder, n]) => `- **${folder}** - ${n} notes touched`).join('\n') || '- (quiet week)'}
${newNotes.length ? `\n### New notes this week\n${newNotes.slice(0, 12).map((n) => `- [[${n}]]`).join('\n')}` : ''}

## Emerging themes
${f.themes.slice(0, 8).map((t) => `- #${t.tag} (${t.recent} recent${t.rising ? ', rising' : ''})`).join('\n') || '- (none)'}

## Top open priorities going into next week
${topTasks.map((t, i) => `${i + 1}. ${t.text} - [[${t.note}]]`).join('\n') || '- (none)'}

## Needs attention
- ${ins.overdueCount} overdue task${ins.overdueCount === 1 ? '' : 's'}
- ${f.inboxCount} notes sitting in the inbox
${f.staleHubs.slice(0, 4).map((h) => `- Stale hub: [[${h.name}]] (${h.links} links, quiet ${h.days}d)`).join('\n')}
- ${ins.orphans.toLocaleString()} unlinked notes
`;
    try {
      await state.source.write(path, md);
      e.updateFile(path, md);
      state.graphDirty = true;
      renderTreeView();
      toast(`Weekly review saved ✓ - ${path}`);
      openNote(path);
    } catch (err) {
      toast(`Could not save review: ${err.message}`, 'err');
    }
  }

  function randomNote() {
    const paths = [...state.engine.files.keys()];
    if (paths.length) openNote(paths[Math.floor(Math.random() * paths.length)]);
  }

  // ── Daily note + quick capture ───────────────────────────────────────
  const isoToday = () => new Date().toISOString().slice(0, 10);
  const dailyPath = () => `10 Daily/${isoToday()}.md`;

  function dailyTemplate() {
    const d = isoToday();
    return `---\ntitle: ${d}\ndate: ${d}\ntags: [daily]\n---\n\n# ${d}\n\n## Captured\n\n`;
  }

  async function openDailyNote() {
    const path = dailyPath();
    if (!state.engine.files.has(path)) {
      const content = dailyTemplate();
      await state.source.write(path, content);
      state.engine.updateFile(path, content);
      renderTreeView();
      toast(`Created today's daily note ✓`);
    }
    openNote(path);
  }

  async function quickCapture(text) {
    text = text.trim();
    if (!text) return;
    const path = dailyPath();
    const time = new Date().toTimeString().slice(0, 5);
    const line = `- [ ] ${text} (${time})`;
    const existing = state.engine.files.get(path);
    const content = existing
      ? existing.content.replace(/\s*$/, '\n') + line + '\n'
      : dailyTemplate() + line + '\n';
    try {
      await state.source.write(path, content);
      state.engine.updateFile(path, content);
      state.graphDirty = true;
      if (!existing) renderTreeView();
      renderFocus();
      renderInsights();
      toast(`Captured ✓ - added to ${isoToday()}`);
    } catch (err) {
      toast(`Capture failed: ${err.message}`, 'err');
    }
  }

  // ── Command palette (⌘K) ─────────────────────────────────────────────
  const palette = { open: false, mode: 'default', items: [], active: 0 };

  function paletteActions() {
    return [
      { icon: '🎯', label: 'Now Mode - pick one thing for me', hint: 'focus', run: () => enterNow() },
      { icon: '🔁', label: 'Review - rediscover & triage', run: () => navigate('#/review') },
      { icon: '🎲', label: 'Surprise me - random note', run: randomNote },
      { icon: '✨', label: 'Ask your vault (AI search)', run: () => navigate('#/ask') },
      { icon: '⇪', label: 'Publish a read-only page…', run: openPublishModal },
      { icon: '🗂', label: 'Open the status Board', run: () => navigate('#/board') },
      { icon: '⊞', label: 'Open the Command Center', run: () => navigate('#/command') },
      { icon: '🔊', label: 'Read current note aloud', run: toggleReadAloud },
      { icon: '⬇', label: 'Download current note as .md', run: downloadCurrentMarkdown },
      { icon: '📋', label: 'Copy vault brief to clipboard', run: copyBrief },
      { icon: '📚', label: 'Open learning queue', run: () => navigate('#/review') },
      { icon: '🩺', label: 'Vault doctor - health check', run: () => navigate('#/insights') },
      { icon: '⚡', label: 'Quick capture to daily note', hint: 'stays open', run: () => setPaletteMode('capture') },
      { icon: '📅', label: "Open today's daily note", run: openDailyNote },
      { icon: '📝', label: 'New note…', run: openNewNoteModal },
      { icon: '🎯', label: 'Go to Focus', run: () => navigate('#/focus') },
      { icon: '🗂', label: 'Go to Dashboard', run: () => navigate('#/dashboard') },
      { icon: '📊', label: 'Go to Insights', run: () => navigate('#/insights') },
      { icon: '🕸', label: 'Go to Graph', run: () => navigate('#/graph') },
      { icon: '🌓', label: 'Toggle light / dark mode', run: toggleTheme },
      { icon: '↻', label: 'Rescan vault', run: refreshVault },
      { icon: '⏏', label: 'Switch vault source', run: switchSource },
    ];
  }

  function openPalette() {
    if (!state.engine) return;
    palette.open = true;
    setPaletteMode('default');
    $('#palette').classList.remove('hidden');
    $('#palette-input').value = '';
    $('#palette-input').focus();
    renderPalette('');
  }

  function closePalette() {
    palette.open = false;
    $('#palette').classList.add('hidden');
  }

  function setPaletteMode(mode) {
    palette.mode = mode;
    const input = $('#palette-input');
    if (mode === 'capture') {
      $('#palette-icon').textContent = '⚡';
      input.placeholder = "Capture a task to today's daily note - Enter to save";
      input.value = '';
      $('#palette-list').innerHTML =
        '<div class="palette-section">Saved as an open task - it joins your priorities instantly</div>';
      input.focus();
    } else {
      $('#palette-icon').textContent = '⌘';
      input.placeholder = 'Search notes or type a command…';
    }
  }

  function renderPalette(query) {
    if (palette.mode === 'capture') return;
    const q = query.trim().toLowerCase();
    const actions = paletteActions()
      .filter((a) => !q || a.label.toLowerCase().includes(q))
      .map((a) => ({ ...a, kind: 'action' }));
    let notes = [];
    if (q.length >= 2) {
      notes = state.engine.search(q).slice(0, 8)
        .map((r) => ({ icon: '📄', label: r.name, hint: r.folder, kind: 'note', path: r.path }));
    } else if (!q) {
      notes = [...state.engine.files.values()]
        .sort((a, b) => b.mtime - a.mtime).slice(0, 5)
        .map((f) => ({ icon: '🕘', label: f.name, hint: 'recent', kind: 'note', path: f.path }));
    }
    palette.items = [...actions, ...notes];
    palette.active = 0;
    const list = $('#palette-list');
    list.innerHTML = '';
    let lastKind = null;
    palette.items.forEach((item, i) => {
      if (item.kind !== lastKind) {
        lastKind = item.kind;
        list.insertAdjacentHTML('beforeend',
          `<div class="palette-section">${item.kind === 'action' ? 'Commands' : 'Notes'}</div>`);
      }
      const el = document.createElement('div');
      el.className = 'palette-item' + (i === 0 ? ' active' : '');
      el.dataset.idx = i;
      el.innerHTML = `<span class="pi-icon">${item.icon}</span><span class="pi-label">${escapeHtml(item.label)}</span>${item.hint ? `<span class="pi-hint">${escapeHtml(item.hint)}</span>` : ''}`;
      el.addEventListener('mousedown', (e) => { e.preventDefault(); runPaletteItem(item); });
      list.appendChild(el);
    });
    if (!palette.items.length) list.innerHTML = '<div class="palette-section">No matches</div>';
  }

  function runPaletteItem(item) {
    if (item.kind === 'note') { closePalette(); openNote(item.path); return; }
    const keepOpen = item.label.startsWith('Quick capture');
    if (!keepOpen) closePalette();
    item.run();
  }

  function paletteKeydown(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (palette.mode === 'capture') setPaletteMode('default'), renderPalette($('#palette-input').value);
      else closePalette();
      return;
    }
    if (palette.mode === 'capture') {
      if (e.key === 'Enter') {
        e.preventDefault();
        const text = $('#palette-input').value;
        closePalette();
        quickCapture(text);
      }
      return;
    }
    const rows = [...document.querySelectorAll('.palette-item')];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!rows.length) return;
      palette.active = e.key === 'ArrowDown'
        ? (palette.active + 1) % rows.length
        : (palette.active - 1 + rows.length) % rows.length;
      rows.forEach((r, i) => r.classList.toggle('active', i === palette.active));
      rows[palette.active].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = palette.items[palette.active];
      if (item) runPaletteItem(item);
    }
  }

  // ── Activity heatmap ─────────────────────────────────────────────────
  function renderHeatmap() {
    const data = state.engine.activity(91);
    const el = $('#focus-heatmap');
    el.innerHTML = data.map((d) => {
      const lvl = d.count === 0 ? 0 : d.count <= 1 ? 1 : d.count <= 3 ? 2 : d.count <= 8 ? 3 : 4;
      return `<div class="hm-cell hm-${lvl}" title="${d.date} - ${d.count} note${d.count === 1 ? '' : 's'}"></div>`;
    }).join('');
  }

  // ── Neighborhood mini-graph + similar notes ──────────────────────────
  let localGraph = null;

  function renderLocalGraph(note) {
    const panel = $('#local-graph-panel');
    const container = $('#local-graph');
    if (localGraph) { try { localGraph._destructor(); } catch { /* ignore */ } localGraph = null; }
    container.innerHTML = '';
    const ids = [...new Set([note.path,
      ...note.outgoing.map((o) => o.path), ...note.backlinks.map((b) => b.path)])].slice(0, 50);
    if (ids.length <= 1) { panel.classList.add('hidden'); return; }
    panel.classList.remove('hidden');
    const idSet = new Set(ids);
    const nodes = ids.map((id) => ({
      id,
      name: state.engine.files.get(id)?.name || id,
      folder: state.engine.files.get(id)?.folder || '',
      center: id === note.path,
    }));
    const links = [];
    for (const id of ids) {
      for (const dest of state.engine.outgoing.get(id) || []) {
        if (idSet.has(dest)) links.push({ source: id, target: dest });
      }
    }
    const th = graphTheme();
    localGraph = ForceGraph()(container)
      .width(container.clientWidth || 780)
      .height(240)
      .backgroundColor('rgba(0,0,0,0)')
      .graphData({ nodes, links })
      .nodeId('id')
      .linkColor(() => th.linkDim2d)
      .linkWidth(1)
      .nodeCanvasObject((n, ctx, scale) => {
        const r = n.center ? 7 : 4.5;
        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, 2 * Math.PI);
        ctx.fillStyle = n.center ? '#7c8cf8' : folderColor(n.folder);
        ctx.fill();
        if (n.center) {
          ctx.strokeStyle = th.hover;
          ctx.lineWidth = 1.5 / scale;
          ctx.stroke();
        }
        const fontSize = Math.max(10 / scale, 3);
        ctx.font = `500 ${fontSize}px Inter, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = th.label;
        ctx.fillText(truncate(n.name, 26), n.x, n.y + r + 2);
      })
      .nodePointerAreaPaint((n, color, ctx) => {
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(n.x, n.y, 8, 0, 2 * Math.PI); ctx.fill();
      })
      .onNodeClick((n) => { if (!n.center) openNote(n.id); })
      .d3VelocityDecay(0.35)
      .cooldownTime(3000);
  }

  function renderSimilar(note) {
    const wrap = $('#note-links');
    const fill = () => {
      const related = state.engine.related(note.path, 6);
      const col = wrap.querySelector('.links-col.similar');
      if (!col || state.currentPath !== note.path) return;
      col.innerHTML = `<h4>Similar - not linked yet (${related.length})</h4>` + (related.length
        ? related.map((r) => `<div class="link-item" data-path="${escapeAttr(r.path)}" title="shared: ${escapeAttr(r.terms.join(', '))}"><span class="l-name">${escapeHtml(r.name)}<span class="link-terms">${escapeHtml(r.terms.slice(0, 2).join(' · '))}</span></span><button class="link-add" data-name="${escapeAttr(r.name)}" title="Add a [[wikilink]] to this note">+ Link</button></div>`).join('')
        : '<div class="empty">Nothing similar found</div>');
      col.querySelectorAll('.l-name').forEach((a) =>
        a.addEventListener('click', () => openNote(a.closest('.link-item').dataset.path)));
      col.querySelectorAll('.link-add').forEach((b) =>
        b.addEventListener('click', (ev) => { ev.stopPropagation(); insertLink(note.path, b.dataset.name); }));
    };
    if (state.engine._sim) fill();
    else setTimeout(fill, 30); // first call builds the TF-IDF index off the click path
  }

  async function insertLink(notePath, targetName) {
    const f = state.engine.files.get(notePath);
    if (!f) return;
    let content = f.content;
    const link = `- [[${targetName}]]`;
    if (/\n## Related\s*\n/.test(content)) {
      content = content.replace(/(\n## Related\s*\n)/, `$1${link}\n`);
    } else {
      content = content.replace(/\s*$/, '\n') + `\n## Related\n${link}\n`;
    }
    try {
      await state.source.write(notePath, content);
      state.engine.updateFile(notePath, content);
      state.graphDirty = true;
      toast(`Linked → [[${targetName}]] ✓`);
      if (state.currentPath === notePath) loadNote(notePath);
    } catch (err) {
      toast(`Could not add link: ${err.message}`, 'err');
    }
  }

  // ── Markdown rendering ───────────────────────────────────────────────
  function stripFrontmatter(content) {
    if (!content.startsWith('---')) return content;
    const end = content.indexOf('\n---', 3);
    if (end === -1) return content;
    return content.slice(content.indexOf('\n', end + 1) + 1);
  }

  function preprocessMarkdown(md) {
    md = md.replace(/(!)?\[\[([^\[\]]+?)\]\]/g, (_, embed, inner) => {
      const [targetPart, alias] = inner.split('|');
      const target = targetPart.split('#')[0].trim();
      const label = (alias || targetPart).trim();
      return `<a class="wikilink" data-target="${escapeAttr(target)}">${embed ? '📎 ' : ''}${escapeHtml(label)}</a>`;
    });
    md = md.replace(/^(>[ \t]*)\[!(\w+)\]([+-])?[ \t]*(.*)$/gm, (_, prefix, type, fold, title) => {
      const label = type.charAt(0).toUpperCase() + type.slice(1).toLowerCase();
      return `${prefix}<span class="callout-label">${calloutIcon(type)} ${escapeHtml(label)}${title ? ' - ' + escapeHtml(title) : ''}</span>\n${prefix.trimEnd()}`;
    });
    return md;
  }

  function calloutIcon(type) {
    const icons = { tip: '💡', note: '📝', info: 'ℹ️', warning: '⚠️', danger: '🚨', question: '❓', example: '🧪', quote: '❝', success: '✅', todo: '☑️' };
    return icons[type.toLowerCase()] || '📌';
  }

  function renderMarkdown(content) {
    const pre = preprocessMarkdown(stripFrontmatter(content));
    marked.setOptions({ gfm: true, breaks: false });
    return DOMPurify.sanitize(marked.parse(pre), { ADD_ATTR: ['data-target'] });
  }

  // ── Note view / editor ───────────────────────────────────────────────
  function loadNote(path) {
    const note = state.engine.note(path);
    if (!note) { toast('Note not found in vault', 'err'); return; }
    state.currentPath = path;
    state.currentNote = note;
    setEditing(false);

    $('#note-title').textContent = note.frontmatter.title || note.name;
    $('#note-breadcrumb').textContent = path.split('/').slice(0, -1).join(' / ') || '(vault root)';
    $('#note-modified').textContent = 'Modified ' + new Date(note.mtime).toLocaleString();
    $('#note-tags').innerHTML = note.frontmatter.tags
      .map((t) => `<span class="tag-chip clickable" data-tag="${escapeAttr(t)}">#${escapeHtml(t)}</span>`).join('');
    $('#note-tags').querySelectorAll('.tag-chip').forEach((c) =>
      c.addEventListener('click', () => searchFor(`#${c.dataset.tag}`)));

    const words = state.engine.wordCountOf(path);
    $('#note-stats').innerHTML =
      `<span>📝 ${words.toLocaleString()} words</span><span>⏱ ${Math.max(1, Math.round(words / 220))} min read</span>` +
      `<span>🔗 ${note.outgoing.length} out · ${note.backlinks.length} in</span>`;

    const article = $('#note-content');
    article.innerHTML = renderMarkdown(note.content);
    renderOutline(article);
    updatePinButton();
    maybeShowDraft(path);
    article.querySelectorAll('a.wikilink').forEach((a) => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        const resolved = state.engine.resolve(a.dataset.target);
        if (resolved) openNote(resolved);
        else {
          a.classList.add('broken');
          toast(`Note “${a.dataset.target}” not found in vault`, 'err');
        }
      });
    });
    article.querySelectorAll('a:not(.wikilink)').forEach((a) => {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    });

    stopReadAloud();
    renderNoteLinks(note);
    renderLocalGraph(note);
    recordOpen(path);
    highlightTreeSelection(path);
    $('#view-note').scrollTop = 0;
  }

  function searchFor(q) {
    const input = $('#search-input');
    input.value = q;
    input.focus();
    input.dispatchEvent(new Event('input'));
  }

  function renderOutline(article) {
    const el = $('#note-outline');
    const heads = [...article.querySelectorAll('h1, h2, h3')];
    if (heads.length < 2) { el.innerHTML = ''; return; }
    el.innerHTML = '';
    heads.forEach((h, i) => {
      const id = `h-${i}`;
      h.id = id;
      const chip = document.createElement('span');
      chip.className = `outline-chip ${h.tagName === 'H3' ? 'lvl3' : ''}`;
      chip.textContent = h.textContent.slice(0, 40);
      chip.addEventListener('click', () => h.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      el.appendChild(chip);
    });
  }

  // ── Draft protection (autosave to localStorage while editing) ────────
  const draftKey = (p) => `khub-draft:${p}`;
  function saveDraft() {
    if (!state.editing || !state.currentPath) return;
    const val = $('#note-editor').value;
    if (val !== state.currentNote.content)
      localStorage.setItem(draftKey(state.currentPath), JSON.stringify({ content: val, ts: Date.now() }));
    else localStorage.removeItem(draftKey(state.currentPath));
  }
  const clearDraft = (p) => localStorage.removeItem(draftKey(p));
  function maybeShowDraft(path) {
    const bar = $('#draft-restore');
    const raw = localStorage.getItem(draftKey(path));
    if (!raw) { bar.classList.add('hidden'); return; }
    try {
      const d = JSON.parse(raw);
      if (d.content === state.currentNote.content) { clearDraft(path); bar.classList.add('hidden'); return; }
      $('#draft-time').textContent = new Date(d.ts).toLocaleString();
      bar.classList.remove('hidden');
      bar._draft = d.content;
    } catch { bar.classList.add('hidden'); }
  }

  function renderNoteLinks(note) {
    const wrap = $('#note-links');
    const col = (title, items, emptyMsg) => `
      <div class="links-col">
        <h4>${title} (${items.length})</h4>
        ${items.length
          ? items.map((l) => `<a class="link-item" data-path="${escapeAttr(l.path)}">${escapeHtml(l.name)}</a>`).join('')
          : `<div class="empty">${emptyMsg}</div>`}
      </div>`;
    wrap.classList.add('has-similar');
    wrap.innerHTML =
      col('Links to', note.outgoing, 'No outgoing links') +
      col('Linked from', note.backlinks, 'No backlinks yet') +
      '<div class="links-col similar"><h4>Similar - not linked yet</h4><div class="empty">Analyzing…</div></div>';
    wrap.querySelectorAll('.link-item').forEach((a) =>
      a.addEventListener('click', () => openNote(a.dataset.path)));
    renderSimilar(note);
  }

  function setEditing(on) {
    state.editing = on;
    $('#note-content').classList.toggle('hidden', on);
    $('#note-editor').classList.toggle('hidden', !on);
    $('#btn-edit').classList.toggle('hidden', on);
    $('#btn-save').classList.toggle('hidden', !on);
    $('#btn-cancel').classList.toggle('hidden', !on);
    $('#note-links').classList.toggle('hidden', on);
    if (on) {
      $('#note-editor').value = state.currentNote.content;
      $('#note-editor').focus();
      clearInterval(state._draftTimer);
      state._draftTimer = setInterval(saveDraft, 3000);
    } else {
      clearInterval(state._draftTimer);
    }
  }

  async function saveNote() {
    const content = $('#note-editor').value;
    try {
      await state.source.write(state.currentPath, content);
      state.engine.updateFile(state.currentPath, content);
      state.graphDirty = true;
      clearDraft(state.currentPath);
      toast('Saved ✓');
      loadNote(state.currentPath);
      renderInsights();
    } catch (err) {
      toast(`Save failed: ${err.message}`, 'err');
    }
  }

  // ── Knowledge graph (3D + 2D) ────────────────────────────────────────
  function folderColor(folder) {
    if (!state.folderColors.has(folder)) {
      state.folderColors.set(folder, PALETTE[state.folderColors.size % PALETTE.length]);
    }
    return state.folderColors.get(folder);
  }

  let hoverNode = null;
  const highlightNodes = new Set();
  const highlightLinks = new Set();

  function initGraph() {
    if (!state.graphDirty && state.graph) return;
    const data = state.engine.graphData();
    state.graphData = data;

    const counts = new Map();
    for (const n of data.nodes) counts.set(n.folder, (counts.get(n.folder) || 0) + 1);
    [...counts.entries()].sort((a, b) => b[1] - a[1]).forEach(([f]) => folderColor(f));
    renderLegend(counts);
    buildNeighborIndex(data);
    renderGraphBg();
    createGraph(state.graphMode);
    state.graphDirty = false;
    applyGraphFilter();
    resizeGraph();
  }

  // Ambient spinning glowing dots behind the graph (animation, not structure).
  function renderGraphBg() {
    const host = document.getElementById('graph-bg');
    if (!host) return;
    const W = host.clientWidth || 1000, H = host.clientHeight || 700;
    const cx = W / 2, cy = H / 2;
    const NS = 'http://www.w3.org/2000/svg';
    const R = Math.min(W, H) * 0.52;
    host.innerHTML = '';
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', `0 0 ${W} ${H}`);
    // two counter-rotating dot fields for depth
    [['gbg-rot', 80], ['gbg-rot2', 40]].forEach(([cls, n]) => {
      const g = document.createElementNS(NS, 'g');
      g.setAttribute('class', cls);
      g.style.transformOrigin = `${cx}px ${cy}px`;
      for (let i = 0; i < n; i++) {
        const ang = Math.random() * Math.PI * 2;
        const rad = Math.sqrt(Math.random()) * R;
        const x = cx + rad * Math.cos(ang), y = cy + rad * Math.sin(ang);
        const col = PALETTE[(i * 3) % PALETTE.length];
        const sz = 1.2 + Math.random() * 2.6;
        const c = document.createElementNS(NS, 'circle');
        c.setAttribute('cx', x.toFixed(1)); c.setAttribute('cy', y.toFixed(1)); c.setAttribute('r', sz.toFixed(1));
        c.setAttribute('fill', col);
        c.style.filter = `drop-shadow(0 0 ${(sz * 1.8).toFixed(1)}px ${col})`;
        c.style.opacity = (0.3 + Math.random() * 0.55).toFixed(2);
        g.appendChild(c);
      }
      s.appendChild(g);
    });
    host.appendChild(s);
  }

  function destroyGraph() {
    if (state.graph) {
      try { state.graph._destructor && state.graph._destructor(); } catch { /* ignore */ }
      state.graph = null;
    }
    $('#graph-container').innerHTML = '';
  }

  function createGraph(mode) {
    destroyGraph();
    hoverNode = null;
    highlightNodes.clear();
    highlightLinks.clear();
    const container = $('#graph-container');

    const onHover = (node) => {
      highlightNodes.clear();
      highlightLinks.clear();
      hoverNode = node || null;
      if (node) {
        highlightNodes.add(node.id);
        (state.neighbors.get(node.id) || []).forEach((id) => highlightNodes.add(id));
        (state.linkIndex.get(node.id) || []).forEach((l) => highlightLinks.add(l));
      }
      container.style.cursor = node ? 'pointer' : 'grab';
      if (mode === '3d') refresh3dHighlight();
    };

    if (mode === '3d') {
      const th = graphTheme();
      const g = ForceGraph3D()(container)
        .backgroundColor('rgba(0,0,0,0)')
        .nodeId('id')
        .nodeVal('val')
        .nodeLabel((n) => `${escapeHtml(n.name)} · ${n.links} links`)
        .nodeColor(nodeColor3d)
        .nodeOpacity(0.92)
        .nodeResolution(10)
        .linkColor((l) => (highlightLinks.has(l) ? '#8e9cff' : th.link3d))
        .linkOpacity(0.5)
        .linkWidth((l) => (highlightLinks.has(l) ? 1.6 : 0.6))
        .linkDirectionalParticles((l) => (highlightLinks.has(l) ? 3 : 0))
        .linkDirectionalParticleWidth(1.6)
        .linkDirectionalParticleSpeed(0.008)
        .nodeThreeObjectExtend(true)
        .nodeThreeObject((n) => {
          // labels only for hub notes; degrade gracefully if SpriteText failed to load
          if (n.links < 15 || typeof SpriteText === 'undefined') return undefined;
          const sprite = new SpriteText(truncate(n.name, 30));
          sprite.color = graphTheme().label;
          sprite.textHeight = 3.2;
          sprite.position.set(0, Math.sqrt(Math.max(n.val, 1)) * 2 + 4, 0);
          return sprite;
        })
        .onNodeHover(onHover)
        .onNodeClick((n) => openNote(n.id))
        .warmupTicks(60)
        .cooldownTime(10000);
      g.controls().autoRotate = state.spin;
      g.controls().autoRotateSpeed = 0.55;
      // stop spinning once the user grabs the scene
      container.addEventListener('pointerdown', () => {
        if (state.spin) { state.spin = false; syncSpinButton(); g.controls().autoRotate = false; }
      }, { once: false });
      state.graph = g;
      $('#graph-hint').textContent = 'Drag to orbit · scroll to zoom · hover to highlight · click a node to open the note';
    } else {
      const th = graphTheme();
      state.graph = ForceGraph()(container)
        .backgroundColor('rgba(0,0,0,0)')
        .nodeId('id')
        .nodeVal('val')
        .nodeLabel((n) => `${n.name} · ${n.links} links`)
        .nodeCanvasObject(drawNode2d)
        .nodePointerAreaPaint((node, color, ctx) => {
          ctx.fillStyle = color;
          const r = Math.sqrt(Math.max(node.val, 1)) * 2 + 2;
          ctx.beginPath(); ctx.arc(node.x, node.y, r, 0, 2 * Math.PI); ctx.fill();
        })
        .linkColor((l) => (highlightLinks.has(l) ? 'rgba(124,140,248,0.95)' : th.linkDim2d))
        .linkWidth((l) => (highlightLinks.has(l) ? 1.8 : 1))
        .linkDirectionalParticles((l) => (highlightLinks.has(l) ? 3 : 0))
        .linkDirectionalParticleWidth(2.2)
        .linkDirectionalParticleSpeed(0.006)
        .onNodeHover(onHover)
        .onNodeClick((n) => openNote(n.id))
        .d3AlphaDecay(0.03)
        .d3VelocityDecay(0.3)
        .warmupTicks(60)
        .cooldownTime(8000);
      $('#graph-hint').textContent = 'Scroll to zoom · drag to pan · hover to highlight · click a node to open the note';
    }
  }

  // recency color ramp: hot (recent) → cold (old)
  function ageColor(mtime) {
    const days = (Date.now() - mtime) / 86400000;
    if (days <= 3) return '#f87171';
    if (days <= 10) return '#fb923c';
    if (days <= 30) return '#fbbf24';
    if (days <= 90) return '#4ade80';
    if (days <= 180) return '#38bdf8';
    return '#6b7693';
  }
  const baseColor = (n) => (state.ageLens ? ageColor(n.mtime) : folderColor(n.folder));

  function nodeColor3d(n) {
    const th = graphTheme();
    const base = baseColor(n);
    if (!hoverNode) return base;
    if (highlightNodes.has(n.id)) return n.id === hoverNode.id ? th.hover : base;
    return th.nodeDim;
  }

  function refresh3dHighlight() {
    const g = state.graph;
    if (!g) return;
    g.nodeColor(g.nodeColor())
      .linkColor(g.linkColor())
      .linkWidth(g.linkWidth())
      .linkDirectionalParticles(g.linkDirectionalParticles());
  }

  function drawNode2d(node, ctx, globalScale) {
    const r = Math.sqrt(Math.max(node.val, 1)) * 2;
    const highlighted = highlightNodes.has(node.id);
    const dimmed = hoverNode && !highlighted;
    ctx.globalAlpha = dimmed ? 0.15 : 1;
    ctx.beginPath();
    ctx.arc(node.x, node.y, r, 0, 2 * Math.PI);
    ctx.fillStyle = baseColor(node);
    ctx.fill();
    if (highlighted && hoverNode && node.id === hoverNode.id) {
      ctx.strokeStyle = graphTheme().hover;
      ctx.lineWidth = 1.5 / globalScale;
      ctx.stroke();
    }
    const showLabel = highlighted || globalScale > 2.2 || (node.links > 14 && globalScale > 0.9);
    if (showLabel && !dimmed) {
      const fontSize = Math.max(11 / globalScale, 2.2);
      ctx.font = `500 ${fontSize}px -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = graphTheme().label;
      ctx.fillText(truncate(node.name, 36), node.x, node.y + r + 1.5);
    }
    ctx.globalAlpha = 1;
  }

  const truncate = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

  function buildNeighborIndex(data) {
    state.neighbors.clear();
    state.linkIndex.clear();
    for (const l of data.links) {
      const s = typeof l.source === 'object' ? l.source.id : l.source;
      const t = typeof l.target === 'object' ? l.target.id : l.target;
      if (!state.neighbors.has(s)) state.neighbors.set(s, new Set());
      if (!state.neighbors.has(t)) state.neighbors.set(t, new Set());
      state.neighbors.get(s).add(t);
      state.neighbors.get(t).add(s);
      if (!state.linkIndex.has(s)) state.linkIndex.set(s, new Set());
      if (!state.linkIndex.has(t)) state.linkIndex.set(t, new Set());
      state.linkIndex.get(s).add(l);
      state.linkIndex.get(t).add(l);
    }
  }

  function applyGraphFilter() {
    if (!state.graph || !state.graphData) return;
    const q = state.graphFilter.toLowerCase();
    const keep = new Set();
    for (const n of state.graphData.nodes) {
      if (state.hiddenFolders.has(n.folder)) continue;
      if (!state.showOrphans && n.links === 0) continue;
      if (q && !n.name.toLowerCase().includes(q)) continue;
      keep.add(n.id);
    }
    const nodes = state.graphData.nodes.filter((n) => keep.has(n.id));
    const links = state.graphData.links.filter((l) => {
      const s = typeof l.source === 'object' ? l.source.id : l.source;
      const t = typeof l.target === 'object' ? l.target.id : l.target;
      return keep.has(s) && keep.has(t);
    });
    state.graph.graphData({ nodes, links });
  }

  function renderLegend(counts) {
    const legend = $('#graph-legend');
    legend.innerHTML = '';
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    for (const [folder, count] of sorted) {
      const item = document.createElement('div');
      item.className = 'legend-item' + (state.hiddenFolders.has(folder) ? ' muted' : '');
      item.innerHTML = `<span class="legend-dot" style="background:${folderColor(folder)}"></span><span></span>`;
      item.lastElementChild.textContent = `${folder} (${count})`;
      item.title = 'Click to toggle this folder';
      item.addEventListener('click', () => {
        if (state.hiddenFolders.has(folder)) state.hiddenFolders.delete(folder);
        else state.hiddenFolders.add(folder);
        item.classList.toggle('muted');
        applyGraphFilter();
      });
      legend.appendChild(item);
    }
  }

  function resizeGraph() {
    if (!state.graph) return;
    const el = $('#view-graph');
    state.graph.width(el.clientWidth).height(el.clientHeight);
  }

  function syncSpinButton() {
    $('#btn-spin').classList.toggle('active', state.spin);
  }

  // ── Search ───────────────────────────────────────────────────────────
  let searchTimer = null;
  let searchActiveIdx = -1;

  function bindSearch() {
    const input = $('#search-input');
    const box = $('#search-results');

    input.addEventListener('input', () => {
      clearTimeout(searchTimer);
      const q = input.value.trim();
      if (q.length < 2 || !state.engine) { box.classList.add('hidden'); return; }
      searchTimer = setTimeout(() => {
        const results = state.engine.search(q);
        searchActiveIdx = -1;
        if (!results.length) {
          box.innerHTML = '<div class="search-result"><span class="sr-snippet">No matches</span></div>';
        } else {
          box.innerHTML = results.map((r) => `
            <div class="search-result" data-path="${escapeAttr(r.path)}">
              <span class="sr-name">${escapeHtml(r.name)}</span><span class="sr-folder">${escapeHtml(r.folder)}</span>
              ${r.snippet ? `<div class="sr-snippet">…${escapeHtml(r.snippet)}…</div>` : ''}
            </div>`).join('');
          box.querySelectorAll('.search-result[data-path]').forEach((el) =>
            el.addEventListener('mousedown', (e) => { e.preventDefault(); pick(el.dataset.path); }));
        }
        box.classList.remove('hidden');
      }, 150);
    });

    function pick(path) {
      box.classList.add('hidden');
      input.blur();
      openNote(path);
    }

    input.addEventListener('keydown', (e) => {
      const items = box.querySelectorAll('.search-result[data-path]');
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!items.length) return;
        searchActiveIdx = e.key === 'ArrowDown'
          ? (searchActiveIdx + 1) % items.length
          : (searchActiveIdx - 1 + items.length) % items.length;
        items.forEach((el, i) => el.classList.toggle('active', i === searchActiveIdx));
        items[searchActiveIdx].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter' && items.length) {
        pick(items[Math.max(searchActiveIdx, 0)].dataset.path);
      } else if (e.key === 'Escape') {
        box.classList.add('hidden');
        input.blur();
      }
    });

    input.addEventListener('blur', () => setTimeout(() => box.classList.add('hidden'), 150));
    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && document.activeElement !== input && !state.editing
          && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
        e.preventDefault();
        input.focus();
        input.select();
      }
    });
  }

  // ── Wire up ──────────────────────────────────────────────────────────
  function bindUI() {
    $('#brand').addEventListener('click', () => state.engine && navigate('#/home'));
    document.querySelectorAll('.nav-tab').forEach((t) =>
      t.addEventListener('click', () => state.engine && navigate(`#/${t.dataset.view}`)));

    $('#btn-refresh').addEventListener('click', refreshVault);
    $('#btn-switch').addEventListener('click', switchSource);
    $('#btn-theme').addEventListener('click', toggleTheme);
    $('#mode-select').addEventListener('change', (e) => setMode(e.target.value));
    $('#btn-share').addEventListener('click', openPublishModal);
    $('#publish-cancel').addEventListener('click', closePublishModal);
    $('#publish-go').addEventListener('click', doPublish);
    $('#publish-scope').addEventListener('change', syncPublishScope);
    $('#publish-target').addEventListener('change', updatePublishCount);
    $('#publish-modal').addEventListener('click', (e) => { if (e.target === e.currentTarget) closePublishModal(); });
    $('#focus-see-all').addEventListener('click', () => navigate('#/insights'));
    $('#home-tasks-all').addEventListener('click', () => navigate('#/insights'));
    $('#ask-send').addEventListener('click', () => runAsk());
    $('#ask-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') runAsk(); });
    $('#ask-settings-btn').addEventListener('click', openAiModal);
    $('#ai-modal-cancel').addEventListener('click', closeAiModal);
    $('#ai-modal-save').addEventListener('click', saveAiModal);
    $('#ai-modal').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeAiModal(); });
    document.querySelectorAll('input[name="ai-backend"]').forEach((r) => r.addEventListener('change', syncAiFields));
    $('#btn-capture').addEventListener('click', () => { openPalette(); setPaletteMode('capture'); });
    $('#btn-daily').addEventListener('click', openDailyNote);
    $('#btn-now').addEventListener('click', () => enterNow());

    // Now Mode controls
    $('#now-start').addEventListener('click', timerToggle);
    $('#now-done').addEventListener('click', completeNowTask);
    $('#now-skip').addEventListener('click', skipNowTask);
    $('#now-exit').addEventListener('click', () => navigate('#/focus'));
    $('#timer-chip').addEventListener('click', () => navigate('#/now'));

    // note: pin + draft restore
    $('#btn-pin').addEventListener('click', () => state.currentPath && togglePin(state.currentPath));
    $('#btn-read').addEventListener('click', toggleReadAloud);
    $('#board-group').addEventListener('change', renderBoard);
    $('#cc-replay').addEventListener('click', () => Command.replay());
    $('#board-scope').addEventListener('change', renderBoard);
    $('#board-target').addEventListener('change', renderBoard);
    $('#note-editor').addEventListener('input', () => { if (state.editing) updateWlAutocomplete(); });
    $('#note-editor').addEventListener('keyup', (e) => { if (state.editing && !['ArrowDown','ArrowUp','Enter','Tab','Escape'].includes(e.key)) updateWlAutocomplete(); });
    $('#note-editor').addEventListener('blur', () => setTimeout(hideWl, 120));
    $('#note-editor').addEventListener('keydown', (e) => { if (wlKeydown(e)) e.stopPropagation(); }, true);
    $('#draft-restore-btn').addEventListener('click', () => {
      const bar = $('#draft-restore');
      setEditing(true);
      $('#note-editor').value = bar._draft;
      bar.classList.add('hidden');
      toast('Draft restored - review and Save');
    });
    $('#draft-discard-btn').addEventListener('click', () => {
      clearDraft(state.currentPath);
      $('#draft-restore').classList.add('hidden');
      toast('Draft discarded');
    });

    // review extras
    $('#btn-copy-brief').addEventListener('click', copyBrief);

    // Review controls
    $('#redis-open').addEventListener('click', () => {
      const item = review.deck[review.deckIdx];
      if (item) openNote(item.path);
    });
    $('#redis-next').addEventListener('click', () => {
      review.deckIdx = (review.deckIdx + 1) % Math.max(review.deck.length, 1);
      renderRedisCard();
    });
    $('#triage-done').addEventListener('click', () => triageAction('done'));
    $('#triage-promote').addEventListener('click', () => triageAction('promote'));
    $('#triage-drop').addEventListener('click', () => triageAction('drop'));
    $('#triage-skip').addEventListener('click', () => triageAction('skip'));
    $('#btn-weekly').addEventListener('click', generateWeeklyReview);
    document.querySelectorAll('.timer-presets .preset').forEach((b) =>
      b.addEventListener('click', () => {
        document.querySelectorAll('.timer-presets .preset').forEach((x) =>
          x.classList.toggle('active', x === b));
        if (timer.running) timerToggle();
        timerSet(Number(b.dataset.min));
      }));

    // command palette
    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        palette.open ? closePalette() : openPalette();
      }
    });
    $('#palette-input').addEventListener('input', (e) => renderPalette(e.target.value));
    $('#palette-input').addEventListener('keydown', paletteKeydown);
    $('#palette').addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closePalette();
    });

    $('#btn-new-note').addEventListener('click', openNewNoteModal);
    $('#new-note-cancel').addEventListener('click', closeNewNoteModal);
    $('#new-note-create').addEventListener('click', createNote);
    $('#new-note-modal').addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeNewNoteModal();
    });
    $('#new-note-title').addEventListener('keydown', (e) => { if (e.key === 'Enter') createNote(); });
    $('#new-note-folder').addEventListener('keydown', (e) => { if (e.key === 'Enter') createNote(); });

    $('#btn-edit').addEventListener('click', () => setEditing(true));
    $('#btn-cancel').addEventListener('click', () => { if (state.currentPath) clearDraft(state.currentPath); $('#draft-restore').classList.add('hidden'); setEditing(false); });
    $('#btn-save').addEventListener('click', saveNote);
    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's' && state.editing) {
        e.preventDefault();
        saveNote();
      }
      if (e.key === 'Escape' && state.editing) setEditing(false);
    });

    $('#tree-collapse-all').addEventListener('click', () =>
      document.querySelectorAll('.tree-dir.open').forEach((d) => d.classList.remove('open')));

    $('#graph-filter').addEventListener('input', (e) => {
      state.graphFilter = e.target.value.trim();
      clearTimeout(state._gf);
      state._gf = setTimeout(applyGraphFilter, 250);
    });
    $('#graph-orphans').addEventListener('change', (e) => {
      state.showOrphans = e.target.checked;
      applyGraphFilter();
    });
    $('#graph-agelens').addEventListener('change', (e) => {
      state.ageLens = e.target.checked;
      if (state.graph) {
        if (state.graphMode === '3d') refresh3dHighlight();
        else state.graph.nodeColor && state.graph.nodeColor(state.graph.nodeColor());
        if (state.graph._rerender) state.graph._rerender();
      }
      // force a redraw for 2D canvas
      if (state.graphMode === '2d' && state.graph) state.graph.graphData(state.graph.graphData());
    });
    document.querySelectorAll('.mode-btn[data-mode]').forEach((b) =>
      b.addEventListener('click', () => {
        if (state.graphMode === b.dataset.mode) return;
        state.graphMode = b.dataset.mode;
        document.querySelectorAll('.mode-btn[data-mode]').forEach((x) =>
          x.classList.toggle('active', x.dataset.mode === state.graphMode));
        if (state.graphMode === '3d') state.spin = true;
        syncSpinButton();
        createGraph(state.graphMode);
        applyGraphFilter();
        resizeGraph();
      }));
    $('#btn-spin').addEventListener('click', () => {
      state.spin = !state.spin;
      syncSpinButton();
      if (state.graph && state.graphMode === '3d') state.graph.controls().autoRotate = state.spin;
    });
    syncSpinButton();

    $('#insights-archive').addEventListener('change', (e) => {
      state.includeArchive = e.target.checked;
      renderInsights();
    });

    window.addEventListener('hashchange', route);
    window.addEventListener('resize', resizeGraph);
    window.addEventListener('resize', () => {
      if (!$('#view-graph').classList.contains('hidden')) renderGraphBg();
    });
  }

  bindUI();
  bindSearch();
  showView('connect');
  setupConnectScreen().catch((err) => toast(`Startup failed: ${err.message}`, 'err'));
  window.__khub = state; // debug handle
})();
