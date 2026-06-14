/**
 * Vault sources - where the markdown files come from.
 *
 *  - ServerSource: the bundled Express server reading a vault on its disk
 *    (local mode; auto-detected via /api/status).
 *  - FolderSource: a directory the user picks in the browser via the
 *    File System Access API (works when this app is hosted on the web;
 *    files are read/written directly on the user's machine, nothing is
 *    uploaded). Chrome / Edge / Opera; the picked handle is remembered
 *    in IndexedDB so reconnecting is one click.
 */
const VaultSources = (() => {
  'use strict';

  const IGNORED_DIRS = new Set(['node_modules', '.trash', '.git', '.obsidian', '.smart-env']);
  const isIgnored = (name) => name.startsWith('.') || IGNORED_DIRS.has(name);

  // ── Server source ────────────────────────────────────────────────────

  async function serverStatus() {
    try {
      const res = await fetch('/api/status');
      if (!res.ok) return { serverVault: false };
      return await res.json();
    } catch {
      return { serverVault: false };
    }
  }

  class ServerSource {
    constructor(vaultName) {
      this.kind = 'server';
      this.label = vaultName || 'Server vault';
    }

    async load() {
      const res = await fetch('/api/files');
      if (!res.ok) throw new Error('Server vault unavailable');
      const data = await res.json();
      this.label = data.vault;
      const map = new Map();
      for (const f of data.files) map.set(f.path, f);
      return { name: data.vault, files: map };
    }

    async write(relPath, content) {
      const res = await fetch('/api/note', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: relPath, content }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Save failed');
    }
  }

  // ── Browser folder source (File System Access API) ──────────────────

  const supportsFolderPicker = () => typeof window.showDirectoryPicker === 'function';

  class FolderSource {
    constructor(handle) {
      this.kind = 'folder';
      this.handle = handle;
      this.label = handle.name;
    }

    async load(onProgress) {
      const files = new Map();
      let count = 0;
      const scan = async (dirHandle, prefix) => {
        for await (const entry of dirHandle.values()) {
          if (isIgnored(entry.name)) continue;
          const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (entry.kind === 'directory') {
            await scan(entry, relPath);
          } else if (entry.name.toLowerCase().endsWith('.md')) {
            try {
              const file = await entry.getFile();
              files.set(relPath, { path: relPath, mtime: file.lastModified, content: await file.text() });
              count += 1;
              if (onProgress && count % 100 === 0) onProgress(count);
            } catch {
              /* unreadable - skip */
            }
          }
        }
      };
      await scan(this.handle, '');
      return { name: this.handle.name, files };
    }

    async write(relPath, content) {
      const parts = relPath.split('/');
      let dir = this.handle;
      for (let i = 0; i < parts.length - 1; i++) {
        dir = await dir.getDirectoryHandle(parts[i], { create: true });
      }
      const fileHandle = await dir.getFileHandle(parts[parts.length - 1], { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(content);
      await writable.close();
    }
  }

  async function pickFolder() {
    const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
    await saveHandle(handle);
    return new FolderSource(handle);
  }

  // ── Remember the picked folder across visits (IndexedDB) ────────────

  const DB_NAME = 'knowledge-hub';
  const STORE = 'handles';

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idb(mode, fn) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
    });
  }

  const saveHandle = (handle) => idb('readwrite', (s) => s.put(handle, 'vault')).catch(() => {});
  const loadHandle = () => idb('readonly', (s) => s.get('vault')).catch(() => null);
  const clearHandle = () => idb('readwrite', (s) => s.delete('vault')).catch(() => {});

  /** Re-open a remembered folder; returns FolderSource or null. */
  async function restoreFolder() {
    const handle = await loadHandle();
    if (!handle) return null;
    try {
      let perm = await handle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') perm = await handle.requestPermission({ mode: 'readwrite' });
      if (perm !== 'granted') return null;
      return new FolderSource(handle);
    } catch {
      return null;
    }
  }

  const rememberedFolderName = async () => (await loadHandle())?.name || null;

  return {
    serverStatus, ServerSource, FolderSource,
    supportsFolderPicker, pickFolder, restoreFolder, rememberedFolderName, clearHandle,
  };
})();
