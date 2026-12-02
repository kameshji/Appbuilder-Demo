package com.appbuilder.personal.phone;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;

/**
 * Cloud sync on the phone (docs/plan/personal-gateway-spec.md section 5): entries made away from home go, sealed, into
 * the computer's mailbox at the gateway, and the computer's answers come back the same way.
 *
 * What this phone holds for it (Store; the secrets encrypted with the phone's keystore key):
 *  - its own key for the gateway (a 32-byte seed). The gateway knows the public half, registered by the computer;
 *  - the sync key the computer made for this phone and handed over at home. The gateway never gets it;
 *  - the last number of its mail the gateway has, and ONE piece in flight.
 *
 * One piece in flight: an entry gets its number and is written down before it is sent, and no other entry gets a
 * number until the gateway has that one. If the answer is lost the same entry goes again under the same number, so
 * the gateway never sees two different entries under one number (it would keep the first and drop the second).
 *
 * The pages never see a key: they hand an entry over (MainActivity asks the main page only) and get an answer.
 */
final class Cloud {
    interface Store {
        String get(String name);
        void put(String name, String value);
        /** kept encrypted; "" when it is not there or cannot be read */
        String secret(String name);
        void putSecret(String name, String value);
        void remove(String name);
    }

    static final class Answer {
        final int status;
        final String body;
        Answer(int status, String body) {
            this.status = status;
            this.body = body == null ? "" : body;
        }
    }

    interface Http {
        /** headers: name, value, name, value, ... Throws when no answer came. */
        Answer call(String method, String url, String[] headers, byte[] body) throws Exception;
    }

    interface Clock {
        long now();
    }

    /** the largest entry that fits into one piece of mail once sealed (the gateway takes 400 000 characters) */
    static final int ENTRY_MAX = 280_000;
    private static final String KEY_RE = "[A-Za-z0-9_.:-]{8,128}";

    private final Store store;
    private final Http http;
    private final Clock clock;
    private byte[] pendingSeed;

    Cloud(Store store, Http http, Clock clock) {
        this.store = store;
        this.http = http;
        this.clock = clock;
    }

    boolean enrolled() {
        return !store.get("cloud.gateway").isEmpty() && !store.get("cloud.computer").isEmpty() && !store.get("cloud.device").isEmpty()
            && seed() != null && !store.secret("cloud.sync").isEmpty();
    }

    private byte[] seed() {
        byte[] s = CloudCrypto.fromB64u(store.secret("cloud.seed"));
        return s != null && s.length == 32 ? s : null;
    }

    void forget() {
        for (String k : new String[] { "cloud.gateway", "cloud.computer", "cloud.device", "cloud.seed", "cloud.sync", "cloud.sent", "cloud.acked", "cloud.slot" }) store.remove(k);
        pendingSeed = null;
    }

    /**
     * At home, before asking the computer to enrol this phone: this phone's key for the gateway; returns its public
     * half. The key it has already is kept (a phone that uses the community and is set up for cloud sync later stays
     * the same device at the gateway); a new one is made only when there is none.
     */
    String newPublicKey() {
        byte[] have = seed();
        pendingSeed = have != null ? have : CloudCrypto.random(32);
        return CloudCrypto.b64u(Ed25519.publicKey(pendingSeed));
    }

    /* ------------------------------------------------------------------ what the community uses (Community.java) */

    /** this phone is a device of the gateway: address, id and key are here. The sync key is NOT needed for this. */
    boolean hasDevice() {
        return gatewayAddress(store.get("cloud.gateway")) && !store.get("cloud.device").isEmpty() && seed() != null;
    }

    /** this phone's id at the gateway; "" when it is no device */
    String device() {
        return store.get("cloud.device");
    }

    /** this phone says with its device key: this box key is mine (CommunitySeal) */
    String signBoxKey(String boxPublicKey) {
        return CommunitySeal.signBoxKey(seed(), boxPublicKey);
    }

    /**
     * The computer's answer to POST /personal/community/phone (over the pinned connection at home):
     * { gateway, device, computer, account: { id, handle, name } }. The phone becomes a device of the gateway for the
     * community; nothing of cloud sync is made, needed or changed by it. false: not usable.
     */
    boolean enrolDevice(String answerJson) {
        try {
            if (pendingSeed == null) return false;
            JSONObject o = new JSONObject(answerJson);
            String gateway = o.optString("gateway");
            String device = o.optString("device");
            JSONObject account = o.optJSONObject("account");
            if (!gatewayAddress(gateway) || account == null) return false;
            // the computer must have registered the key made here, and no other
            if (!device.equals(CloudCrypto.deviceId(CloudCrypto.b64u(Ed25519.publicKey(pendingSeed)))) || device.equals(o.optString("computer"))) return false;
            String id = account.isNull("id") ? "" : account.optString("id");
            String handle = account.optString("handle");
            if (id.isEmpty() || id.length() > 80 || !handle.matches("[a-z][a-z0-9_]{2,29}")) return false;
            // cloud sync is set up with another gateway: that stays as it is, and the community waits
            if (enrolled() && !gateway.equals(store.get("cloud.gateway"))) return false;
            store.put("cloud.gateway", gateway);
            store.put("cloud.device", device);
            if (!CloudCrypto.b64u(pendingSeed).equals(store.secret("cloud.seed"))) store.putSecret("cloud.seed", CloudCrypto.b64u(pendingSeed));
            String name = account.isNull("name") ? "" : account.optString("name");
            store.put("community.account", new JSONObject().put("id", id).put("handle", handle).put("name", name).toString());
            pendingSeed = null;
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** a read with a ticket: no signature (the ticket says which device and account, and only reads) */
    Answer read(String ticket, String uri) throws Exception {
        return http.call("GET", store.get("cloud.gateway") + uri, new String[] { "X-Ab-Ticket", ticket }, new byte[0]);
    }

    /** an https address and nothing else: no login, no path, no query */
    static boolean gatewayAddress(String v) {
        return v != null && v.length() <= 200 && v.matches("https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?");
    }

    /** the computer's answer to the enrolment (it came over the pinned connection at home). false: not usable. */
    boolean enrol(String answerJson) {
        try {
            if (pendingSeed == null) return false;
            JSONObject o = new JSONObject(answerJson);
            String gateway = o.optString("gateway");
            String computer = o.optString("computer");
            String device = o.optString("device");
            String sync = o.optString("syncKey");
            byte[] syncBytes = CloudCrypto.fromB64u(sync);
            if (!gatewayAddress(gateway) || !computer.matches("dev_[0-9a-f]{24}") || syncBytes == null || syncBytes.length != 32) return false;
            // the computer must have registered the key made here, and no other
            if (!device.equals(CloudCrypto.deviceId(CloudCrypto.b64u(Ed25519.publicKey(pendingSeed)))) || device.equals(computer)) return false;
            forget_keepSeed();
            store.put("cloud.gateway", gateway);
            store.put("cloud.computer", computer);
            store.put("cloud.device", device);
            store.putSecret("cloud.seed", CloudCrypto.b64u(pendingSeed));
            store.putSecret("cloud.sync", sync);
            pendingSeed = null;
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private void forget_keepSeed() {
        byte[] keep = pendingSeed;
        forget();
        pendingSeed = keep;
    }

    private long number(String name) {
        try {
            return Long.parseLong(store.get(name));
        } catch (Exception e) {
            return 0;
        }
    }

    /** one request signed with this phone's device key; json null: no body */
    Answer call(String method, String uri, String json) throws Exception {
        byte[] body = json == null ? new byte[0] : json.getBytes(StandardCharsets.UTF_8);
        String gateway = store.get("cloud.gateway");
        String[] s = CloudCrypto.signRequest(seed(), gateway, method, uri, body, clock.now());
        return http.call(method, gateway + uri, new String[] { "X-Ab-Device", s[0], "X-Ab-Time", s[1], "X-Ab-Nonce", s[2], "X-Ab-Signature", s[3] }, body);
    }

    private static JSONObject no(String reason, String message) throws Exception {
        return new JSONObject().put("ok", false).put("reason", reason).put("message", message);
    }

    private static String errorCode(Answer a) {
        try {
            return new JSONObject(a.body).optJSONObject("error").optString("code");
        } catch (Exception e) {
            return "";
        }
    }

    private static String errorMessage(Answer a, String fallback) {
        try {
            String m = new JSONObject(a.body).optJSONObject("error").optString("message");
            return m.isEmpty() ? fallback : m;
        } catch (Exception e) {
            return fallback;
        }
    }

    /** what a refusal of the gateway means for the page; null when the answer is not a refusal this method knows */
    private JSONObject refusal(Answer a) throws Exception {
        if (a.status == 401 && "bad_signature".equals(errorCode(a))) {
            // the gateway does not know this phone (any more): it was removed, or cloud sync was switched off
            forget();
            return no("not_enrolled", "This phone is not set up for the cloud (any more). It is set up again at home.");
        }
        if (a.status == 401) return no("refused", errorMessage(a, "The cloud refused this phone's request."));
        if (a.status == 403 || a.status == 413 || a.status == 429) return no("refused", errorMessage(a, "The cloud cannot take this now."));
        if (a.status >= 500 || a.status == 0) return no("offline", "The cloud cannot be reached now.");
        return null;
    }

    /* ------------------------------------------------------------------ sending an entry */

    /** only the known fields of an entry, in the shape the computer reads (server/core/cloud/index.ts parseCloudWrite) */
    static JSONObject cleanEntry(JSONObject e) throws Exception {
        if (e == null) return null;
        String key = e.optString("key");
        String op = e.optString("op");
        String table = e.optString("table");
        JSONObject body = e.optJSONObject("body");
        if (!key.matches(KEY_RE) || !(op.equals("create") || op.equals("update")) || table.isEmpty() || table.length() > 200 || body == null) return null;
        JSONObject out = new JSONObject().put("v", 1).put("kind", "write").put("key", key).put("op", op).put("table", table);
        if (op.equals("update")) {
            String rowId = e.optString("rowId");
            if (rowId.isEmpty() || rowId.length() > 200) return null;
            out.put("rowId", rowId);
        }
        String env = e.optString("environmentId");
        if (!env.isEmpty()) {
            if (!env.matches("[A-Za-z0-9_-]{1,80}")) return null;
            out.put("environmentId", env);
        }
        return out.put("body", body);
    }

    private JSONObject slot() {
        try {
            String s = store.secret("cloud.slot");
            return s.isEmpty() ? null : new JSONObject(s);
        } catch (Exception e) {
            return null;
        }
    }

    /** the piece in flight under a number: sealed once, so that sending it again sends the very same bytes */
    private JSONObject numbered(JSONObject slot, long seq) throws Exception {
        slot.put("seq", seq);
        slot.put("sealed", CloudCrypto.seal(store.secret("cloud.sync"), store.get("cloud.device"), store.get("cloud.computer"), seq, slot.getString("entry")));
        store.putSecret("cloud.slot", slot.toString());
        return slot;
    }

    /** puts the piece in flight into the computer's mailbox. null: the gateway has it. Otherwise why not. */
    private JSONObject deliver(JSONObject slot) throws Exception {
        String computer = store.get("cloud.computer");
        for (int attempt = 0; attempt < 3; attempt++) {
            long seq = slot.getLong("seq");
            if (slot.optString("sealed").isEmpty()) numbered(slot, seq);
            Answer a;
            try {
                a = call("POST", "/v1/mail/" + computer, new JSONObject().put("seq", seq).put("body", slot.getString("sealed")).toString());
            } catch (Exception e) {
                return no("offline", "The cloud cannot be reached now.");
            }
            if (a.status == 200 || a.status == 201) {
                JSONObject r = new JSONObject(a.body);
                long last = r.optLong("lastSeq", seq);
                // "already here": fine when it is this very piece. When another piece is under this number, or the
                // gateway is further than this phone thought, the phone lost its count: this piece is NOT there.
                // It goes again under the next free number (if it was there after all, its key makes that harmless).
                boolean other = !r.optBoolean("stored", true) && (r.has("same") && !r.isNull("same") ? !r.optBoolean("same") : last > seq);
                if (other && attempt < 2) {
                    numbered(slot, last + 1);
                    continue;
                }
                if (other) return no("refused", "The cloud and this phone count differently.");
                store.put("cloud.sent", String.valueOf(seq));
                store.remove("cloud.slot");
                return null;
            }
            if (a.status == 409 && "out_of_order".equals(errorCode(a)) && attempt < 2) {
                // the gateway is behind this phone's count (it forgot this phone's mail): take its number
                long expected = new JSONObject(a.body).optLong("expected", 0);
                if (expected < 1) return no("refused", "The cloud gave an answer that is not understood.");
                numbered(slot, expected);
                continue;
            }
            JSONObject r = refusal(a);
            return r != null ? r : no("refused", errorMessage(a, "The cloud refused this entry."));
        }
        return no("refused", "The cloud refused this entry.");
    }

    private JSONObject send(JSONObject request) throws Exception {
        if (!enrolled()) return no("not_enrolled", "This phone is not set up for the cloud.");
        JSONObject entry = cleanEntry(request.optJSONObject("entry"));
        if (entry == null) return no("refused", "This entry cannot be sent through the cloud.");
        String text = entry.toString();
        if (text.length() > ENTRY_MAX) return no("refused", "This entry is too large for the cloud. It is sent at home.");
        JSONObject slot = slot();
        if (slot != null && !entry.getString("key").equals(slot.optString("key"))) {
            // an earlier entry is still in flight: it goes first
            JSONObject why = deliver(slot);
            if (why != null) return why;
            slot = null;
        }
        if (slot == null) {
            slot = numbered(new JSONObject().put("key", entry.getString("key")).put("entry", text), number("cloud.sent") + 1);
        }
        JSONObject why = deliver(slot);
        return why != null ? why : new JSONObject().put("ok", true);
    }

    /* ------------------------------------------------------------------ the computer's answers */

    private JSONObject collect() throws Exception {
        if (!enrolled()) return no("not_enrolled", "This phone is not set up for the cloud.");
        Answer a;
        try {
            a = call("GET", "/v1/mail", null);
        } catch (Exception e) {
            return no("offline", "The cloud cannot be reached now.");
        }
        if (a.status != 200) {
            JSONObject r = refusal(a);
            return r != null ? r : no("refused", errorMessage(a, "The cloud refused."));
        }
        String computer = store.get("cloud.computer");
        String me = store.get("cloud.device");
        String sync = store.secret("cloud.sync");
        long acked = number("cloud.acked");
        long upTo = acked;
        JSONObject got = new JSONObject(a.body);
        JSONArray outcomes = new JSONArray();
        JSONArray mail = got.optJSONArray("mail");
        for (int i = 0; mail != null && i < mail.length(); i++) {
            JSONObject m = mail.getJSONObject(i);
            long seq = m.optLong("seq", 0);
            if (!computer.equals(m.optString("from")) || seq <= acked) continue;
            upTo = Math.max(upTo, seq);
            String content = CloudCrypto.open(sync, computer, me, seq, m.optString("body"));
            // a piece that does not open is passed over: nobody but the computer can have sealed a real answer
            if (content == null) continue;
            try {
                JSONObject o = new JSONObject(content);
                if (o.optInt("v") == 1 && "outcome".equals(o.optString("kind"))) outcomes.put(new JSONObject().put("seq", seq).put("outcome", o));
            } catch (Exception e) {
                // not an answer
            }
        }
        // mail the gateway dropped after its keeping time: nothing to read, the numbers are gone
        JSONArray dropped = got.optJSONArray("dropped");
        for (int i = 0; dropped != null && i < dropped.length(); i++) {
            JSONObject d = dropped.getJSONObject(i);
            if (computer.equals(d.optString("from"))) upTo = Math.max(upTo, d.optLong("upTo", 0));
        }
        return new JSONObject().put("ok", true).put("outcomes", outcomes).put("upTo", upTo).put("more", got.optBoolean("more"));
    }

    private JSONObject ack(JSONObject request) throws Exception {
        if (!enrolled()) return no("not_enrolled", "This phone is not set up for the cloud.");
        long upTo = request.optLong("upTo", 0);
        if (upTo <= number("cloud.acked")) return new JSONObject().put("ok", true);
        Answer a;
        try {
            a = call("POST", "/v1/mail/ack", new JSONObject().put("from", store.get("cloud.computer")).put("upTo", upTo).toString());
        } catch (Exception e) {
            return no("offline", "The cloud cannot be reached now.");
        }
        // 404: the computer never sent this phone anything; nothing to confirm
        if (a.status != 200 && a.status != 404) {
            JSONObject r = refusal(a);
            return r != null ? r : no("refused", errorMessage(a, "The cloud refused."));
        }
        store.put("cloud.acked", String.valueOf(upTo));
        return new JSONObject().put("ok", true);
    }

    /** one request of the page, answered. Never throws; the answer carries the request's id. */
    String handle(String requestJson) {
        String id = "";
        try {
            JSONObject request = new JSONObject(requestJson);
            id = request.optString("id");
            String type = request.optString("type");
            JSONObject out;
            if (type.equals("state")) out = new JSONObject().put("ok", true).put("enrolled", enrolled());
            else if (type.equals("send")) out = send(request);
            else if (type.equals("collect")) out = collect();
            else if (type.equals("ack")) out = ack(request);
            else out = no("refused", "Unknown request.");
            return out.put("id", id).toString();
        } catch (Exception e) {
            try {
                return no("refused", "The request could not be handled.").put("id", id).toString();
            } catch (Exception impossible) {
                return "{\"ok\":false,\"reason\":\"refused\"}";
            }
        }
    }
}
