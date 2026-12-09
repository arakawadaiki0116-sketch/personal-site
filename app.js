(function () {
  'use strict';

  // v2.0(2026-12-10): 見た目を「曜日ごとの横棒の時間表」に作り直した。保存の形・中継役とのやりとりは前のまま。
  var STORAGE_KEY = 'shiftMemo.v1';
  var UPDATED_KEY = 'shiftMemo.updatedAt';
  var DAY_NAMES = ['日', '月', '火', '水', '木', '金', '土'];
  var MIN = 8 * 60, MAX = 22 * 60, SPAN = MAX - MIN, STEP = 30;

  var $ = function (id) { return document.getElementById(id); };
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtTime(min) { return Math.floor(min / 60) + ':' + pad2(min % 60); } // 保存と画面は 8:00
  function hh(min) { return pad2(Math.floor(min / 60)) + ':' + pad2(min % 60); }   // メッセージは 08:00
  function toMin(label) { var p = String(label).split(':'); return +p[0] * 60 + +p[1]; }
  function validLabel(v) { var m = toMin(v); return /^\d{1,2}:\d{2}$/.test(v) && m >= MIN && m <= MAX && m % STEP === 0; }

  // ---- 日付 ----
  function addDays(date, n) { return new Date(date.getFullYear(), date.getMonth(), date.getDate() + n); }
  function toISO(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function md(d) { return (d.getMonth() + 1) + '/' + d.getDate(); }
  var today = new Date();
  var weekStart = addDays(new Date(today.getFullYear(), today.getMonth(), today.getDate() - today.getDay()), 7); // いつも来週

  // ---- 状態 ----
  function defaultState() {
    var starts = ['13:00', '12:00', '16:00', '13:00', '19:00', '19:00', '13:00'];
    return { limit: 5, hours: 6, days: DAY_NAMES.map(function (_, i) { return { off: i === 6, start: starts[i], end: '22:00' }; }) };
  }
  function cleanInto(base, data) {
    var lim = parseInt(data && data.limit, 10); if (lim >= 1 && lim <= 7) base.limit = lim;
    var hrs = parseInt(data && data.hours, 10); if (hrs >= 1 && hrs <= 12) base.hours = hrs;
    if (data && Array.isArray(data.days)) {
      data.days.slice(0, 7).forEach(function (d, i) {
        if (!d) return;
        base.days[i].off = !!d.off;
        if (validLabel(d.start)) base.days[i].start = d.start;
        if (validLabel(d.end)) base.days[i].end = d.end;
        if (toMin(base.days[i].start) >= toMin(base.days[i].end)) base.days[i].end = fmtTime(Math.min(MAX, toMin(base.days[i].start) + STEP));
      });
    }
    return base;
  }
  function load() {
    try { var raw = localStorage.getItem(STORAGE_KEY); if (raw) return cleanInto(defaultState(), JSON.parse(raw)); } catch (e) { /* 壊れていれば既定値 */ }
    return defaultState();
  }
  function readUpdatedAt() { try { return parseInt(localStorage.getItem(UPDATED_KEY), 10) || 0; } catch (e) { return 0; } }
  function writeLocal(updatedAt) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ limit: state.limit, hours: state.hours, days: state.days }));
      localStorage.setItem(UPDATED_KEY, String(updatedAt));
    } catch (e) { /* 保存できなくても動かす */ }
  }
  var state = load();
  if (navigator.storage && navigator.storage.persist) { try { navigator.storage.persist(); } catch (e) { /* 無視 */ } }

  function save() { writeLocal(Date.now()); schedulePush(); }

  // ---- 見出しと目盛り ----
  function pct(m) { return (m - MIN) / SPAN * 100; }
  $('range').innerHTML = '';
  $('range').appendChild(document.createTextNode(md(weekStart)));
  var to = document.createElement('span'); to.className = 'to'; to.textContent = '〜'; $('range').appendChild(to);
  $('range').appendChild(document.createTextNode(md(addDays(weekStart, 6))));
  var small = document.createElement('small'); small.textContent = '来週'; $('range').appendChild(small);
  for (var h = 8; h <= 22; h += 2) {
    var sp = document.createElement('span'); sp.textContent = h; sp.style.left = pct(h * 60) + '%'; $('axis').appendChild(sp);
  }

  // ---- 予定(中継役から読む。読めるまでは空) ----
  var dayEvents = DAY_NAMES.map(function () { return []; }); // {s,e(分), allDay, title, fromPrev, toNext}

  function clashes(i) {
    var d = state.days[i]; if (d.off) return [];
    var s = toMin(d.start), e = toMin(d.end);
    return dayEvents[i].filter(function (v) { return !v.allDay && v.s < e && v.e > s; })
      .map(function (v) { return { s: Math.max(v.s, s), e: Math.min(v.e, e), v: v }; });
  }
  function evTime(v) { return v.allDay ? '終日' : (v.fromPrev ? '' : fmtTime(v.s)) + '〜' + (v.toNext ? '' : fmtTime(v.e)); }

  // ---- 曜日の行 ----
  var rows = [];
  DAY_NAMES.forEach(function (name, i) {
    var el = document.createElement('div');
    el.className = 'day' + (i === 0 ? ' sun' : i === 6 ? ' sat' : '');
    el.innerHTML =
      '<div class="row">' +
        '<button type="button" class="dname" aria-expanded="false"><b>' + name + '</b><i class="num">' + md(addDays(weekStart, i)) + '</i></button>' +
        '<div class="lane"><div class="bar" role="group" aria-label="' + name + '曜の希望時間"><span class="offmark">不可</span></div>' +
        '<div class="meta"><span class="t num"></span><span class="len num"></span></div><p class="warnline"></p></div>' +
      '</div>' +
      '<div class="edit"><div class="ctrls">' +
        '<div class="step"><label>開始</label><button type="button" data-k="start" data-d="-30" aria-label="開始を30分早く">−</button><output class="num"></output><button type="button" data-k="start" data-d="30" aria-label="開始を30分遅く">+</button></div>' +
        '<div class="step"><label>終了</label><button type="button" data-k="end" data-d="-30" aria-label="終了を30分早く">−</button><output class="num"></output><button type="button" data-k="end" data-d="30" aria-label="終了を30分遅く">+</button></div>' +
        '<button type="button" class="toggle" aria-pressed="false">不可</button>' +
      '</div><ul class="events"></ul></div>';
    $('week').appendChild(el);
    var bar = el.querySelector('.bar');
    var r = {
      el: el, bar: bar, busy: [], clash: [],
      av: document.createElement('span'),
      t: el.querySelector('.meta .t'), len: el.querySelector('.len'), warn: el.querySelector('.warnline'),
      outs: el.querySelectorAll('.edit output'), tog: el.querySelector('.toggle'), list: el.querySelector('.events'),
      name: el.querySelector('.dname')
    };
    r.av.className = 'avail';
    bar.appendChild(r.av);
    rows.push(r);

    r.name.addEventListener('click', function () { var o = el.classList.toggle('open'); r.name.setAttribute('aria-expanded', String(o)); });
    el.querySelectorAll('.edit .step button').forEach(function (b) {
      b.addEventListener('click', function () {
        var d = state.days[i], k = b.dataset.k, v = toMin(d[k]) + +b.dataset.d;
        if (k === 'start') v = Math.max(MIN, Math.min(v, toMin(d.end) - STEP));
        else v = Math.min(MAX, Math.max(v, toMin(d.start) + STEP));
        d[k] = fmtTime(v); changed(i);
      });
    });
    r.tog.addEventListener('click', function () { state.days[i].off = !state.days[i].off; changed(i); });

    // 棒をなぞって時間を動かす: 近い方の端をつかむ
    var grab = null;
    function at(ev) { var rc = bar.getBoundingClientRect(); return Math.round((MIN + (ev.clientX - rc.left) / rc.width * SPAN) / STEP) * STEP; }
    function move(ev) {
      if (!grab) return;
      var d = state.days[i], m = at(ev);
      if (grab === 'start') d.start = fmtTime(Math.max(MIN, Math.min(m, toMin(d.end) - STEP)));
      else d.end = fmtTime(Math.min(MAX, Math.max(m, toMin(d.start) + STEP)));
      draw(i); summary();
    }
    bar.addEventListener('pointerdown', function (ev) {
      var d = state.days[i];
      if (d.off) { d.off = false; changed(i); return; }
      var m = at(ev);
      grab = Math.abs(m - toMin(d.start)) <= Math.abs(m - toMin(d.end)) ? 'start' : 'end';
      try { bar.setPointerCapture(ev.pointerId); } catch (e) { /* 無視 */ }
      move(ev);
    });
    bar.addEventListener('pointermove', move);
    function release() { if (grab) { grab = null; save(); } }
    bar.addEventListener('pointerup', release);
    bar.addEventListener('pointercancel', release);
  });

  function drawBusy(i) {
    var r = rows[i];
    r.busy.forEach(function (x) { x.remove(); }); r.busy = [];
    dayEvents[i].forEach(function (v) {
      if (v.allDay) return;
      var s = Math.max(MIN, v.s), e = Math.min(MAX, v.e); if (e <= s) return;
      var b = document.createElement('span'); b.className = 'busy';
      b.style.left = pct(s) + '%'; b.style.width = (pct(e) - pct(s)) + '%'; b.title = v.title;
      r.bar.insertBefore(b, r.av); r.busy.push(b);
    });
  }

  function draw(i) {
    var d = state.days[i], r = rows[i], s = toMin(d.start), e = toMin(d.end);
    r.el.classList.toggle('off', d.off);
    r.av.style.left = pct(s) + '%'; r.av.style.width = (pct(e) - pct(s)) + '%';
    r.clash.forEach(function (x) { x.remove(); }); r.clash = [];
    var c = clashes(i);
    c.forEach(function (x) {
      var el = document.createElement('span'); el.className = 'clash';
      el.style.left = pct(x.s) + '%'; el.style.width = (pct(x.e) - pct(x.s)) + '%';
      r.bar.appendChild(el); r.clash.push(el);
    });
    r.t.textContent = d.off ? '不可' : d.start + '〜' + d.end;
    var len = (e - s) / 60; r.len.textContent = d.off ? '' : (len % 1 ? len.toFixed(1) : len) + '時間';
    r.warn.textContent = c.length ? c.map(function (x) { return x.v.title + ' ' + evTime(x.v); }).join('、') + ' と重なる' : '';
    r.outs[0].textContent = d.start; r.outs[1].textContent = d.end;
    r.tog.setAttribute('aria-pressed', String(d.off));
    r.list.textContent = '';
    var hit = c.map(function (x) { return x.v; });
    if (!dayEvents[i].length) {
      var none = document.createElement('li'); none.innerHTML = '<span class="t"></span><span></span>';
      none.firstChild.textContent = eventsLoaded ? '予定なし' : ''; if (eventsLoaded) r.list.appendChild(none);
    }
    dayEvents[i].forEach(function (v) {
      var li = document.createElement('li');
      li.className = hit.indexOf(v) >= 0 ? 'hit' : v.allDay ? 'allday' : '';
      li.innerHTML = '<span class="t"></span><span></span>';
      li.firstChild.textContent = evTime(v); li.lastChild.textContent = v.title;
      r.list.appendChild(li);
    });
  }

  function changed(i) { draw(i); summary(); save(); }

  // ---- 上限 ----
  document.querySelectorAll('[data-lim]').forEach(function (b) {
    b.addEventListener('click', function () {
      var k = b.dataset.lim, max = k === 'hours' ? 12 : 7;
      state[k] = Math.max(1, Math.min(max, state[k] + +b.dataset.d));
      summary(); save();
    });
  });

  // ---- メッセージ ----
  function buildText() {
    var lines = ['以下、' + md(weekStart) + '以降のシフトです。', ''];
    state.days.forEach(function (d, i) {
      lines.push('(' + DAY_NAMES[i] + ') ' + (d.off ? '不可' : hh(toMin(d.start)) + 'から' + hh(toMin(d.end))));
    });
    lines.push('', '一日の勤務時間は' + state.hours + '時間以下。一週間の勤務回数は' + state.limit + '回以下でお願いします。');
    return lines.join('\n');
  }
  function summary() {
    $('hours').textContent = state.hours + '時間';
    $('limit').textContent = state.limit + '回';
    $('preview').value = buildText();
    var hit = []; state.days.forEach(function (_, i) { if (clashes(i).length) hit.push(DAY_NAMES[i]); });
    var n = $('note');
    n.className = 'send-note' + (hit.length ? ' w' : '');
    n.textContent = hit.length ? hit.join('・') + '曜が予定と重なっています' : '';
  }
  function drawAll() { rows.forEach(function (_, i) { drawBusy(i); draw(i); }); summary(); }

  // 「送信」: OS の共有画面。使えなければコピー
  function setNote(t) { var n = $('note'); n.className = 'send-note'; n.textContent = t; }
  function copyFallback(text) {
    var done = function () { setNote('メッセージをコピーしました'); };
    var fail = function () { setNote('コピーできませんでした。メッセージを選んでコピーしてください'); };
    var legacy = function () {
      var p = $('preview'); p.removeAttribute('readonly'); p.select();
      try { document.execCommand('copy') ? done() : fail(); } catch (e) { fail(); }
      p.setAttribute('readonly', '');
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, legacy); else legacy();
  }
  $('send').addEventListener('click', function () {
    var text = buildText();
    if (navigator.share) {
      navigator.share({ text: text }).catch(function (err) { if (!err || err.name !== 'AbortError') copyFallback(text); });
    } else copyFallback(text);
  });

  // ---- ログイン・予定・入力の共有(Cloudflare の中継役 worker/) ----
  var API = 'https://shift-calendar.arakawadaiki0116.workers.dev';
  var SESSION_KEY = 'shiftMemo.session';
  var OAUTH_KEY = 'shiftMemo.oauth';
  var eventsLoaded = false;
  try { localStorage.removeItem('shiftMemo.calKey'); } catch (e) { /* 前の合言葉は使わない */ }

  function readSession() {
    try { var s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); if (s && s.token && s.exp * 1000 > Date.now()) return s; } catch (e) { /* 無視 */ }
    return null;
  }
  function writeSession(s) { try { s ? localStorage.setItem(SESSION_KEY, JSON.stringify(s)) : localStorage.removeItem(SESSION_KEY); } catch (e) { /* 無視 */ } }
  function sessionEmail(s) {
    try { var b = s.token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'); return JSON.parse(atob(b + '==='.slice((b.length + 3) % 4))).e || ''; } catch (e) { return ''; }
  }
  function api(path, opt) {
    var s = readSession(); opt = opt || {};
    var headers = opt.headers || {}; if (s) headers.Authorization = 'Bearer ' + s.token;
    return fetch(API + path, { method: opt.method || 'GET', headers: headers, body: opt.body, cache: 'no-store' }).then(function (r) {
      if (r.status === 401) { writeSession(null); showLoggedOut(); var e = new Error('login'); e.login = true; throw e; }
      return r;
    });
  }
  function randomHex() {
    var b = new Uint8Array(16); crypto.getRandomValues(b);
    return Array.prototype.map.call(b, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
  }

  function showAccount(message, withButton) {
    var box = $('account'); box.textContent = '';
    if (message) { var p = document.createElement('p'); p.textContent = message; box.appendChild(p); }
    if (withButton) {
      var btn = document.createElement('button'); btn.type = 'button'; btn.textContent = 'Googleでログインして予定を出す';
      btn.addEventListener('click', startLogin); box.appendChild(btn);
    }
  }
  function showLoggedOut(message) { showAccount(message || '', true); renderSettings(); }

  function startLogin() {
    showAccount('Google のログイン画面へ移動しています…', false);
    fetch(API + '/config', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (cfg) {
      if (!cfg.clientId) { showLoggedOut('ログインの準備がまだ終わっていません。'); return; }
      var st = randomHex(), nonce = randomHex();
      try { localStorage.setItem(OAUTH_KEY, JSON.stringify({ state: st, nonce: nonce })); } catch (e) { /* 無視 */ }
      var q = new URLSearchParams({
        client_id: cfg.clientId, redirect_uri: location.origin + location.pathname.replace(/index\.html$/, ''),
        response_type: 'id_token', scope: 'openid email', state: st, nonce: nonce, prompt: 'select_account'
      });
      location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + q.toString();
    }).catch(function () { showLoggedOut('通信できませんでした。もう一度試してください。'); });
  }

  function finishLogin() {
    if (!location.hash || location.hash.length < 2) return Promise.resolve(false);
    var p = new URLSearchParams(location.hash.slice(1));
    if (!p.get('id_token') && !p.get('error')) return Promise.resolve(false);
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(OAUTH_KEY) || 'null'); localStorage.removeItem(OAUTH_KEY); } catch (e) { /* 無視 */ }
    history.replaceState(null, '', location.pathname + location.search); // 証明書を URL に残さない
    if (p.get('error')) { showLoggedOut('ログインがキャンセルされました。'); return Promise.resolve(true); }
    if (!saved || p.get('state') !== saved.state) { showLoggedOut('ログインの確認に失敗しました。もう一度試してください。'); return Promise.resolve(true); }
    showAccount('ログインしています…', false);
    return fetch(API + '/auth/google', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: p.get('id_token'), nonce: saved.nonce })
    }).then(function (r) {
      return r.json().then(function (data) {
        if (r.ok && data.session) { writeSession({ token: data.session, exp: data.exp }); return true; }
        showLoggedOut(data.error === 'not_allowed' ? 'このアカウントでは使えません。' : 'ログインできませんでした。もう一度試してください。');
        return true;
      });
    }).catch(function () { showLoggedOut('通信できませんでした。もう一度試してください。'); return true; });
  }

  // 入力内容の共有(最後に変えた方を残す)
  var pushTimer = null;
  function schedulePush() { if (!readSession()) return; clearTimeout(pushTimer); pushTimer = setTimeout(pushState, 800); }
  function pushState() {
    var body = JSON.stringify({ data: { limit: state.limit, hours: state.hours, days: state.days }, updatedAt: readUpdatedAt() });
    api('/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: body })
      .then(function (r) { if (r.status === 409) return r.json().then(function (cur) { applyRemote(cur.data, cur.updatedAt); }); })
      .catch(function () { /* 次に入力したときに送る */ });
  }
  function pullState() {
    if (!readSession()) return Promise.resolve();
    return api('/state').then(function (r) { return r.json(); }).then(function (remote) {
      var local = readUpdatedAt();
      if (remote && remote.data && remote.updatedAt > local) applyRemote(remote.data, remote.updatedAt);
      else if (local > ((remote && remote.updatedAt) || 0)) pushState();
    }).catch(function () { /* このブラウザの内容のまま */ });
  }
  function applyRemote(data, updatedAt) {
    state = cleanInto(JSON.parse(JSON.stringify(state)), data);
    writeLocal(updatedAt);
    drawAll();
  }

  // 予定を曜日ごとに分け、その日の 0 時からの分にする(日をまたぐ予定はその日の分だけ)
  function parseDateOnly(str) { var p = str.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function eventsByDay(events) {
    var days = DAY_NAMES.map(function () { return []; });
    events.forEach(function (ev) {
      var allDay = !!(ev.start && ev.start.date);
      var s = allDay ? parseDateOnly(ev.start.date) : new Date(ev.start.dateTime);
      var e = allDay ? parseDateOnly(ev.end.date) : new Date(ev.end.dateTime);
      for (var i = 0; i < 7; i++) {
        var d0 = addDays(weekStart, i), d1 = addDays(weekStart, i + 1);
        if (s < d1 && e > d0) {
          var ss = s < d0 ? d0 : s, ee = e > d1 ? d1 : e;
          days[i].push({
            title: ev.summary || '(タイトルなし)',
            allDay: allDay || (s <= d0 && e >= d1),
            s: Math.round((ss - d0) / 60000), e: Math.round((ee - d0) / 60000),
            fromPrev: s < d0, toNext: e > d1
          });
        }
      }
    });
    days.forEach(function (l) { l.sort(function (a, b) { return (b.allDay - a.allDay) || (a.s - b.s); }); });
    return days;
  }
  function loadCalendar() {
    if (!readSession()) { showLoggedOut(); return; }
    renderSettings();
    showAccount('予定を読み込んでいます…', false);
    api('/events?start=' + toISO(weekStart) + '&days=7').then(function (r) {
      if (r.status === 503) { var n = new Error('setup'); n.setup = true; throw n; }
      if (!r.ok) throw new Error('http ' + r.status);
      return r.json();
    }).then(function (data) {
      dayEvents = eventsByDay(data.events || []); eventsLoaded = true;
      showAccount('', false); drawAll();
    }).catch(function (e) {
      if (e.login) return;
      showAccount(e.setup ? 'カレンダーの読み込み先がまだ設定されていません。' : '予定を読み込めませんでした。通信を確かめて、開き直してください。', false);
    });
  }

  function renderSettings() {
    var box = $('settingsBody'); box.textContent = '';
    var s = readSession(), p = document.createElement('p');
    p.textContent = s ? (sessionEmail(s) || 'Google') + ' でログイン中です。入力内容はほかの端末と共有されます。'
                      : 'ログインしていません。入力内容はこのブラウザの中だけに保存されます。';
    box.appendChild(p);
    if (s) {
      var btn = document.createElement('button'); btn.type = 'button'; btn.textContent = 'この端末でログアウト';
      btn.addEventListener('click', function () { writeSession(null); dayEvents = DAY_NAMES.map(function () { return []; }); eventsLoaded = false; drawAll(); showLoggedOut(); });
      box.appendChild(btn);
    }
  }

  drawAll();
  finishLogin().then(function () {
    if (!readSession()) { if (!$('account').childNodes.length) showLoggedOut(); else renderSettings(); return; }
    pullState(); loadCalendar();
  });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') pullState(); });
})();
