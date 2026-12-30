package link.ironip.glasses.display;

import android.os.Handler;
import android.os.SystemClock;
import android.util.Log;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** 眼镜局域网入口，仅开放 ML 页面和白名单接口。 */
final class MlTabletServer implements AutoCloseable {
    private static final int PORT = 18768;
    final String address;
    private final String root;
    private final Handler main;
    private final BridgeServer.Dispatch display;
    private final MlTabletEndpoint mobile;
    private final ServerSocket listener;
    private final ThreadPoolExecutor clients;
    private volatile boolean closed;

    MlTabletServer(String address, Handler main, BridgeServer.Dispatch display, MlTabletEndpoint mobile, String token) throws IOException {
        this.address = address;
        this.main = main;
        this.display = display;
        this.mobile = mobile;
        root = "/" + token + "/";
        listener = new ServerSocket();
        try {
            listener.setReuseAddress(true);
            listener.bind(new InetSocketAddress(InetAddress.getByName(address), PORT), 8);
        } catch (IOException error) {
            listener.close();
            throw error;
        }
        clients = new ThreadPoolExecutor(6, 6, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(16), work -> {
            Thread thread = new Thread(work, "ml-http");
            thread.setDaemon(true);
            return thread;
        });
        Thread worker = new Thread(this::serve, "ml-tablet-link");
        worker.setDaemon(true);
        worker.start();
        Log.i("MlTabletServer", "平板入口已监听 " + address + ":" + PORT);
    }

    String url() { return "http://" + address + ":" + PORT + root; }

    private void serve() {
        while (!closed) {
            try {
                Socket socket = listener.accept();
                try { clients.execute(() -> connection(socket)); }
                catch (RejectedExecutionException error) { socket.close(); }
            } catch (Exception error) {
                if (!closed) Log.d("MlTabletServer", "平板连接已关闭", error);
            }
        }
    }

    private void connection(Socket socket) {
        try (Socket connection = socket) {
            if (closed) return;
            connection.setSoTimeout(2500);
            handle(connection);
        } catch (Exception error) {
            if (!closed) Log.d("MlTabletServer", "平板连接已关闭", error);
        }
    }

    private void handle(Socket socket) throws Exception {
        InputStream input = new BufferedInputStream(socket.getInputStream());
        OutputStream output = socket.getOutputStream();
        long deadline = SystemClock.elapsedRealtime() + 1800;
        String requestLine = readLine(input, deadline);
        if (requestLine == null) return;
        String[] request = requestLine.split(" ");
        if (request.length != 3 || !request[2].startsWith("HTTP/1.")) return;
        String host = "", origin = "", mobileHeader = "", length = "0";
        boolean complete = false;
        for (int i = 0; i < 32; i++) {
            String header = readLine(input, deadline);
            if (header == null) return;
            if (header.isEmpty()) { complete = true; break; }
            int colon = header.indexOf(':');
            if (colon <= 0) return;
            String value = header.substring(colon + 1).trim();
            switch (header.substring(0, colon).toLowerCase(Locale.ROOT)) {
                case "host": host = value; break;
                case "origin": origin = value; break;
                case "x-ml-mobile": mobileHeader = value; break;
                case "content-length": length = value; break;
                case "transfer-encoding": return;
                default: break;
            }
        }
        if (!complete || !host.equals(address + ":" + PORT) || !request[1].startsWith(root)) {
            respond(output, "404 Not Found", "text/plain", "页面不存在");
            return;
        }
        String route = request[1].substring(root.length());
        MlTabletEndpoint.Response response;
        try {
            if (request[0].equals("GET")) {
                response = mobile.get(route, display, this::onMain);
            } else if (request[0].equals("POST") && mobileHeader.equals("1") && origin.equals("http://" + host)) {
                int count = Integer.parseInt(length);
                if (count <= 0 || count > 4 * 1024 * 1024) throw new IOException("请求大小无效");
                byte[] body = new byte[count];
                for (int offset = 0; offset < count; ) {
                    int received = input.read(body, offset, count - offset);
                    if (received < 0) throw new IOException("请求未收完整");
                    offset += received;
                }
                response = mobile.post(route, new JSONObject(new String(body, StandardCharsets.UTF_8)), display, this::onMain);
            } else {
                response = MlTabletEndpoint.Response.json("403 Forbidden", new JSONObject().put("error", "请求来源不符"));
            }
        } catch (Exception error) {
            String reason = error.getMessage();
            response = MlTabletEndpoint.Response.json("400 Bad Request",
                new JSONObject().put("error", reason == null ? "请求处理失败" : reason));
        }
        respond(output, response.status(), response.type(), response.body());
    }
    private <T> T onMain(Callable<T> callable) throws Exception {
        FutureTask<T> task = new FutureTask<>(() -> {
            if (closed) throw new IOException("平板连接已关闭");
            return callable.call();
        });
        if (!main.post(task)) throw new IOException("显示端未就绪");
        // 某些眼镜冷启动扬声器约需 1.2 秒，给主线程留出初始化余量。
        try { return task.get(2000, TimeUnit.MILLISECONDS); }
        catch (ExecutionException error) {
            if (error.getCause() instanceof Exception) throw (Exception) error.getCause();
            throw error;
        } finally { task.cancel(false); }
    }

    private static String readLine(InputStream input, long deadline) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        while (buffer.size() < 4096 && SystemClock.elapsedRealtime() < deadline) {
            int value = input.read();
            if (value == -1) return null;
            if (value == '\n') return buffer.toString(StandardCharsets.US_ASCII.name());
            if (value != '\r') buffer.write(value);
        }
        throw new IOException("HTTP 请求过长或超时");
    }

    private static void respond(OutputStream output, String status, String type, String value) throws IOException {
        respond(output, status, type, value.getBytes(StandardCharsets.UTF_8));
    }

    private static void respond(OutputStream output, String status, String type, byte[] body) throws IOException {
        String headers = "HTTP/1.1 " + status + "\r\nContent-Type: " + type + "; charset=utf-8\r\n"
            + "Content-Length: " + body.length + "\r\nCache-Control: no-store\r\nConnection: close\r\n"
            + "Referrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\n"
            + "Content-Security-Policy: default-src 'self'; media-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'\r\n\r\n";
        output.write(headers.getBytes(StandardCharsets.US_ASCII));
        output.write(body);
        output.flush();
    }

    @Override public void close() {
        closed = true;
        try { listener.close(); } catch (IOException ignored) { }
        clients.shutdown();
    }
}
