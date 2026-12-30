package link.ironip.glasses.display;

import android.content.Context;
import android.os.SystemClock;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.FileNotFoundException;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;

/** 眼镜提供操作台和备份。显示只允许当前材料、指定被试和任务对应的信息。 */
final class MlTabletEndpoint implements AutoCloseable {
    interface MainThread { JSONObject run(Callable<JSONObject> work) throws Exception; }

    record Response(String status, String type, byte[] body) {
        static Response json(String status, JSONObject body) {
            return new Response(status, "application/json", body.toString().getBytes(StandardCharsets.UTF_8));
        }
        static Response ok(JSONObject body) { return json("200 OK", body); }
    }

    private static final Map<String, String> FILES = Map.of(
        "", "index.html", "console.js", "console.js", "core.js", "core.js",
        "mobile.js", "mobile.js", "style.css", "style.css", "mobile-export.js", "mobile-export.js", "api/content", "content.json");
    private final Context context;
    private final Ledger ledger;
    private final MlTabletStore backups;
    private final JSONObject config;
    private final String version;
    private final Set<String> supportedVersions;
    private final Map<String, Long> permits = new LinkedHashMap<>();

    MlTabletEndpoint(Context context, Ledger ledger) throws Exception {
        this.context = context.getApplicationContext();
        this.ledger = ledger;
        config = new JSONObject(new String(asset("presentation.json"), StandardCharsets.UTF_8));
        version = config.getString("material_version");
        Set<String> versions = new HashSet<>();
        versions.add(version);
        JSONArray compatible = config.optJSONArray("compatible_material_versions");
        if (compatible != null) for (int i = 0; i < compatible.length(); i++) versions.add(compatible.getString(i));
        supportedVersions = Set.copyOf(versions);
        backups = new MlTabletStore(context);
    }

    Response get(String route, BridgeServer.Dispatch display, MainThread ui) throws Exception {
        String file = FILES.get(route);
        if (file != null) {
            try { return new Response("200 OK", mediaType(file), asset(file)); }
            catch (FileNotFoundException missing) { return error("404 Not Found", "资源不存在"); }
        }
        if (route.equals("api/health")) return Response.ok(new JSONObject().put("ok", true)
            .put("experiment_id", "f5-ml-pilot").put("mode", "glasses").put("material_version", version));
        if (route.equals("api/mobile/permit")) {
            JSONObject state = ui.run(() -> display.command(envelope("status", new JSONObject())));
            boolean ready = state.getBoolean("ready") && !state.getBoolean("busy");
            return Response.ok(new JSONObject().put("ready", ready).put("ticket", ready ? permit() : JSONObject.NULL));
        }
        if (route.equals("api/mobile/sessions")) return Response.ok(new JSONObject().put("sessions", backups.sessions()));
        if (route.startsWith("api/mobile/session/")) {
            String id = session(route.substring("api/mobile/session/".length()));
            if (backups.isDeleted(id)) return error("404 Not Found", "会话已删除");
            return Response.ok(backups.backup(id).put("device_events", ledger.mobileEvents(id)));
        }
        if (route.startsWith("api/mobile/events/")) {
            String id = session(route.substring("api/mobile/events/".length()));
            if (backups.isDeleted(id)) return error("404 Not Found", "会话已删除");
            JSONObject state = ui.run(() -> display.command(envelope("status", new JSONObject())));
            return Response.ok(new JSONObject().put("ready", state.getBoolean("ready")).put("events", ledger.mobileEvents(id)));
        }
        return error("404 Not Found", "页面不存在");
    }

    Response post(String route, JSONObject body, BridgeServer.Dispatch display, MainThread ui) throws Exception {
        if (route.equals("api/sessions/delete")) {
            backups.deleteSession(session(body.getString("session_id")));
            return Response.ok(new JSONObject().put("deleted", true));
        }
        if (route.equals("api/sync")) {
            String id = session(body.getString("session_id"));
            return Response.ok(backups.sync(id, body.getJSONArray("events"), body.getJSONArray("messages"), supportedVersions));
        }
        if (route.equals("api/mobile/send")) return send(body, display, ui);
        if (route.equals("api/mobile/confirm")) return confirm(body, display, ui);
        return error("404 Not Found", "接口不存在");
    }

    private Response confirm(JSONObject body, BridgeServer.Dispatch display, MainThread ui) throws Exception {
        String id = session(body.getString("session_id"));
        if (backups.isDeleted(id)) return error("404 Not Found", "会话已删除");
        String request = body.getString("request_id");
        String materialVersion = body.getString("material_version");
        boolean canConfirm = version.equals(materialVersion)
                || (supportedVersions.contains(materialVersion)
                    && Set.of("ml-pilot-2026-11-20-r5", "ml-pilot-2026-11-20-r6", "ml-pilot-2026-11-20-r7",
                        "ml-pilot-2026-11-20-r8", "ml-pilot-2026-11-20-r9").contains(materialVersion));
        if (!canConfirm
                || !"confirm_read_done".equals(config.getJSONObject("presentation").getString("participant_action"))
                || !request.matches(id + "-ML\\d{2}-ML-[NA]\\d{2}")) {
            return error("400 Bad Request", "材料版本或确认消息编号无效");
        }
        JSONObject payload = new JSONObject().put("request_id", request).put("device_id", "ml-tablet:" + ledger.id);
        return Response.ok(ui.run(() -> display.command(envelope("confirm", payload))));
    }

    private Response send(JSONObject body, BridgeServer.Dispatch display, MainThread ui) throws Exception {
        String id = session(body.getString("session_id"));
        String participant = body.getString("participant");
        int taskIndex = body.getInt("task_index");
        JSONObject assignment = config.getJSONObject("assignments").getJSONArray(participant).getJSONObject(taskIndex);
        String task = assignment.getString("task_id"), message = assignment.getString("message_id");
        String request = id + "-" + task + "-" + message, device = "ml-tablet:" + ledger.id;
        String materialVersion = body.getString("material_version");
        if (!supportedVersions.contains(materialVersion) || !request.equals(body.getString("request_id"))) {
            return error("400 Bad Request", "材料版本或消息身份不一致");
        }
        JSONObject reply = new JSONObject().put("request_id", request).put("device_id", device);
        if (backups.isDeleted(id)) return Response.ok(reply.put("status", "not_sent").put("error", "会话已删除"));
        Long issued = takePermit(body.getString("ticket"));
        int remaining = body.getInt("remaining_ms");
        if (issued == null || remaining <= 0 || remaining > config.getInt("max_trigger_lag_ms")
                || SystemClock.elapsedRealtime() - issued >= remaining) {
            return Response.ok(reply.put("status", "not_sent").put("error", "已错过本次触发时机"));
        }
        JSONObject overrides = config.getJSONObject("message_text_overrides").optJSONObject(materialVersion);
        String text = overrides == null ? assignment.getString("text")
            : overrides.optString(message, assignment.getString("text"));
        JSONObject tone = new JSONObject().put("preset", "notification").put("duration_ms", 983).put("volume", 1);
        JSONObject payload = new JSONObject().put("request_id", request).put("device_id", device)
            .put("session_id", id).put("participant_id", participant).put("stage_id", task).put("message_id", message)
            .put("text", text).put("duration_ms", config.getJSONObject("presentation").getInt("duration_ms"))
            .put("display_mode", "timed_confirmable").put("tone", tone);
        try {
            JSONObject evidence = ui.run(() -> {
                if (SystemClock.elapsedRealtime() - issued >= remaining) {
                    throw new IllegalStateException("trigger_expired");
                }
                return display.command(envelope("show_text", payload));
            });
            return Response.ok(reply.put("status", "accepted").put("evidence", evidence));
        } catch (Exception failure) {
            String reason = failure.getMessage();
            boolean notSent = "trigger_expired".equals(reason) || "device_display_not_ready".equals(reason)
                || "device_busy_no_queue".equals(reason);
            return Response.ok(reply.put("status", notSent ? "not_sent" : "unacknowledged")
                .put("error", reason == null ? "眼镜发送未确认" : reason));
        }
    }

    private synchronized String permit() throws Exception {
        long now = SystemClock.elapsedRealtime();
        int expiry = config.getInt("max_trigger_lag_ms");
        permits.entrySet().removeIf(entry -> now - entry.getValue() >= expiry);
        if (permits.size() >= 128) permits.remove(permits.keySet().iterator().next());
        String token = UUID.randomUUID().toString();
        permits.put(token, now);
        return token;
    }

    private synchronized Long takePermit(String token) { return permits.remove(token); }

    private static String session(String id) {
        if (!id.matches("[A-Za-z0-9-]{8,64}")) throw new IllegalArgumentException("会话编号无效");
        return id;
    }

    private byte[] asset(String name) throws Exception {
        try (InputStream input = context.getAssets().open("ml-tablet/" + name);
                ByteArrayOutputStream result = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            for (int count; (count = input.read(buffer)) != -1; ) result.write(buffer, 0, count);
            return result.toByteArray();
        }
    }

    private static String mediaType(String name) {
        if (name.endsWith(".html")) return "text/html";
        if (name.endsWith(".js")) return "text/javascript";
        if (name.endsWith(".css")) return "text/css";
        return "application/json";
    }

    private static Response error(String status, String message) throws Exception {
        return Response.json(status, new JSONObject().put("error", message));
    }

    private static JSONObject envelope(String command, JSONObject payload) throws Exception {
        return new JSONObject().put("protocol", "glasses-display/2").put("command", command).put("payload", payload);
    }

    @Override public void close() { backups.close(); }
}
