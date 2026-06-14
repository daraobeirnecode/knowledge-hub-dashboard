/**
 * AI answer engine — pluggable, private-by-default.
 *
 * Retrieval (finding the relevant notes) is always local (VaultEngine.retrieve).
 * Only the ANSWER generation has a backend choice:
 *   - 'local'  : extractive digest of retrieved passages — no network, no LLM.
 *   - 'ollama' : a model running locally via Ollama (http://localhost:11434).
 *                Stays on the machine.
 *   - 'api'    : bring-your-own-key to Anthropic or any OpenAI-compatible API.
 *                Sends ONLY the retrieved snippets + question to that provider
 *                (opt-in; the key is stored locally and used only for the call).
 *
 * The key never goes anywhere except directly to the provider you configured.
 */
const AI = (() => {
  'use strict';

  const CFG_KEY = 'khub-ai';
  const DEFAULTS = {
    backend: 'local',
    ollamaUrl: 'http://localhost:11434',
    ollamaModel: 'llama3.1',
    provider: 'anthropic',          // 'anthropic' | 'openai'
    apiKey: '',
    apiModel: 'claude-sonnet-4-6',
    apiBaseUrl: '',                 // optional override for OpenAI-compatible hosts
  };

  function getConfig() {
    try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(CFG_KEY) || '{}') }; }
    catch { return { ...DEFAULTS }; }
  }
  function setConfig(patch) {
    localStorage.setItem(CFG_KEY, JSON.stringify({ ...getConfig(), ...patch }));
  }

  // Build the grounded prompt from retrieved note passages.
  function buildContext(hits) {
    return hits.map((h, i) => `[${i + 1}] Note: "${h.name}"\n${h.passage}`).join('\n\n');
  }
  const SYSTEM = 'You answer questions strictly from the user\'s personal notes provided below. '
    + 'Be concise and concrete. Cite the note titles you used inline in square brackets, e.g. [Note Title]. '
    + 'If the notes do not contain the answer, say so plainly rather than guessing.';

  function userPrompt(question, hits) {
    return `${SYSTEM}\n\n=== NOTES ===\n${buildContext(hits)}\n\n=== QUESTION ===\n${question}`;
  }

  // ── Local extractive digest (no LLM) ──────────────────────────────────
  function localDigest(question, hits) {
    if (!hits.length) return { text: 'No notes matched that question. Try different words, or rescan the vault.', backend: 'local' };
    const lines = [
      `Here's what your notes say about **"${question.trim()}"** — ${hits.length} relevant ${hits.length === 1 ? 'note' : 'notes'}:`,
      '',
    ];
    hits.forEach((h) => {
      lines.push(`**[${h.name}]** — ${h.passage}`);
      lines.push('');
    });
    lines.push('_Local digest (no AI model). Switch the answer engine in ⚙ to get a synthesized answer._');
    return { text: lines.join('\n'), backend: 'local' };
  }

  // ── Ollama (local model) ──────────────────────────────────────────────
  async function askOllama(question, hits, cfg) {
    const res = await fetch(`${cfg.ollamaUrl.replace(/\/$/, '')}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: cfg.ollamaModel,
        stream: false,
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: `=== NOTES ===\n${buildContext(hits)}\n\n=== QUESTION ===\n${question}` },
        ],
      }),
    });
    if (!res.ok) throw new Error(`Ollama ${res.status} — is it running? (ollama serve)`);
    const data = await res.json();
    return { text: data.message?.content || '(empty response)', backend: `ollama:${cfg.ollamaModel}` };
  }

  // ── Bring-your-own-key API ────────────────────────────────────────────
  async function askAnthropic(question, hits, cfg) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': cfg.apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: cfg.apiModel,
        max_tokens: 1024,
        system: SYSTEM,
        messages: [{ role: 'user', content: `=== NOTES ===\n${buildContext(hits)}\n\n=== QUESTION ===\n${question}` }],
      }),
    });
    if (!res.ok) throw new Error(`Anthropic ${res.status}: ${(await res.text()).slice(0, 160)}`);
    const data = await res.json();
    return { text: (data.content || []).map((c) => c.text).join('') || '(empty)', backend: `claude:${cfg.apiModel}` };
  }

  async function askOpenAI(question, hits, cfg) {
    const base = (cfg.apiBaseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({
        model: cfg.apiModel,
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: `=== NOTES ===\n${buildContext(hits)}\n\n=== QUESTION ===\n${question}` },
        ],
      }),
    });
    if (!res.ok) throw new Error(`API ${res.status}: ${(await res.text()).slice(0, 160)}`);
    const data = await res.json();
    return { text: data.choices?.[0]?.message?.content || '(empty)', backend: `${cfg.provider}:${cfg.apiModel}` };
  }

  /** Dispatch to the configured backend. hits = engine.retrieve(question). */
  async function answer(question, hits) {
    const cfg = getConfig();
    if (cfg.backend === 'ollama') return askOllama(question, hits, cfg);
    if (cfg.backend === 'api') {
      if (!cfg.apiKey) throw new Error('No API key set — open ⚙ AI settings.');
      return cfg.provider === 'anthropic' ? askAnthropic(question, hits, cfg) : askOpenAI(question, hits, cfg);
    }
    return localDigest(question, hits);
  }

  const backendLabel = () => {
    const c = getConfig();
    if (c.backend === 'ollama') return `Ollama (${c.ollamaModel})`;
    if (c.backend === 'api') return c.provider === 'anthropic' ? `Claude (${c.apiModel})` : `${c.provider} (${c.apiModel})`;
    return 'Local digest';
  };

  return { getConfig, setConfig, answer, backendLabel, DEFAULTS };
})();
