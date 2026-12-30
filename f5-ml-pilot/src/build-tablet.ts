import { copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join, resolve } from 'node:path';
import { conditionsFor } from '../public/ml1120/core.js';
import { EXPERIMENT_ID, ROOT, hashOf, loadContent, loadSite } from './content.ts';

const output = process.argv[2];
if (!output) throw new Error('请提供独立的 Android 构建目录。');
const android = resolve(output, 'android');
const base = join(ROOT, '../vendor/glasses-display/android');
const overlay = join(ROOT, 'tablet/android');
const appPath = 'app/src/main';
const javaPath = join(appPath, 'java/link/ironip/glasses/display');
const assets = join(android, appPath, 'assets/ml-tablet');
const publicRoot = join(ROOT, 'public/ml1120');
const content = loadContent(), site = loadSite(content);

// 只复制构建输入，避免沿用原项目的构建缓存或 local.properties。
mkdirSync(android, { recursive: true });
for (const name of ['app/src', 'app/build.gradle.kts', 'gradle', 'vendor', 'signing', 'settings.gradle.kts',
  'build.gradle.kts', 'gradle.properties', 'gradlew.bat', 'gradlew']) {
  const destination = join(android, name);
  mkdirSync(resolve(destination, '..'), { recursive: true });
  cpSync(join(base, name), destination, { recursive: true, force: true });
}
for (const name of ['MlTabletLink.java', 'MlTabletServer.java', 'MlTabletStore.java', 'MlTabletEndpoint.java', 'MlNotificationAudio.java']) {
  copyFileSync(join(overlay, name), join(android, javaPath, name));
}

function update(relative: string, replacements: [string, string][]) {
  const filename = join(android, relative);
  let source = readFileSync(filename, 'utf8').replaceAll('\r\n', '\n');
  for (const [from, to] of replacements) {
    if (source.split(from).length !== 2) throw new Error(`显示基座与平板适配不匹配：${relative} / ${from}`);
    source = source.replace(from, () => to);
  }
  writeFileSync(filename, source);
}

update('app/build.gradle.kts', [
  ['applicationId = "link.ironip.glasses.display"', 'applicationId = "link.ironip.glasses.display.mltablet"'],
  ['versionCode = 20401', 'versionCode = 20414'],
  ['versionName = "2.4.1"', 'versionName = "2.4.1-ml-tablet.10.4"'],
  ['resValue("string", "app_name", "显示端")', 'resValue("string", "app_name", "ML 平板操作台")'],
]);
update(join(appPath, 'AndroidManifest.xml'), [
  ['    <uses-permission android:name="android.permission.WAKE_LOCK" />',
    '    <uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="android.permission.WAKE_LOCK" />'],
]);
update(join(javaPath, 'MainActivity.java'), [
  ['    private BridgeServer bridge;', '    private BridgeServer bridge;\n    private MlTabletLink tablet;\n    private String[] tabletStandby;'],
  ['ledger = new Ledger(this); bridge = new BridgeServer(main, this::command, connected -> onHostChanged());',
    'ledger = new Ledger(this); tablet = new MlTabletLink(this, main, this::tabletCommand, ledger); wifiLockWanted = true;'],
  ['        main.post(() -> { link = info; showStandby(); });\n        if (bridge == null || !bridge.hasClient()) linkHandler.postDelayed(linkRefresh, 5000);',
    '        String[] lines = tablet == null ? new String[]{"ML 平板操作台", "无法初始化实验入口"} : tablet.refresh(info.ip);\n'
    + '        main.post(() -> { link = info; tabletStandby = lines; showStandby(); });\n        linkHandler.postDelayed(linkRefresh, 3000);'],
  ['String[] lines = bridge != null && !bridge.hasClient() && link != null ? link.lines(VERSION) : null;',
    'String[] lines = tabletStandby;'],
  ['    private MessageView left()', '    private JSONObject tabletCommand(JSONObject envelope) throws Exception {\n'
    + '        if (envelope.getString("command").equals("status")) return new JSONObject().put("ready", isDisplayReady()).put("busy", active != null);\n'
    + '        return command(envelope);\n    }\n    private MessageView left()'],
  ['        if(focused&&runtime!=null)runtime.startupPermissions();\n', ''],
  ['        if (bridge != null) bridge.close();', '        if (tablet != null) tablet.close();'],
]);
// ML 在提交视觉刺激前准备音频焦点并用静音启动音轨。
update(join(javaPath, 'TonePlayer.java'), [
  ['    private final SoundPool pool;\n    private final int sample;\n    private boolean ready;\n    private String preparationError;',
    '    private final MlNotificationAudio notification;'],
  ['    private int stream;\n', ''],
  ['        pool=new SoundPool.Builder().setMaxStreams(1).setAudioAttributes(attributes).build();\n'
    + '        pool.setOnLoadCompleteListener((p,s,status)->{ready=status==0;if(!ready)preparationError="device_audio_load_failed";});\n'
    + '        sample=pool.load(context,R.raw.notification,1);',
    '        notification = new MlNotificationAudio(context, attributes, main);'],
  ['    void play(JSONObject tone, Evidence evidence) {',
    '    Runnable prepare(JSONObject tone, Evidence evidence) {'],
  ['if(audio.getStreamVolume(AudioManager.STREAM_MUSIC)==0){fail.accept("device_audio_muted");return;}',
    'if(audio.getStreamVolume(AudioManager.STREAM_MUSIC)==0)return () -> fail.accept("device_audio_muted");'],
  ['            if(audio.requestAudioFocus(requested)!=AudioManager.AUDIOFOCUS_REQUEST_GRANTED){fail.accept("device_audio_focus_denied");stop();return;}',
    `            if (audio.requestAudioFocus(requested) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
                stop(); return () -> fail.accept("device_audio_focus_denied");
            }
            if (tone.has("preset")) notification.prime((float) tone.getDouble("volume"));
            return () -> {
                if (focus != requested) return;
                if (failed[0]) { stop(); return; }
                start(tone, evidence, requested, fail);
            };
        } catch (Exception error) {
            stop(); return () -> fail.accept("device_audio_start_failed");
        }
    }
    private void start(JSONObject tone, Evidence evidence, AudioFocusRequest requested, java.util.function.Consumer<String> fail) {
        try {`],
  ['                if(preparationError!=null||!ready){fail.accept(preparationError==null?"device_audio_not_loaded":preparationError);stop();return;}\n'
    + '                stream=pool.play(sample,volume,volume,1,0,1f);\n'
    + '                if(stream==0){fail.accept("device_audio_start_failed");stop();return;}',
    `                notification.play(startedAt -> {
                    if (focus != requested) return;
                    evidence.record("cue_started", null, startedAt);
                    main.postDelayed(() -> { if (focus == requested) stop(); }, 1100);
                }, error -> {
                    if (focus == requested) { fail.accept(error); stop(); }
                });
                return;`],
  ['if(stream!=0){pool.stop(stream);stream=0;}', 'notification.stop();'],
  ['@Override public void close(){stop();pool.release();}', '@Override public void close(){stop();notification.close();}'],
]);
update(join(javaPath, 'MainActivity.java'), [
  ['        String hideReason;', '        String hideReason;\n        Runnable pendingCue;'],
  ['        Display display = new Display(payload); active = display;',
    '        Display display = new Display(payload); active = display;\n'
    + '        if (payload.has("tone")) display.pendingCue = prepareTone(payload, false);'],
  ['        if(display.request.has("tone"))playTone(display.request,false);',
    `        Runnable cue = display.pendingCue;
        display.pendingCue = null;
        if (cue != null) cue.run();`],
  ['    private void playTone(JSONObject request, boolean standalone) {',
    '    private void playTone(JSONObject request, boolean standalone) { prepareTone(request, standalone).run(); }\n\n'
    + '    private Runnable prepareTone(JSONObject request, boolean standalone) {'],
  ['        if(tones==null)evidence.record("cue_failed","device_audio_initialization_failed",null);\n        else tones.play(request.optJSONObject("tone"),evidence);',
    '        if (tones == null) return () -> evidence.record("cue_failed", "device_audio_initialization_failed", null);\n'
    + '        return tones.prepare(request.optJSONObject("tone"), evidence);'],
  ['        if (!display.failed) { display.failed = true; event(display, "failed", error); }',
    `        if (!display.failed) {
            display.failed = true;
            if (display.pendingCue != null) {
                display.pendingCue = null;
                if (tones != null) tones.stop();
            }
            event(display, "failed", error);
        }`],
  ['        display.hiding = true;',
    `        display.hiding = true;
        if (display.pendingCue != null) {
            display.pendingCue = null;
            if (tones != null) tones.stop();
        }`],
]);
update(join(javaPath, 'Ledger.java'), [
  ['    JSONArray events(long after) throws Exception {', `    JSONArray mobileEvents(String sessionId) throws Exception {
        JSONArray result = new JSONArray();
        try (Cursor rows = getReadableDatabase().rawQuery("SELECT body FROM events WHERE body LIKE ? ORDER BY seq",
                new String[]{"%\\\"request_id\\\":\\\"" + sessionId + "-%"})) {
            while (rows.moveToNext()) {
                JSONObject event = new JSONObject(rows.getString(0));
                if (event.getString("request_id").startsWith(sessionId + "-")) result.put(event);
            }
        }
        return result;
    }
    JSONArray events(long after) throws Exception {`],
]);

mkdirSync(assets, { recursive: true });
const writeAsset = (name: string, source: string) => writeFileSync(join(assets, name), source);
writeAsset('content.json', JSON.stringify({ content, site, content_hash: hashOf({ content, site }) }));
const participants = Object.keys(content.latin_square);
const assignments = Object.fromEntries(participants.map(id => [id, conditionsFor(content, id)]));
// r3—r7 使用旧的 ML-A06 文案。r8 起使用同一条新文案。
const oldTextVersions = ['ml-pilot-2026-11-20-r3', 'ml-pilot-2026-11-20-r4', 'ml-pilot-2026-11-20-r5', 'ml-pilot-2026-11-20-r6', 'ml-pilot-2026-11-20-r7'];
const compatibleVersions = content.material_version === 'ml-pilot-2026-11-20-r10'
  ? [...oldTextVersions, 'ml-pilot-2026-11-20-r8', 'ml-pilot-2026-11-20-r9'] : [];
const messageTextOverrides = Object.fromEntries(oldTextVersions.filter(version => compatibleVersions.includes(version)).map(version =>
  [version, { 'ML-A06': '可帮你核对两处房间的设备接口型号，避免送错配件。' }]));
writeAsset('presentation.json', JSON.stringify({ material_version: content.material_version, presentation: content.presentation,
  compatible_material_versions: compatibleVersions, message_text_overrides: messageTextOverrides,
  max_trigger_lag_ms: content.timing.max_trigger_lag_ms, assignments }));
const html = readFileSync(join(publicRoot, 'console.html'), 'utf8')
  .replace('<html lang="zh-CN">', '<html lang="zh-CN" data-mobile="glasses">')
  .replace('href="/style.css"', 'href="style.css"').replace('src="/console.js"', 'src="console.js"');
if (!html.includes('data-mobile="glasses"') || html.includes('src="/console.js"')) throw new Error('无法启用平板操作台。');
writeAsset('index.html', html);
for (const name of ['console.js', 'core.js', 'mobile.js', 'style.css']) copyFileSync(join(publicRoot, name), join(assets, name));
const exportSource = readFileSync(join(ROOT, 'src/export.ts'), 'utf8')
  .replace('../public/ml1120/core.js', './core.js')
  .replace("import { EXPERIMENT, type MessageView } from './store.ts';", `const EXPERIMENT = ${JSON.stringify(EXPERIMENT_ID)};`);
if (exportSource.includes('./store.ts')) throw new Error('平板导出仍依赖电脑服务。');
writeAsset('mobile-export.js', stripTypeScriptTypes(exportSource, { mode: 'strip' }));
console.log(`ML 平板版 ${content.material_version} 已准备构建：${android}`);
