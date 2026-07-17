# OpenWebRX+ ATV extension

This repo contains an update-safe ATV/DATV video integration for OpenWebRX+ on Ubuntu Noble. It is split into three parts:

1. `linux-root/etc/openwebrx/bookmarks.d/atv_bookmarks.json`
2. `linux-root/etc/mediamtx/mediamtx.yml`, `linux-root/usr/local/bin/install-mediamtx.sh`, `linux-root/usr/local/bin/atv-streamer.sh`, and the systemd units
3. `openwebrx-plugin/receiver/atv-player/atv-player.js` plus `deploy_atv_plugin.sh`

## Important note

Current upstream OpenWebRX+ builds expose the local plugin system under `htdocs/plugins/receiver/init.js` and `htdocs/plugins/receiver/<plugin>/<plugin>.js`, but they do **not** currently ship built-in `atv` or `datv` modulation modes. This project therefore keeps core OpenWebRX untouched and implements:

- exact ATV bookmark frequencies
- automatic player activation on those frequencies
- a small local `ATV` / `DATV` / `OFF` plugin toggle for manual activation

That keeps the extension update-safe while still giving you a manual override path.

## Generated tree

```text
.
├── README.md
├── deploy_atv_plugin.sh
├── linux-root
│   ├── etc
│   │   ├── default
│   │   │   └── atv-streamer
│   │   ├── mediamtx
│   │   │   └── mediamtx.yml
│   │   ├── openwebrx
│   │   │   └── bookmarks.d
│   │   │       └── atv_bookmarks.json
│   │   └── systemd
│   │       └── system
│   │           ├── atv-streamer.service
│   │           └── mediamtx.service
│   └── usr
│       └── local
│           └── bin
│               ├── atv-streamer.sh
│               └── install-mediamtx.sh
└── openwebrx-plugin
    └── receiver
        ├── atv-player
        │   └── atv-player.js
        └── init.js
```

## Install on Ubuntu Noble

Run the following from the project root on the Ubuntu host:

```bash
chmod +x deploy_atv_plugin.sh \
  linux-root/usr/local/bin/install-mediamtx.sh \
  linux-root/usr/local/bin/atv-streamer.sh
```

### 1. Install packages

```bash
sudo apt update
sudo apt install -y ffmpeg curl tar
```

Install `leandvb` separately if you want live DATV demodulation. The streamer script works without it and will fall back to a file source or generated test card.

### 2. Install the bookmark file

```bash
sudo install -Dm644 \
  linux-root/etc/openwebrx/bookmarks.d/atv_bookmarks.json \
  /etc/openwebrx/bookmarks.d/atv_bookmarks.json
```

### 3. Install MediaMTX

```bash
sudo linux-root/usr/local/bin/install-mediamtx.sh
sudo install -Dm644 linux-root/etc/mediamtx/mediamtx.yml /etc/mediamtx/mediamtx.yml
```

### 4. Install the streamer and optional environment file

```bash
sudo install -Dm755 linux-root/usr/local/bin/atv-streamer.sh /usr/local/bin/atv-streamer.sh
sudo install -Dm644 linux-root/etc/default/atv-streamer /etc/default/atv-streamer
sudo mkdir -p /var/lib/openwebrx/atv
```

If you want to loop a sample source immediately, drop a file such as `example.ts` or `example.mp4` into `/var/lib/openwebrx/atv/`.

### 5. Install the systemd units

```bash
sudo install -Dm644 linux-root/etc/systemd/system/mediamtx.service /etc/systemd/system/mediamtx.service
sudo install -Dm644 linux-root/etc/systemd/system/atv-streamer.service /etc/systemd/system/atv-streamer.service
sudo systemctl daemon-reload
sudo systemctl enable --now mediamtx.service atv-streamer.service
```

### 6. Deploy the OpenWebRX+ plugin

```bash
sudo ./deploy_atv_plugin.sh
```

The deploy script:

- finds the active OpenWebRX `htdocs` directory
- restores `plugins/receiver/atv-player/atv-player.js`
- appends an idempotent loader block to `plugins/receiver/init.js`
- restarts OpenWebRX if it can auto-detect the service name

### 7. Verify the stream

From the Ubuntu host:

```bash
systemctl status mediamtx.service --no-pager
systemctl status atv-streamer.service --no-pager
curl -I http://127.0.0.1:8888/atv/index.m3u8
```

If the streamer is in fallback mode, the HLS endpoint should still come up and show the generated test card.

## Plugin behavior

The plugin activates the HLS video player when either of these is true:

- the tuned frequency matches one of the ATV bookmark center frequencies within `±500 kHz`
- the user presses the plugin-provided `ATV` or `DATV` button

The player is fully destroyed when neither condition is true. That tears down the `<video>` element and the `hls.js` instance so the browser stops pulling the stream.

## Streamer behavior

`/usr/local/bin/atv-streamer.sh` checks sources in this order:

1. `ATV_ANALOG_HOOK` or `ATV_DATV_HOOK`
2. a local media file in `/var/lib/openwebrx/atv/`
3. an IQ recording in `/var/lib/openwebrx/atv/`
4. a generated ATV test card with live clock and sine-wave audio

The IQ branch is intentionally a stub unless you supply a real `leandvb` or analog demod pipeline through `/etc/default/atv-streamer`.

## Ports

This stack is configured around the default MediaMTX listener ports:

- `8554/tcp` for RTSP
- `1935/tcp` for RTMP publish
- `8888/tcp` for HLS playback

The plugin uses `http://<current-openwebrx-host>:8888/atv/index.m3u8` unless you override it with `window.OPENATV_HLS_URL`.

## Restore after apt upgrades

If an OpenWebRX+ package update clears the plugin directory, restore it with:

```bash
cd /path/to/this/project
sudo ./deploy_atv_plugin.sh
```

That is the intended one-command restore path.
