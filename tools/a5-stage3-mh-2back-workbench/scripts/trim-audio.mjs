import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const audioDir = resolve(process.argv[2] ?? 'tools/a5-stage3-mh-2back-workbench/assets/audio');

function parseWav(buf) {
  if (buf.subarray(0, 4).toString('ascii') !== 'RIFF' || buf.subarray(8, 12).toString('ascii') !== 'WAVE') {
    throw new Error('Not a valid RIFF/WAVE file');
  }
  let offset = 12;
  let channels = 1;
  let sampleRate = 22050;
  let bitsPerSample = 16;
  let dataStart = -1;
  let dataSize = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.subarray(offset, offset + 4).toString('ascii');
    const size = buf.readUInt32LE(offset + 4);
    if (id === 'fmt ') {
      channels = buf.readUInt16LE(offset + 10);
      sampleRate = buf.readUInt32LE(offset + 12);
      bitsPerSample = buf.readUInt16LE(offset + 22);
    } else if (id === 'data') {
      dataStart = offset + 8;
      dataSize = size;
      break;
    }
    offset += 8 + size + (size % 2);
  }
  if (dataStart < 0 || bitsPerSample !== 16 || channels !== 1) {
    throw new Error(`Unsupported WAV format: ch=${channels}, bits=${bitsPerSample}`);
  }
  const sampleCount = Math.floor(dataSize / 2);
  const samples = new Int16Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    samples[i] = buf.readInt16LE(dataStart + i * 2);
  }
  return { sampleRate, samples };
}

function encodeWav(sampleRate, samples) {
  const dataBytes = samples.length * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples.length; i += 1) {
    buf.writeInt16LE(samples[i], 44 + i * 2);
  }
  return buf;
}

const rawFiles = readdirSync(audioDir)
  .filter((f) => f.endsWith('.raw.wav'))
  .sort();

const manifest = {
  generated_at: new Date().toISOString(),
  sample_rate_hz: 22050,
  files: {},
};

for (const rawFile of rawFiles) {
  const id = rawFile.replace(/\.raw\.wav$/, '');
  const rawPath = join(audioDir, rawFile);
  const { sampleRate, samples } = parseWav(readFileSync(rawPath));
  const threshold = 420; // ~-38 dBFS
  let start = 0;
  while (start < samples.length && Math.abs(samples[start]) < threshold) start += 1;
  let end = samples.length - 1;
  while (end > start && Math.abs(samples[end]) < threshold) end -= 1;

  const isDigit = id.startsWith('digit_');
  const leadSamples = Math.round((sampleRate * (isDigit ? 12 : 18)) / 1000);
  const trailSamples = Math.round((sampleRate * (isDigit ? 30 : 50)) / 1000);
  const sliceStart = Math.max(0, start - leadSamples);
  const sliceEnd = Math.min(samples.length, end + 1 + trailSamples);
  const trimmed = samples.subarray(sliceStart, sliceEnd);

  // Peak normalize to ~88% full scale (-1.1 dBFS) for crisp corridor intelligibility
  let peak = 1;
  for (let i = 0; i < trimmed.length; i += 1) {
    const a = Math.abs(trimmed[i]);
    if (a > peak) peak = a;
  }
  const gain = Math.min(4.0, (32767 * 0.88) / peak);
  const fadeSamples = Math.min(Math.round((sampleRate * 5) / 1000), Math.floor(trimmed.length / 4));
  const out = new Int16Array(trimmed.length);
  for (let i = 0; i < trimmed.length; i += 1) {
    let env = 1;
    if (i < fadeSamples) env = i / fadeSamples;
    else if (i >= trimmed.length - fadeSamples) env = (trimmed.length - 1 - i) / fadeSamples;
    const v = Math.round(trimmed[i] * gain * env);
    out[i] = Math.max(-32768, Math.min(32767, v));
  }

  const wavBuf = encodeWav(sampleRate, out);
  const finalName = `${id}.wav`;
  const finalPath = join(audioDir, finalName);
  writeFileSync(finalPath, wavBuf);
  unlinkSync(rawPath);

  const durationMs = Math.round((out.length / sampleRate) * 1000);
  const sha256 = createHash('sha256').update(wavBuf).digest('hex');
  manifest.sample_rate_hz = sampleRate;
  manifest.files[id] = {
    file_name: finalName,
    url: `/audio/${finalName}`,
    duration_ms: durationMs,
    bytes: wavBuf.length,
    sha256,
  };
}

writeFileSync(join(audioDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log('Trimmed & normalized audio assets:');
for (const [id, info] of Object.entries(manifest.files)) {
  console.log(`  ${id.padEnd(18)} ${String(info.duration_ms).padStart(4)} ms  (${info.bytes} B)`);
}
