/*
 * OpenWebRX+ ATV/DATV HLS player plugin
 * Update-safe local receiver plugin for OpenWebRX+.
 *
 * Creates a floating control panel for ATV/DATV mode selection.
 * Also attempts to inject ATV into the DIG dropdown.
 */
(function () {
  var PLUGIN_NAME = 'atv-player';
  var plugin;

  try {
    plugin = Plugins[PLUGIN_NAME];
  } catch (e) {
    console.error('[ATV-PLAYER] Plugins object not available:', e);
    return;
  }

  if (!plugin) {
    console.error('[ATV-PLAYER] Plugin object not found for:', PLUGIN_NAME);
    return;
  }

  plugin.no_css = true;
  plugin._version = 0.5;

  var ATV_BOOKMARKS = [
    { name: 'ATV Relais (23cm Band)', frequency: 1280000000, modulation: 'atv' },
    { name: 'ATV Relais (13cm Band)', frequency: 2400000000, modulation: 'atv' },
    { name: 'QO-100 DATV Beacon', frequency: 10491500000, modulation: 'datv' }
  ];

  var MATCH_TOLERANCE_HZ = 500000;
  var HLS_JS_URL = 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js';

  var manualMode = null;
  var pendingEval = null;
  var hlsInstance = null;
  var activeState = null;
  var floatingBar = null;
  var floatingBarButtons = {};
  var digInjected = false;
  var videoEl = null;
  var panelEl = null;
  var headerEl = null;
  var metaEl = null;

  console.log('[ATV-PLAYER] Plugin loaded, version 0.5');

  function normalizeMode(mode) {
    return (mode || '').toString().trim().toLowerCase();
  }

  function getCurrentMode() {
    try { return normalizeMode(UI.getModulation()); } catch (e) { return ''; }
  }

  function getCurrentFrequency() {
    try { return Math.round(UI.getFrequency()); } catch (e) { return 0; }
  }

  function formatFrequency(freq) {
    return (freq / 1000000).toFixed(freq >= 1000000000 ? 3 : 4) + ' MHz';
  }

  function findBookmarkMatch(freq) {
    for (var i = 0; i < ATV_BOOKMARKS.length; i++) {
      if (Math.abs(ATV_BOOKMARKS[i].frequency - freq) <= MATCH_TOLERANCE_HZ) {
        return ATV_BOOKMARKS[i];
      }
    }
    return null;
  }

  function getStreamUrl() {
    if (typeof window.OPENATV_HLS_URL === 'string' && window.OPENATV_HLS_URL.trim()) {
      return window.OPENATV_HLS_URL.trim();
    }
    var host = window.location.hostname || '127.0.0.1';
    return 'http://' + host + ':8888/atv/index.m3u8';
  }

  /* ===== FLOATING BAR ===== */

  function ensureStyles() {
    if (document.getElementById('openatv-style')) return;
    var s = document.createElement('style');
    s.id = 'openatv-style';
    s.textContent =
      '#openatv-bar{position:fixed;top:76px;left:50%;transform:translateX(-50%);z-index:1100;display:flex;align-items:center;gap:8px;padding:6px 12px;background:rgba(0,0,0,0.85);border:1px solid rgba(255,211,77,0.4);border-radius:8px;font-family:sans-serif;font-size:12px;color:#fff;backdrop-filter:blur(6px);box-shadow:0 4px 16px rgba(0,0,0,0.3)}' +
      '#openatv-bar.hidden{display:none}' +
      '#openatv-bar .openatv-label{color:#ffd34d;font-weight:700;margin-right:4px}' +
      '#openatv-bar .openatv-btn{padding:4px 10px;border:1px solid rgba(255,255,255,0.2);border-radius:4px;background:rgba(255,255,255,0.06);color:#ccc;cursor:pointer;font-size:11px;font-weight:600}' +
      '#openatv-bar .openatv-btn:hover{background:rgba(255,255,255,0.15)}' +
      '#openatv-bar .openatv-btn.active{background:#ffd34d;color:#111;border-color:#ffd34d}' +
      '#openatv-player-panel{position:fixed;top:120px;right:20px;width:min(440px,calc(100vw - 40px));background:rgba(0,0,0,0.9);color:#fff;border:1px solid rgba(255,211,77,0.55);border-radius:10px;box-shadow:0 8px 22px rgba(0,0,0,0.4);z-index:1200;overflow:hidden}' +
      '#openatv-player-panel .oh{display:flex;justify-content:space-between;align-items:center;padding:10px 14px 6px;font-weight:600}' +
      '#openatv-player-panel .om{padding:0 14px 10px;color:#d8d8d8;font-size:12px}' +
      '#openatv-player-panel video{display:block;width:100%;aspect-ratio:16/9;background:#000}' +
      '#openatv-player-panel .ox{cursor:pointer;border:0;background:rgba(255,255,255,0.08);color:#fff;border-radius:6px;padding:6px 8px}' +
      '@media(max-width:900px){#openatv-player-panel{left:10px;right:10px;width:auto;top:auto;bottom:12px}}';
    document.head.appendChild(s);
  }

  function createFloatingBar() {
    if (document.getElementById('openatv-bar')) return;

    var bar = document.createElement('div');
    bar.id = 'openatv-bar';
    bar.className = 'hidden';

    var label = document.createElement('span');
    label.className = 'openatv-label';
    label.textContent = 'ATV:';
    bar.appendChild(label);

    var items = [
      { label: 'ATV', mode: 'atv' },
      { label: 'DATV', mode: 'datv' },
      { label: 'OFF', mode: 'off' }
    ];

    for (var i = 0; i < items.length; i++) {
      (function (item) {
        var btn = document.createElement('div');
        btn.className = 'openatv-btn';
        btn.textContent = item.label;
        btn.addEventListener('click', function () {
          manualMode = item.mode === 'off' ? null : item.mode;
          updateFloatingBar();
          scheduleEvaluate('bar-click');
        });
        bar.appendChild(btn);
        if (item.mode !== 'off') floatingBarButtons[item.mode] = btn;
      })(items[i]);
    }

    document.body.appendChild(bar);
    floatingBar = bar;
    console.log('[ATV-PLAYER] Floating bar created');
  }

  function updateFloatingBar() {
    if (!floatingBar) return;
    var keys = Object.keys(floatingBarButtons);
    for (var i = 0; i < keys.length; i++) {
      floatingBarButtons[keys[i]].classList.toggle('active', manualMode === keys[i]);
    }
  }

  function showFloatingBar() {
    if (floatingBar) floatingBar.classList.remove('hidden');
  }

  function hideFloatingBar() {
    if (floatingBar) floatingBar.classList.add('hidden');
  }

  /* ===== DIG DROPDOWN INJECTION ===== */

  function injectDigOption() {
    if (digInjected) return;
    var dropdown = document.querySelector('.openwebrx-secondary-demod-listbox');
    if (!dropdown) return;
    if (dropdown.querySelector('option[data-openatv]')) { digInjected = true; return; }

    var opt = document.createElement('option');
    opt.value = 'atv';
    opt.textContent = 'ATV';
    opt.dataset.openatv = '1';

    var none = dropdown.querySelector('option[value="none"]');
    if (none && none.nextSibling) {
      dropdown.insertBefore(opt, none.nextSibling);
    } else {
      dropdown.insertBefore(opt, dropdown.firstChild);
    }

    dropdown.addEventListener('change', function () {
      if (dropdown.value === 'atv') {
        manualMode = 'atv';
        updateFloatingBar();
        scheduleEvaluate('dig-change');
      }
    });

    digInjected = true;
    console.log('[ATV-PLAYER] ATV injected into DIG dropdown');
  }

  /* ===== VIDEO PLAYER ===== */

  function ensureHlsLibrary() {
    if (window.Hls) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var old = document.querySelector('script[data-openatv-hls]');
      if (old) { old.addEventListener('load', resolve, { once: true }); old.addEventListener('error', reject, { once: true }); return; }
      var sc = document.createElement('script');
      sc.src = HLS_JS_URL;
      sc.async = true;
      sc.dataset.openatvHls = '1';
      sc.onload = function () { resolve(); };
      sc.onerror = function () { reject(new Error('hls.js load failed')); };
      document.head.appendChild(sc);
    });
  }

  function destroyPlayer() {
    if (hlsInstance) { hlsInstance.destroy(); hlsInstance = null; }
    if (videoEl) { videoEl.pause(); videoEl.removeAttribute('src'); videoEl.load(); }
    if (panelEl && panelEl.parentNode) panelEl.parentNode.removeChild(panelEl);
    panelEl = null; headerEl = null; metaEl = null; videoEl = null; activeState = null;
  }

  function ensurePanel() {
    if (panelEl) return;
    var p = document.createElement('section');
    p.id = 'openatv-player-panel';

    var h = document.createElement('div');
    h.className = 'oh';
    var t = document.createElement('div');
    t.textContent = 'ATV/DATV Live Video';
    var c = document.createElement('button');
    c.className = 'ox'; c.type = 'button'; c.textContent = 'Hide';
    c.addEventListener('click', function () { manualMode = null; updateFloatingBar(); destroyPlayer(); hideFloatingBar(); });
    h.appendChild(t); h.appendChild(c);

    var m = document.createElement('div');
    m.className = 'om';

    var v = document.createElement('video');
    v.autoplay = true; v.muted = true; v.controls = true; v.playsInline = true; v.preload = 'none';

    p.appendChild(h); p.appendChild(m); p.appendChild(v);
    document.body.appendChild(p);

    panelEl = p; headerEl = t; metaEl = m; videoEl = v;
  }

  function attachStream(state) {
    ensurePanel();
    var url = getStreamUrl();
    headerEl.textContent = state.reasonTitle;
    metaEl.textContent = state.reasonText + ' | ' + url;

    if (activeState && activeState.streamUrl === url && activeState.signature === state.signature) return;
    if (hlsInstance) { hlsInstance.destroy(); hlsInstance = null; }

    if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
      videoEl.src = url; videoEl.play().catch(function () {});
      activeState = { signature: state.signature, streamUrl: url };
      return;
    }

    ensureHlsLibrary().then(function () {
      if (!window.Hls || !window.Hls.isSupported()) throw new Error('HLS not supported');
      hlsInstance = new window.Hls({ lowLatencyMode: true, backBufferLength: 30 });
      hlsInstance.loadSource(url);
      hlsInstance.attachMedia(videoEl);
      hlsInstance.on(window.Hls.Events.MANIFEST_PARSED, function () { videoEl.play().catch(function () {}); });
      activeState = { signature: state.signature, streamUrl: url };
    }).catch(function (err) {
      metaEl.textContent = 'HLS error: ' + err.message;
    });
  }

  /* ===== STATE EVALUATION ===== */

  function computeState() {
    var freq = getCurrentFrequency();
    var curMode = getCurrentMode();
    var bookmark = findBookmarkMatch(freq);
    var eff = manualMode || curMode;
    var expl = (eff === 'atv' || eff === 'datv') ? eff : '';
    var show = !!bookmark || !!expl;
    if (!show) return null;

    if (bookmark) {
      return {
        sig: [bookmark.name, freq, expl || bookmark.modulation].join('|'),
        reasonTitle: expl ? (expl.toUpperCase() + ' Live Video') : 'ATV Bookmark Active',
        reasonText: bookmark.name + ' | ' + formatFrequency(freq)
      };
    }
    return {
      sig: ['manual', freq, expl].join('|'),
      reasonTitle: expl.toUpperCase() + ' Live Video',
      reasonText: 'Manual ' + expl.toUpperCase() + ' mode | ' + formatFrequency(freq)
    };
  }

  function evaluatePlayer() {
    updateFloatingBar();
    updateDigHighlight();
    var state = computeState();
    if (!state) { destroyPlayer(); hideFloatingBar(); return; }
    showFloatingBar();
    attachStream(state);
  }

  function updateDigHighlight() {
    try {
      var dd = document.querySelector('.openwebrx-button-dig');
      if (dd) dd.classList.toggle('highlighted', !!manualMode);
    } catch (e) {}
  }

  function scheduleEvaluate(reason) {
    window.clearTimeout(pendingEval);
    pendingEval = window.setTimeout(function () {
      pendingEval = null;
      evaluatePlayer();
    }, reason === 'profile-change' ? 150 : 50);
  }

  /* ===== INIT ===== */

  plugin.init = function () {
    console.log('[ATV-PLAYER] init called');

    ensureStyles();
    createFloatingBar();

    $(document).on('event:owrx_initialized', function () {
      console.log('[ATV-PLAYER] owrx_initialized');
      setTimeout(function () {
        injectDigOption();
        evaluatePlayer();
      }, 500);
    });

    $(document).on('event:profile_changed', function () {
      scheduleEvaluate('profile-change');
    });

    try {
      Plugins.utils.wrap_func(
        'set_offset_frequency',
        function () { return true; },
        function () { scheduleEvaluate('freq-change'); },
        Demodulator.prototype
      );
    } catch (e) { console.warn('[ATV-PLAYER] Could not wrap set_offset_frequency:', e); }

    try {
      Plugins.utils.wrap_func(
        'setCenterFrequency',
        function () { return true; },
        function () { scheduleEvaluate('center-change'); },
        DemodulatorPanel.prototype
      );
    } catch (e) { console.warn('[ATV-PLAYER] Could not wrap setCenterFrequency:', e); }

    try {
      Plugins.utils.wrap_func(
        'render',
        function () { return true; },
        function () {
          setTimeout(function () {
            injectDigOption();
            reinjectModeButtons();
          }, 100);
          return arguments[0];
        },
        DemodulatorPanel.prototype
      );
    } catch (e) { console.warn('[ATV-PLAYER] Could not wrap render:', e); }

    setTimeout(function () {
      injectDigOption();
      reinjectModeButtons();
      evaluatePlayer();
    }, 2000);

    setInterval(function () {
      injectDigOption();
    }, 3000);

    return true;
  };

  function reinjectModeButtons() {
    var container = document.querySelector('.openwebrx-modes');
    if (!container) return;

    var existing = document.getElementById('openatv-mode-strip');
    if (existing) existing.parentNode.removeChild(existing);

    var strip = document.createElement('div');
    strip.id = 'openatv-mode-strip';

    var items = [
      { label: 'ATV', mode: 'atv' },
      { label: 'DATV', mode: 'datv' },
      { label: 'OFF', mode: 'off' }
    ];

    for (var i = 0; i < items.length; i++) {
      (function (item) {
        var btn = document.createElement('div');
        btn.className = 'openatv-btn';
        btn.textContent = item.label;
        btn.style.cssText = 'min-width:50px;text-align:center;font-size:11px;padding:4px 6px;cursor:pointer;border:1px solid rgba(255,255,255,0.15);border-radius:4px;background:rgba(255,255,255,0.05);color:#ccc;';
        if (manualMode === item.mode) {
          btn.style.background = '#ffd34d';
          btn.style.color = '#111';
        }
        btn.addEventListener('click', function () {
          manualMode = item.mode === 'off' ? null : item.mode;
          updateFloatingBar();
          scheduleEvaluate('mode-strip-click');
          reinjectModeButtons();
        });
        strip.appendChild(btn);
      })(items[i]);
    }

    container.appendChild(strip);
    console.log('[ATV-PLAYER] Mode buttons injected into .openwebrx-modes');
  }
})();
