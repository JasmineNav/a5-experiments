const player = document.getElementById('audio-player');
let current;

export function stopVoice() { current?.finish('stopped'); }

export function startVoice(src, { owned = false, preview = false } = {}) {
  stopVoice();
  let resolveEnd;
  const ended = new Promise(resolve => { resolveEnd = resolve; });
  const token = { preview, started: false, finish };
  current = token;
  let timeout = setTimeout(() => finish('timeout'), 5000);

  function finish(result) {
    if (current !== token) return;
    current = null;
    clearTimeout(timeout);
    player.onended = player.onerror = player.onpause = null;
    player.pause();
    if (owned) URL.revokeObjectURL(src);
    resolveEnd(result);
  }

  player.onended = () => { if (player.ended) finish('ended'); };
  player.onerror = () => { if (player.error) finish('error'); };
  player.onpause = () => { if (token.started && player.paused && !player.ended) finish('interrupted'); };
  player.src = src;
  player.muted = false;
  const started = Promise.race([
    player.play().catch(error => {
      finish('error');
      throw error;
    }),
    ended.then(result => {
      if (result !== 'ended') throw new Error(result);
    }),
  ]).then(() => {
    if (current !== token) return;
    token.started = true;
    clearTimeout(timeout);
    timeout = setTimeout(() => finish('timeout'), 25000);
  });
  return { started, ended };
}

export function stopPreview() { if (current?.preview) stopVoice(); }

export function setPlaybackSession() {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; }
  catch { /* 旧版 Safari 使用媒体播放器的默认音频类别。 */ }
}

// 路线播报必须先落盘请求。点按时用同一个播放器播放一段 0.1 秒的静音，取得 Safari 播放许可。
const silentWav = new Uint8Array(1644);
const header = new DataView(silentWav.buffer);
header.setUint32(0, 0x52494646); // RIFF
header.setUint32(4, silentWav.length - 8, true);
header.setUint32(8, 0x57415645); // WAVE
header.setUint32(12, 0x666d7420); // fmt
header.setUint32(16, 16, true);
header.setUint16(20, 1, true); // PCM
header.setUint16(22, 1, true); // 单声道
header.setUint32(24, 8000, true);
header.setUint32(28, 16000, true);
header.setUint16(32, 2, true);
header.setUint16(34, 16, true);
header.setUint32(36, 0x64617461); // data
header.setUint32(40, silentWav.length - 44, true);

export function unlockAudio() {
  setPlaybackSession();
  const src = URL.createObjectURL(new Blob([silentWav], { type: 'audio/wav' }));
  const { started } = startVoice(src, { owned: true });
  return started.then(() => { stopVoice(); return true; }, () => false);
}

const mimeTypes = { wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac', webm: 'audio/webm' };
export function playClip(bytes, path, { preview = false } = {}) {
  const type = mimeTypes[path.split('.').at(-1).toLowerCase()] ?? '';
  return startVoice(URL.createObjectURL(new Blob([bytes], { type })), { owned: true, preview });
}
