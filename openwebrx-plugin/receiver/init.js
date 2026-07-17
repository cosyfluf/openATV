// Local OpenWebRX+ receiver plugins for the ATV extension.
(async () => {
  if (!Plugins.isLoaded('utils', 0.1)) {
    await Plugins.load('https://0xaf.github.io/openwebrxplus-plugins/receiver/utils/utils.js');
  }

  if (!Plugins.isLoaded('notify', 0.1)) {
    await Plugins.load('https://0xaf.github.io/openwebrxplus-plugins/receiver/notify/notify.js');
  }

  await Plugins.load('atv-player');
})();
