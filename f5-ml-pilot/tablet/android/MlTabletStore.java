package link.ironip.glasses.display;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;

/** 平板 事件的眼镜备份。只追加；重传相同序号幂等。备份不驱动显示。 */
final class MlTabletStore extends SQLiteOpenHelper {
    MlTabletStore(Context context) {
        super(context, "ml-tablet.sqlite", null, 2);
    }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE events(session_id TEXT NOT NULL,seq INTEGER NOT NULL,body TEXT NOT NULL,received_at TEXT NOT NULL,PRIMARY KEY(session_id,seq))");
        db.execSQL("CREATE TABLE message_backups(id INTEGER PRIMARY KEY AUTOINCREMENT,session_id TEXT NOT NULL,body TEXT NOT NULL)");
        db.execSQL("CREATE INDEX message_session ON message_backups(session_id,id)");
        createDeletedSessions(db);
    }

    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion == 1 && newVersion == 2) createDeletedSessions(db);
        else throw new IllegalStateException("备份数据库需要迁移");
    }

    private static void createDeletedSessions(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE deleted_sessions(session_id TEXT PRIMARY KEY, deleted_at TEXT NOT NULL)");
    }

    void deleteSession(String id) {
        getWritableDatabase().execSQL("INSERT OR IGNORE INTO deleted_sessions(session_id,deleted_at) VALUES (?,?)",
                new String[]{id, utc()});
    }

    boolean isDeleted(String id) { return isDeleted(getReadableDatabase(), id); }

    private static boolean isDeleted(SQLiteDatabase db, String id) {
        try (Cursor cursor = db.rawQuery("SELECT 1 FROM deleted_sessions WHERE session_id=?", new String[]{id})) {
            return cursor.moveToFirst();
        }
    }

    JSONObject sync(String id, JSONArray batch, JSONArray messages, Set<String> supportedVersions) throws Exception {
        if (batch.length() > 500 || messages.length() > 3) throw new IllegalArgumentException("备份数据超出上限");
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            int through = 0;
            try (Cursor cursor = db.rawQuery("SELECT MAX(seq) FROM events WHERE session_id=?", new String[]{id})) {
                if (cursor.moveToFirst()) through = cursor.getInt(0);
            }
            if (isDeleted(db, id)) {
                db.setTransactionSuccessful();
                return new JSONObject().put("acked_through", through).put("accepted", 0).put("duplicates", 0).put("deleted", true);
            }
            int accepted = 0, duplicates = 0;
            String received = utc();
            for (int i = 0; i < batch.length(); i++) {
                JSONObject event = batch.getJSONObject(i);
                if (!id.equals(event.getString("session_id"))) throw new IllegalArgumentException("备份会话编号不一致");
                int seq = event.getInt("seq");
                String body = event.toString();
                if (seq <= through) {
                    try (Cursor cursor = db.rawQuery("SELECT body FROM events WHERE session_id=? AND seq=?",
                            new String[]{id, Integer.toString(seq)})) {
                        if (!cursor.moveToFirst() || !body.equals(cursor.getString(0))) {
                            throw new IllegalArgumentException("同一序号的记录不同，请保留原记录并导出 平板 备份");
                        }
                    }
                    duplicates++;
                    continue;
                }
                if (seq != through + 1) throw new IllegalArgumentException("备份记录的序号不连续");
                boolean created = "session_created".equals(event.getString("type"));
                if (created != (seq == 1) || (created && !supportedVersions.contains(event.getJSONObject("data")
                        .getJSONObject("content").getString("material_version")))) {
                    throw new IllegalArgumentException("会话材料版本与眼镜不一致");
                }
                ContentValues values = new ContentValues();
                values.put("session_id", id);
                values.put("seq", seq);
                values.put("body", body);
                values.put("received_at", received);
                db.insertOrThrow("events", null, values);
                through = seq;
                accepted++;
            }
            String snapshot = messages.toString();
            if (through > 0 && !snapshot.equals(latestMessages(db, id))) {
                ContentValues values = new ContentValues();
                values.put("session_id", id);
                values.put("body", snapshot);
                db.insertOrThrow("message_backups", null, values);
            }
            db.setTransactionSuccessful();
            return new JSONObject().put("acked_through", through).put("accepted", accepted).put("duplicates", duplicates);
        } finally {
            db.endTransaction();
        }
    }

    private String latestMessages(SQLiteDatabase db, String id) {
        try (Cursor cursor = db.rawQuery("SELECT body FROM message_backups WHERE session_id=? ORDER BY id DESC LIMIT 1", new String[]{id})) {
            return cursor.moveToFirst() ? cursor.getString(0) : "[]";
        }
    }

    JSONArray sessions() {
        JSONArray result = new JSONArray();
        try (Cursor cursor = getReadableDatabase().rawQuery(
                "SELECT DISTINCT e.session_id FROM events e WHERE NOT EXISTS (SELECT 1 FROM deleted_sessions d WHERE d.session_id=e.session_id) ORDER BY e.session_id", null)) {
            while (cursor.moveToNext()) result.put(cursor.getString(0));
        }
        return result;
    }

    JSONObject backup(String id) throws Exception {
        SQLiteDatabase db = getReadableDatabase();
        JSONArray events = new JSONArray(), receipts = new JSONArray();
        try (Cursor cursor = db.rawQuery("SELECT seq,body,received_at FROM events WHERE session_id=? ORDER BY seq", new String[]{id})) {
            while (cursor.moveToNext()) {
                events.put(new JSONObject(cursor.getString(1)));
                receipts.put(new JSONObject().put("seq", cursor.getInt(0)).put("received_at", cursor.getString(2)));
            }
        }
        return new JSONObject().put("events", events).put("receipts", receipts)
            .put("messages", new JSONArray(latestMessages(db, id)));
    }

    private static String utc() {
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        return format.format(new Date());
    }
}
