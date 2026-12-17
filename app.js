// ClientSign — client review page (vanilla JS)
// Live mode: ?t=<share_token>  |  Demo mode: ?demo=1 (works offline, data in localStorage)
(function () {
  var params = new URLSearchParams(location.search);
  var DEMO = params.get('demo') === '1';
  var TOKEN = params.get('t') || '';
  var CFG = window.CLIENTSIGN_CONFIG || {};
  var state = { version: null, project: null, comments: [], prevVersion: null, comparing: false, pendingPin: null, decision: null };

  function $(id) { return document.getElementById(id); }
  function toast(msg) { var t = $('toast'); t.textContent = msg; t.hidden = false; setTimeout(function () { t.hidden = true; }, 2600); }
  function esc(s) { return String(s || '').replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  function sb(path, opts) {
    opts = opts || {};
    return fetch(CFG.SUPABASE_URL + '/rest/v1/' + path, {
      method: opts.method || 'GET',
      headers: { 'apikey': CFG.SUPABASE_ANON, 'Authorization': 'Bearer ' + CFG.SUPABASE_ANON, 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) {
        if (r.status === 404 || t.indexOf('does not exist') !== -1 || t.indexOf('relation') !== -1)
          throw new Error('This review service is not fully set up yet. Please ask your designer to finish the ClientSign setup, then open this link again.');
        throw new Error('The review server returned an error (' + r.status + '). Please try again in a moment.');
      });
      return r.json();
    }).catch(function (e) {
      if (e && e.message && (e.message.indexOf('not fully set up') !== -1 || e.message.indexOf('review server') !== -1)) throw e;
      throw new Error('Could not reach the review server. Check your connection and try again.');
    });
  }

  // ---------- Demo data: draw a sample poster with canvas ----------
  function demoPoster(variant) {
    var c = document.createElement('canvas'); c.width = 900; c.height = 1125;
    var x = c.getContext('2d');
    var g = x.createLinearGradient(0, 0, 900, 1125);
    if (variant === 1) { g.addColorStop(0, '#7c2d12'); g.addColorStop(1, '#431407'); }
    else { g.addColorStop(0, '#312e81'); g.addColorStop(1, '#1e1b4b'); }
    x.fillStyle = g; x.fillRect(0, 0, 900, 1125);
    x.fillStyle = '#f59e0b'; x.beginPath(); x.arc(450, 330, 150, 0, 7); x.fill();
    x.fillStyle = '#fff7ed'; x.font = 'bold 92px sans-serif'; x.textAlign = 'center';
    x.fillText('KOPI SENJA', 450, 600);
    x.font = '44px sans-serif'; x.fillStyle = '#e0e7ff';
    x.fillText(variant === 1 ? 'Promo Minggu Ini' : 'Promo Spesial — 50% OFF', 450, 680);
    x.fillStyle = variant === 1 ? '#b45309' : '#16a34a';
    var bx = 275, by = variant === 1 ? 760 : 790;
    x.beginPath(); x.roundRect(bx, by, 350, 96, 48); x.fill();
    x.fillStyle = '#ffffff'; x.font = 'bold 40px sans-serif';
    x.fillText(variant === 1 ? 'Order Now' : 'Order via WhatsApp', 450, by + 62);
    x.font = '30px sans-serif'; x.fillStyle = '#c7d2fe';
    x.fillText('Jl. Melati No. 8 · Open 08.00–22.00', 450, 1020);
    return c.toDataURL('image/png');
  }
  function demoLoad() {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem('clientsign_demo') || 'null'); } catch (e) {}
    state.project = { id: 'demo', name: 'Kopi Senja — Instagram Promo' };
    state.version = { id: 'demo-v2', version_no: 2, label: 'Revision', status: (saved && saved.status) || 'pending', image_data: demoPoster(2), created_at: new Date().toISOString() };
    state.prevVersion = { version_no: 1, label: 'Draft', image_data: demoPoster(1) };
    state.comments = (saved && saved.comments) || [
      { id: 'd1', x: 50, y: 60, author: 'Sarah', body: 'The new headline is much clearer. Thank you!', created_at: new Date().toISOString() }
    ];
    render();
  }
  function demoSave() {
    try { localStorage.setItem('clientsign_demo', JSON.stringify({ status: state.version.status, comments: state.comments })); } catch (e) {}
  }

  // ---------- Live load ----------
  function liveLoad() {
    if (!TOKEN) { $('hintText').textContent = 'This link is missing its review token. Please ask your designer for a new link — or open ?demo=1 to preview ClientSign.'; return; }
    sb('cs_versions?share_token=eq.' + encodeURIComponent(TOKEN) + '&select=*').then(function (rows) {
      if (!rows.length) throw new Error('Review link not found. It may have been replaced by a newer version.');
      state.version = rows[0];
      return sb('cs_projects?id=eq.' + state.version.project_id + '&select=*').then(function (ps) {
        state.project = ps[0] || { name: 'Design review' };
        return sb('cs_versions?project_id=eq.' + state.version.project_id + '&version_no=lt.' + state.version.version_no + '&select=version_no,label,image_data&order=version_no.desc&limit=1');
      }).then(function (prev) {
        state.prevVersion = prev.length ? prev[0] : null;
        return sb('cs_comments?version_id=eq.' + state.version.id + '&select=*&order=created_at.asc');
      }).then(function (comments) { state.comments = comments; render(); });
    }).catch(function (e) { $('hintText').textContent = e.message; });
  }

  // ---------- Render ----------
  function render() {
    var v = state.version;
    $('projectTitle').textContent = state.project.name || 'Your design is ready';
    var chip = $('versionChip');
    chip.textContent = v.status === 'approved' ? 'Final · Approved' : v.label;
    chip.className = 'chip ' + (v.status === 'approved' || v.label === 'Final' ? 'chip-final' : v.label === 'Revision' ? 'chip-revision' : 'chip-draft');
    $('versionText').textContent = 'Version ' + v.version_no + (state.prevVersion ? ' · revised from v' + state.prevVersion.version_no : '');
    $('designImg').src = v.image_data;
    if (state.prevVersion) { $('compareBtn').hidden = false; $('designImgBefore').src = state.prevVersion.image_data; }
    renderStatus(); renderPins(); renderComments();
    if (v.status === 'approved') showProof();
  }
  function renderStatus() {
    var b = $('statusBanner'), v = state.version;
    if (v.status === 'approved') { b.hidden = false; b.className = 'status-banner approved'; b.textContent = '✓ This version has been approved. Thank you!'; $('actionBar').style.display = 'none'; $('tapHint').hidden = true; }
    else if (v.status === 'revision') { b.hidden = false; b.className = 'status-banner revision'; b.textContent = 'Revision requested — your designer will send an updated version. You can still add comments below.'; }
    else { b.hidden = true; }
  }
  function renderPins() {
    $('pins').innerHTML = state.comments.map(function (c, i) {
      return '<div class="pin" data-i="' + i + '" style="left:' + c.x + '%;top:' + c.y + '%"><div class="dot"><span class="num">' + (i + 1) + '</span></div></div>';
    }).join('');
    Array.prototype.forEach.call(document.querySelectorAll('.pin'), function (p) {
      p.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var card = document.querySelectorAll('.comment')[+p.dataset.i];
        if (card) { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); card.classList.add('flash'); setTimeout(function () { card.classList.remove('flash'); }, 1400); }
      });
    });
    if (state.comments.length) $('tapHint').hidden = true;
  }
  function renderComments() {
    $('commentCount').textContent = state.comments.length ? '(' + state.comments.length + ')' : '';
    $('noComments').style.display = state.comments.length ? 'none' : 'block';
    $('commentList').querySelectorAll('.comment').forEach(function (n) { n.remove(); });
    state.comments.forEach(function (c, i) {
      var d = document.createElement('div'); d.className = 'comment';
      d.innerHTML = '<div class="badge">' + (i + 1) + '</div><div><b>' + esc(c.author) + '</b> <time>' + new Date(c.created_at).toLocaleString() + '</time><p>' + esc(c.body) + '</p></div>';
      $('commentList').appendChild(d);
    });
  }
  function showProof() {
    $('proofCard').hidden = false;
    $('proofThumb').src = state.version.image_data;
    var name = state.approverName || 'Client';
    $('proofText').innerHTML = '<b>' + esc(name) + '</b> approved <b>Version ' + state.version.version_no + '</b> of “' + esc(state.project.name) + '” on ' + new Date().toLocaleString() + '.';
  }

  // ---------- Interactions ----------
  $('stage').addEventListener('click', function (ev) {
    if (state.comparing) return;
    if (state.version && state.version.status === 'approved') return;
    var r = $('stage').getBoundingClientRect();
    var x = ((ev.clientX - r.left) / r.width) * 100;
    var y = ((ev.clientY - r.top) / r.height) * 100;
    state.pendingPin = { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
    $('sheetTitle').textContent = 'Add a comment here';
    $('sheetBackdrop').hidden = false;
    setTimeout(function () { $('commentBody').focus(); }, 60);
  });
  $('sheetClose').onclick = function () { $('sheetBackdrop').hidden = true; };
  $('commentSave').onclick = function () {
    var name = $('commentName').value.trim() || 'Client';
    var body = $('commentBody').value.trim();
    if (!body) { toast('Please write a comment first'); return; }
    var c = { x: state.pendingPin.x, y: state.pendingPin.y, author: name, body: body, created_at: new Date().toISOString() };
    var done = function () {
      state.comments.push(c); renderPins(); renderComments();
      $('sheetBackdrop').hidden = true; $('commentBody').value = '';
      toast('Comment posted ✓');
    };
    if (DEMO) { demoSaveSoon(c); done(); }
    else sb('cs_comments', { method: 'POST', body: { version_id: state.version.id, x: c.x, y: c.y, author: name, body: body } }).then(done).catch(function (e) { toast(e.message); });
  };
  function demoSaveSoon() { setTimeout(demoSave, 0); }

  function openDecision(kind) {
    state.decision = kind;
    $('decisionTitle').textContent = kind === 'approved' ? 'Approve this design?' : 'Request a revision?';
    $('decisionText').textContent = kind === 'approved'
      ? 'Your approval will be recorded with Version ' + state.version.version_no + ' and the current time. Your designer will see this as the final approved version.'
      : 'Your designer will be told a revision is needed. Tip: tap the design to pin exactly what should change.';
    var btn = $('decisionConfirm');
    btn.textContent = kind === 'approved' ? '✓ Yes, approve' : 'Send revision request';
    btn.className = 'btn full ' + (kind === 'approved' ? 'btn-approve' : 'btn-revision');
    $('decisionBackdrop').hidden = false;
  }
  $('approveBtn').onclick = function () { openDecision('approved'); };
  $('revisionBtn').onclick = function () { openDecision('revision'); };
  $('decisionClose').onclick = function () { $('decisionBackdrop').hidden = true; };
  $('decisionConfirm').onclick = function () {
    var name = $('decisionName').value.trim();
    if (!name) { toast('Please enter your name'); return; }
    var kind = state.decision;
    var done = function () {
      state.version.status = kind; state.approverName = name;
      $('decisionBackdrop').hidden = true;
      render();
      if (kind === 'approved') { showProof(); $('proofCard').scrollIntoView({ behavior: 'smooth' }); toast('Approved ✓ Thank you!'); }
      else toast('Revision request sent ✓');
      if (DEMO) demoSave();
    };
    if (DEMO) { done(); return; }
    sb('cs_approvals', { method: 'POST', body: { version_id: state.version.id, client_name: name, decision: kind } })
      .then(function () { return sb('cs_versions?id=eq.' + state.version.id, { method: 'PATCH', body: { status: kind } }); })
      .then(done).catch(function (e) { toast(e.message); });
  };

  // Compare slider
  $('compareBtn').onclick = function () {
    state.comparing = !state.comparing;
    $('designImgBefore').hidden = !state.comparing;
    $('compareLine').hidden = !state.comparing;
    $('compareBar').hidden = !state.comparing;
    $('pins').style.display = state.comparing ? 'none' : 'block';
    this.textContent = state.comparing ? '✕ Exit compare' : '⇄ Compare with previous version';
    if (state.comparing) applyCompare(50);
  };
  function applyCompare(val) {
    $('designImgBefore').style.clipPath = 'inset(0 ' + (100 - val) + '% 0 0)';
    $('compareLine').style.left = val + '%';
  }
  $('compareSlider').addEventListener('input', function () { applyCompare(+this.value); });

  $('zoomBtn').onclick = function () {
    var s = $('stage'); s.classList.toggle('zoomed');
    this.textContent = s.classList.contains('zoomed') ? '🔍 Fit screen' : '🔍 Zoom';
  };

  var savedName = '';
  try { savedName = localStorage.getItem('clientsign_name') || ''; } catch (e) {}
  if (savedName) { $('commentName').value = savedName; $('decisionName').value = savedName; }
  ['commentName', 'decisionName'].forEach(function (id) {
    $(id).addEventListener('change', function () { try { localStorage.setItem('clientsign_name', this.value.trim()); } catch (e) {} });
  });

  if (DEMO) demoLoad(); else liveLoad();
})();
