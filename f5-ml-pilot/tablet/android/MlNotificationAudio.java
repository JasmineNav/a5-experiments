package link.ironip.glasses.display;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.os.Handler;
import android.os.SystemClock;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.function.Consumer;
import java.util.function.LongConsumer;

/** 绘制前用静音启动输出，双眼完成绘制后把提示音写入同一音轨。 */
final class MlNotificationAudio implements AutoCloseable {
    private static final int SAMPLE_RATE = 48_000;
    private static final int CHUNK_BYTES = SAMPLE_RATE * 2 / 100;
    private final Handler main;
    private final AudioTrack track;
    private final byte[] pcm;
    private final byte[] silence;
    private volatile int generation;

    MlNotificationAudio(Context context, AudioAttributes attributes, Handler main) {
        this.main = main;
        pcm = readPreset(context);
        int minimum = AudioTrack.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
        track = new AudioTrack.Builder()
                .setAudioAttributes(attributes)
                .setAudioFormat(new AudioFormat.Builder().setSampleRate(SAMPLE_RATE)
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                .setTransferMode(AudioTrack.MODE_STREAM)
                .setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
                .setBufferSizeInBytes(Math.max(minimum, CHUNK_BYTES * 2))
                .build();
        int threshold = track.setStartThresholdInFrames(Math.min(track.getBufferSizeInFrames(), CHUNK_BYTES / 2));
        if (threshold <= 0) {
            track.release();
            throw new IllegalStateException("device_audio_buffer_invalid");
        }
        silence = new byte[threshold * 2];
    }

    void prime(float volume) {
        track.setVolume(volume);
        if (track.write(silence, 0, silence.length, AudioTrack.WRITE_NON_BLOCKING) != silence.length) {
            throw new IllegalStateException("device_audio_buffer_failed");
        }
        track.play();
    }

    void play(LongConsumer started, Consumer<String> failed) {
        int current = generation;
        Thread writer = new Thread(() -> {
            try {
                for (int offset = 0; offset < pcm.length && generation == current;) {
                    int bytes = track.write(pcm, offset, Math.min(CHUNK_BYTES, pcm.length - offset), AudioTrack.WRITE_BLOCKING);
                    if (generation != current) return;
                    if (bytes <= 0) throw new IllegalStateException("device_audio_write_failed");
                    if (offset == 0) {
                        long queuedAt = SystemClock.uptimeMillis();
                        main.post(() -> { if (generation == current) started.accept(queuedAt); });
                    }
                    offset += bytes;
                }
            } catch (RuntimeException error) {
                main.post(() -> { if (generation == current) failed.accept("device_audio_write_failed"); });
            }
        }, "ml-notification-audio");
        writer.setDaemon(true);
        writer.start();
    }

    void stop() {
        generation++;
        if (track.getPlayState() == AudioTrack.PLAYSTATE_PLAYING) track.pause();
        track.flush();
        if (track.getPlayState() != AudioTrack.PLAYSTATE_STOPPED) track.stop();
    }

    @Override public void close() {
        track.release();
    }

    private static byte[] readPreset(Context context) {
        try (InputStream stream = context.getResources().openRawResource(R.raw.notification);
                ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            for (int count; (count = stream.read(buffer)) != -1;) bytes.write(buffer, 0, count);
            ByteBuffer wav = ByteBuffer.wrap(bytes.toByteArray()).order(ByteOrder.LITTLE_ENDIAN);
            boolean validFormat = false;
            for (int offset = 12; offset + 8 <= wav.limit();) {
                int chunk = wav.getInt(offset), size = wav.getInt(offset + 4), start = offset + 8;
                if (size < 0 || size > wav.limit() - start) break;
                if (chunk == 0x20746d66 && size >= 16) { // fmt
                    validFormat = wav.getShort(start) == 1 && wav.getShort(start + 2) == 1
                            && wav.getInt(start + 4) == SAMPLE_RATE && wav.getShort(start + 14) == 16;
                } else if (chunk == 0x61746164 && validFormat && size > 0 && size % 2 == 0) { // data
                    byte[] pcm = new byte[size];
                    wav.position(start);
                    wav.get(pcm);
                    return pcm;
                }
                offset = start + size + (size % 2);
            }
            throw new IllegalStateException("device_audio_format_invalid");
        } catch (IOException error) {
            throw new IllegalStateException("device_audio_load_failed", error);
        }
    }
}
