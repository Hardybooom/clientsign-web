// ClientSign Studio — designer page (vanilla JS)
// Upload a design image -> create project+version in Supabase -> client link.
// Projects created in this browser are remembered in localStorage.
(function () {
  var CFG = window.CLIENTSIGN_CONFIG || {};
  var LS_PROJECTS = 'clientsign_designer_projects';
  var LS_KEY = 'clientsign_gemini_key';
  var state = {
    file: null, img: null, origW: 0, origH: 0, origSize: 0,
    dataUrl: '', outW: 0, outH: 0,
    targetProjectId: null, targetProjectName: '',
    lastLink: '', lastVersionNo: 0, lastProjectName: ''
  };

  function $(id) { return document.getElementById(id); }
  function toast(msg) { var t = $('toast'); t.textContent = msg; t.hidden = false; setTimeout(function () { t.hidden = true; }, 2600); }
  function esc(s) { return String(s || '').replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmtKB(bytes) { return bytes < 1024 ? bytes + ' B' : bytes < 1048576 ? Math.round(bytes / 1024) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB'; }

  function sb(path, opts) {
    opts = opts || {};
    return fetch(CFG.SUPABASE_URL + '/rest/v1/' + path, {
      method: opts.method || 'GET',
      headers: { 'apikey': CFG.SUPABASE_ANON, 'Authorization': 'Bearer ' + CFG.SUPABASE_ANON, 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) {
        if (r.status === 404 || t.indexOf('does not exist') !== -1 || t.indexOf('relation') !== -1)
          throw new Error('ClientSign database is not set up yet. The owner needs to run setup.sql in Supabase once, then try again.');
        throw new Error('Server error (' + r.status + '). Please try again in a moment.');
      });
      return r.json();
    }).catch(function (e) {
      if (e && e.message && (e.message.indexOf('not set up') !== -1 || e.message.indexOf('Server error') !== -1)) throw e;
      throw new Error('Could not reach the server. Check your connection and try again.');
    });
  }
  function token() {
    var a = new Uint8Array(16); crypto.getRandomValues(a);
    return Array.from(a).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  function clientBase() {
    // Client review page sits next to this page (index.html in the same folder).
    return location.href.split('?')[0].replace(/designer\.html$/, 'index.html');
  }

  // ---------- Image handling ----------
  function loadImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('That file could not be read as an image. Try a PNG or JPG (HEIC photos from iPhone need converting first).')); };
      img.src = url;
    });
  }
  function compress(img) {
    var scale = Math.min(1, 1400 / img.naturalWidth);
    var w = Math.max(1, Math.round(img.naturalWidth * scale));
    var h = Math.max(1, Math.round(img.naturalHeight * scale));
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var x = c.getContext('2d');
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, w, h); // flatten transparency for JPEG
    x.drawImage(img, 0, 0, w, h);
    return { dataUrl: c.toDataURL('image/jpeg', 0.85), w: w, h: h, canvas: c };
  }

  // Rough pixel-based pre-send checks (honest estimates, run locally).
  function pixelStats(canvas) {
    var sw = 120, sh = Math.max(1, Math.round(canvas.height * 120 / canvas.width));
    var c = document.createElement('canvas'); c.width = sw; c.height = sh;
    var x = c.getContext('2d'); x.drawImage(canvas, 0, 0, sw, sh);
    var d = x.getImageData(0, 0, sw, sh).data;
    var lum = [], sum = 0, grad = 0, n = 0;
    for (var i = 0; i < d.length; i += 4) { var l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; lum.push(l); sum += l; }
    var mean = sum / lum.length, varSum = 0;
    for (var j = 0; j < lum.length; j++) varSum += (lum[j] - mean) * (lum[j] - mean);
    var std = Math.sqrt(varSum / lum.length);
    for (var y = 0; y < sh; y++) for (var xx = 1; xx < sw; xx++) { grad += Math.abs(lum[y * sw + xx] - lum[y * sw + xx - 1]); n++; }
    return { mean: mean, std: std, sharp: n ? grad / n : 0 };
  }
  function runChecks() {
    var checks = [];
    var w = state.origW, h = state.origH;
    if (w >= 1080) checks.push({ s: 'pass', label: 'Resolution looks sharp', detail: w + ' × ' + h + ' px — crisp on client phones.' });
    else if (w >= 720) checks.push({ s: 'warn', label: 'Resolution is acceptable', detail: w + ' × ' + h + ' px. Fine for review, but export at 1080px+ wide for a crisper final.' });
    else checks.push({ s: 'fail', label: 'Image is small — may look blurry', detail: w + ' × ' + h + ' px (under 720px wide). Export a bigger version so your client can read small text.' });
    var ratio = (w / h).toFixed(2);
    var shape = w > h ? 'landscape' : w < h ? 'portrait' : 'square';
    checks.push({ s: 'pass', label: 'Format: ' + shape + ' (' + ratio + ':1)', detail: 'Clients review on phones — portrait or square usually fills the screen best.' });
    var approxBytes = Math.round(state.dataUrl.length * 0.75);
    checks.push({ s: approxBytes < 900000 ? 'pass' : 'warn', label: 'Upload size ' + fmtKB(approxBytes), detail: 'Compressed from ' + fmtKB(state.origSize) + ' to max 1400px wide so the link opens fast on mobile data.' });
    var st = pixelStats(state._canvas);
    if (st.sharp < 3.2) checks.push({ s: 'warn', label: 'Image looks soft', detail: 'Edges look smooth/blurry in this rough check. If text matters, export at higher resolution.' });
    else checks.push({ s: 'pass', label: 'Edges look defined', detail: 'Rough sharpness check passed — text and shapes should stay readable.' });
    if (st.mean < 45) checks.push({ s: 'warn', label: 'Design is very dark', detail: 'Dark designs can lose detail on bright phone screens outdoors. Check contrast of your text.' });
    else if (st.mean > 225) checks.push({ s: 'warn', label: 'Design is very bright', detail: 'Very light designs can wash out on phones. Make sure text contrast is strong.' });
    else checks.push({ s: 'pass', label: 'Brightness is balanced', detail: 'Overall brightness sits in a comfortable range for phone viewing.' });
    if (st.std < 22) checks.push({ s: 'warn', label: 'Low contrast overall', detail: 'Colors sit close together — headlines may not pop. Consider stronger contrast between text and background.' });
    else checks.push({ s: 'pass', label: 'Contrast looks healthy', detail: 'Good spread between light and dark areas.' });
    $('checkList').innerHTML = checks.map(function (c) {
      var ico = c.s === 'pass' ? '✓' : c.s === 'warn' ? '!' : '✕';
      return '<div class="check"><div class="ico ' + c.s + '">' + ico + '</div><div><b>' + esc(c.label) + '</b><small>' + esc(c.detail) + '</small></div></div>';
    }).join('');
    $('localChecks').hidden = false;
  }

  function onFile(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) { toast('Please choose an image file (PNG or JPG)'); return; }
    state.file = file; state.origSize = file.size;
    loadImage(file).then(function (img) {
      state.img = img; state.origW = img.naturalWidth; state.origH = img.naturalHeight;
      var out = compress(img);
      state.dataUrl = out.dataUrl; state.outW = out.w; state.outH = out.h; state._canvas = out.canvas;
      $('previewImg').src = out.dataUrl;
      $('previewMeta').textContent = file.name + ' · ' + state.origW + ' × ' + state.origH + ' px · ' + fmtKB(file.size) + ' → sent as ' + out.w + ' × ' + out.h + ' JPEG';
      $('previewWrap').hidden = false;
      $('dropzone').hidden = true;
      if (!$('projectName').value.trim() && !state.targetProjectId) {
        $('projectName').value = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
      }
      runChecks();
      $('sendBtn').disabled = false;
      $('aiBtn').disabled = false;
      $('projectCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }).catch(function (e) { toast(e.message); });
  }

  $('fileInput').addEventListener('change', function () { onFile(this.files[0]); this.value = ''; });
  $('changeImgBtn').onclick = function () { $('fileInput').click(); };
  var dz = $('dropzone');
  ['dragover', 'dragenter'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('drag'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('drag'); }); });
  dz.addEventListener('drop', function (e) { if (e.dataTransfer.files.length) onFile(e.dataTransfer.files[0]); });

  // ---------- Projects remembered in this browser ----------
  function loadLocalProjects() {
    try { return JSON.parse(localStorage.getItem(LS_PROJECTS) || '[]'); } catch (e) { return []; }
  }
  function saveLocalProjects(list) { try { localStorage.setItem(LS_PROJECTS, JSON.stringify(list)); } catch (e) {} }
  function rememberProject(id, name) {
    var list = loadLocalProjects();
    if (!list.some(function (p) { return p.id === id; })) { list.unshift({ id: id, name: name }); saveLocalProjects(list); }
  }

  // ---------- Send ----------
  $('sendBtn').onclick = function () {
    var err = $('sendErr'); err.hidden = true;
    if (!state.dataUrl) { toast('Choose a design image first'); return; }
    var btn = $('sendBtn'); btn.disabled = true; btn.textContent = 'Creating your client link…';
    var label = $('versionLabel').value;
    var name = $('projectName').value.trim() || state.targetProjectName || 'Design review';
    var getProject = state.targetProjectId
      ? Promise.resolve([{ id: state.targetProjectId }])
      : sb('cs_projects', { method: 'POST', body: { name: name } });
    getProject.then(function (rows) {
      var pid = rows[0].id;
      rememberProject(pid, name);
      return sb('cs_versions?project_id=eq.' + pid + '&select=version_no&order=version_no.desc&limit=1').then(function (vs) {
        var vno = (vs.length ? vs[0].version_no : 0) + 1;
        var tk = token();
        return sb('cs_versions', { method: 'POST', body: { project_id: pid, version_no: vno, label: label, image_data: state.dataUrl, share_token: tk, status: 'pending' } })
          .then(function () { return { pid: pid, vno: vno, tk: tk }; });
      });
    }).then(function (r) {
      state.lastLink = clientBase() + '?t=' + r.tk;
      state.lastVersionNo = r.vno; state.lastProjectName = name;
      var lb = $('linkBox');
      lb.innerHTML = '<b>✓ Version ' + r.vno + ' (' + esc(label) + ') is ready.</b><br>Client link:<br>' + esc(state.lastLink);
      lb.hidden = false;
      $('linkActions').hidden = false;
      $('openLinkBtn').href = state.lastLink;
      $('copyLinkBtn').textContent = 'Copy link'; $('copyWaBtn').textContent = 'Copy WhatsApp message';
      lb.scrollIntoView({ behavior: 'smooth', block: 'center' });
      toast('Client link ready ✓');
      clearTarget();
      renderProjects();
    }).catch(function (e) {
      err.textContent = e.message; err.hidden = false;
    }).finally(function () {
      btn.disabled = false; btn.textContent = 'Create client link →';
    });
  };

  function copyText(text, btn, doneLabel) {
    function ok() { btn.textContent = doneLabel; toast('Copied ✓'); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok).catch(function () { fallback(); });
    else fallback();
    function fallback() {
      var ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta);
      ta.select(); try { document.execCommand('copy'); ok(); } catch (e) { toast('Copy failed — long-press the link to copy it'); }
      ta.remove();
    }
  }
  $('copyLinkBtn').onclick = function () { copyText(state.lastLink, this, 'Copied ✓'); };
  $('copyWaBtn').onclick = function () {
    var msg = 'Hi! Your design draft (Version ' + state.lastVersionNo + ') is ready for review.\n\nTap this link, tap the design to leave comments, then press Approve if it looks good:\n' + state.lastLink;
    copyText(msg, this, 'Copied ✓');
  };

  // ---------- Add-version targeting ----------
  function setTarget(pid, name, nextLabel) {
    state.targetProjectId = pid; state.targetProjectName = name;
    $('projectName').value = name;
    $('versionLabel').value = nextLabel || 'Revision';
    var note = $('addVersionNote');
    note.textContent = 'Adding a new version to “' + name + '”. Your client can compare Before/After on the review page.';
    note.hidden = false;
    $('uploadCard').scrollIntoView({ behavior: 'smooth' });
    toast('Upload the revised design for “' + name + '”');
  }
  function clearTarget() {
    state.targetProjectId = null; state.targetProjectName = '';
    $('addVersionNote').hidden = true;
  }

  // ---------- Project list ----------
  function statusChip(v) {
    if (v.status === 'approved') return '<span class="chip chip-approved">Approved ✓</span>';
    if (v.status === 'revision') return '<span class="chip chip-revisionreq">Revision requested</span>';
    return '<span class="chip chip-pending">Waiting for client</span>';
  }
  function labelChip(l) {
    return '<span class="chip ' + (l === 'Final' ? 'chip-final' : l === 'Revision' ? 'chip-revision' : 'chip-draft') + '">' + esc(l) + '</span>';
  }
  function renderProjects() {
    var el = $('projectList');
    var list = loadLocalProjects();
    if (!list.length) { el.innerHTML = '<p class="muted">No projects yet in this browser. Upload a design above to create your first client link.</p>'; return; }
    el.innerHTML = '<p class="muted">Loading status…</p>';
    var jobs = list.map(function (p) {
      return sb('cs_versions?project_id=eq.' + p.id + '&select=id,version_no,label,status,share_token,created_at&order=version_no.desc').then(function (versions) {
        var ids = versions.map(function (v) { return v.id; });
        var extra = ids.length
          ? Promise.all([
              sb('cs_comments?version_id=in.(' + ids.join(',') + ')&select=version_id'),
              sb('cs_approvals?version_id=in.(' + ids.join(',') + ')&select=version_id,client_name,decision,created_at&order=created_at.desc')
            ])
          : Promise.resolve([[], []]);
        return extra.then(function (r) {
          var counts = {}; r[0].forEach(function (c) { counts[c.version_id] = (counts[c.version_id] || 0) + 1; });
          var appr = {}; r[1].forEach(function (a) { if (!appr[a.version_id]) appr[a.version_id] = a; });
          return { p: p, versions: versions, counts: counts, appr: appr };
        });
      }).catch(function () { return { p: p, versions: null }; });
    });
    Promise.all(jobs).then(function (results) {
      el.innerHTML = results.map(function (r, pi) {
        if (!r.versions) return '<div class="proj"><div class="proj-head"><b>' + esc(r.p.name) + '</b></div><p class="muted small">Could not load status — check your connection and tap Refresh.</p></div>';
        var vers = r.versions.map(function (v) {
          var link = clientBase() + '?t=' + v.share_token;
          var a = r.appr[v.id];
          var who = a ? ' · ' + esc(a.client_name) + ' ' + (a.decision === 'approved' ? 'approved' : 'asked revision') + ' ' + new Date(a.created_at).toLocaleString() : '';
          return '<div class="ver"><div class="ver-info"><b>Version ' + v.version_no + '</b> ' + labelChip(v.label) + '<br>' +
            new Date(v.created_at).toLocaleString() + ' · 💬 ' + (r.counts[v.id] || 0) + who + '</div>' + statusChip(v) + '</div>' +
            '<div class="ver-actions"><button class="tool-btn" data-copy="' + esc(link) + '">Copy link</button>' +
            '<a class="tool-btn link-btn" href="' + esc(link) + '" target="_blank" rel="noopener">Open</a></div>';
        }).join('');
        return '<div class="proj"><div class="proj-head"><b>' + esc(r.p.name) + '</b></div>' + vers +
          '<button class="tool-btn add-ver-btn" data-add="' + pi + '">＋ Send a new version</button></div>';
      }).join('');
      Array.prototype.forEach.call(el.querySelectorAll('[data-copy]'), function (b) {
        b.onclick = function () { copyText(b.dataset.copy, b, 'Copied ✓'); };
      });
      Array.prototype.forEach.call(el.querySelectorAll('[data-add]'), function (b) {
        b.onclick = function () { var p = loadLocalProjects()[+b.dataset.add]; if (p) setTarget(p.id, p.name, 'Revision'); };
      });
    });
  }
  $('refreshBtn').onclick = renderProjects;

  // ---------- AI Critic (BYOK Gemini, same prompt as the Figma plugin) ----------
  try { $('geminiKey').value = localStorage.getItem(LS_KEY) || ''; } catch (e) {}
  $('geminiKey').addEventListener('change', function () { try { localStorage.setItem(LS_KEY, this.value.trim()); } catch (e) {} });
  $('aiBtn').onclick = function () {
    var key = $('geminiKey').value.trim();
    var err = $('aiErr'); err.hidden = true;
    if (!key) { err.textContent = 'Paste your free Gemini API key first (aistudio.google.com → Get API key). Without a key, the pre-send check above still works.'; err.hidden = false; return; }
    if (!state.dataUrl) { err.textContent = 'Upload a design image first.'; err.hidden = false; return; }
    var btn = $('aiBtn'); btn.disabled = true; btn.textContent = 'Asking Gemini…';
    var lang = $('aiLang').value === 'id' ? 'Bahasa Indonesia' : 'English';
    var b64 = state.dataUrl.split(',')[1];
    var prompt = 'You are a senior design critic. Review this design image for a freelance designer before it is sent to a client. Reply in ' + lang + ' with exactly this structure:\nSCORE: <0-100>\nSTRENGTHS: 3 short bullets\nFIX FIRST: 5 prioritized fixes (UI hierarchy, branding consistency, psychology/trust, readability on a phone, CTA clarity)\nCTA SUGGESTION: one improved call-to-action text\nBe specific to what you see. No generic advice.';
    fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=' + encodeURIComponent(key), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: 'image/jpeg', data: b64 } }] }] })
    }).then(function (r) { return r.json(); }).then(function (j) {
      var text = '';
      try { text = j.candidates[0].content.parts.map(function (p) { return p.text || ''; }).join(''); } catch (e) {}
      if (!text) throw new Error((j.error && j.error.message) || 'Empty AI response — check your key/quota.');
      var out = $('aiOut'); out.textContent = text; out.hidden = false;
      out.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }).catch(function (e) {
      var m = (e && e.message) || '';
      err.textContent = (m.indexOf('Failed to fetch') !== -1 || m.indexOf('NetworkError') !== -1)
        ? 'Could not reach Google Gemini. Check your connection, or use the pre-send check above.'
        : m;
      err.hidden = false;
    }).finally(function () { btn.disabled = false; btn.textContent = 'Run AI Critique'; });
  };

  renderProjects();
})();
