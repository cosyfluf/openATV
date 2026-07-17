/*
 * OpenWebRX+ ATV/DATV HLS player plugin
 * Update-safe local receiver plugin for OpenWebRX+.
 */
(function () {
  var PLUGIN_NAME = 'atv-player';
  var plugin = Plugins[PLUGIN_NAME];

  plugin.no_css = true;
  plugin._version = 0.3;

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
  var modeButtonsCreated = false;
  var digInjected = false;
  var dom = {
    panel: null,
    header: null,
    meta: null,
    video: null,
    buttons: {}
  };

  function log() {
    var args = Array.prototype.slice.call(arguments);
    args.unshift('[ATV-PLAYER]');
    console.log.apply(console, args);
  }

  function normalizeMode(mode) {
    return (mode || '').toString().trim().toLowerCase();
  }

  function getCurrentMode() {
    try {
      return normalizeMode(UI.getModulation());
    } catch (err) {
      return '';
    }
  }

  function getCurrentFrequency() {
    try {
      return Math.round(UI.getFrequency());
    } catch (err) {
      return 0;
    }
  }

  function formatFrequency(freq) {
    return (freq / 1000000).toFixed(freq >= 1000000000 ? 3 : 4) + ' MHz';
  }

  function findBookmarkMatch(freq) {
    return ATV_BOOKMARKS.find(function (bookmark) {
      return Math.abs(bookmark.frequency - freq) <= MATCH_TOLERANCE_HZ;
    }) || null;
  }

  function getStreamUrl() {
    if (typeof window.OPENATV_HLS_URL === 'string' && window.OPENATV_HLS_URL.trim()) {
      return window.OPENATV_HLS_URL.trim();
    }

    var host = window.location.hostname || '127.0.0.1';
    return 'http://' + host + ':8888/atv/index.m3u8';
  }

  function ensureStyles() {
    if (document.getElementById('openatv-player-inline-style')) {
      return;
    }

    var style = document.createElement('style');
    style.id = 'openatv-player-inline-style';
    style.textContent = '\
      #openatv-mode-strip {\
        display: flex;\
        gap: 4px;\
        margin-top: 6px;\
        flex-wrap: wrap;\
      }\
      #openatv-mode-strip .openatv-mode-btn {\
        min-width: 50px;\
        text-align: center;\
        font-size: 11px;\
        padding: 4px 6px;\
        cursor: pointer;\
        border: 1px solid rgba(255,255,255,0.15);\
        border-radius: 4px;\
        background: rgba(255,255,255,0.05);\
        color: #ccc;\
      }\
      #openatv-mode-strip .openatv-mode-btn:hover {\
        background: rgba(255,255,255,0.12);\
      }\
      #openatv-mode-strip .openatv-mode-btn.active {\
        background: #ffd34d;\
        color: #111;\
        border-color: #ffd34d;\
      }\
      #openatv-player-panel {\
        position: fixed;\
        top: 76px;\
        right: 20px;\
        width: min(440px, calc(100vw - 40px));\
        background: rgba(0, 0, 0, 0.9);\
        color: #fff;\
        border: 1px solid rgba(255, 211, 77, 0.55);\
        border-radius: 10px;\
        box-shadow: 0 8px 22px rgba(0, 0, 0, 0.4);\
        z-index: 1200;\
        overflow: hidden;\
        backdrop-filter: blur(6px);\
      }\
      #openatv-player-panel .openatv-header {\
        display: flex;\
        justify-content: space-between;\
        align-items: center;\
        gap: 10px;\
        padding: 10px 14px 6px;\
        font-weight: 600;\
      }\
      #openatv-player-panel .openatv-meta {\
        padding: 0 14px 10px;\
        color: #d8d8d8;\
        font-size: 12px;\
      }\
      #openatv-player-panel video {\
        display: block;\
        width: 100%;\
        aspect-ratio: 16 / 9;\
        background: #000;\
      }\
      #openatv-player-panel .openatv-close {\
        cursor: pointer;\
        border: 0;\
        background: rgba(255, 255, 255, 0.08);\
        color: #fff;\
        border-radius: 6px;\
        padding: 6px 8px;\
      }\
      .openwebrx-secondary-demod-listbox option[data-openatv="atv"] {\
        font-weight: bold;\
        color: #ffd34d;\
      }\
      @media (max-width: 900px) {\
        #openatv-player-panel {\
          left: 10px;\
          right: 10px;\
          width: auto;\
          top: auto;\
          bottom: 12px;\
        }\
      }\
    ';
    document.head.appendChild(style);
  }

  function updateModeButtons() {
    var keys = Object.keys(dom.buttons);
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      if (dom.buttons[key]) {
        dom.buttons[key].classList.toggle('active', manualMode === key);
      }
    }
  }

  function createModeButtons() {
    if (modeButtonsCreated) {
      updateModeButtons();
      return;
    }

    var modeContainer = document.querySelector('.openwebrx-modes');
    if (!modeContainer) {
      window.setTimeout(createModeButtons, 500);
      return;
    }

    var strip = document.createElement('div');
    strip.id = 'openatv-mode-strip';

    var items = [
      { label: 'ATV', mode: 'atv' },
      { label: 'DATV', mode: 'datv' },
      { label: 'OFF', mode: 'off' }
    ];

    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var button = document.createElement('div');
      button.className = 'openatv-mode-btn';
      button.textContent = item.label;
      button.dataset.mode = item.mode;
      button.addEventListener('click', (function (m) {
        return function () {
          manualMode = m === 'off' ? null : m;
          updateModeButtons();
          scheduleEvaluate('manual-toggle');
        };
      })(item.mode));
      strip.appendChild(button);
      if (item.mode !== 'off') {
        dom.buttons[item.mode] = button;
      }
    }

    modeContainer.appendChild(strip);
    modeButtonsCreated = true;
    updateModeButtons();
  }

  function injectAtvIntoDigDropdown() {
    if (digInjected) {
      return;
    }

    var dropdown = document.querySelector('.openwebrx-secondary-demod-listbox');
    if (!dropdown) {
      return;
    }

    var existing = dropdown.querySelector('option[data-openatv="atv"]');
    if (existing) {
      return;
    }

    var option = document.createElement('option');
    option.value = 'atv';
    option.textContent = 'ATV';
    option.dataset.openatv = 'atv';

    var firstOption = dropdown.querySelector('option[value="none"]');
    if (firstOption && firstOption.nextSibling) {
      dropdown.insertBefore(option, firstOption.nextSibling);
    } else {
      dropdown.insertBefore(option, dropdown.firstChild);
    }

    dropdown.addEventListener('change', function () {
      if (dropdown.value === 'atv') {
        manualMode = 'atv';
        updateModeButtons();
        scheduleEvaluate('dig-select-atv');
      }
    });

    digInjected = true;
    log('ATV injected into DIG dropdown');
  }

  function ensureHlsLibrary() {
    if (window.Hls) {
      return Promise.resolve();
    }

    return new Promise(function (resolve, reject) {
      var existing = document.querySelector('script[data-openatv-hls]');
      if (existing) {
        existing.addEventListener('load', function () { resolve(); }, { once: true });
        existing.addEventListener('error', reject, { once: true });
        return;
      }

      var script = document.createElement('script');
      script.src = HLS_JS_URL;
      script.async = true;
      script.dataset.openatvHls = '1';
      script.onload = function () { resolve(); };
      script.onerror = function () { reject(new Error('Failed to load hls.js')); };
      document.head.appendChild(script);
    });
  }

  function destroyPlayer() {
    if (hlsInstance) {
      hlsInstance.destroy();
      hlsInstance = null;
    }

    if (dom.video) {
      dom.video.pause();
      dom.video.removeAttribute('src');
      dom.video.load();
    }

    if (dom.panel && dom.panel.parentNode) {
      dom.panel.parentNode.removeChild(dom.panel);
    }

    dom.panel = null;
    dom.header = null;
    dom.meta = null;
    dom.video = null;
    activeState = null;
  }

  function ensurePanel() {
    if (dom.panel) {
      return;
    }

    var panel = document.createElement('section');
    panel.id = 'openatv-player-panel';

    var header = document.createElement('div');
    header.className = 'openatv-header';

    var title = document.createElement('div');
    title.textContent = 'ATV/DATV Live Video';

    var close = document.createElement('button');
    close.className = 'openatv-close';
    close.type = 'button';
    close.textContent = 'Hide';
    close.addEventListener('click', function () {
      manualMode = null;
      updateModeButtons();
      destroyPlayer();
    });

    var meta = document.createElement('div');
    meta.className = 'openatv-meta';

    var video = document.createElement('video');
    video.autoplay = true;
    video.muted = true;
    video.controls = true;
    video.playsInline = true;
    video.preload = 'none';

    header.appendChild(title);
    header.appendChild(close);
    panel.appendChild(header);
    panel.appendChild(meta);
    panel.appendChild(video);

    document.body.appendChild(panel);

    dom.panel = panel;
    dom.header = title;
    dom.meta = meta;
    dom.video = video;
  }

  function attachStream(state) {
    ensurePanel();

    var streamUrl = getStreamUrl();
    dom.header.textContent = state.reasonTitle;
    dom.meta.textContent = state.reasonText + ' | ' + streamUrl;

    if (activeState && activeState.streamUrl === streamUrl && activeState.signature === state.signature) {
      return;
    }

    if (hlsInstance) {
      hlsInstance.destroy();
      hlsInstance = null;
    }

    var video = dom.video;
    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = streamUrl;
      video.play().catch(function () {});
      activeState = {
        signature: state.signature,
        streamUrl: streamUrl
      };
      return;
    }

    ensureHlsLibrary().then(function () {
      if (!window.Hls || !window.Hls.isSupported()) {
        throw new Error('HLS is not supported in this browser.');
      }

      hlsInstance = new window.Hls({
        lowLatencyMode: true,
        backBufferLength: 30
      });
      hlsInstance.loadSource(streamUrl);
      hlsInstance.attachMedia(video);
      hlsInstance.on(window.Hls.Events.MANIFEST_PARSED, function () {
        video.play().catch(function () {});
      });
      activeState = {
        signature: state.signature,
        streamUrl: streamUrl
      };
    }).catch(function (err) {
      dom.meta.textContent = 'Unable to start HLS playback: ' + err.message;
      log(err);
    });
  }

  function computeState() {
    var frequency = getCurrentFrequency();
    var currentMode = getCurrentMode();
    var bookmark = findBookmarkMatch(frequency);
    var effectiveMode = manualMode || currentMode;
    var explicitMode = effectiveMode === 'atv' || effectiveMode === 'datv' ? effectiveMode : '';
    var shouldShow = !!bookmark || !!explicitMode;

    if (!shouldShow) {
      return null;
    }

    if (bookmark) {
      return {
        signature: [bookmark.name, frequency, explicitMode || bookmark.modulation].join('|'),
        reasonTitle: explicitMode ? (explicitMode.toUpperCase() + ' Live Video') : 'ATV Bookmark Active',
        reasonText: bookmark.name + ' | ' + formatFrequency(frequency)
      };
    }

    return {
      signature: ['manual', frequency, explicitMode].join('|'),
      reasonTitle: explicitMode.toUpperCase() + ' Live Video',
      reasonText: 'Manual ' + explicitMode.toUpperCase() + ' mode | ' + formatFrequency(frequency)
    };
  }

  function evaluatePlayer() {
    updateModeButtons();
    var state = computeState();
    if (!state) {
      destroyPlayer();
      return;
    }

    attachStream(state);
  }

  function scheduleEvaluate(reason) {
    window.clearTimeout(pendingEval);
    pendingEval = window.setTimeout(function () {
      pendingEval = null;
      evaluatePlayer();
    }, reason === 'profile-change' ? 150 : 50);
  }

  plugin.init = function () {
    if (!Plugins.isLoaded('utils', 0.1)) {
      console.error('atv-player requires the utils plugin.');
      return false;
    }

    ensureStyles();

    $(document).on('event:owrx_initialized', function () {
      window.setTimeout(function () {
        createModeButtons();
        injectAtvIntoDigDropdown();
        scheduleEvaluate('init');
      }, 300);
    });

    $(document).on('event:profile_changed', function () {
      scheduleEvaluate('profile-change');
    });

    Plugins.utils.wrap_func(
      'set_offset_frequency',
      function () { return true; },
      function () {
        scheduleEvaluate('frequency-change');
      },
      Demodulator.prototype
    );

    Plugins.utils.wrap_func(
      'setMode',
      function (orig, thisArg, args) {
        var requested = normalizeMode(args[0]);
        if (requested !== 'atv' && requested !== 'datv') {
          manualMode = null;
        }
        return true;
      },
      function () {
        window.setTimeout(function () {
          createModeButtons();
          injectAtvIntoDigDropdown();
          scheduleEvaluate('mode-change');
        }, 200);
      },
      DemodulatorPanel.prototype
    );

    Plugins.utils.wrap_func(
      'setCenterFrequency',
      function () { return true; },
      function () {
        scheduleEvaluate('profile-change');
      },
      DemodulatorPanel.prototype
    );

    window.setTimeout(function () {
      createModeButtons();
      injectAtvIntoDigDropdown();
      scheduleEvaluate('late-init');
    }, 1500);

    window.setTimeout(function () {
      injectAtvIntoDigDropdown();
    }, 3000);
    window.setTimeout(function () {
      injectAtvIntoDigDropdown();
    }, 6000);

    return true;
  };
})();
