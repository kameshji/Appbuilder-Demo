package com.appbuilder.personal.phone;

import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.net.URLEncoder;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/**
 * The community away from home (docs/plan/personal-community-spec.md section 10, package C7 part 2). At home the
 * phone uses the community through the computer's pages. Away from home it asks the gateway itself, as a device of
 * its own: the computer registered this phone's device key (Cloud.enrolDevice), and this class does on the phone what
 * the computer's routes do, so a page gets the same JSON from here as from the computer.
 *
 * The reference is the computer's code: server/core/community/index.ts (the view, the check, the refusals),
 * conversations.ts (keys and messages), share.ts (tasks), circles.ts, posts.ts (the feed, posts, comments, pictures,
 * a report of a message) and
 * server/core/cloud/gateway-client.ts (every path and body). The sealing is CommunitySeal.
 *
 * What is kept (Cloud.Store):
 *  - with putSecret, encrypted with the phone's keystore key: this phone's box key and the device it belongs to
 *    (community.box), and every conversation key it holds, the current one and earlier ones (community.keys). When
 *    the device changes a new box key is made and the conversation keys are dropped: they were sealed for the old one.
 *  - in clear: the account as the computer named it (community.account), the newest notices (community.events).
 *  - in memory only: the ticket for reads, the profile as last fetched, a few pictures already fetched.
 * A page never gets a key: not a conversation key, not the box key, not the key of a shared package.
 *
 * Posts are public writing: nothing of them is sealed, the gateway decides who sees what (as on the computer).
 * A picture is handed to a page as { mime, data }: JPEG, PNG or WebP and base64 text, and nothing else, ever.
 *
 * What stays on the computer (a refusal here, 403): joining, the profile and photo, making or changing a Circle,
 * sharing and taking templates.
 */
final class Community {
    static final String NOT_ENROLLED = "Open PA Studio on this phone at home once, so the community works away from home too.";
    static final String ONLY_AT_HOME = "This works when the phone reaches your computer.";
    static final String LOCKED = "This conversation is locked on this phone. It opens when another person in it, or another device of yours, is online with PA Studio.";
    static final int MESSAGE_MAX = 4000;
    /** an open conversation asks once a second; asked faster than this, the answer is "wait" and the gateway is not asked */
    static final long MIN_READ_GAP_MS = 700;
    /** the key of an earlier epoch the gateway did not have for this phone cannot come later: not asked again for this long */
    private static final long MISSING_RETRY_MS = 600_000;
    /** a ticket is asked for anew this long before it ends */
    private static final long TICKET_MARGIN_MS = 30_000;
    private static final int EVENTS_KEPT = 50;
    /** while the doorbell is live: an open conversation that was not rung still reads the gateway this often (safety) */
    static final long LIVE_SAFETY_MS = 15_000;
    private static final String CONV_RE = "cnv_[0-9a-f]{24}";
    private static final String CIRCLE_RE = "cir_[0-9a-f]{24}";
    private static final String HANDLE_RE = "[a-z][a-z0-9_]{2,29}";
    private static final String SEQ_RE = "[0-9]{1,15}";
    private static final String POST_RE = "pst_[0-9a-f]{24}";
    private static final String COMMENT_RE = "cmt_[0-9a-f]{24}";
    private static final String UPLOAD_RE = "upl_[0-9a-f]{24}";
    private static final String B64_RE = "[A-Za-z0-9+/]+=*";
    /** a picture as base64 text: what the gateway takes (400 KB of bytes) */
    static final int IMAGE_B64_MAX = 540_000;
    /** pictures already fetched while the app runs (a picture never changes under its id): a few, and not much of them */
    static final int PICTURES_KEPT = 24;
    static final int PICTURES_KEPT_CHARS = 4_000_000;
    /** what JavaScript calls white space (trim, \s) */
    private static final String WS = "[\\s\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]";
    private static final long SAFE = 9007199254740991L;
    private static final DateTimeFormatter ISO = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC);

    /** this class's own answer to the page: a status and an error, as the computer's route gives it */
    private static final class Refusal extends Exception {
        final int status;
        final String code;
        final String field;
        Refusal(int status, String code, String message, String field) {
            super(message);
            this.status = status;
            this.code = code;
            this.field = field;
        }
        Refusal(int status, String code, String message) {
            this(status, code, message, null);
        }
    }

    /** what the gateway said; status 0: no answer at all */
    private static final class Gateway extends Exception {
        final int status;
        final String code;
        Gateway(int status, String code, String message) {
            super(message);
            this.status = status;
            this.code = code;
        }
    }

    private static final class Held {
        final long epoch;
        final byte[] key;
        Held(long epoch, byte[] key) {
            this.epoch = epoch;
            this.key = key;
        }
    }

    private final Cloud cloud;
    private final Cloud.Store store;
    private final Cloud.Clock clock;

    private String ticket;
    private long ticketUntil;
    /** { device, publicKey, privateKey } as kept, once it was checked */
    private JSONObject box;
    /** conversation -> { epoch, key, old: { epoch: key } }; null: not read yet */
    private JSONObject keys;
    private final Map<String, Long> missing = new HashMap<>();
    private final Map<String, Long> lastRead = new HashMap<>();
    /** the account and the profile as the gateway last gave them */
    private JSONObject viewAccount;
    private JSONObject profile;
    private boolean pending;
    private JSONObject lastCheck;
    /** id -> { mime, data }, oldest first */
    private final LinkedHashMap<String, String[]> pictures = new LinkedHashMap<>();
    private long picturesChars;
    /** the doorbell (Bell, BellService): live, when it last rang, and when each open conversation last read the gateway */
    private volatile boolean live;
    private volatile long rungAt;
    private final Map<String, Long> gatewayAt = new HashMap<>();

    /** the same store, connection and clock as Cloud; the gateway's address, the device id and its key are Cloud's */
    Community(Cloud cloud, Cloud.Store store, Cloud.Http http, Cloud.Clock clock) {
        this.cloud = cloud;
        this.store = store;
        this.clock = clock;
    }

    /** the account the computer named at home ({ id, handle, name }); null: not there */
    private JSONObject account() {
        try {
            JSONObject a = new JSONObject(store.get("community.account"));
            return a.optString("id").isEmpty() ? null : a;
        } catch (Exception e) {
            return null;
        }
    }

    /** at home (MainActivity): is the account there, or must the computer be asked (again) */
    boolean hasAccount() {
        return account() != null;
    }

    /* ------------------------------------------------------------------ small things */

    /** a text member; "" for null and for what is not there (Android's own optString says "null" for null) */
    private static String str(JSONObject o, String name) {
        if (o == null || o.isNull(name)) return "";
        Object v = o.opt(name);
        return v instanceof String ? (String) v : "";
    }

    /** JavaScript's String(v ?? '') */
    private static String jsString(Object v) {
        return v == null || v == JSONObject.NULL ? "" : String.valueOf(v);
    }

    private static boolean truthy(Object v) {
        if (v == null || v == JSONObject.NULL) return false;
        if (v instanceof Boolean) return (Boolean) v;
        if (v instanceof String) return !((String) v).isEmpty();
        if (v instanceof Number) return ((Number) v).doubleValue() != 0;
        return true;
    }

    private static String trim(String s) {
        return s.replaceAll("^" + WS + "+", "").replaceAll(WS + "+$", "");
    }

    private static String cut(String s, int max) {
        return s.length() > max ? s.substring(0, max) : s;
    }

    /** a whole number as JavaScript's Number.isSafeInteger takes it; null otherwise */
    private static Long safeInt(Object v) {
        if (!(v instanceof Number) || v instanceof Float) return null;
        double d = ((Number) v).doubleValue();
        if (Double.isNaN(d) || Double.isInfinite(d) || d != Math.rint(d) || Math.abs(d) > SAFE) return null;
        return (long) d;
    }

    private static String handleOf(Object raw) {
        return raw instanceof String ? trim((String) raw).replaceAll("^@+", "").toLowerCase(java.util.Locale.ROOT) : "";
    }

    private static String enc(String s) throws Exception {
        return URLEncoder.encode(s, "UTF-8").replace("+", "%20");
    }

    private String iso(long ms) {
        return ISO.format(Instant.ofEpochMilli(ms));
    }

    /** a date as the page gives it, in the form JavaScript's toISOString has; null: not a date */
    private static String isoDate(String v) {
        String s = v.trim();
        try { return ISO.format(Instant.parse(s)); } catch (Exception e) { /* not this form */ }
        try { return ISO.format(OffsetDateTime.parse(s).toInstant()); } catch (Exception e) { /* not this form */ }
        try { return ISO.format(LocalDateTime.parse(s).atZone(ZoneId.systemDefault()).toInstant()); } catch (Exception e) { /* not this form */ }
        try { return ISO.format(LocalDate.parse(s).atStartOfDay(ZoneOffset.UTC).toInstant()); } catch (Exception e) { /* not this form */ }
        return null;
    }

    private static void copy(JSONObject to, JSONObject from, String... names) throws Exception {
        for (String n : names) if (from.has(n)) to.put(n, from.get(n));
    }

    private static Refusal locked() {
        return new Refusal(409, "conflict", LOCKED);
    }

    /* ------------------------------------------------------------------ talking to the gateway */

    private static JSONObject parsed(Cloud.Answer a, boolean accept404) throws Gateway {
        JSONObject data = null;
        try {
            Object v = new JSONTokener(a.body).nextValue();
            if (v instanceof JSONObject) data = (JSONObject) v;
        } catch (Exception e) {
            data = null;
        }
        boolean ok = a.status >= 200 && a.status < 300;
        if (!ok && accept404 && a.status == 404) return null;
        if (!ok) {
            JSONObject e = data == null ? null : data.optJSONObject("error");
            String code = str(e, "code");
            String message = str(e, "message");
            throw new Gateway(a.status, code.isEmpty() ? "unexpected" : code, message.isEmpty() ? "The cloud answered " + a.status + "." : message);
        }
        if (data == null) throw new Gateway(a.status, "unexpected", "The cloud gave an answer that is not understood.");
        return data;
    }

    /** one call signed with this phone's device key */
    private JSONObject signed(String method, String uri, JSONObject body, boolean accept404) throws Gateway {
        Cloud.Answer a;
        try {
            a = cloud.call(method, uri, body == null ? null : body.toString());
        } catch (Exception e) {
            throw new Gateway(0, "unreachable", "The cloud could not be reached.");
        }
        return parsed(a, accept404);
    }

    private JSONObject get(String uri) throws Gateway {
        return signed("GET", uri, null, false);
    }

    private JSONObject post(String uri, JSONObject body) throws Gateway {
        return signed("POST", uri, body == null ? new JSONObject() : body, false);
    }

    private String ticket() throws Gateway {
        if (ticket != null && ticketUntil - TICKET_MARGIN_MS > clock.now()) return ticket;
        ticket = null;
        JSONObject t = post("/v1/pf/ticket", null);
        String value = str(t, "ticket");
        if (value.isEmpty()) throw new Gateway(200, "unexpected", "The cloud gave an answer that is not understood.");
        ticket = value;
        ticketUntil = clock.now() + t.optLong("ttlMs", 0);
        return value;
    }

    private JSONObject readOnce(String uri) throws Gateway {
        String t = ticket();
        Cloud.Answer a;
        try {
            a = cloud.read(t, uri);
        } catch (Exception e) {
            throw new Gateway(0, "unreachable", "The cloud could not be reached.");
        }
        return parsed(a, false);
    }

    /** a read with this phone's ticket; a ticket that ended is replaced once */
    private JSONObject read(String uri) throws Gateway {
        try {
            return readOnce(uri);
        } catch (Gateway e) {
            if (!"ticket_invalid".equals(e.code) && e.status != 401) throw e;
            ticket = null;
            return readOnce(uri);
        }
    }

    /* ------------------------------------------------------------------ keys */

    /** this phone's box key for the device it is now; made when there is none (or it belongs to an earlier device key) */
    private JSONObject box() throws Exception {
        String device = cloud.device();
        if (box != null && device.equals(str(box, "device"))) return box;
        try {
            JSONObject b = new JSONObject(store.secret("community.box"));
            if (device.equals(str(b, "device")) && CommunitySeal.boxKeyIsWhole(str(b, "publicKey"), str(b, "privateKey"))) {
                box = b;
                return b;
            }
        } catch (Exception e) {
            // not there, or cannot be read any more: a new one
        }
        String[] k = CommunitySeal.newBoxKey();
        JSONObject b = new JSONObject().put("device", device).put("publicKey", k[0]).put("privateKey", k[1]);
        store.putSecret("community.box", b.toString());
        // keys sealed for the old box key cannot be opened with the new one
        store.remove("community.keys");
        keys = new JSONObject();
        missing.clear();
        box = b;
        return b;
    }

    private JSONObject keys() throws Exception {
        box();
        if (keys == null) {
            try {
                keys = new JSONObject(store.secret("community.keys"));
            } catch (Exception e) {
                keys = new JSONObject();
            }
        }
        return keys;
    }

    /** this phone's encryption key is at the gateway, so others can seal for it */
    private void registerBoxKey() throws Exception {
        String pub = str(box(), "publicKey");
        post("/v1/pf/boxkey", new JSONObject().put("key", pub).put("signature", cloud.signBoxKey(pub)));
    }

    private static JSONObject conversationOf(JSONObject st) {
        JSONObject c = st.optJSONObject("conversation");
        return c == null ? new JSONObject() : c;
    }

    /** only devices that signed their box key themselves get a copy */
    private static JSONArray trusted(JSONObject st) {
        JSONArray out = new JSONArray();
        JSONArray all = st.optJSONArray("devices");
        for (int i = 0; all != null && i < all.length(); i++) {
            JSONObject x = all.optJSONObject(i);
            if (x == null) continue;
            String boxKey = str(x, "boxKey");
            String signature = str(x, "boxSignature");
            if (!boxKey.isEmpty() && !signature.isEmpty() && CommunitySeal.boxKeyIsOf(str(x, "id"), str(x, "publicKey"), boxKey, signature)) out.put(x);
        }
        return out;
    }

    private static JSONObject sealFor(byte[] key, String id, long epoch, JSONArray devices, String notFor) throws Exception {
        JSONObject out = new JSONObject();
        for (int i = 0; i < devices.length(); i++) {
            JSONObject x = devices.getJSONObject(i);
            String device = str(x, "id");
            if (notFor != null && (device.equals(notFor) || x.optBoolean("hasKey"))) continue;
            try {
                out.put(device, CommunitySeal.sealKey(key, str(x, "boxKey"), id, epoch, device));
            } catch (Exception e) {
                // a box key that is not a key of this kind: nothing can be sealed for it
            }
        }
        return out;
    }

    /** the conversation's key as the gateway has it for this phone; makes it (first opener) and hands it on where needed */
    private Held keyFromGateway(String id) throws Exception {
        String me = cloud.device();
        JSONObject b = box();
        String uri = "/v1/pf/conversations/" + id + "/keys";
        JSONObject st = get(uri);
        // the gateway must have this phone's box key before anybody can seal for it
        String there = "";
        JSONArray devices = st.optJSONArray("devices");
        for (int i = 0; devices != null && i < devices.length(); i++) {
            JSONObject x = devices.optJSONObject(i);
            if (x != null && me.equals(str(x, "id"))) there = str(x, "boxKey");
        }
        if (!there.equals(str(b, "publicKey"))) {
            registerBoxKey();
            st = get(uri);
        }
        // A key is made here: for a conversation that has none; for a channel a member left (the gateway takes
        // nothing until there is a new one); and for a channel this phone joined later, which starts a key of its own
        // instead of waiting for somebody to hand over the old one.
        for (int tries = 0; tries < 3; tries++) {
            JSONObject c = conversationOf(st);
            boolean needsOne = c.optLong("epoch") == 0 || c.optBoolean("rekey") || ("channel".equals(str(c, "kind")) && str(st, "mine").isEmpty());
            if (!needsOne) break;
            byte[] key = CommunitySeal.newConversationKey();
            long next = c.optLong("epoch") + 1;
            try {
                post(uri, new JSONObject().put("epoch", next).put("keys", sealFor(key, id, next, trusted(st), null)).put("create", true));
                return new Held(next, key);
            } catch (Gateway e) {
                // another device made it at the same moment: theirs is the key
                if (!"epoch_exists".equals(e.code)) throw e;
                st = get(uri);
            }
        }
        long epoch = conversationOf(st).optLong("epoch");
        String mine = str(st, "mine");
        if (mine.isEmpty()) throw locked();
        byte[] key = CommunitySeal.openKey(str(b, "publicKey"), str(b, "privateKey"), mine, id, epoch, me);
        if (key == null) throw locked();
        try {
            JSONObject without = sealFor(key, id, epoch, trusted(st), me);
            if (without.length() > 0) post(uri, new JSONObject().put("epoch", epoch).put("keys", without).put("create", false));
        } catch (Exception e) {
            // the next opening tries again
        }
        return new Held(epoch, key);
    }

    /** a key this phone holds for the conversation: the current one (no epoch asked) or the one of that epoch */
    private Held held(String id, Long epoch) throws Exception {
        JSONObject rec = keys().optJSONObject(id);
        if (rec == null) return null;
        long current = rec.optLong("epoch");
        String text;
        long of;
        if (epoch == null || epoch == current) {
            text = str(rec, "key");
            of = current;
        } else {
            text = str(rec.optJSONObject("old"), String.valueOf(epoch));
            of = epoch;
        }
        byte[] raw = CloudCrypto.fromB64u(text);
        return raw != null && raw.length == CommunitySeal.CONVERSATION_KEY_BYTES ? new Held(of, raw) : null;
    }

    /** keeps a key: the newest epoch is the conversation's key, earlier ones stay beside it for what was written then */
    private void keep(String id, Held k) throws Exception {
        JSONObject all = keys();
        JSONObject rec = all.optJSONObject(id);
        String text = CloudCrypto.b64u(k.key);
        if (rec == null || k.epoch > rec.optLong("epoch")) {
            JSONObject next = new JSONObject().put("epoch", k.epoch).put("key", text);
            if (rec != null) {
                JSONObject old = rec.optJSONObject("old");
                if (old == null) old = new JSONObject();
                old.put(String.valueOf(rec.optLong("epoch")), str(rec, "key"));
                next.put("old", old);
            }
            all.put(id, next);
        } else if (k.epoch < rec.optLong("epoch")) {
            JSONObject old = rec.optJSONObject("old");
            if (old == null) old = new JSONObject();
            old.put(String.valueOf(k.epoch), text);
            rec.put("old", old);
        } else if (text.equals(str(rec, "key"))) {
            return;
        } else {
            rec.put("key", text);
        }
        // a key is never kept in clear
        store.putSecret("community.keys", all.toString());
    }

    /** the key of a conversation, the current one (epoch null) or the one of an epoch; fresh: ask the gateway even when one is kept */
    private Held keyOf(String id, Long epoch, boolean fresh) throws Exception {
        if (!fresh) {
            Held k = held(id, epoch);
            if (k != null) return k;
        }
        String mark = id + ":" + epoch;
        Long missed = missing.get(mark);
        if (missed != null && clock.now() - missed < MISSING_RETRY_MS) throw locked();
        Held current = fresh ? null : held(id, null);
        if (current == null || (epoch != null && epoch > current.epoch)) {
            current = keyFromGateway(id);
            keep(id, current);
        }
        if (epoch == null || epoch == current.epoch) return current;
        if (epoch > current.epoch) throw locked();
        // an earlier epoch: the gateway still has the copy this phone was given then
        JSONObject st = get("/v1/pf/conversations/" + id + "/keys?epoch=" + epoch);
        String mine = str(st, "mine");
        if (mine.isEmpty()) {
            missing.put(mark, clock.now());
            throw locked();
        }
        JSONObject b = box();
        byte[] key = CommunitySeal.openKey(str(b, "publicKey"), str(b, "privateKey"), mine, id, epoch, cloud.device());
        if (key == null) throw locked();
        Held k = new Held(epoch, key);
        keep(id, k);
        return k;
    }

    /** the current key of each of these conversations is made or fetched now (after joining a Circle); a failure waits for the next opening */
    private void prepareKeys(JSONObject circle) {
        JSONArray channels = circle == null ? null : circle.optJSONArray("channels");
        for (int i = 0; channels != null && i < channels.length(); i++) {
            JSONObject c = channels.optJSONObject(i);
            String id = str(c, "id");
            if (!id.matches(CONV_RE)) continue;
            try {
                keyOf(id, null, false);
            } catch (Exception e) {
                // the next opening tries again
            }
        }
    }

    /* ------------------------------------------------------------------ messages */

    /** the content of one sealed message, opened; throws when it cannot be */
    private JSONObject openContent(String id, JSONObject m) throws Exception {
        long epoch = m.optLong("epoch");
        Held k = keyOf(id, epoch, false);
        String json = CommunitySeal.openMessage(k.key, id, str(m, "sender"), epoch, str(m, "clientId"), str(m, "body"));
        if (json == null) throw new IllegalStateException("not opened");
        Object v = new JSONTokener(json).nextValue();
        return v instanceof JSONObject ? (JSONObject) v : new JSONObject();
    }

    /** a message as a page gets it; lockedEpochs: the epochs whose key was not to be had in this request */
    private JSONObject plain(String id, String me, JSONObject m, Set<Long> lockedEpochs) throws Exception {
        JSONObject out = new JSONObject().put("seq", m.optLong("seq")).put("mine", me.equals(str(m, "sender"))).put("sender", str(m, "sender")).put("at", str(m, "at")).put("deleted", m.optBoolean("deleted"));
        if (m.optBoolean("deleted")) return out.put("text", JSONObject.NULL);
        long epoch = m.optLong("epoch");
        if (lockedEpochs.contains(epoch)) return out.put("text", JSONObject.NULL).put("unreadable", true);
        JSONObject c;
        try {
            c = openContent(id, m);
        } catch (Gateway e) {
            // the gateway is not there, or does not know this phone any more: that is the answer to the whole request
            if (e.status == 0 || e.status >= 500 || "bad_signature".equals(e.code)) throw e;
            return out.put("text", JSONObject.NULL).put("unreadable", true);
        } catch (Exception e) {
            // locked here, or not what its sender sealed: shown as such, never guessed at
            if (e instanceof Refusal && ((Refusal) e).status == 409) lockedEpochs.add(epoch);
            return out.put("text", JSONObject.NULL).put("unreadable", true);
        }
        out.put("text", str(c, "t"));
        String kind = str(m, "kind");
        // a task or an asset only when the gateway's own record says so too (nobody makes one up inside a sealed text)
        JSONObject record = m.optJSONObject("task");
        if (kind.equals("task") && record != null && truthy(c.opt("task"))) {
            JSONObject t = c.optJSONObject("task");
            if (t == null) t = new JSONObject();
            Object due = t.opt("due");
            return out.put("kind", "task").put("task", new JSONObject().put("title", jsString(t.opt("title"))).put("details", jsString(t.opt("details")))
                .put("due", due instanceof String ? due : JSONObject.NULL).put("assignee", str(record, "assignee")).put("status", str(record, "status")));
        }
        String pkg = str(m, "package");
        if (kind.equals("asset") && !pkg.isEmpty() && truthy(c.opt("asset"))) {
            JSONObject a = c.optJSONObject("asset");
            if (a == null) a = new JSONObject();
            JSONArray contains = new JSONArray();
            JSONArray list = a.optJSONArray("contains");
            for (int i = 0; list != null && i < list.length() && i < 20; i++) contains.put(jsString(list.opt(i)));
            Object bytes = a.opt("bytes");
            double n = bytes instanceof Number ? ((Number) bytes).doubleValue() : 0;
            // the package's key stays here: a page gets what is shown of the asset, and nothing else
            return out.put("kind", "asset").put("asset", new JSONObject().put("name", jsString(a.opt("name"))).put("kind", jsString(a.opt("kind"))).put("description", jsString(a.opt("description")))
                .put("contains", contains).put("bytes", Double.isNaN(n) || Double.isInfinite(n) ? 0 : (n == Math.rint(n) ? (Object) (long) n : (Object) n)).put("package", pkg));
        }
        return out;
    }

    /** seals and sends one message; a key the gateway no longer takes is fetched (or made) again, once */
    private JSONObject sendSealed(String id, String account, JSONObject content, JSONObject extra, String clientId) throws Exception {
        String cid = clientId == null ? CommunitySeal.newClientId() : clientId;
        JSONObject sent;
        try {
            sent = sendOnce(id, account, content, extra, cid, false);
        } catch (Gateway e) {
            if (!"epoch_old".equals(e.code)) throw e;
            sent = sendOnce(id, account, content, extra, cid, true);
        }
        return new JSONObject().put("seq", sent.optLong("seq")).put("at", str(sent, "at")).put("clientId", cid);
    }

    private JSONObject sendOnce(String id, String account, JSONObject content, JSONObject extra, String clientId, boolean fresh) throws Exception {
        Held k = keyOf(id, null, fresh);
        JSONObject m = new JSONObject().put("clientId", clientId).put("epoch", k.epoch).put("body", CommunitySeal.sealMessage(k.key, id, account, k.epoch, clientId, content.toString()));
        if (extra != null) copy(m, extra, "kind", "assignee", "package");
        return post("/v1/pf/conversations/" + id + "/messages", m);
    }

    /** one message by its number, as the gateway has it (sealed) */
    private JSONObject messageAt(String id, long seq) throws Exception {
        JSONArray list = read("/v1/pf/conversations/" + id + "/messages?after=" + (seq - 1)).optJSONArray("messages");
        for (int i = 0; list != null && i < list.length(); i++) {
            JSONObject m = list.optJSONObject(i);
            if (m != null && m.optLong("seq") == seq && !m.optBoolean("deleted")) return m;
        }
        throw new Refusal(404, "not-found", "There is no such message.");
    }

    /* ------------------------------------------------------------------ the view and the check */

    private JSONObject events() {
        try {
            JSONObject o = new JSONObject(store.get("community.events"));
            if (o.optJSONArray("events") == null) o.put("events", new JSONArray());
            return o;
        } catch (Exception e) {
            try {
                return new JSONObject().put("seen", 0).put("events", new JSONArray());
            } catch (Exception impossible) {
                return new JSONObject();
            }
        }
    }

    /** the account and the profile's parts, from the gateway (GET /v1/pf/account) */
    private void fetchMine() throws Exception {
        JSONObject mine = signed("GET", "/v1/pf/account", null, true);
        JSONObject a = mine == null ? null : mine.optJSONObject("account");
        if (a == null) throw new Gateway(404, "no_account", "The community is off until you join it.");
        String status = str(a, "status");
        viewAccount = new JSONObject().put("id", str(a, "id")).put("handle", str(a, "handle")).put("name", str(a, "name")).put("headline", str(a, "headline")).put("status", status.isEmpty() ? "active" : status);
        profile = mine.optJSONObject("profile");
        // the account as it is now is what "mine" is measured by
        JSONObject kept = account();
        if (!str(a, "id").isEmpty() && (kept == null || !str(a, "id").equals(str(kept, "id")) || !str(a, "handle").equals(str(kept, "handle")) || !str(a, "name").equals(str(kept, "name")))) {
            store.put("community.account", new JSONObject().put("id", str(a, "id")).put("handle", str(a, "handle")).put("name", str(a, "name")).toString());
        }
    }

    private JSONObject view() throws Exception {
        try {
            fetchMine();
        } catch (Gateway e) {
            // not reachable now: what was fetched before is shown; with nothing to show, that is the answer
            if (viewAccount == null || !(e.status == 0 || e.status >= 500)) throw e;
        }
        JSONArray kept = events().optJSONArray("events");
        JSONArray newestFirst = new JSONArray();
        for (int i = kept.length() - 1; i >= 0 && newestFirst.length() < EVENTS_KEPT; i--) newestFirst.put(kept.get(i));
        return new JSONObject().put("available", true).put("joined", true).put("account", viewAccount).put("profile", profile == null ? JSONObject.NULL : profile)
            .put("pending", pending).put("live", live).put("events", newestFirst).put("lastCheck", lastCheck == null ? JSONObject.NULL : lastCheck);
    }

    /** the pulse, and the events when something is pending */
    private void checkOnce() throws Exception {
        if (profile == null) fetchMine();
        JSONObject file = events();
        long seen = Math.max(0, file.optLong("seen"));
        JSONObject pulse = read("/v1/pf/pulse");
        pending = pulse.optLong("lastEvent") > seen;
        if (!pending) {
            // this phone has everything; the gateway may not know it yet (a confirmation that got lost)
            if (pulse.optBoolean("pending")) post("/v1/pf/events/seen", new JSONObject().put("upTo", seen));
            return;
        }
        JSONArray kept = file.getJSONArray("events");
        for (boolean more = true; more;) {
            JSONObject page = read("/v1/pf/events?after=" + seen);
            JSONArray list = page.optJSONArray("events");
            int n = list == null ? 0 : list.length();
            for (int i = 0; i < n; i++) {
                JSONObject e = list.optJSONObject(i);
                if (e == null || e.optLong("seq") <= seen) continue;
                kept.put(new JSONObject().put("seq", e.optLong("seq")).put("kind", str(e, "kind")).put("ref", str(e, "ref")).put("at", str(e, "at")));
                seen = e.optLong("seq");
            }
            // events that were cleaned up at the gateway before this phone came back: nothing to fetch, move on
            if (n == 0) seen = Math.max(seen, page.optLong("lastEvent"));
            more = page.optBoolean("more") && n > 0;
        }
        JSONArray newest = new JSONArray();
        for (int i = Math.max(0, kept.length() - EVENTS_KEPT); i < kept.length(); i++) newest.put(kept.get(i));
        // written BEFORE it is confirmed: an event is never confirmed and then lost
        store.put("community.events", new JSONObject().put("seen", seen).put("events", newest).toString());
        post("/v1/pf/events/seen", new JSONObject().put("upTo", seen));
        pending = false;
    }

    private JSONObject check() throws Exception {
        String error = null;
        try {
            checkOnce();
        } catch (Gateway e) {
            if ("bad_signature".equals(e.code)) throw e;
            error = e.status == 0 ? "The community could not be reached." : "The community refused: " + e.getMessage();
        } catch (Refusal e) {
            error = e.getMessage();
        }
        lastCheck = new JSONObject().put("at", iso(clock.now())).put("error", error == null ? JSONObject.NULL : error);
        return view();
    }

    /* ------------------------------------------------------------------ the doorbell (Bell, BellService) */

    /** live or not: the open conversation is answered from memory while live, and the page looks every 2 s */
    void setLive(boolean on) {
        live = on;
    }

    boolean live() {
        return live;
    }

    /** a ring: the next read of an open conversation goes to the gateway */
    void rung() {
        rungAt = clock.now();
    }

    /** the doorbell's token, asked as this phone's own device (POST /v1/pf/realtime); null: off, or not joined here */
    synchronized Bell.Token realtimeToken() throws Exception {
        if (!cloud.hasDevice() || account() == null) return null;
        try {
            return Bell.Token.of(post("/v1/pf/realtime", new JSONObject()));
        } catch (Gateway e) {
            if (e.status == 0 || e.status >= 500) throw new java.io.IOException(e.getMessage());
            // refused (no account any more, suspended, the doorbell not set up): off for now
            return null;
        }
    }

    /** the events this phone has taken so far */
    synchronized long seen() {
        return Math.max(0, events().optLong("seen"));
    }

    /**
     * The check after a ring (or the 15-minute job): takes the events as this phone's own device and says which
     * conversations got a new message that is still unread here: [{ id, name, unread }]. A muted conversation makes no
     * event at the gateway, and one marked muted is left out too. Nothing of a message's text is read here.
     */
    /** per conversation with unread messages: the last message the phone knows of (told about or there before) */
    private final Map<String, Long> toldUpTo = new HashMap<>();
    /** false until the first check: what is unread then was there before, and is only noted */
    private boolean toldBaseline;

    synchronized JSONArray checkForNotices() throws Exception {
        JSONArray out = new JSONArray();
        if (!cloud.hasDevice() || account() == null) return out;
        long before = seen();
        checkOnce();
        JSONArray kept = events().optJSONArray("events");
        Set<String> rang = new HashSet<>();
        for (int i = 0; kept != null && i < kept.length(); i++) {
            JSONObject e = kept.optJSONObject(i);
            if (e != null && e.optLong("seq") > before && "message".equals(str(e, "kind")) && str(e, "ref").matches(CONV_RE)) rang.add(str(e, "ref"));
        }
        // The gateway makes an event for the first message of a stretch of unread ones only; the next ones only ring.
        // So a conversation is told about again when its last message is later than the one it was told about. A
        // conversation seen here for the first time without an event is only noted: what was unread before this
        // check is not told about again after the app starts.
        if (rang.isEmpty() && toldUpTo.isEmpty() && toldBaseline) return out;
        JSONArray list = get("/v1/pf/conversations").optJSONArray("conversations");
        Map<String, Long> now = new HashMap<>();
        for (int i = 0; list != null && i < list.length(); i++) {
            JSONObject c = list.optJSONObject(i);
            if (c == null) continue;
            String id = str(c, "id");
            long last = c.optLong("lastSeq");
            if (c.optBoolean("muted") || c.optLong("unread") <= 0) continue;
            now.put(id, last);
            Long told = toldUpTo.get(id);
            boolean news = rang.contains(id) || (told != null ? last > told : toldBaseline);
            if (!news) continue;
            JSONObject with = c.optJSONObject("with");
            String name = with == null ? "" : str(with, "name");
            if (name.isEmpty() && with != null) name = "@" + str(with, "handle");
            out.put(new JSONObject().put("id", id).put("name", name.isEmpty() ? "Someone" : name).put("unread", c.optLong("unread")));
        }
        // read or muted meanwhile: forgotten, so the next message is news again
        toldUpTo.clear();
        toldUpTo.putAll(now);
        toldBaseline = true;
        return out;
    }

    /* ------------------------------------------------------------------ the routes */

    private static Refusal onlyAtHome() {
        return new Refusal(403, "denied", ONLY_AT_HOME);
    }

    private static String conversationId(String v) throws Refusal {
        if (!v.matches(CONV_RE)) throw new Refusal(404, "not-found", "There is no such conversation.");
        return v;
    }

    private static long seqOf(String v) throws Refusal {
        if (!v.matches(SEQ_RE)) throw new Refusal(404, "not-found", "There is no such message.");
        return Long.parseLong(v);
    }

    private static String personOf(Object raw) throws Refusal {
        String handle = handleOf(raw);
        if (!handle.matches(HANDLE_RE)) throw new Refusal(404, "not-found", "There is no such person.");
        return handle;
    }

    /** a query value; null: not asked */
    private static String asked(JSONObject query, String name) {
        Object v = query.opt(name);
        return v == null || v == JSONObject.NULL ? null : String.valueOf(v);
    }

    private Object route(String method, String[] p, JSONObject query, JSONObject body, String me) throws Exception {
        boolean get = method.equals("GET");
        boolean post = method.equals("POST");
        int n = p.length;
        if (n == 0) {
            if (get) return view();
            throw onlyAtHome();
        }
        String first = p[0];
        if (first.equals("check") && n == 1 && post) return check();

        if (first.equals("conversations")) {
            if (n == 1 && get) return conversations(me);
            if (n == 1 && post) return openConversation(body);
            if (n == 3 && p[2].equals("messages") && get) return messages(conversationId(p[1]), query, me);
            if (n == 3 && p[2].equals("messages") && post) return write(conversationId(p[1]), body, me);
            if (n == 3 && p[2].equals("read") && post) {
                String id = conversationId(p[1]);
                Long upTo = safeInt(body.opt("upTo"));
                if (upTo == null || upTo < 0) throw new Refusal(400, "invalid", "upTo is a number.", "upTo");
                return post("/v1/pf/conversations/" + id + "/read", new JSONObject().put("upTo", upTo));
            }
            if (n == 3 && p[2].equals("tasks") && post) return giveTask(conversationId(p[1]), body, me);
            if (n == 5 && p[2].equals("messages") && p[4].equals("delete") && post) {
                String id = conversationId(p[1]);
                long seq = seqOf(p[3]);
                post("/v1/pf/conversations/" + id + "/messages/" + seq + "/delete", null);
                return new JSONObject().put("deleted", seq);
            }
            if (n == 5 && p[2].equals("messages") && p[4].equals("status") && post) {
                String id = conversationId(p[1]);
                long seq = seqOf(p[3]);
                Object status = body.opt("status");
                if (!(status instanceof String) || !((String) status).matches("open|done|declined|cancelled")) throw new Refusal(400, "invalid", "The status is one of open, done, declined, cancelled.", "status");
                return post("/v1/pf/conversations/" + id + "/messages/" + seq + "/status", new JSONObject().put("status", status));
            }
            throw onlyAtHome();
        }

        if (first.equals("tasks") && n == 1 && get) return tasks();

        if (first.equals("circles")) {
            if (n == 1 && get) {
                String q = asked(query, "q");
                return get("/v1/pf/circles" + (q == null ? "" : "?q=" + enc(cut(q, 60))));
            }
            if (n == 2 && get) return get("/v1/pf/circles/" + circleId(p[1]));
            if (n == 3 && post && p[2].matches("accept|decline|leave")) {
                String id = circleId(p[1]);
                // others seal a channel's key for this phone's encryption key: it must be there before this phone is in
                if (p[2].equals("accept")) registerBoxKey();
                JSONObject out = post("/v1/pf/circles/" + id + "/" + p[2], body);
                if (!p[2].equals("accept")) return out;
                JSONObject circle = get("/v1/pf/circles/" + id).optJSONObject("circle");
                prepareKeys(circle);
                return new JSONObject().put("circle", circle == null ? JSONObject.NULL : circle);
            }
            throw onlyAtHome();
        }

        if (first.equals("people")) {
            if (n == 1 && get) {
                String raw = asked(query, "q");
                String q = cut(trim(raw == null ? "" : raw), 60);
                if (q.replaceAll("^@+", "").length() < 2) throw new Refusal(400, "invalid", "Type at least 2 characters.", "q");
                return get("/v1/pf/people?q=" + enc(q));
            }
            if (n == 2 && get) {
                Object person = get("/v1/pf/people/" + enc(personOf(p[1]))).opt("person");
                return new JSONObject().put("person", person == null ? JSONObject.NULL : person);
            }
            throw onlyAtHome();
        }

        if (first.equals("connections")) {
            if (n == 1 && get) return get("/v1/pf/connections");
            if (n == 1 && post) {
                String handle = personOf(body.opt("handle"));
                Object note = body.opt("note");
                return post("/v1/pf/connections", new JSONObject().put("handle", handle).put("note", note instanceof String ? cut(trim((String) note), 300) : ""));
            }
            if (n == 2 && post && p[1].matches("accept|ignore")) return post("/v1/pf/connections/" + p[1], new JSONObject().put("handle", personOf(body.opt("handle"))));
            throw onlyAtHome();
        }

        if (first.equals("blocks")) {
            if (n == 1 && get) {
                Object blocked = get("/v1/pf/blocks").opt("blocked");
                return new JSONObject().put("blocked", blocked == null ? new JSONArray() : blocked);
            }
            if (n == 1 && post) {
                String handle = personOf(body.opt("handle"));
                post("/v1/pf/blocks", new JSONObject().put("handle", handle));
                return new JSONObject().put("blocked", handle);
            }
            throw onlyAtHome();
        }

        if (first.equals("reports") && n == 1 && post) return report(body);

        // posts are public writing: the gateway decides what is seen and what is allowed, this carries the call
        if (first.equals("feed") && n == 1 && get) {
            String page = pageOf(query);
            String q = "public".equals(asked(query, "scope")) ? "scope=public" + (page.isEmpty() ? "" : "&" + page) : page;
            return get("/v1/pf/feed" + (q.isEmpty() ? "" : "?" + q));
        }
        if (first.equals("posts")) {
            if (n == 1 && get) {
                String raw = asked(query, "of");
                String of = (raw == null ? "" : raw).replaceAll("^@+", "").toLowerCase(java.util.Locale.ROOT);
                if (!of.matches(HANDLE_RE)) throw new Refusal(404, "not-found", "There is no such person.");
                String page = pageOf(query);
                return get("/v1/pf/posts?of=" + of + (page.isEmpty() ? "" : "&" + page));
            }
            if (n == 1 && post) return writePost(body);
            if (n == 2 && get) return get("/v1/pf/posts/" + idOf(p[1], POST_RE, "post"));
            if (n == 3 && post) {
                String id = idOf(p[1], POST_RE, "post");
                if (!p[2].matches("delete|like|unlike|comments")) throw new Refusal(404, "not-found", "Unknown API route.");
                JSONObject b = new JSONObject();
                if (p[2].equals("comments")) copy(b, body, "body");
                return post("/v1/pf/posts/" + id + "/" + p[2], b);
            }
            throw onlyAtHome();
        }
        if (first.equals("comments") && n == 3 && p[2].equals("delete") && post) return post("/v1/pf/comments/" + idOf(p[1], COMMENT_RE, "comment") + "/delete", null);
        if (first.equals("pictures") && n == 2 && get) return picture(idOf(p[1], UPLOAD_RE, "picture"));

        throw onlyAtHome();
    }

    private static String idOf(String v, String re, String what) throws Refusal {
        if (!v.matches(re)) throw new Refusal(404, "not-found", "There is no such " + what + ".");
        return v;
    }

    /** the page of a list: "before=N", or "" */
    private static String pageOf(JSONObject query) {
        String before = asked(query, "before");
        return before != null && before.matches(SEQ_RE) ? "before=" + before : "";
    }

    /** a post; its pictures (at most 4) are sent first (as the bytes the page made, already made small there) and named in the post */
    private JSONObject writePost(JSONObject body) throws Exception {
        java.util.List<String> images = new java.util.ArrayList<>();
        JSONArray many = body.optJSONArray("images");
        if (many != null) {
            for (int i = 0; i < many.length(); i++) images.add(pictureOf(many.opt(i)));
        } else {
            Object raw = body.opt("image");
            if (raw != null && raw != JSONObject.NULL && !"".equals(raw)) images.add(pictureOf(raw));
        }
        if (images.size() > 4) throw new Refusal(400, "invalid", "A post has at most 4 pictures.", "images");
        JSONObject out = new JSONObject();
        copy(out, body, "body", "link", "listing", "visibility");
        JSONArray uploads = new JSONArray();
        for (String image : images) {
            String upload = str(post("/v1/pf/uploads", new JSONObject().put("kind", "post").put("data", image)), "upload");
            if (!upload.isEmpty()) uploads.put(upload);
        }
        if (uploads.length() > 0) out.put("images", uploads);
        return post("/v1/pf/posts", out);
    }

    private static String pictureOf(Object raw) throws Refusal {
        if (!(raw instanceof String) || !((String) raw).matches(B64_RE) || ((String) raw).length() > IMAGE_B64_MAX) throw new Refusal(400, "invalid", "A picture is a JPEG, PNG or WebP file of at most 400 KB.", "image");
        return (String) raw;
    }

    /** a picture by its id: { mime, data }. Only what a picture can be is ever handed to a page. */
    private JSONObject picture(String id) throws Exception {
        String[] have = pictures.get(id);
        if (have == null) {
            JSONObject got = get("/v1/pf/uploads/" + id);
            String mime = str(got, "mime");
            String data = str(got, "data");
            if (!mime.matches("image/(jpeg|png|webp)") || !data.matches(B64_RE)) throw new Refusal(404, "not-found", "There is no such picture.");
            have = new String[] { mime, data };
            pictures.put(id, have);
            picturesChars += data.length();
            // the oldest go first; the one just fetched stays
            for (Iterator<Map.Entry<String, String[]>> i = pictures.entrySet().iterator(); i.hasNext() && (pictures.size() > PICTURES_KEPT || picturesChars > PICTURES_KEPT_CHARS) && pictures.size() > 1;) {
                picturesChars -= i.next().getValue()[1].length();
                i.remove();
            }
        }
        return new JSONObject().put("mime", have[0]).put("data", have[1]);
    }

    private static String circleId(String v) throws Refusal {
        if (!v.matches(CIRCLE_RE)) throw new Refusal(404, "not-found", "There is no such Circle.");
        return v;
    }

    private JSONObject conversations(String me) throws Exception {
        JSONArray list = get("/v1/pf/conversations").optJSONArray("conversations");
        JSONArray out = new JSONArray();
        for (int i = 0; list != null && i < list.length(); i++) {
            JSONObject c = list.optJSONObject(i);
            if (c == null) continue;
            String id = str(c, "id");
            JSONObject last = c.optJSONObject("last");
            JSONObject one = new JSONObject();
            copy(one, c, "id", "with", "open", "unread", "lastSeq", "readSeq", "lastAt");
            one.put("last", last == null || !id.matches(CONV_RE) ? JSONObject.NULL : plain(id, me, last, new HashSet<Long>()));
            out.put(one);
        }
        return new JSONObject().put("conversations", out);
    }

    private JSONObject openConversation(JSONObject body) throws Exception {
        String handle = personOf(body.opt("handle"));
        JSONObject c = post("/v1/pf/conversations", new JSONObject().put("handle", handle)).optJSONObject("conversation");
        String id = str(c, "id");
        if (!id.matches(CONV_RE)) throw new Gateway(200, "unexpected", "The cloud gave an answer that is not understood.");
        // opening asks the gateway for the key (it is made when there is none), so the first message does not wait for
        // it, and a member device that came later is handed the key now; a locked conversation is said as it is
        boolean isLocked = false;
        try {
            keyOf(id, null, true);
        } catch (Refusal e) {
            if (e.status != 409) throw e;
            isLocked = true;
        }
        JSONObject one = new JSONObject();
        copy(one, c, "id", "with", "open", "lastSeq", "readSeq");
        return new JSONObject().put("conversation", one.put("locked", isLocked));
    }

    private JSONObject messages(String id, JSONObject query, String me) throws Exception {
        String b = asked(query, "before");
        String a = asked(query, "after");
        Long before = b != null && b.matches(SEQ_RE) ? Long.valueOf(b) : null;
        long after = a != null && a.matches(SEQ_RE) ? Long.parseLong(a) : 0;
        if (before == null) {
            long now = clock.now();
            // the doorbell is live: nothing rang since the last read at the gateway, which is recent: nothing new, and
            // the gateway is not asked (the screen may ask 4 times a second while live)
            Long at = gatewayAt.get(id);
            if (live && at != null && rungAt < at && now - at < LIVE_SAFETY_MS && now >= at) {
                return new JSONObject().put("messages", new JSONArray()).put("more", false).put("live", true);
            }
            // the repeated read: at most about once a second per conversation
            Long last = lastRead.get(id);
            if (last != null && now - last < MIN_READ_GAP_MS) throw new Refusal(429, "rate_limited", "Asked too fast. An open conversation asks once a second.");
            lastRead.put(id, now);
            gatewayAt.put(id, now);
        }
        JSONObject page = read("/v1/pf/conversations/" + id + "/messages?" + (before != null ? "before=" + before : "after=" + after));
        JSONArray list = page.optJSONArray("messages");
        JSONArray out = new JSONArray();
        Set<Long> lockedEpochs = new HashSet<>();
        for (int i = 0; list != null && i < list.length(); i++) {
            JSONObject m = list.optJSONObject(i);
            if (m != null) out.put(plain(id, me, m, lockedEpochs));
        }
        JSONObject answer = new JSONObject().put("messages", out).put("more", page.optBoolean("more"));
        return live ? answer.put("live", true) : answer;
    }

    private JSONObject write(String id, JSONObject body, String me) throws Exception {
        Object raw = body.opt("text");
        String text = raw instanceof String ? trim(((String) raw).replace("\r\n", "\n")) : "";
        if (text.isEmpty()) throw new Refusal(400, "invalid", "Write something first.", "text");
        if (text.length() > MESSAGE_MAX) throw new Refusal(400, "invalid", "A message is at most " + MESSAGE_MAX + " characters.", "text");
        // the page's own id for this message makes a second try harmless; without one it gets one here
        Object cid = body.opt("clientId");
        String clientId = cid instanceof String && ((String) cid).matches("[A-Za-z0-9_-]{16,40}") ? (String) cid : null;
        return sendSealed(id, me, new JSONObject().put("t", text), null, clientId);
    }

    private JSONObject giveTask(String id, JSONObject body, String me) throws Exception {
        String assignee = handleOf(body.opt("assignee"));
        if (!assignee.matches(HANDLE_RE)) throw new Refusal(400, "invalid", "Choose who the task is for.", "assignee");
        Object rawTitle = body.opt("title");
        String title = rawTitle instanceof String ? trim((String) rawTitle).replaceAll(WS + "+", " ") : "";
        if (title.isEmpty() || title.length() > 200) throw new Refusal(400, "invalid", "A task needs a title of at most 200 characters.", "title");
        Object rawDetails = body.opt("details");
        String details = rawDetails instanceof String ? trim(((String) rawDetails).replace("\r\n", "\n")) : "";
        if (details.length() > 2000) throw new Refusal(400, "invalid", "The details are at most 2000 characters.", "details");
        Object due = JSONObject.NULL;
        Object rawDue = body.opt("due");
        if (rawDue != null && rawDue != JSONObject.NULL && !"".equals(rawDue)) {
            String d = rawDue instanceof String ? isoDate((String) rawDue) : null;
            if (d == null) throw new Refusal(400, "invalid", "The due date is not a date.", "due");
            due = d;
        }
        JSONObject content = new JSONObject().put("t", "Task: " + title).put("task", new JSONObject().put("title", title).put("details", details).put("due", due));
        return sendSealed(id, me, content, new JSONObject().put("kind", "task").put("assignee", assignee), null);
    }

    /** the tasks for me and from me. Nothing is made on the phone: a task becomes one of my own Tasks on the computer. */
    private JSONObject tasks() throws Exception {
        JSONArray list = get("/v1/pf/tasks").optJSONArray("tasks");
        JSONArray out = new JSONArray();
        for (int i = 0; list != null && i < list.length(); i++) {
            JSONObject t = list.optJSONObject(i);
            if (t == null) continue;
            String conversation = str(t, "conversation");
            JSONObject c = null;
            JSONObject m = t.optJSONObject("message");
            try {
                if (m != null && conversation.matches(CONV_RE)) c = openContent(conversation, m);
            } catch (Gateway e) {
                if (e.status == 0 || e.status >= 500 || "bad_signature".equals(e.code)) throw e;
            } catch (Exception e) {
                // locked here: shown as such
            }
            Object inside = c == null ? null : c.opt("task");
            boolean has = truthy(inside);
            JSONObject task = inside instanceof JSONObject ? (JSONObject) inside : new JSONObject();
            JSONObject from = t.optJSONObject("from");
            JSONObject to = t.optJSONObject("to");
            Object due = task.opt("due");
            JSONObject shown = new JSONObject().put("conversation", conversation).put("seq", t.optLong("seq")).put("status", str(t, "status")).put("updatedAt", str(t, "updatedAt")).put("mine", t.optBoolean("mine"))
                .put("from", new JSONObject().put("handle", str(from, "handle")).put("name", str(from, "name")))
                .put("to", new JSONObject().put("handle", str(to, "handle")).put("name", str(to, "name")))
                .put("title", has ? jsString(task.opt("title")) : "").put("details", has ? jsString(task.opt("details")) : "").put("due", has && due instanceof String ? due : JSONObject.NULL);
            if (!has) shown.put("unreadable", true);
            out.put(shown.put("localTask", JSONObject.NULL));
        }
        return new JSONObject().put("tasks", out);
    }

    private JSONObject report(JSONObject body) throws Exception {
        Object rawReason = body.opt("reason");
        String reason = rawReason instanceof String ? trim((String) rawReason) : "";
        if (reason.length() < 5 || reason.length() > 300) throw new Refusal(400, "invalid", "Say in a few words what is wrong with it (5 to 300 characters).", "reason");
        Object kind = body.opt("kind");
        if ("message".equals(kind)) {
            Object conv = body.opt("conversation");
            Long seq = safeInt(body.opt("seq"));
            if (!(conv instanceof String) || !((String) conv).matches(CONV_RE) || seq == null || seq <= 0) throw new Refusal(404, "not-found", "There is no such message.");
            String conversation = (String) conv;
            // the words of the message are taken here, as this phone opens them: the gateway cannot read them
            JSONObject m = messageAt(conversation, seq);
            String evidence;
            try {
                JSONObject c = openContent(conversation, m);
                StringBuilder s = new StringBuilder(str(c, "t"));
                JSONObject task = c.optJSONObject("task");
                if (task != null) s.append(s.length() > 0 ? "\n" : "").append("Task: ").append(jsString(task.opt("title"))).append("\n").append(jsString(task.opt("details")));
                JSONObject asset = c.optJSONObject("asset");
                if (asset != null) s.append(s.length() > 0 ? "\n" : "").append("Shared: ").append(jsString(asset.opt("name"))).append(" (").append(jsString(asset.opt("kind"))).append(")\n").append(jsString(asset.opt("description")));
                evidence = cut(s.toString(), 4000);
            } catch (Gateway e) {
                if (e.status == 0 || e.status >= 500 || "bad_signature".equals(e.code)) throw e;
                throw new Refusal(409, "conflict", "This message cannot be opened on this phone, so it cannot be sent with a report.");
            } catch (Exception e) {
                throw new Refusal(409, "conflict", "This message cannot be opened on this phone, so it cannot be sent with a report.");
            }
            return post("/v1/pf/reports", new JSONObject().put("kind", "message").put("ref", conversation + ":" + seq).put("reason", reason).put("evidence", evidence.isEmpty() ? "(empty message)" : evidence));
        }
        Object ref = body.opt("ref");
        if (!(kind instanceof String) || !((String) kind).matches("account|post|comment|listing|circle") || !(ref instanceof String) || ((String) ref).isEmpty() || ((String) ref).length() > 80) throw new Refusal(400, "invalid", "Say what the report is about.");
        return post("/v1/pf/reports", new JSONObject().put("kind", kind).put("ref", ref).put("reason", reason));
    }

    /* ------------------------------------------------------------------ answers */

    private static JSONObject no(String reason, String message) throws Exception {
        return new JSONObject().put("ok", false).put("reason", reason).put("message", message);
    }

    private static JSONObject refused(int status, String code, String message, String field) throws Exception {
        JSONObject error = new JSONObject().put("code", code).put("message", message);
        if (field != null) error.put("field", field);
        return new JSONObject().put("ok", true).put("status", status).put("data", new JSONObject().put("error", error));
    }

    /** what the gateway said, as the computer's own routes say it (index.ts: asOurs) */
    private JSONObject fromGateway(Gateway e) throws Exception {
        String code = e.code;
        String m = e.getMessage();
        if ("bad_signature".equals(code)) {
            // the gateway does not know this phone (any more): it is set up again at home
            store.remove("community.account");
            ticket = null;
            viewAccount = null;
            profile = null;
            pictures.clear();
            picturesChars = 0;
            return no("not_enrolled", NOT_ENROLLED);
        }
        if (e.status == 0 || e.status >= 500) return no("offline", "The community cannot be reached now.");
        switch (code) {
            case "bad_handle": return refused(400, "invalid", m, "handle");
            case "handle_taken": return refused(409, "conflict", m, "handle");
            case "bad_request": case "bad_package": case "bad_image": case "bad_link": return refused(400, "invalid", m, null);
            case "not_found": return refused(404, "not-found", m, null);
            case "rate_limited": return refused(429, "rate_limited", m, null);
            case "too_many_requests": case "gone": case "already": case "banned": case "circle_full": case "limit_reached": case "owner_stays": case "cancelled": return refused(409, "conflict", m, null);
            case "not_connected": case "forbidden": case "computer_only": return refused(403, "denied", m, null);
            case "edition_required": return refused(403, "edition_required", m, null);
            case "no_account": return refused(403, "community_not_joined", "The community is off until you join it.", null);
            case "account_suspended": return refused(403, "denied", "Your account is suspended. Write to support to learn why.", null);
            default: return refused(502, "cloud_unavailable", "The cloud refused: " + m, null);
        }
    }

    /**
     * One request of a page: { id, type: "community", method, path (below /personal/community), query, body }.
     * The answer: { ok: true, status, data } with what the computer's route of that name gives (a refusal is a status
     * with data.error), or { ok: false, reason: "offline" | "not_enrolled" | "refused", message }. Never throws.
     */
    synchronized JSONObject handle(JSONObject request) {
        try {
            try {
                JSONObject account = account();
                if (!cloud.hasDevice() || account == null) return no("not_enrolled", NOT_ENROLLED);
                String method = request.optString("method").toUpperCase(java.util.Locale.ROOT);
                String path = request.isNull("path") ? "" : request.optString("path");
                int cutAt = path.indexOf('?');
                if (cutAt >= 0) path = path.substring(0, cutAt);
                path = path.replaceAll("^/+", "").replaceAll("/+$", "");
                if (path.length() > 300 || !path.matches("[A-Za-z0-9_@/.-]*") || path.contains("//")) throw onlyAtHome();
                String[] parts = path.isEmpty() ? new String[0] : path.split("/");
                JSONObject query = request.optJSONObject("query");
                JSONObject body = request.optJSONObject("body");
                Object data = route(method, parts, query == null ? new JSONObject() : query, body == null ? new JSONObject() : body, str(account, "id"));
                return new JSONObject().put("ok", true).put("status", 200).put("data", data);
            } catch (Refusal e) {
                return refused(e.status, e.code, e.getMessage(), e.field);
            } catch (Gateway e) {
                return fromGateway(e);
            } catch (Exception e) {
                return no("refused", "The request could not be handled.");
            }
        } catch (Exception impossible) {
            return new JSONObject();
        }
    }

    /** the same for MainActivity: text in, text out, the answer carries the request's id */
    String handle(String requestJson) {
        String id = "";
        try {
            JSONObject request = new JSONObject(requestJson);
            id = request.optString("id");
            return handle(request).put("id", id).toString();
        } catch (Exception e) {
            try {
                return no("refused", "The request could not be handled.").put("id", id).toString();
            } catch (Exception impossible) {
                return "{\"ok\":false,\"reason\":\"refused\"}";
            }
        }
    }
}
