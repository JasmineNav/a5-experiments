package link.ironip.glasses.display;

import android.content.Context;
import android.os.Handler;
import android.util.Log;

import java.util.UUID;

/** 按眼镜的 Wi-Fi 地址维护平板入口。热点分配新地址时重新监听，数据和入口密钥保留。 */
final class MlTabletLink implements AutoCloseable {
    private final Handler main;
    private final BridgeServer.Dispatch display;
    private final MlTabletEndpoint endpoint;
    private final String token;
    private MlTabletServer server;
    private boolean closed;

    MlTabletLink(Context context, Handler main, BridgeServer.Dispatch display, Ledger ledger) throws Exception {
        this.main = main;
        this.display = display;
        this.endpoint = new MlTabletEndpoint(context, ledger);
        var preferences = context.getSharedPreferences("ml-tablet-link", Context.MODE_PRIVATE);
        String saved = preferences.getString("browser_path", null);
        if (saved == null) {
            saved = UUID.randomUUID().toString().replace("-", "");
            preferences.edit().putString("browser_path", saved).apply();
        }
        token = saved;
    }

    synchronized String[] refresh(String address) {
        if (closed) return null;
        if (server != null && !server.address.equals(address)) {
            server.close();
            server = null;
        }
        if (address == null) return new String[]{"ML 平板操作台", "请连接手机热点"};
        if (server == null) {
            try { server = new MlTabletServer(address, main, display, endpoint, token); }
            catch (Exception error) {
                Log.e("MlTabletLink", "眼镜入口监听失败", error);
                return new String[]{"ML 平板操作台", "入口启动失败，正在重试"};
            }
        }
        return new String[]{"ML 平板操作台 · 同一手机热点", server.url()};
    }

    @Override public synchronized void close() {
        closed = true;
        if (server != null) server.close();
        endpoint.close();
    }
}
