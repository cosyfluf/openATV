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
  plugin._version = 0.7;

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
  var savedBandpass = null;
  var ATV_BANDWIDTH = 3000000;
  var DATV_BANDWIDTH = 1000000;
  var floatingBar = null;
  var floatingBarButtons = {};
  var digInjected = false;
  var videoEl = null;
  var panelEl = null;
  var headerEl = null;
  var metaEl = null;
  var testCardCanvas = null;
  var testCardVisible = false;

  console.log('[ATV-PLAYER] Plugin loaded, version 0.7');

  /* ===== TEST CARD (NO SIGNAL) ===== */

  function drawTestCard(canvas, reason) {
    var ctx = canvas.getContext('2d');
    var w = canvas.width;
    var h = canvas.height;

    var barColors = [
      '#c0c0c0', '#c0c000', '#00c0c0', '#00c000',
      '#c000c0', '#c00000', '#0000c0', '#ffffff'
    ];

    var barHeight = h * 0.67;
    var barWidth = w / barColors.length;

    for (var i = 0; i < barColors.length; i++) {
      ctx.fillStyle = barColors[i];
      ctx.fillRect(i * barWidth, 0, barWidth, barHeight);
    }

    var grays = ['#000000', '#131313', '#262626', '#393939', '#4d4d4d', '#606060', '#737373', '#868686', '#999999', '#acacac', '#bfbfbf', '#d2d2d2', '#e5e5e5', '#ffffff'];
    var grayWidth = w / grays.length;
    var grayTop = barHeight;
    var grayHeight = h * 0.07;
    for (var j = 0; j < grays.length; j++) {
      ctx.fillStyle = grays[j];
      ctx.fillRect(j * grayWidth, grayTop, grayWidth, grayHeight);
    }

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, h * 0.74, w, h * 0.26);

    var centerColor = '#00007b';
    ctx.fillStyle = centerColor;
    ctx.fillRect(w * 0.1, h * 0.78, w * 0.8, h * 0.18);

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.font = 'bold ' + Math.round(h * 0.1) + 'px Arial';
    ctx.fillText(reason || 'NO SIGNAL', w / 2, h * 0.55);

    ctx.font = Math.round(h * 0.04) + 'px Arial';
    ctx.fillStyle = '#ffffff';
    ctx.fillText('OpenWebRX+ ATV/DATV', w / 2, h * 0.68);

    ctx.font = 'bold ' + Math.round(h * 0.05) + 'px Courier New';
    ctx.fillStyle = '#00ff00';
    var freq = getCurrentFrequency();
    var mode = getCurrentMode();
    ctx.fillText(formatFrequency(freq) + ' | ' + (mode.toUpperCase() || 'ATV'), w / 2, h * 0.87);
  }

  function showTestCard(reason) {
    if (!panelEl) return;
    if (!testCardCanvas) {
      testCardCanvas = document.createElement('canvas');
      testCardCanvas.width = 640;
      testCardCanvas.height = 360;
      testCardCanvas.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;z-index:1;display:block;';
      testCardCanvas.className = 'openatv-testcard';
      var wrap = panelEl.querySelector('.openatv-video-wrap');
      if (wrap) {
        wrap.insertBefore(testCardCanvas, videoEl);
      }
    }
    drawTestCard(testCardCanvas, reason);
    testCardCanvas.style.display = 'block';
    if (videoEl) videoEl.style.opacity = '0';
    testCardVisible = true;
  }

  function hideTestCard() {
    if (testCardCanvas) testCardCanvas.style.display = 'none';
    if (videoEl) videoEl.style.opacity = '1';
    testCardVisible = false;
  }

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

  /* ===== FILTER BANDWIDTH ===== */

  function getDemodulator() {
    try {
      var $panel = $('#openwebrx-panel-receiver');
      if ($panel.length && $panel.demodulatorPanel) {
        var d = $panel.demodulatorPanel().getDemodulator();
        if (d && d.setBandpass) return d;
      }
    } catch (e) { console.warn('[ATV-PLAYER] demod access attempt 1 failed:', e); }
    try {
      var el = document.querySelector('.openwebrx-panel-receiver');
      if (el && el.demodulatorPanel) {
        var d2 = el.demodulatorPanel().getDemodulator();
        if (d2 && d2.setBandpass) return d2;
      }
    } catch (e) { console.warn('[ATV-PLAYER] demod access attempt 2 failed:', e); }
    return null;
  }

  function saveAndSetBandpass(mode) {
    var demod = getDemodulator();
    if (!demod || !demod.setBandpass || !demod.getBandpass) return;

    if (!savedBandpass) {
      try { savedBandpass = demod.getBandpass(); } catch (e) {}
    }

    var bw = mode === 'datv' ? DATV_BANDWIDTH : ATV_BANDWIDTH;
    try { demod.setBandpass({ low_cut: -bw, high_cut: bw }); } catch (e) {
      console.warn('[ATV-PLAYER] setBandpass failed:', e);
    }
  }

  function restoreBandpass() {
    if (!savedBandpass) return;
    var demod = getDemodulator();
    if (demod && demod.setBandpass) {
      try { demod.setBandpass(savedBandpass); } catch (e) {}
    }
    savedBandpass = null;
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
      '#openatv-bar .openwebrx-button.openwebrx-demodulator-button{padding:4px 10px;border:1px solid rgba(255,255,255,0.2);border-radius:4px;background:rgba(255,255,255,0.06);color:#ccc;cursor:pointer;font-size:11px;font-weight:600}' +
      '#openatv-bar .openwebrx-button.openwebrx-demodulator-button:hover{background:rgba(255,255,255,0.15)}' +
      '#openatv-bar .openwebrx-button.openwebrx-demodulator-button.active{background:#ffd34d;color:#111;border-color:#ffd34d}' +
      '#openatv-player-panel{position:fixed;top:120px;right:20px;width:min(440px,calc(100vw - 40px));background:rgba(0,0,0,0.9);color:#fff;border:1px solid rgba(255,211,77,0.55);border-radius:10px;box-shadow:0 8px 22px rgba(0,0,0,0.4);z-index:1200;overflow:hidden}' +
      '#openatv-player-panel .oh{display:flex;justify-content:space-between;align-items:center;padding:10px 14px 6px;font-weight:600}' +
      '#openatv-player-panel .om{padding:0 14px 10px;color:#d8d8d8;font-size:12px}' +
      '#openatv-player-panel .openatv-video-wrap{display:block;width:100%;aspect-ratio:16/9;background:#000;position:relative}' +
      '#openatv-player-panel video{display:block;width:100%;height:100%}' +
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
        btn.className = 'openwebrx-button openwebrx-demodulator-button';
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
    testCardCanvas = null; testCardVisible = false;
    restoreBandpass();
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

    var wrap = document.createElement('div');
    wrap.className = 'openatv-video-wrap';
    wrap.style.cssText = 'position:relative;width:100%;aspect-ratio:16/9;background:#000;';

    var v = document.createElement('video');
    v.autoplay = true; v.muted = true; v.controls = true; v.playsInline = true; v.preload = 'none';
    v.style.cssText = 'display:block;width:100%;height:100%;';

    wrap.appendChild(v);
    p.appendChild(h); p.appendChild(m); p.appendChild(wrap);
    document.body.appendChild(p);

    panelEl = p; headerEl = t; metaEl = m; videoEl = v;
  }

  function attachStream(state) {
    ensurePanel();
    var url = getStreamUrl();
    headerEl.textContent = state.reasonTitle;
    metaEl.textContent = state.reasonText + ' | ' + url;

    var eff = getCurrentMode() || manualMode || 'atv';
    saveAndSetBandpass(eff);

    if (activeState && activeState.streamUrl === url && activeState.signature === state.signature) return;
    if (hlsInstance) { hlsInstance.destroy(); hlsInstance = null; }

    hideTestCard();
    showTestCard('LOADING');

    if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
      videoEl.src = url; videoEl.play().catch(function () {});
      activeState = { signature: state.signature, streamUrl: url };
      setupVideoListeners();
      return;
    }

    ensureHlsLibrary().then(function () {
      if (!window.Hls || !window.Hls.isSupported()) throw new Error('HLS not supported');
      hlsInstance = new window.Hls({ lowLatencyMode: true, backBufferLength: 30 });
      hlsInstance.loadSource(url);
      hlsInstance.attachMedia(videoEl);
      hlsInstance.on(window.Hls.Events.MANIFEST_PARSED, function () {
        videoEl.play().catch(function () {});
        setupVideoListeners();
      });
      hlsInstance.on(window.Hls.Events.ERROR, function (event, data) {
        if (data.fatal) {
          showTestCard('STREAM ERROR');
        }
      });
      activeState = { signature: state.signature, streamUrl: url };
    }).catch(function (err) {
      metaEl.textContent = 'HLS error: ' + err.message;
      showTestCard('HLS ERROR');
    });
  }

  function setupVideoListeners() {
    if (!videoEl) return;

    videoEl.addEventListener('playing', function () {
      hideTestCard();
    }, { once: false });

    videoEl.addEventListener('pause', function () {
      showTestCard('PAUSED');
    }, { once: false });

    videoEl.addEventListener('ended', function () {
      showTestCard('STREAM ENDED');
    }, { once: false });

    videoEl.addEventListener('waiting', function () {
      showTestCard('BUFFERING');
    }, { once: false });

    videoEl.addEventListener('error', function () {
      showTestCard('PLAYBACK ERROR');
    }, { once: false });

    setTimeout(function () {
      if (videoEl && videoEl.paused && videoEl.readyState < 3) {
        showTestCard('NO SIGNAL');
      }
    }, 3000);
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
        btn.className = 'openwebrx-button openwebrx-demodulator-button';
        btn.textContent = item.label;
        if (manualMode === item.mode) {
          btn.classList.add('active');
        }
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
