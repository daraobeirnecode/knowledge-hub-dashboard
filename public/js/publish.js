/**
 * Publish — turn a note or a collection into ONE self-contained .html file.
 *
 * The output has no external dependencies and works offline / on any static
 * host. With a password the note data is genuinely AES-GCM encrypted (key
 * derived from the password via PBKDF2) — the ciphertext lives in the file and
 * only the password decrypts it in the viewer's browser. No server involved.
 */
const Publish = (() => {
  'use strict';

  const enc = new TextEncoder();

  function bytesToB64(bytes) {
    let s = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return btoa(s);
  }

  async function deriveKey(password, salt) {
    const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: 150000, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
    );
  }

  async function buildPayload(json, password) {
    if (!password) return { enc: false, payload: bytesToB64(enc.encode(json)) };
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(password, salt);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(json));
    return { enc: true, payload: bytesToB64(new Uint8Array(ct)), salt: bytesToB64(salt), iv: bytesToB64(iv) };
  }

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** notes: [{slug, name, html}] (html already sanitized + internal links rewritten). */
  async function generate({ title, notes, password }) {
    const data = await buildPayload(JSON.stringify({ title, notes }), password);
    // data is embedded as a JSON string; close-tag-safe.
    const dataJson = JSON.stringify(data).replace(/</g, '\\u003c');
    return TEMPLATE
      .replace(/__TITLE__/g, esc(title || 'Shared notes'))
      .replace('__ENCRYPTED__', String(data.enc))
      .replace('__DATA__', dataJson);
  }

  // The published page: shell + styles + runtime. Placeholders filled above.
  const TEMPLATE = `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>__TITLE__</title>
<style>
  :root { --bg:#f6f8fb; --card:#fff; --line:#e3e8f0; --text:#1c2533; --dim:#5a6478; --accent:#4f5ed6; --accent-soft:rgba(79,94,214,.1); }
  @media (prefers-color-scheme: dark) { :root { --bg:#0e1116; --card:#151a22; --line:#232b3a; --text:#dde3ee; --dim:#8b95ab; --accent:#8b9bff; --accent-soft:rgba(124,140,248,.16); } }
  * { box-sizing:border-box; } html,body { margin:0; height:100%; }
  body { background:var(--bg); color:var(--text); font:15px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,sans-serif; }
  .wrap { display:flex; height:100vh; }
  .side { width:300px; flex-shrink:0; background:var(--card); border-right:1px solid var(--line); display:flex; flex-direction:column; }
  .side h1 { font-size:16px; margin:0; padding:18px 18px 10px; font-weight:700; }
  .side .meta { font-size:11.5px; color:var(--dim); padding:0 18px 10px; }
  .side input { margin:0 14px 10px; padding:8px 11px; border:1px solid var(--line); border-radius:8px; background:var(--bg); color:var(--text); font:inherit; font-size:13px; outline:none; }
  .nav { overflow-y:auto; padding:0 8px 20px; }
  .nav a { display:block; padding:7px 11px; border-radius:7px; color:var(--text); text-decoration:none; font-size:13.5px; cursor:pointer; }
  .nav a:hover { background:var(--accent-soft); }
  .nav a.active { background:var(--accent-soft); color:var(--accent); font-weight:600; }
  .main { flex:1; overflow-y:auto; }
  .doc { max-width:760px; margin:0 auto; padding:46px 40px 90px; }
  .doc h1,.doc h2,.doc h3 { line-height:1.3; font-weight:700; margin:1.5em 0 .5em; }
  .doc h1 { font-size:26px; border-bottom:1px solid var(--line); padding-bottom:10px; }
  .doc a { color:var(--accent); }
  .doc a.xref { background:var(--accent-soft); padding:1px 6px; border-radius:5px; text-decoration:none; }
  .doc code { background:var(--accent-soft); padding:2px 6px; border-radius:5px; font-size:.88em; }
  .doc pre { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:14px; overflow-x:auto; }
  .doc pre code { background:none; padding:0; }
  .doc blockquote { border-left:3px solid var(--accent); margin:1em 0; padding:6px 16px; color:var(--dim); background:var(--card); border-radius:0 8px 8px 0; }
  .doc table { border-collapse:collapse; width:100%; } .doc th,.doc td { border:1px solid var(--line); padding:7px 11px; }
  .doc img { max-width:100%; border-radius:8px; }
  .gate { height:100vh; display:flex; align-items:center; justify-content:center; }
  .gate-card { background:var(--card); border:1px solid var(--line); border-radius:16px; padding:34px 38px; width:360px; max-width:90vw; text-align:center; }
  .gate-card h2 { margin:0 0 6px; font-size:19px; } .gate-card p { color:var(--dim); font-size:13px; margin:0 0 18px; }
  .gate-card input { width:100%; padding:11px 13px; border:1px solid var(--line); border-radius:9px; background:var(--bg); color:var(--text); font:inherit; outline:none; }
  .gate-card button { margin-top:12px; width:100%; padding:11px; border:none; border-radius:9px; background:var(--accent); color:#fff; font:inherit; font-weight:600; cursor:pointer; }
  .gate-err { color:#e0556b; font-size:12.5px; margin-top:10px; min-height:16px; }
  .badge { position:fixed; bottom:12px; right:14px; font-size:11px; color:var(--dim); }
  @media (max-width:760px){ .side{display:none} .doc{padding:30px 20px} }
</style></head>
<body>
<div id="app"></div>
<script id="payload" type="application/json">__DATA__</script>
<script>
(function(){
  var ENC = __ENCRYPTED__;
  var D = JSON.parse(document.getElementById('payload').textContent);
  function fromB64(s){ var b=atob(s), a=new Uint8Array(b.length); for(var i=0;i<b.length;i++)a[i]=b.charCodeAt(i); return a; }
  async function deriveKey(pw, salt){
    var base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2',salt:salt,iterations:150000,hash:'SHA-256'}, base, {name:'AES-GCM',length:256}, false, ['decrypt']);
  }
  async function decrypt(pw){
    var key = await deriveKey(pw, fromB64(D.salt));
    var pt = await crypto.subtle.decrypt({name:'AES-GCM', iv:fromB64(D.iv)}, key, fromB64(D.payload));
    return new TextDecoder().decode(pt);
  }
  function plain(){ return new TextDecoder().decode(fromB64(D.payload)); }
  function render(data){
    var app=document.getElementById('app');
    app.innerHTML='<div class="wrap"><aside class="side"><h1>'+escapeHtml(data.title)+'</h1>'+
      '<div class="meta">'+data.notes.length+' note'+(data.notes.length>1?'s':'')+' · read-only</div>'+
      '<input id="q" placeholder="Filter…" /><nav class="nav" id="nav"></nav></aside>'+
      '<main class="main"><div class="doc" id="doc"></div></main></div>'+
      '<div class="badge">Published with Knowledge Hub</div>';
    var nav=document.getElementById('nav'), doc=document.getElementById('doc');
    function show(slug){
      var n=data.notes.find(function(x){return x.slug===slug})||data.notes[0];
      doc.innerHTML='<h1>'+escapeHtml(n.name)+'</h1>'+n.html;
      [].forEach.call(nav.children,function(a){a.className=a.dataset.slug===n.slug?'active':''});
      doc.querySelectorAll('a.xref').forEach(function(a){
        a.addEventListener('click',function(e){e.preventDefault();location.hash=a.getAttribute('data-slug');});
      });
      document.querySelector('.main').scrollTop=0;
    }
    data.notes.forEach(function(n){
      var a=document.createElement('a'); a.textContent=n.name; a.dataset.slug=n.slug;
      a.href='#'+n.slug; nav.appendChild(a);
    });
    window.addEventListener('hashchange',function(){show(location.hash.slice(1));});
    document.getElementById('q').addEventListener('input',function(e){
      var v=e.target.value.toLowerCase();
      [].forEach.call(nav.children,function(a){a.style.display=a.textContent.toLowerCase().indexOf(v)>=0?'':'none';});
    });
    show(location.hash.slice(1)||data.notes[0].slug);
  }
  function escapeHtml(s){return String(s).replace(/[&<>"']/g,function(c){return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c];});}
  function gate(){
    document.getElementById('app').innerHTML='<div class="gate"><div class="gate-card"><h2>🔒 Protected</h2>'+
      '<p>Enter the password to read these notes.</p><input id="pw" type="password" autofocus />'+
      '<button id="go">Unlock</button><div class="gate-err" id="err"></div></div></div>';
    function attempt(){
      decrypt(document.getElementById('pw').value).then(function(json){ render(JSON.parse(json)); })
        .catch(function(){ document.getElementById('err').textContent='Wrong password.'; });
    }
    document.getElementById('go').onclick=attempt;
    document.getElementById('pw').addEventListener('keydown',function(e){if(e.key==='Enter')attempt();});
  }
  if(ENC) gate(); else render(JSON.parse(plain()));
})();
</script>
</body></html>`;

  return { generate };
})();
