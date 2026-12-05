/* ============================================================
 * LibreTV TV 模式：遥控器焦点导航
 * - 只在原生层声明 __TV_MODE（Android TV / 盒子）时启用，手机版行为不变
 * - 方向键 = 按几何位置找最近的可见控件；OK = 点击 / 弹输入法；BACK = 关闭弹窗 / 回首页 / 确认退出
 * - 播放页：OK 播放暂停，左右快进后退，BACK 退出影院模式
 * 全部逻辑对任何一步失败都静默降级，不影响页面本身。
 * ============================================================ */
(function () {
  'use strict';

  if (window.__LV_TV_NAV__) return;
  window.__LV_TV_NAV__ = true;
  var IS_PLAYER = /player\.html$/i.test(location.pathname.split('?')[0]);
  var active = false;
  var curEl = null;
  var lastBackAt = 0;
  var autoCinemaDone = false;
  var userExitedCinema = false;
  function log() {
    try {
      console.log.apply(console, ['[tv]'].concat([].slice.call(arguments)));
    } catch (e) {}
  }
  function qs(id) {
    try {
      return document.getElementById(id);
    } catch (e) {
      return null;
    }
  }
  function rect(el) {
    return el.getBoundingClientRect();
  }
  function visible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) return false;
    if (r.bottom < -4000 || r.top > 40000) return false;
    var cs;
    try {
      cs = getComputedStyle(el);
    } catch (e) {
      return false;
    }
    if (!cs) return false;
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    if (parseFloat(cs.opacity) < 0.15) return false;
    return true;
  }
  function shown(el) {
    if (!el) return false;
    if (el.classList && el.classList.contains('hidden')) return false;
    return visible(el);
  }

  /* ---------------- 样式 ---------------- */
  function injectCss() {
    if (qs('lv-tv-css')) return;
    var st = document.createElement('style');
    st.id = 'lv-tv-css';
    st.textContent = ['html{font-size:18px}', '::-webkit-scrollbar{width:0;height:0}', '.tv-focus{outline:4px solid #f5c518 !important;outline-offset:3px !important;', '  border-radius:10px;box-shadow:0 0 0 7px rgba(245,197,24,.22);z-index:9;position:relative}', 'body.tv-cinema .tv-focus{outline:none !important;box-shadow:none}', '#lv-tv-toast{position:fixed;left:50%;bottom:56px;transform:translateX(-50%);z-index:2147483647;', '  background:rgba(0,0,0,.86);color:#fff;padding:10px 22px;border-radius:999px;font-size:15px;', '  border:1px solid rgba(255,255,255,.18);display:none;pointer-events:none}', '#lv-tv-toast.show{display:block}'].join('\n');
    document.head.appendChild(st);
  }
  function toast(msg, ms) {
    var t = qs('lv-tv-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'lv-tv-toast';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t.__timer);
    t.__timer = setTimeout(function () {
      t.classList.remove('show');
    }, ms || 1600);
  }

  /* ---------------- 可聚焦控件 ---------------- */
  var MODAL_IDS = ['modal', 'customTagModal', 'passwordModal', 'disclaimerModal'];
  function scopeRoot() {
    if (kbEl && kbEl.style.display !== 'none') return kbEl;
    for (var i = 0; i < MODAL_IDS.length; i++) {
      var m = qs(MODAL_IDS[i]);
      if (m && shown(m)) return m;
    }
    var drawers = document.querySelectorAll('.lv-src-panel,.lv-ep-panel,.lv-drawer,.lv-panel');
    for (var j = 0; j < drawers.length; j++) {
      if (shown(drawers[j])) return drawers[j];
    }
    return document.body;
  }
  function collect(root) {
    var sel = 'a[href],button,input,select,textarea,[onclick],[tabindex],[role="button"],[class*="cursor-pointer"]';
    var nodes = [].slice.call((root || document.body).querySelectorAll(sel));
    var out = [];
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.tagName === 'INPUT' && el.type === 'hidden') continue;
      if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') continue;
      var clicky = el.hasAttribute('onclick') || el.getAttribute('role') === 'button' || String(el.className || '').indexOf('cursor-pointer') >= 0;
      if (el.tabIndex < 0 && !clicky) continue;
      if (!visible(el)) continue;
      out.push(el);
    }
    // 同一个 onclick 的嵌套元素只留最外层，避免海报和标题按钮重复聚焦
    return out.filter(function (el) {
      var oc = el.getAttribute && el.getAttribute('onclick');
      if (!oc) return true;
      for (var k = 0; k < out.length; k++) {
        var o = out[k];
        if (o !== el && o.contains(el) && o.getAttribute && o.getAttribute('onclick') === oc) return false;
      }
      return true;
    });
  }
  function list() {
    return collect(scopeRoot());
  }
  function clearRing() {
    if (curEl && curEl.classList) curEl.classList.remove('tv-focus');
    curEl = null;
  }
  function focusEl(el, scroll) {
    if (!el) return;
    if (curEl === el) return;
    if (curEl && curEl !== el && (curEl.tagName === 'INPUT' || curEl.tagName === 'TEXTAREA')) {
      try {
        curEl.blur();
      } catch (e) {}
    }
    if (curEl && curEl.classList) curEl.classList.remove('tv-focus');
    curEl = el;
    try {
      el.classList.add('tv-focus');
    } catch (e) {}
    try {
      el.focus({
        preventScroll: true
      });
    } catch (e) {
      try {
        el.focus();
      } catch (e2) {}
    }
    if (scroll !== false) {
      try {
        el.scrollIntoView({
          block: 'nearest',
          inline: 'center'
        });
      } catch (e) {}
    }
  }
  function pickDefault() {
    var l = list();
    if (!l.length) return null;
    var header = document.querySelector('header');
    var footer = document.querySelector('footer');
    var page = document.querySelector('.page-content:not(.hidden)');
    var fallback = null;
    for (var i = 0; i < l.length; i++) {
      var el = l[i];
      if (footer && footer.contains(el)) continue;
      if (header && header.contains(el)) {
        if (!fallback) fallback = el;
        continue;
      }
      if (page && page.contains(el)) return el;
      if (!fallback) fallback = el;
    }
    return fallback || l[0];
  }

  /** 弹窗打开后把焦点收进弹窗，别留在背后的卡片上 */

  /* ---------------- 电视自带软键盘（绕开系统 T9） ---------------- */
  var kbEl = null;
  var kbInput = null;
  var KB_ROWS = ['1234567890'.split(''), 'QWERTYUIOP'.split(''), 'ASDFGHJKL'.split(''), 'ZXCVBNM'.split('')];

  function kbCss() {
    if (document.getElementById('lv-kb-css')) return;
    var st = document.createElement('style');
    st.id = 'lv-kb-css';
    st.textContent = [
      '#lv-kb{position:fixed;left:0;right:0;bottom:0;z-index:2147483000;display:none;flex-direction:column;background:rgba(12,14,20,.97);border-top:1px solid #2a2f3a;padding:10px 16px 14px}',
      '#lv-kb .kb-head{display:flex;align-items:center;margin-bottom:8px}',
      '#lv-kb .kb-title{color:#9aa4b2;font-size:14px}',
      '#lv-kb .kb-preview{color:#fff;font-size:20px;font-weight:600;min-height:30px;background:#171b24;border:1px solid #2a2f3a;border-radius:8px;padding:4px 12px;flex:1;margin:0 12px;overflow:hidden;white-space:nowrap}',
      '#lv-kb .kb-row{display:flex;justify-content:center;margin-top:6px}',
      '#lv-kb .tv-kb-key{width:58px;height:44px;border-radius:8px;background:#1e2430;color:#fff;border:1px solid #2f3745;font-size:17px;line-height:1;margin:0 3px}',
      '#lv-kb .tv-kb-key.wide{width:120px}',
      '#lv-kb .tv-kb-key.accent{background:#e11d63;border-color:#e11d63}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function updateKbPreview() {
    if (!kbEl || !kbInput) return;
    var pr = kbEl.querySelector('.kb-preview');
    if (pr) pr.textContent = kbInput.value || '';
  }

  function kbAppend(ch) {
    if (!kbInput) return;
    kbInput.value = (kbInput.value || '') + ch;
    updateKbPreview();
  }

  function kbBackspace() {
    if (!kbInput) return;
    var v = kbInput.value || '';
    kbInput.value = v.slice(0, Math.max(0, v.length - 1));
    updateKbPreview();
  }

  function kbSearch() {
    var input = kbInput;
    closeKeyboard();
    if (input && input.id === 'searchInput' && typeof window.search === 'function') {
      try { window.search(); } catch (e) {}
    }
    setTimeout(function () { focusResults(); }, 400);
  }

  function buildKeyboard() {
    kbCss();
    var el = document.createElement('div');
    el.id = 'lv-kb';
    var head = document.createElement('div');
    head.className = 'kb-head';
    var title = document.createElement('div');
    title.className = 'kb-title';
    title.textContent = '输入';
    var prev = document.createElement('div');
    prev.className = 'kb-preview';
    var done = document.createElement('button');
    done.className = 'tv-kb-key accent';
    done.textContent = '搜索';
    done.addEventListener('click', kbSearch);
    head.appendChild(title); head.appendChild(prev); head.appendChild(done);
    el.appendChild(head);
    KB_ROWS.forEach(function (row) {
      var r = document.createElement('div');
      r.className = 'kb-row';
      row.forEach(function (ch) {
        var b = document.createElement('button');
        b.className = 'tv-kb-key';
        b.textContent = ch;
        b.addEventListener('click', function () { kbAppend(ch.toLowerCase()); });
        r.appendChild(b);
      });
      el.appendChild(r);
    });
    var last = document.createElement('div');
    last.className = 'kb-row';
    ['空格', '删除', '清空', '取消'].forEach(function (label) {
      var b = document.createElement('button');
      b.className = 'tv-kb-key wide';
      b.textContent = label;
      b.addEventListener('click', function () {
        if (label === '空格') kbAppend(' ');
        else if (label === '删除') kbBackspace();
        else if (label === '清空') { if (kbInput) { kbInput.value = ''; updateKbPreview(); } }
        else closeKeyboard();
      });
      last.appendChild(b);
    });
    el.appendChild(last);
    document.body.appendChild(el);
    kbEl = el;
  }

  function openKeyboard(input) {
    if (!kbEl) buildKeyboard();
    kbInput = input;
    try { input.readOnly = true; } catch (e) {}
    kbEl.style.display = 'flex';
    updateKbPreview();
    setTimeout(function () {
      var keys = kbEl.querySelectorAll('.tv-kb-key');
      focusEl(keys[10] || keys[0]);
    }, 60);
  }

  function closeKeyboard() {
    if (!kbEl) return;
    kbEl.style.display = 'none';
    var input = kbInput;
    kbInput = null;
    if (input) {
      setTimeout(function () {
        try { if (document.body.contains(input)) focusEl(input); } catch (e) {}
      }, 60);
    }
  }

  function focusResults() {

    setTimeout(function () {
      var box = document.getElementById('results') || document.getElementById('resultsArea');
      if (!box) return;
      var first = collect(box)[0];
      if (first) focusEl(first);
    }, 1600);
  }
  function handleClickSideEffects(el) {
    var cls = String(el.className || '');
    if (cls.indexOf('nav-item') >= 0) {
      // 切页后把焦点带进新页面（比如切到“搜索”直接落在输入框）
      setTimeout(function () {
        focusEl(pickDefault());
      }, 600);
    }
    if ((el.textContent || '').trim() === '搜索') focusResults();
  }
  function focusIntoOverlay() {
    setTimeout(function () {
      var root = scopeRoot();
      if (!root || root === document.body) return;
      if (curEl && root.contains(curEl)) return;
      var first = collect(root)[0];
      if (first) focusEl(first);
    }, 450);
  }
  function zoneOf(el) {
    return el && el.closest && el.closest('#bottomNav') ? 'nav' : 'content';
  }
  function pick(dir) {
    var l = list();
    if (!l.length) return null;
    if (!curEl || l.indexOf(curEl) === -1) return l[0];
    var curZone = zoneOf(curEl);
    var cr = rect(curEl);
    var ccx = cr.left + cr.width / 2,
      ccy = cr.top + cr.height / 2;
    var best = null,
      bestScore = Infinity;
    for (var i = 0; i < l.length; i++) {
      var el = l[i];
      if (el === curEl) continue;
      var r = rect(el);
      if (r.width < 6 || r.height < 6) continue;
      var x = r.left + r.width / 2,
        y = r.top + r.height / 2;
      var dx = x - ccx,
        dy = y - ccy;
      var score;
      if (dir === 'right' || dir === 'left') {
        if (dir === 'right' ? dx < 6 : dx > -6) continue;
        var ov = Math.max(0, Math.min(cr.bottom, r.bottom) - Math.max(cr.top, r.top));
        score = Math.abs(dx) + (ov > 0 ? 0 : Math.abs(dy) * 3);
      } else {
        if (dir === 'down' ? dy < 6 : dy > -6) continue;
        var ovx = Math.max(0, Math.min(cr.right, r.right) - Math.max(cr.left, r.left));
        score = Math.abs(dy) + (ovx > 0 ? 0 : Math.abs(dx) * 3);
      }
      // 底部导航是 fixed 的，会和最后一行卡片在空间上重叠：
      // 已经站在导航上时，左右只在导航内移动；在内容区时导航要加惩罚，避免乱跳。
      if (curZone === 'nav' && (dir === 'left' || dir === 'right') && zoneOf(el) !== 'nav') continue;
      if (curZone === 'content' && zoneOf(el) === 'nav') score += 800;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best;
  }
  function move(dir) {
    var el = pick(dir);
    if (el) focusEl(el);else if (!curEl) focusEl(pickDefault());
  }

  /* ---------------- 弹窗 ---------------- */
  function closeTopModal() {
    for (var i = 0; i < MODAL_IDS.length; i++) {
      var m = qs(MODAL_IDS[i]);
      if (!m || !shown(m)) continue;
      var id = MODAL_IDS[i];
      if (id === 'modal' && typeof window.closeModal === 'function') {
        window.closeModal();
        return true;
      }
      if (id === 'customTagModal' && typeof window.hideAddCustomApiForm === 'function') {
        window.hideAddCustomApiForm();
        return true;
      }
      m.classList.add('hidden');
      m.style.display = 'none';
      return true;
    }
    var drawers = document.querySelectorAll('.lv-src-panel,.lv-ep-panel,.lv-drawer,.lv-panel');
    for (var j = 0; j < drawers.length; j++) {
      if (!shown(drawers[j])) continue;
      var host = drawers[j].parentElement;
      try {
        drawers[j].remove();
      } catch (e) {}
      if (host && typeof window.lvCloseDrawer === 'function') {
        try {
          window.lvCloseDrawer();
        } catch (e) {}
      }
      return true;
    }
    return false;
  }

  /* ---------------- 播放页 ---------------- */
  function playerDp() {
    try {
      return window.dp || null;
    } catch (e) {
      return null;
    }
  }
  function inCinema() {
    var dp = playerDp();
    try {
      return !!(dp && dp.fullScreen && dp.fullScreen.isFullScreen && dp.fullScreen.isFullScreen('web'));
    } catch (e) {
      return false;
    }
  }
  function enterCinema() {
    var dp = playerDp();
    if (!dp || !dp.fullScreen) return;
    try {
      dp.fullScreen.request('web');
    } catch (e) {}
    setTimeout(function () {
      if (inCinema()) {
        document.body.classList.add('tv-cinema');
        clearRing();
        toast('OK 播放/暂停 · 左右快进 · 返回退出全屏', 2600);
      }
    }, 500);
  }
  function exitCinema() {
    var dp = playerDp();
    try {
      if (dp && dp.fullScreen) dp.fullScreen.cancel();
    } catch (e) {}
    document.body.classList.remove('tv-cinema');
    userExitedCinema = true;
    setTimeout(function () {
      focusEl(qs('goBack'), true);
    }, 250);
  }
  function togglePlay() {
    var dp = playerDp();
    if (!dp) return;
    try {
      if (dp.video && !dp.video.paused) dp.pause();else dp.play();
    } catch (e) {}
  }
  function seek(delta) {
    var dp = playerDp();
    if (!dp || !dp.video) return;
    try {
      var d = dp.video.duration || 0;
      var t = (dp.video.currentTime || 0) + delta;
      if (t < 0) t = 0;
      if (d > 0 && t > d - 1) t = d - 1;
      dp.seek(t);
      toast((delta > 0 ? '快进 ' : '快退 ') + Math.abs(delta) + ' 秒', 900);
    } catch (e) {}
  }
  function bindCinema() {
    if (autoCinemaDone) return;
    var dp = playerDp();
    if (!dp) return;
    autoCinemaDone = true;
    try {
      dp.on('play', function () {
        if (userExitedCinema) return;
        setTimeout(function () {
          if (!inCinema()) enterCinema();
        }, 300);
      });
      // 页面打开时可能已经自动开播（play 事件已经过去），这里补一次
      setTimeout(function () {
        try {
          if (dp.video && !dp.video.paused && dp.video.readyState >= 2 && !userExitedCinema && !inCinema()) enterCinema();
        } catch (e) {}
      }, 1500);
      dp.on('fullscreen', function () {
        document.body.classList.remove('tv-cinema');
      });
      dp.on('fullscreen_cancel', function () {
        document.body.classList.remove('tv-cinema');
      });
    } catch (e) {}
  }
  function playerKey(name) {
    if (inCinema()) {
      if (name === 'OK') {
        togglePlay();
        return 'handled';
      }
      if (name === 'LEFT') {
        seek(-10);
        return 'handled';
      }
      if (name === 'RIGHT') {
        seek(10);
        return 'handled';
      }
      if (name === 'BACK') {
        exitCinema();
        return 'handled';
      }
      if (name === 'UP' || name === 'DOWN') {
        toast('返回键退出全屏，才能选集 / 换源', 1600);
        return 'handled';
      }
    }
    if (name === 'BACK') {
      if (curEl) {
        clearRing();
        return 'handled';
      }
      if (typeof window.goBack === 'function') {
        try {
          window.goBack({
            preventDefault: function () {}
          });
          return 'handled';
        } catch (e) {}
      }
      if (history.length > 1) {
        history.back();
        return 'handled';
      }
      window.location.href = 'index.html';
      return 'handled';
    }
    if (name === 'OK') {
      if (!curEl) {
        focusEl(pickDefault());
        return 'handled';
      }
      var el = curEl;
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
        try {
          el.focus();
        } catch (e) {}
        return 'ime';
      }
      try {
        el.click();
      } catch (e) {}
      handleClickSideEffects(el);
      focusIntoOverlay();
      return 'handled';
    }
    move(name === 'UP' ? 'up' : name === 'DOWN' ? 'down' : name === 'LEFT' ? 'left' : 'right');
    return 'handled';
  }

  /* ---------------- 首页 / 其他页 ---------------- */
  function currentPageId() {
    var pages = document.querySelectorAll('.page-content');
    for (var i = 0; i < pages.length; i++) {
      if (shown(pages[i])) return pages[i].id || '';
    }
    return '';
  }
  function homeBack() {
    if (closeTopModal()) return 'handled';
    var id = currentPageId();
    if (id && id !== 'page-home') {
      if (typeof window.navigateToTab === 'function') {
        try {
          window.navigateToTab('home');
          return 'handled';
        } catch (e) {}
      }
    }
    var now = Date.now();
    if (now - lastBackAt < 2200) return 'exit';
    lastBackAt = now;
    toast('再按一次返回键退出 LibreTV', 1800);
    return 'handled';
  }
  function press() {
    if (!curEl) {
      var d = pickDefault();
      if (d) focusEl(d);
      return 'handled';
    }
    var el = curEl;
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      openKeyboard(el);
      return 'handled';
    }
    if (el.tagName === 'SELECT') {
      return 'ime';
    }
    try {
      el.click();
    } catch (e) {}
    handleClickSideEffects(el);
    focusIntoOverlay();
    return 'handled';
  }
  function navKey(name) {
    if (name === 'BACK') {
      if (kbEl && kbEl.style.display !== 'none') { closeKeyboard(); return 'handled'; }
      return homeBack();
    }
    if (name === 'OK') return press();
    move(name === 'UP' ? 'up' : name === 'DOWN' ? 'down' : name === 'LEFT' ? 'left' : 'right');
    return 'handled';
  }
  function handle(name) {
    if (!active) activate();
    try {
      if (IS_PLAYER) return playerKey(name);
      return navKey(name);
    } catch (e) {
      log('key error', name, e);
      return 'handled';
    }
  }
  function activate() {
    if (active) return;
    active = true;
    injectCss();
    // 搜索框交给自绘键盘，禁止系统输入法弹出（否则 T9 全拼很难用）
    setTimeout(function () {
      var si = document.getElementById('searchInput');
      if (si) { try { si.readOnly = true; } catch (e) {} }
    }, 800);
    log('TV mode on', IS_PLAYER ? 'player' : 'main');
    if (IS_PLAYER) {
      var tries = 0;
      var t = setInterval(function () {
        tries++;
        if (playerDp()) {
          clearInterval(t);
          bindCinema();
        } else if (tries > 60) clearInterval(t);
      }, 250);
    } else {
      setTimeout(function () {
        if (!curEl) focusEl(pickDefault());
      }, 900);
    }
    // 页面切换后，焦点元素可能被移除，自动兜底
    setInterval(function () {
      if (!active) return;
      if (curEl && (!document.body.contains(curEl) || !visible(curEl))) {
        curEl = null;
        focusEl(pickDefault());
      }
    }, 1500);
  }

  // 输入法/键盘的回车：搜索框里直接回车就提交，省得再挪到搜索按钮
  document.addEventListener('keydown', function (e) {
    if (!active || e.key !== 'Enter') return;
    var t = e.target;
    if (!t || t.tagName !== 'INPUT' && t.tagName !== 'TEXTAREA') return;
    if (t.id === 'searchInput') {
      e.preventDefault();
      var wrap = t.parentElement;
      var btn = wrap ? wrap.querySelector('button') : null;
      if (btn) {
        try {
          btn.click();
        } catch (err) {}
      }
      try {
        t.blur();
      } catch (err) {}
    }
  }, true);
  window.__tvKey = function (name) {
    return handle(String(name || '').toUpperCase());
  };
  window.__tvBoot = function () {
    try {
      activate();
    } catch (e) {}
  };

  // 原生层会在 WebView 就绪后反复写入 __TV_MODE，页面内也轮询兜底
  var bootTries = 0;
  var bootTimer = setInterval(function () {
    if (window.__TV_MODE) {
      clearInterval(bootTimer);
      activate();
      return;
    }
    if (++bootTries > 60) clearInterval(bootTimer);
  }, 300);
})();