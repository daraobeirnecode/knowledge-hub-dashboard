/**
 * Knowledge Hub Dashboard server.
 *
 * Serves the static web UI and (optionally) a local Obsidian vault over a
 * small JSON API. All vault intelligence (graph, search, topics, tasks) lives
 * in the client engine, so the same UI also works fully serverless when
 * hosted on the web — users pick a local folder via the File System Access
 * API instead. No vault data ever leaves the machine in either mode.
 */
const express = require('express');
const compression = require('compression');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');

// Point at your vault with VAULT_PATH; defaults to ~/Documents/Knowledge Hub.
const VAULT = process.env.VAULT_PATH || path.join(os.homedir(), 'Documents', 'Knowledge Hub');
const PORT = process.env.PORT || 4321;
const CACHE_TTL_MS = 30_000;

const IGNORED_DIRS = new Set(['node_modules', '.trash', '.git', '.obsidian', '.smart-env']);

const serverVault = fs.existsSync(VAULT);
if (!serverVault) {
  console.warn(`No vault at ${VAULT} — serving UI in browser-folder mode only.`);
  console.warn('Set VAULT_PATH to enable the server-side vault.');
}

// ---------------------------------------------------------------------------
// Vault scanning
// ---------------------------------------------------------------------------

let cache = null; // { builtAt, files: [{path, mtime, content}] }

function isIgnored(name) {
  return name.startsWith('.') || IGNORED_DIRS.has(name);
}

async function walk(dir, rel, out) {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (isIgnored(entry.name)) continue;
    const abs = path.join(dir, entry.name);
    const relPath = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await walk(abs, relPath, out);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      try {
        const stat = await fsp.stat(abs);
        const content = await fsp.readFile(abs, 'utf8');
        out.push({ path: relPath, mtime: stat.mtimeMs, content });
      } catch {
        /* unreadable file — skip */
      }
    }
  }
}

async function getFiles(force = false) {
  if (!force && cache && Date.now() - cache.builtAt < CACHE_TTL_MS) return cache.files;
  const files = [];
  await walk(VAULT, '', files);
  cache = { builtAt: Date.now(), files };
  return files;
}

function safeAbsPath(relPath) {
  const abs = path.resolve(VAULT, relPath);
  if (!abs.startsWith(path.resolve(VAULT) + path.sep)) return null;
  return abs;
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

const app = express();
app.use(compression());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/status', async (req, res) => {
  if (!serverVault) return res.json({ serverVault: false });
  const files = await getFiles();
  res.json({ serverVault: true, vault: path.basename(VAULT), fileCount: files.length });
});

app.get('/api/files', async (req, res) => {
  if (!serverVault) return res.status(404).json({ error: 'No server vault configured' });
  const files = await getFiles();
  res.json({ vault: path.basename(VAULT), files });
});

app.put('/api/note', async (req, res) => {
  if (!serverVault) return res.status(404).json({ error: 'No server vault configured' });
  const { path: relPath, content } = req.body || {};
  if (!relPath || typeof content !== 'string') return res.status(400).json({ error: 'path and content required' });
  const abs = safeAbsPath(relPath);
  if (!abs || !abs.toLowerCase().endsWith('.md')) return res.status(400).json({ error: 'Invalid path' });
  try {
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await fsp.writeFile(abs, content, 'utf8');
  } catch (err) {
    return res.status(500).json({ error: `Write failed: ${err.message}` });
  }
  if (cache) {
    const entry = cache.files.find((f) => f.path === relPath);
    if (entry) {
      entry.content = content;
      entry.mtime = Date.now();
    } else {
      cache = null; // new file — full rescan next read
    }
  }
  res.json({ ok: true, path: relPath, savedAt: Date.now() });
});

app.listen(PORT, () => {
  console.log(`Knowledge Hub Dashboard → http://localhost:${PORT}`);
  console.log(serverVault ? `Vault: ${VAULT}` : 'Vault: (none — browser folder mode)');
});
