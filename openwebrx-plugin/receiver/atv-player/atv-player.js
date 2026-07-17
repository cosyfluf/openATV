/*
 * OpenWebRX+ ATV/DATV HLS player plugin
 * Update-safe local receiver plugin for OpenWebRX+.
 */
(function () {
  const PLUGIN_NAME = 'atv-player';
  const plugin = Plugins[PLUGIN_NAME];

  plugin.no_css = true;
  plugin._version = 0.2;

  const ATV_BOOKMARKS = [
    { name: 'ATV Relais (23cm Band)', frequency: 1280000000, modulation: 'atv' },
    { name: 'ATV Relais (13cm Band)', frequency: 2400000000, modulation: 'atv' },
    { name: 'QO-100 DATV Beacon', frequency: 10491500000, modulation: 'datv' }
  ];

  const MATCH_TOLERANCE_HZ = 500000;
  const HLS_JS_URL = 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js';

  let manualMode = null;
  let pendingEval = null;
  let hlsInstance = null;
  let activeState = null;
  let digDropdownInjected = false;
  let dom = {
    panel: null,
    header: null,
    meta: null,
    video: null,
    buttons: {},
    digOption: null
  };

  function log() {
    const args = Array.prototype.slice.call(arguments);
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

    const host = window.location.hostname || '127.0.0.1';
    return 'http://' + host + ':8888/atv/index.m3u8';
  }

  function ensureStyles() {
    if (document.getElementById('openatv-player-inline-style')) {
      return;
    }

    const style = document.createElement('style');
    style.id = 'openatv-player-inline-style';
    style.textContent = `
      #openatv-mode-strip {
        display: flex;
        gap: 6px;
        margin-top: 8px;
        flex-wrap: wrap;
      }
      #openatv-mode-strip .openatv-mode-btn {
        min-width: 54px;
        text-align: center;
      }
      #openatv-mode-strip .openatv-mode-btn.active {
        background: #ffd34d;
        color: #111;
      }
      #openatv-player-panel {
        position: fixed;
        top: 76px;
        right: 20px;
        width: min(440px, calc(100vw - 40px));
        background: rgba(0, 0, 0, 0.9);
        color: #fff;
        border: 1px solid rgba(255, 211, 77, 0.55);
        border-radius: 10px;
        box-shadow: 0 8px 22px rgba(0, 0, 0, 0.4);
        z-index: 1200;
        overflow: hidden;
        backdrop-filter: blur(6px);
      }
      #openatv-player-panel .openatv-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        padding: 10px 14px 6px;
        font-weight: 600;
      }
      #openatv-player-panel .openatv-meta {
        padding: 0 14px 10px;
        color: #d8d8d8;
        font-size: 12px;
      }
      #openatv-player-panel video {
        display: block;
        width: 100%;
        aspect-ratio: 16 / 9;
        background: #000;
      }
      #openatv-player-panel .openatv-close {
        cursor: pointer;
        border: 0;
        background: rgba(255, 255, 255, 0.08);
        color: #fff;
        border-radius: 6px;
        padding: 6px 8px;
      }
      #openatv-decoder-badge {
        display: inline-block;
        padding: 2px 8px;
        border-radius: 4px;
        background: #ffd34d;
        color: #111;
        font-size: 11px;
        font-weight: 700;
        margin-left: 8px;
        vertical-align: middle;
      }
      #openatv-decoder-badge.hidden {
        display: none;
      }
      @media (max-width: 900px) {
        #openatv-player-panel {
          left: 10px;
          right: 10px;
          width: auto;
          top: auto;
          bottom: 12px;
        }
      }
    `;
    document.head.appendChild(style);
  }

  function updateModeButtons() {
    Object.keys(dom.buttons).forEach(function (key) {
      dom.buttons[key].classList.toggle('active', manualMode === key);
    });
  }

  // Inject ATV option into the digital modes dropdown
  function injectAtvIntoDigDropdown() {
    if (digDropdownInjected) {
      return;
    }

    // Try to find the digital modes dropdown using various selectors
    var selectors = [
      '#openwebrx-panel-receiver .openwebrx-digital-modes select',
      '#openwebrx-panel-receiver select[name="digital_mode"]',
      '#openwebrx-panel-receiver .openwebrx-digimodes select',
      '#openwebrx-panel-receiver .openwebrx-secondary select',
      '#openwebrx-panel-receiver select'
    ];

    var dropdown = null;
    for (var i = 0; i < selectors.length; i++) {
      dropdown = document.querySelector(selectors[i]);
      if (dropdown) {
        break;
      }
    }

    if (!dropdown) {
      return;
    }

    // Check if ATV option already exists
    var existingOption = dropdown.querySelector('option[data-openatv="atv"]');
    if (existingOption) {
      return;
    }

    // Create ATV option
    var option = document.createElement('option');
    option.value = 'atv';
    option.textContent = 'ATV';
    option.dataset.openatv = 'atv';
    option.style.fontWeight = 'bold';
    option.style.color = '#ffd34d';

    // Insert at the top of the dropdown
    if (dropdown.firstChild) {
      dropdown.insertBefore(option, dropdown.firstChild);
    } else {
      dropdown.appendChild(option);
    }

    // Handle selection change
    dropdown.addEventListener('change', function () {
      if (dropdown.value === 'atv') {
        manualMode = 'atv';
        updateModeButtons();
        scheduleEvaluate('dig-dropdown-atv');
      }
    });

    dom.digOption = option;
    digDropdownInjected = true;
    log('ATV injected into digital modes dropdown');
  }

  // Update the decoder mode badge display
  function updateDecoderBadge() {
    var badge = document.getElementById('openatv-decoder-badge');
    var state = computeState();

    if (!state) {
      if (badge) {
        badge.classList.add('hidden');
      }
      return;
    }

    // Find or create the badge element
    if (!badge) {
      badge = document.createElement('span');
      badge.id = 'openatv-decoder-badge';
      badge.classList.add('hidden');

      // Try to find the mode display area to append the badge
      var modeContainer = document.querySelector('#openwebrx-panel-receiver .openwebrx-modes');
      if (modeContainer) {
        modeContainer.appendChild(badge);
      }
    }

    // Show the badge with the current ATV/DATV mode
    var modeLabel = manualMode ? manualMode.toUpperCase() : 'ATV';
    badge.textContent = modeLabel;
    badge.classList.remove('hidden');
  }

  function createModeButtons() {
    if (document.getElementById('openatv-mode-strip')) {
      updateModeButtons();
      return;
    }

    const modeContainer = document.querySelector('#openwebrx-panel-receiver .openwebrx-modes');
    if (!modeContainer) {
      window.setTimeout(createModeButtons, 500);
      return;
    }

    const strip = document.createElement('div');
    strip.id = 'openatv-mode-strip';

    [
      { label: 'ATV', mode: 'atv' },
      { label: 'DATV', mode: 'datv' },
      { label: 'OFF', mode: 'off' }
    ].forEach(function (item) {
      const button = document.createElement('div');
      button.className = 'openwebrx-button openatv-mode-btn';
      button.textContent = item.label;
      button.dataset.mode = item.mode;
      button.addEventListener('click', function () {
        manualMode = item.mode === 'off' ? null : item.mode;
        updateModeButtons();
        scheduleEvaluate('manual-toggle');
      });
      strip.appendChild(button);
      if (item.mode !== 'off') {
        dom.buttons[item.mode] = button;
      }
    });

    modeContainer.appendChild(strip);
    updateModeButtons();

    // Also try to inject ATV into the DIG dropdown
    injectAtvIntoDigDropdown();
  }

  function ensureHlsLibrary() {
    if (window.Hls) {
      return Promise.resolve();
    }

    return new Promise(function (resolve, reject) {
      const existing = document.querySelector('script[data-openatv-hls]');
      if (existing) {
        existing.addEventListener('load', function () { resolve(); }, { once: true });
        existing.addEventListener('error', reject, { once: true });
        return;
      }

      const script = document.createElement('script');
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

    const panel = document.createElement('section');
    panel.id = 'openatv-player-panel';

    const header = document.createElement('div');
    header.className = 'openatv-header';

    const title = document.createElement('div');
    title.textContent = 'ATV/DATV Live Video';

    const close = document.createElement('button');
    close.className = 'openatv-close';
    close.type = 'button';
    close.textContent = 'Hide';
    close.addEventListener('click', function () {
      manualMode = null;
      updateModeButtons();
      destroyPlayer();
    });

    const meta = document.createElement('div');
    meta.className = 'openatv-meta';

    const video = document.createElement('video');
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

    const streamUrl = getStreamUrl();
    dom.header.textContent = state.reasonTitle;
    dom.meta.textContent = state.reasonText + ' \u2022 ' + streamUrl;

    if (activeState && activeState.streamUrl === streamUrl && activeState.signature === state.signature) {
      return;
    }

    if (hlsInstance) {
      hlsInstance.destroy();
      hlsInstance = null;
    }

    const video = dom.video;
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
    const frequency = getCurrentFrequency();
    const currentMode = getCurrentMode();
    const bookmark = findBookmarkMatch(frequency);
    const effectiveMode = manualMode || currentMode;
    const explicitMode = effectiveMode === 'atv' || effectiveMode === 'datv' ? effectiveMode : '';
    const shouldShow = !!bookmark || !!explicitMode;

    if (!shouldShow) {
      return null;
    }

    if (bookmark) {
      return {
        signature: [bookmark.name, frequency, explicitMode || bookmark.modulation].join('|'),
        reasonTitle: explicitMode ? (explicitMode.toUpperCase() + ' Live Video') : 'ATV Bookmark Active',
        reasonText: bookmark.name + ' \u2022 ' + formatFrequency(frequency)
      };
    }

    return {
      signature: ['manual', frequency, explicitMode].join('|'),
      reasonTitle: explicitMode.toUpperCase() + ' Live Video',
      reasonText: 'Manual ' + explicitMode.toUpperCase() + ' mode \u2022 ' + formatFrequency(frequency)
    };
  }

  function evaluatePlayer() {
    updateModeButtons();
    updateDecoderBadge();
    const state = computeState();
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
      createModeButtons();
      scheduleEvaluate('init');
    });

    $(document).on('event:profile_changed', function () {
      scheduleEvaluate('profile-change');
    });

    // Listen for bookmarks update to try injecting into DIG dropdown
    $(document).on('server:bookmarks:after', function () {
      window.setTimeout(function () {
        injectAtvIntoDigDropdown();
      }, 500);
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
        const requested = normalizeMode(args[0]);
        if (requested !== 'atv' && requested !== 'datv') {
          manualMode = null;
        }
        return true;
      },
      function () {
        createModeButtons();
        scheduleEvaluate('mode-change');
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
      scheduleEvaluate('late-init');
    }, 800);

    // Retry DIG dropdown injection with increasing delays
    window.setTimeout(function () {
      injectAtvIntoDigDropdown();
    }, 2000);
    window.setTimeout(function () {
      injectAtvIntoDigDropdown();
    }, 5000);

    return true;
  };
})();
