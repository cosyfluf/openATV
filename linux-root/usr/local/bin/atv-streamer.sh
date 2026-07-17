#!/usr/bin/env bash
set -Eeuo pipefail

SERVER_HOST="${SERVER_HOST:-127.0.0.1}"
RTMP_URL="${RTMP_URL:-rtmp://${SERVER_HOST}:1935/atv}"
HLS_URL="${HLS_URL:-http://${SERVER_HOST}:8888/atv/index.m3u8}"
VIDEO_SIZE="${VIDEO_SIZE:-1280x720}"
FRAME_RATE="${FRAME_RATE:-25}"
AUDIO_RATE="${AUDIO_RATE:-48000}"
VIDEO_BITRATE="${VIDEO_BITRATE:-2500k}"
AUDIO_BITRATE="${AUDIO_BITRATE:-128k}"
GOP_SIZE="${GOP_SIZE:-50}"

ATV_MEDIA_DIR="${ATV_MEDIA_DIR:-/var/lib/openwebrx/atv}"
ATV_SOURCE_FILE="${ATV_SOURCE_FILE:-}"
ATV_IQ_RECORDING="${ATV_IQ_RECORDING:-}"
ATV_ANALOG_HOOK="${ATV_ANALOG_HOOK:-}"
ATV_DATV_HOOK="${ATV_DATV_HOOK:-}"
ATV_MODE="${ATV_MODE:-auto}"
FFMPEG_BIN="${FFMPEG_BIN:-ffmpeg}"
LEANDVB_BIN="${LEANDVB_BIN:-leandvb}"

FONT_FILE="${FONT_FILE:-/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf}"
TEST_CARD_LABEL="${TEST_CARD_LABEL:-OpenWebRX+ ATV Test Card}"

mkdir -p "$ATV_MEDIA_DIR"

log() {
  printf '[%s] %s\n' "$(date '+%F %T')" "$*"
}

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    log "Missing required command: $1"
    exit 1
  fi
}

escape_drawtext() {
  local value="$1"
  value="${value//\\/\\\\}"
  value="${value//:/\\:}"
  value="${value//\'/\\\'}"
  printf '%s' "$value"
}

find_source_file() {
  local candidates=()

  if [[ -n "$ATV_SOURCE_FILE" ]]; then
    candidates+=("$ATV_SOURCE_FILE")
  fi

  while IFS= read -r path; do
    candidates+=("$path")
  done < <(find "$ATV_MEDIA_DIR" -maxdepth 1 -type f \( \
      -iname '*.mp4' -o -iname '*.mkv' -o -iname '*.ts' -o -iname '*.m2ts' -o \
      -iname '*.mov' -o -iname '*.avi' -o -iname '*.nut' -o -iname '*.webm' \
    \) | sort)

  local file
  for file in "${candidates[@]}"; do
    if [[ -f "$file" ]]; then
      printf '%s\n' "$file"
      return 0
    fi
  done

  return 1
}

find_iq_recording() {
  local candidates=()

  if [[ -n "$ATV_IQ_RECORDING" ]]; then
    candidates+=("$ATV_IQ_RECORDING")
  fi

  while IFS= read -r path; do
    candidates+=("$path")
  done < <(find "$ATV_MEDIA_DIR" -maxdepth 1 -type f \( \
      -iname '*.iq' -o -iname '*.cfile' -o -iname '*.cf32' -o -iname '*.fc32' -o -iname '*.s16' \
    \) | sort)

  local file
  for file in "${candidates[@]}"; do
    if [[ -f "$file" ]]; then
      printf '%s\n' "$file"
      return 0
    fi
  done

  return 1
}

publish_file_loop() {
  local input_file="$1"
  log "Publishing looped file source: $input_file"
  exec "$FFMPEG_BIN" -hide_banner -loglevel warning -re -stream_loop -1 -i "$input_file" \
    -vf "scale=${VIDEO_SIZE}:force_original_aspect_ratio=decrease,pad=${VIDEO_SIZE}:(ow-iw)/2:(oh-ih)/2:black,format=yuv420p" \
    -c:v libx264 -preset veryfast -tune zerolatency \
    -b:v "$VIDEO_BITRATE" -maxrate "$VIDEO_BITRATE" -bufsize 2M \
    -g "$GOP_SIZE" -keyint_min "$GOP_SIZE" -sc_threshold 0 \
    -c:a aac -ar "$AUDIO_RATE" -b:a "$AUDIO_BITRATE" \
    -f flv "$RTMP_URL"
}

publish_test_card() {
  local escaped_label escaped_hls_url draw_clock draw_title graph_overlay
  escaped_label="$(escape_drawtext "${TEST_CARD_LABEL}")"
  escaped_hls_url="$(escape_drawtext "HLS: ${HLS_URL}")"
  draw_clock="drawtext=fontfile=${FONT_FILE}:text='%{localtime\\\\:%Y-%m-%d %H\\\\:%M\\\\:%S}':x=w-tw-30:y=h-th-20:fontsize=32:fontcolor=white:box=1:boxcolor=0x00000099"
  draw_title="drawtext=fontfile=${FONT_FILE}:text='${escaped_label}':x=(w-text_w)/2:y=40:fontsize=46:fontcolor=white:box=1:boxcolor=0x00000099"
  graph_overlay="drawbox=x=40:y=110:w=w-80:h=110:color=black@0.4:t=fill,drawtext=fontfile=${FONT_FILE}:text='Fallback stream active':x=60:y=135:fontsize=34:fontcolor=yellow,drawtext=fontfile=${FONT_FILE}:text='${escaped_hls_url}':x=60:y=180:fontsize=24:fontcolor=white"

  log "No live ATV input detected, publishing generated test card."
  exec "$FFMPEG_BIN" -hide_banner -loglevel warning -re \
    -f lavfi -i "testsrc2=size=${VIDEO_SIZE}:rate=${FRAME_RATE}" \
    -f lavfi -i "sine=frequency=1000:sample_rate=${AUDIO_RATE}:beep_factor=4" \
    -vf "${draw_title},${graph_overlay},${draw_clock},format=yuv420p" \
    -c:v libx264 -preset veryfast -tune zerolatency \
    -b:v "$VIDEO_BITRATE" -maxrate "$VIDEO_BITRATE" -bufsize 2M \
    -g "$GOP_SIZE" -keyint_min "$GOP_SIZE" -sc_threshold 0 \
    -c:a aac -ar "$AUDIO_RATE" -b:a "$AUDIO_BITRATE" \
    -f flv "$RTMP_URL"
}

run_hook() {
  local mode="$1"
  local command_text="$2"

  if [[ -z "$command_text" ]]; then
    return 1
  fi

  log "Running ${mode} hook pipeline."
  log "Hook command: $command_text"
  exec bash -lc "$command_text"
}

publish_iq_stub() {
  local iq_file="$1"
  log "Found IQ recording: $iq_file"
  log "No ${ATV_MODE^^} hook command configured, falling back to generated test card."
  log "Use ATV_DATV_HOOK or ATV_ANALOG_HOOK to pipe leandvb/ffmpeg output into ${RTMP_URL}."
  publish_test_card
}

main() {
  require_cmd "$FFMPEG_BIN"

  if [[ "$ATV_MODE" == "datv" ]] && command -v "$LEANDVB_BIN" >/dev/null 2>&1; then
    log "leandvb detected at $(command -v "$LEANDVB_BIN")"
  fi

  if [[ "$ATV_MODE" == "analog" ]]; then
    run_hook "analog" "$ATV_ANALOG_HOOK" || true
  elif [[ "$ATV_MODE" == "datv" ]]; then
    run_hook "datv" "$ATV_DATV_HOOK" || true
  else
    run_hook "analog" "$ATV_ANALOG_HOOK" || run_hook "datv" "$ATV_DATV_HOOK" || true
  fi

  local source_file=""
  if source_file="$(find_source_file)"; then
    publish_file_loop "$source_file"
  fi

  local iq_file=""
  if iq_file="$(find_iq_recording)"; then
    publish_iq_stub "$iq_file"
  fi

  publish_test_card
}

main "$@"
