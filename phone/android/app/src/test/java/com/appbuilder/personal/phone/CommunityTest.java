package com.appbuilder.personal.phone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The community away from home, without a phone and without a gateway: the gateway is played by this test (it keeps
 * devices, conversations, sealed keys and sealed messages as gateway/site/app/conversation.php does, and never gets
 * a key). The other devices of the conversations are played too, with the same sealing, so what the phone seals is
 * opened by "the computer" and the other way round.
 */
public class CommunityTest {
    static final String ADDRESS = "https://community.example";
    static final String ME = "acc_aaaaaaaaaaaaaaaaaaaaaaaa";
    static final String FRIEND = "acc_bbbbbbbbbbbbbbbbbbbbbbbb";

    private static final class MemoryStore implements Cloud.Store {
        final Map<String, String> plain = new HashMap<>();
        final Map<String, String> secrets = new HashMap<>();
        @Override public String get(String name) { return plain.getOrDefault(name, ""); }
        @Override public void put(String name, String value) { plain.put(name, value); }
        @Override public String secret(String name) { return secrets.getOrDefault(name, ""); }
        @Override public void putSecret(String name, String value) { secrets.put(name, value); }
        @Override public void remove(String name) { plain.remove(name); secrets.remove(name); }
    }

    /** a device of the gateway that is not the phone */
    private static final class Device {
        final byte[] seed = CloudCrypto.random(32);
        final String publicKey = CloudCrypto.b64u(Ed25519.publicKey(seed));
        final String id = CloudCrypto.deviceId(publicKey);
        final String account;
        final String[] box = CommunitySeal.newBoxKey();
        String signature = CommunitySeal.signBoxKey(seed, box[0]);
        Device(String account) { this.account = account; }
    }

    private static final class Conversation {
        final String id;
        final String kind;
        long epoch;
        boolean rekey;
        /** epoch -> device -> sealed key */
        final Map<Long, Map<String, String>> keys = new HashMap<>();
        final List<JSONObject> messages = new ArrayList<>();
        Conversation(String id, String kind) { this.id = id; this.kind = kind; }
    }

    /** the gateway, played */
    private static final class FakeGateway implements Cloud.Http {
        boolean down;
        int unknownDevice;
        String phone = "";
        String phonePublicKey = "";
        String phoneBox;
        String phoneBoxSignature;
        final Device computer = new Device(ME);
        final Device friend = new Device(FRIEND);
        final Device unsigned = new Device(FRIEND);
        final Device wronglySigned = new Device(FRIEND);
        final Map<String, Conversation> conversations = new LinkedHashMap<>();
        final List<String> calls = new ArrayList<>();
        /** everything the phone ever sent, as text */
        final StringBuilder sent = new StringBuilder();
        final List<JSONObject> keyPosts = new ArrayList<>();
        final List<JSONObject> reports = new ArrayList<>();
        final List<JSONObject> events = new ArrayList<>();
        long seenByPhone;
        String ticket = "";
        int tickets;
        String friendHandle = "friend_one";
        /** posts and pictures as gateway/site/app/posts.php keeps them: nothing sealed */
        final List<JSONObject> posts = new ArrayList<>();
        final Map<String, JSONObject> uploads = new LinkedHashMap<>();
        final List<JSONObject> comments = new ArrayList<>();

        FakeGateway() {
            unsigned.signature = null;
            wronglySigned.signature = CommunitySeal.signBoxKey(CloudCrypto.random(32), wronglySigned.box[0]);
        }

        Conversation add(String id, String kind) {
            Conversation c = new Conversation(id, kind);
            conversations.put(id, c);
            return c;
        }

        private static Cloud.Answer answer(int status, JSONObject o) { return new Cloud.Answer(status, o.toString()); }
        private static Cloud.Answer error(int status, String code, String message) throws Exception {
            return new Cloud.Answer(status, new JSONObject().put("error", new JSONObject().put("code", code).put("message", message)).toString());
        }

        private JSONObject state(Conversation c) throws Exception {
            return new JSONObject().put("id", c.id).put("kind", c.kind).put("epoch", c.epoch).put("lastSeq", c.messages.size()).put("readSeq", 0)
                .put("with", c.kind.equals("direct") ? new JSONObject().put("handle", friendHandle).put("name", "Friend One").put("headline", "") : JSONObject.NULL).put("open", true).put("rekey", c.rekey);
        }

        private JSONArray devices(Conversation c, long epoch) throws Exception {
            Map<String, String> have = c.keys.getOrDefault(epoch, new HashMap<>());
            JSONArray out = new JSONArray();
            out.put(new JSONObject().put("id", phone).put("account", ME).put("publicKey", phonePublicKey).put("boxKey", phoneBox == null ? JSONObject.NULL : phoneBox)
                .put("boxSignature", phoneBoxSignature == null ? JSONObject.NULL : phoneBoxSignature).put("hasKey", have.containsKey(phone)));
            for (Device d : new Device[] { computer, friend, unsigned, wronglySigned }) {
                out.put(new JSONObject().put("id", d.id).put("account", d.account).put("publicKey", d.publicKey).put("boxKey", d.box[0])
                    .put("boxSignature", d.signature == null ? JSONObject.NULL : d.signature).put("hasKey", have.containsKey(d.id)));
            }
            return out;
        }

        @Override public Cloud.Answer call(String method, String url, String[] headers, byte[] body) throws Exception {
            if (down) throw new java.io.IOException("no network");
            assertTrue(url, url.startsWith(ADDRESS + "/v1/"));
            String uri = url.substring(ADDRESS.length());
            Map<String, String> h = new HashMap<>();
            for (int i = 0; i < headers.length; i += 2) h.put(headers[i], headers[i + 1]);
            String text = new String(body, StandardCharsets.UTF_8);
            sent.append(method).append(' ').append(uri).append(' ').append(text).append('\n');
            calls.add(method + " " + uri);
            JSONObject b = text.isEmpty() ? new JSONObject() : new JSONObject(text);
            String path = uri.contains("?") ? uri.substring(0, uri.indexOf('?')) : uri;
            String query = uri.contains("?") ? uri.substring(uri.indexOf('?') + 1) : "";

            boolean byTicket = h.containsKey("X-Ab-Ticket");
            if (byTicket) {
                assertEquals("a read with a ticket is a GET without a signature", "GET", method);
                assertFalse(h.containsKey("X-Ab-Signature"));
                if (ticket.isEmpty() || !ticket.equals(h.get("X-Ab-Ticket"))) return error(401, "ticket_invalid", "Ask for a new ticket.");
            } else {
                assertEquals(phone, h.get("X-Ab-Device"));
                String signed = CloudCrypto.signedText(ADDRESS, method, uri, h.get("X-Ab-Time"), h.get("X-Ab-Nonce"), body);
                assertTrue("the request is signed with the phone's key", Ed25519.verify(CloudCrypto.fromB64u(phonePublicKey), signed.getBytes(StandardCharsets.UTF_8), CloudCrypto.fromB64u(h.get("X-Ab-Signature"))));
                if (unknownDevice > 0) { unknownDevice--; return error(401, "bad_signature", "The signature of this request is not valid."); }
            }

            if (path.equals("/v1/pf/ticket") && method.equals("POST")) {
                ticket = "ticket-" + (++tickets);
                return answer(200, new JSONObject().put("ticket", ticket).put("expiresAt", "2026-12-02T10:05:00.000Z").put("ttlMs", 300_000));
            }
            if (path.equals("/v1/pf/account") && method.equals("GET")) {
                return answer(200, new JSONObject()
                    .put("account", new JSONObject().put("id", ME).put("handle", "me_myself").put("name", "Me Myself").put("headline", "Maker").put("status", "active").put("createdAt", "2026-11-01T00:00:00.000Z").put("lastEvent", events.size()).put("seen", seenByPhone).put("pending", events.size() > seenByPhone))
                    .put("profile", new JSONObject().put("photo", JSONObject.NULL).put("about", "About me").put("skills", new JSONArray().put("java")).put("links", new JSONArray()).put("listed", true)
                        .put("visibility", new JSONObject().put("about", "public").put("skills", "public").put("links", "connections"))));
            }
            if (path.equals("/v1/pf/pulse") && byTicket) return answer(200, new JSONObject().put("pending", events.size() > seenByPhone).put("lastEvent", events.size()).put("seen", seenByPhone));
            if (path.equals("/v1/pf/events") && byTicket) {
                long after = Long.parseLong(query.substring("after=".length()));
                JSONArray out = new JSONArray();
                for (JSONObject e : events) if (e.getLong("seq") > after) out.put(e);
                return answer(200, new JSONObject().put("events", out).put("more", false).put("lastEvent", events.size()));
            }
            if (path.equals("/v1/pf/events/seen") && method.equals("POST")) {
                seenByPhone = Math.max(seenByPhone, b.getLong("upTo"));
                return answer(200, new JSONObject().put("pending", false).put("lastEvent", events.size()).put("seen", seenByPhone));
            }
            if (path.equals("/v1/pf/boxkey") && method.equals("POST")) {
                assertTrue("the box key is signed by the phone's device key", CommunitySeal.boxKeyIsOf(phone, phonePublicKey, b.getString("key"), b.getString("signature")));
                phoneBox = b.getString("key");
                phoneBoxSignature = b.getString("signature");
                return answer(200, new JSONObject().put("ok", true));
            }
            if (path.equals("/v1/pf/conversations") && method.equals("POST")) {
                if (!friendHandle.equals(b.getString("handle"))) return error(403, "not_connected", "You are not connected with this person.");
                Conversation c = null;
                for (Conversation x : conversations.values()) if (x.kind.equals("direct")) c = x;
                if (c == null) c = add("cnv_0000000000000000000000d1", "direct");
                return answer(200, new JSONObject().put("conversation", state(c)));
            }
            if (path.equals("/v1/pf/conversations") && method.equals("GET")) {
                JSONArray out = new JSONArray();
                for (Conversation c : conversations.values()) {
                    out.put(state(c).put("unread", c.messages.size()).put("lastAt", "2026-12-02T10:00:00.000Z").put("last", c.messages.isEmpty() ? JSONObject.NULL : c.messages.get(c.messages.size() - 1)));
                }
                return answer(200, new JSONObject().put("conversations", out));
            }
            if (path.equals("/v1/pf/tasks") && method.equals("GET")) {
                JSONArray out = new JSONArray();
                for (Conversation c : conversations.values()) for (JSONObject m : c.messages) {
                    if (!"task".equals(m.optString("kind"))) continue;
                    out.put(new JSONObject().put("conversation", c.id).put("seq", m.getLong("seq")).put("status", m.getJSONObject("task").getString("status")).put("updatedAt", m.getString("at")).put("mine", !ME.equals(m.getString("sender")))
                        .put("from", new JSONObject().put("id", FRIEND).put("handle", friendHandle).put("name", "Friend One")).put("to", new JSONObject().put("id", ME).put("handle", "me_myself").put("name", "Me Myself")).put("message", m));
                }
                return answer(200, new JSONObject().put("tasks", out));
            }
            if (path.equals("/v1/pf/reports") && method.equals("POST")) {
                reports.add(b);
                return answer(200, new JSONObject().put("ok", true));
            }
            if (path.equals("/v1/pf/uploads") && method.equals("POST")) {
                if (!"post".equals(b.optString("kind")) || !b.optString("data").startsWith("/9j/")) return error(400, "bad_image", "A picture is a JPEG, PNG or WebP file of at most 400 KB.");
                String id = String.format("upl_%024x", uploads.size() + 1);
                uploads.put(id, new JSONObject().put("mime", "image/jpeg").put("data", b.getString("data")));
                return answer(201, new JSONObject().put("upload", id));
            }
            if (path.startsWith("/v1/pf/uploads/") && method.equals("GET")) {
                assertFalse("a picture is asked for with a signed call, as the computer does", byTicket);
                JSONObject u = uploads.get(path.substring("/v1/pf/uploads/".length()));
                return u == null ? error(404, "not_found", "There is no such picture.") : answer(200, u);
            }
            if (path.equals("/v1/pf/feed") && method.equals("GET")) return answer(200, new JSONObject().put("posts", new JSONArray(posts)).put("more", false).put("asked", query));
            if (path.equals("/v1/pf/posts") && method.equals("GET")) return answer(200, new JSONObject().put("posts", new JSONArray(posts)).put("more", false).put("asked", query));
            if (path.equals("/v1/pf/posts") && method.equals("POST")) {
                if (b.optString("body").isEmpty()) return error(400, "bad_request", "Write something first.");
                JSONArray named = b.optJSONArray("images");
                for (int i = 0; named != null && i < named.length(); i++) if (!uploads.containsKey(named.getString(i))) return error(400, "bad_request", "Send the picture first.");
                JSONObject post = new JSONObject(b.toString()).put("id", String.format("pst_%024x", posts.size() + 1)).put("likes", 0);
                posts.add(post);
                return answer(201, new JSONObject().put("post", post));
            }
            if (path.startsWith("/v1/pf/posts/")) {
                String[] p = path.substring("/v1/pf/posts/".length()).split("/");
                JSONObject post = null;
                for (JSONObject x : posts) if (x.getString("id").equals(p[0])) post = x;
                if (post == null) return error(404, "not_found", "There is no such post.");
                if (p.length == 1 && method.equals("GET")) return answer(200, new JSONObject().put("post", post).put("comments", new JSONArray(comments)));
                if (p.length == 2 && method.equals("POST")) {
                    if (p[1].equals("like")) return answer(200, new JSONObject().put("likes", post.put("likes", post.getInt("likes") + 1).getInt("likes")));
                    if (p[1].equals("unlike")) return answer(200, new JSONObject().put("likes", post.put("likes", post.getInt("likes") - 1).getInt("likes")));
                    if (p[1].equals("comments")) {
                        JSONObject c = new JSONObject().put("id", String.format("cmt_%024x", comments.size() + 1)).put("body", b.optString("body"));
                        comments.add(c);
                        return answer(201, new JSONObject().put("comment", c));
                    }
                    if (p[1].equals("delete")) { posts.remove(post); return answer(200, new JSONObject().put("ok", true)); }
                }
            }
            if (path.startsWith("/v1/pf/comments/") && path.endsWith("/delete") && method.equals("POST")) {
                String id = path.substring("/v1/pf/comments/".length(), path.length() - "/delete".length());
                for (JSONObject c : comments) if (c.getString("id").equals(id)) { comments.remove(c); return answer(200, new JSONObject().put("ok", true)); }
                return error(403, "forbidden", "Only its writer deletes a comment.");
            }
            if (path.equals("/v1/pf/people") && method.equals("GET")) return answer(200, new JSONObject().put("people", new JSONArray().put(new JSONObject().put("handle", friendHandle).put("q", query))).put("more", false));
            if (path.startsWith("/v1/pf/circles/")) {
                String[] p = path.substring("/v1/pf/circles/".length()).split("/");
                if (p.length == 2 && method.equals("POST")) {
                    if (p[1].equals("accept")) assertNotNull("the box key is at the gateway before the phone is in", phoneBox);
                    return answer(200, new JSONObject().put("ok", true));
                }
                JSONArray channels = new JSONArray();
                for (Conversation c : conversations.values()) if (c.kind.equals("channel")) channels.put(new JSONObject().put("id", c.id).put("name", "general"));
                return answer(200, new JSONObject().put("circle", new JSONObject().put("id", p[0]).put("name", "Makers").put("channels", channels)));
            }
            if (path.startsWith("/v1/pf/conversations/")) {
                String[] p = path.substring("/v1/pf/conversations/".length()).split("/");
                Conversation c = conversations.get(p[0]);
                if (c == null) return error(404, "not_found", "There is no such conversation.");
                if (p.length == 2 && p[1].equals("keys") && method.equals("GET")) {
                    long epoch = query.startsWith("epoch=") ? Long.parseLong(query.substring(6)) : c.epoch;
                    String mine = c.keys.getOrDefault(epoch, new HashMap<>()).get(phone);
                    return answer(200, new JSONObject().put("conversation", state(c)).put("epoch", epoch).put("mine", mine == null ? JSONObject.NULL : mine).put("devices", devices(c, epoch)));
                }
                if (p.length == 2 && p[1].equals("keys") && method.equals("POST")) {
                    keyPosts.add(b.put("conversation", c.id));
                    long epoch = b.getLong("epoch");
                    JSONObject keys = b.getJSONObject("keys");
                    if (keys.length() == 0) return error(400, "bad_request", "An epoch and the sealed keys are needed.");
                    if (b.optBoolean("create")) {
                        if (epoch != c.epoch + 1) return error(409, "epoch_exists", "This conversation already has a key.");
                        if (!keys.has(phone)) return error(400, "bad_request", "The maker of a key keeps a copy for itself.");
                        c.epoch = epoch;
                        c.rekey = false;
                    } else if (epoch != c.epoch || !c.keys.getOrDefault(epoch, new HashMap<>()).containsKey(phone)) {
                        return error(403, "no_key", "Only a device that holds the key can hand it on.");
                    }
                    Map<String, String> have = c.keys.computeIfAbsent(epoch, (k) -> new HashMap<>());
                    int stored = 0;
                    for (java.util.Iterator<String> i = keys.keys(); i.hasNext();) { String id = i.next(); if (!have.containsKey(id)) { have.put(id, keys.getString(id)); stored++; } }
                    return answer(200, new JSONObject().put("epoch", epoch).put("stored", stored));
                }
                if (p.length == 2 && p[1].equals("messages") && method.equals("POST")) {
                    if (b.getLong("epoch") != c.epoch || c.epoch < 1 || c.rekey) return error(409, "epoch_old", "This conversation has a newer key.");
                    JSONObject m = new JSONObject().put("seq", c.messages.size() + 1).put("sender", ME).put("clientId", b.getString("clientId")).put("epoch", b.getLong("epoch")).put("body", b.getString("body"))
                        .put("at", "2026-12-02T10:00:0" + (c.messages.size() % 10) + ".000Z").put("deleted", false);
                    if (b.has("kind")) m.put("kind", b.getString("kind"));
                    if ("task".equals(b.optString("kind"))) m.put("task", new JSONObject().put("assignee", b.getString("assignee")).put("status", "open"));
                    c.messages.add(m);
                    return answer(200, new JSONObject().put("seq", m.getLong("seq")).put("at", m.getString("at")).put("stored", true));
                }
                if (p.length == 2 && p[1].equals("messages") && method.equals("GET")) {
                    assertTrue("messages are read with a ticket", byTicket);
                    long after = query.startsWith("after=") ? Long.parseLong(query.substring(6)) : 0;
                    JSONArray out = new JSONArray();
                    for (JSONObject m : c.messages) if (m.getLong("seq") > after) out.put(m);
                    return answer(200, new JSONObject().put("messages", out).put("more", false));
                }
                if (p.length == 2 && p[1].equals("read") && method.equals("POST")) return answer(200, new JSONObject().put("readSeq", b.getLong("upTo")));
            }
            return error(404, "not_found", "There is nothing here.");
        }

        /** another device writes into a conversation: sealed with the key that device holds */
        JSONObject otherWrites(Conversation c, Device d, byte[] key, JSONObject content, String kind) throws Exception {
            String clientId = CommunitySeal.newClientId();
            JSONObject m = new JSONObject().put("seq", c.messages.size() + 1).put("sender", d.account).put("clientId", clientId).put("epoch", c.epoch)
                .put("body", CommunitySeal.sealMessage(key, c.id, d.account, c.epoch, clientId, content.toString())).put("at", "2026-12-02T11:00:00.000Z").put("deleted", false);
            if (kind != null) m.put("kind", kind);
            if ("task".equals(kind)) m.put("task", new JSONObject().put("assignee", "me_myself").put("status", "open"));
            if ("asset".equals(kind)) m.put("package", "pkg_000000000000000000000001");
            c.messages.add(m);
            return m;
        }

        /** the key of the conversation's epoch as this device was handed it; null: it was not */
        byte[] keyOf(Conversation c, Device d, long epoch) {
            String sealed = c.keys.getOrDefault(epoch, new HashMap<>()).get(d.id);
            return sealed == null ? null : CommunitySeal.openKey(d.box[0], d.box[1], sealed, c.id, epoch, d.id);
        }
    }

    private static final class Phone {
        final MemoryStore store = new MemoryStore();
        final FakeGateway gw = new FakeGateway();
        final long[] time = { 1_796_000_000_000L };
        /** every look at the clock moves it on by this much */
        final long[] step = { 1000 };
        final Cloud.Clock clock = () -> time[0] += step[0];
        final Cloud cloud = new Cloud(store, gw, clock);
        Community community = new Community(cloud, store, gw, clock);

        JSONObject answerOfTheComputer(String device) throws Exception {
            return new JSONObject().put("gateway", ADDRESS).put("device", device).put("computer", gw.computer.id).put("account", new JSONObject().put("id", ME).put("handle", "me_myself").put("name", "Me Myself"));
        }
        boolean enrol() throws Exception {
            String pub = cloud.newPublicKey();
            gw.phonePublicKey = pub;
            gw.phone = CloudCrypto.deviceId(pub);
            return cloud.enrolDevice(answerOfTheComputer(gw.phone).toString());
        }
        JSONObject ask(String method, String path, JSONObject query, JSONObject body) throws Exception {
            JSONObject request = new JSONObject().put("id", "q7").put("type", "community").put("method", method).put("path", path);
            if (query != null) request.put("query", query);
            if (body != null) request.put("body", body);
            JSONObject out = new JSONObject(community.handle(request.toString()));
            assertEquals("the answer carries the request's id", "q7", out.getString("id"));
            return out;
        }
        JSONObject get(String path) throws Exception { return ask("GET", path, null, null); }
        JSONObject post(String path, JSONObject body) throws Exception { return ask("POST", path, null, body); }
        JSONObject data(JSONObject answer) throws Exception {
            assertTrue(answer.toString(), answer.getBoolean("ok"));
            assertEquals(answer.toString(), 200, answer.getInt("status"));
            return answer.getJSONObject("data");
        }
        Conversation openDirect() throws Exception {
            JSONObject c = data(post("/conversations", new JSONObject().put("handle", "@Friend_One"))).getJSONObject("conversation");
            return gw.conversations.get(c.getString("id"));
        }
    }

    private static void refusedWith(JSONObject answer, int status, String code, String message) throws Exception {
        assertTrue(answer.toString(), answer.getBoolean("ok"));
        assertEquals(answer.toString(), status, answer.getInt("status"));
        JSONObject error = answer.getJSONObject("data").getJSONObject("error");
        assertEquals(code, error.getString("code"));
        if (message != null) assertEquals(message, error.getString("message"));
    }

    /* ------------------------------------------------------------------ the doorbell (Bell, Background) */

    private static int countOf(List<String> calls, String part) {
        int n = 0;
        for (String c : calls) if (c.contains(part)) n++;
        return n;
    }

    @Test
    public void whileLiveAnOpenConversationIsAnsweredFromMemoryUntilItRings() throws Exception {
        Phone p = new Phone();
        assertTrue(p.enrol());
        Conversation c = p.openDirect();
        String path = "/conversations/" + c.id + "/messages";
        String read = "/v1/pf/conversations/" + c.id + "/messages";
        assertFalse("not live: the view says so", p.data(p.get("")).getBoolean("live"));
        assertFalse(p.data(p.get(path)).has("live"));

        p.community.setLive(true);
        assertTrue(p.data(p.get("")).getBoolean("live"));
        assertTrue("the first read goes to the gateway", p.data(p.get(path)).getBoolean("live"));
        int reads = countOf(p.gw.calls, read);
        for (int i = 0; i < 5; i++) {
            JSONObject quiet = p.data(p.get(path));
            assertEquals(0, quiet.getJSONArray("messages").length());
            assertTrue(quiet.getBoolean("live"));
        }
        assertEquals("nothing rang: the gateway was not asked", reads, countOf(p.gw.calls, read));

        p.community.rung();
        p.data(p.get(path));
        assertEquals("a ring: the next read goes to the gateway", reads + 1, countOf(p.gw.calls, read));
        p.data(p.get(path));
        assertEquals("and then from memory again", reads + 1, countOf(p.gw.calls, read));

        p.time[0] += Community.LIVE_SAFETY_MS;
        p.data(p.get(path));
        assertEquals("the safety read after 15 s", reads + 2, countOf(p.gw.calls, read));

        p.community.setLive(false);
        p.time[0] += 1000;
        p.data(p.get(path));
        assertEquals("not live: every read goes to the gateway", reads + 3, countOf(p.gw.calls, read));
    }

    @Test
    public void aRingSaysWhichConversationsHaveANewMessageAndNothingMore() throws Exception {
        Phone p = new Phone();
        assertTrue("not in the community here: nothing, and nothing asked", p.community.checkForNotices().length() == 0 && p.gw.calls.isEmpty());
        assertTrue(p.enrol());
        Conversation c = p.openDirect();
        Conversation quiet = p.gw.add("cnv_0000000000000000000000e2", "direct");
        c.messages.add(new JSONObject().put("seq", 1));
        c.messages.add(new JSONObject().put("seq", 2));
        quiet.messages.add(new JSONObject().put("seq", 1));
        p.gw.events.add(new JSONObject().put("seq", 1).put("kind", "message").put("ref", c.id).put("at", "2026-12-02T09:00:00.000Z"));
        p.gw.events.add(new JSONObject().put("seq", 2).put("kind", "connection").put("ref", "x").put("at", "2026-12-02T09:00:01.000Z"));

        JSONArray news = p.community.checkForNotices();
        assertEquals(news.toString(), 1, news.length());
        JSONObject n = news.getJSONObject(0);
        assertEquals(c.id, n.getString("id"));
        assertEquals("Friend One", n.getString("name"));
        assertEquals(2, n.getLong("unread"));
        assertEquals("only the id, the name and the count", 3, n.length());
        assertEquals("the events were taken as this phone", 2, p.gw.seenByPhone);
        assertEquals(2, p.community.seen());

        assertEquals("nothing new: nothing to tell", 0, p.community.checkForNotices().length());
        p.gw.events.add(new JSONObject().put("seq", 3).put("kind", "connection").put("ref", "y").put("at", "2026-12-02T09:00:02.000Z"));
        assertEquals("another kind of event: nothing to tell", 0, p.community.checkForNotices().length());
        p.gw.down = true;
        try {
            p.gw.events.add(new JSONObject().put("seq", 4).put("kind", "message").put("ref", c.id).put("at", "2026-12-02T09:00:03.000Z"));
            p.community.checkForNotices();
            fail("the gateway cannot be reached: said so");
        } catch (Exception expected) {
            // the ring or the job tries again
        }
    }

    @Test
    public void aLaterMessageOfAnUnreadStretchIsToldButWhatWasUnreadBeforeIsNot() throws Exception {
        Phone p = new Phone();
        assertTrue(p.enrol());
        Conversation c = p.openDirect();
        Conversation old = p.gw.add("cnv_0000000000000000000000e3", "direct");
        old.messages.add(new JSONObject().put("seq", 1));
        assertEquals("unread before the first check: only noted", 0, p.community.checkForNotices().length());

        c.messages.add(new JSONObject().put("seq", 1));
        p.gw.events.add(new JSONObject().put("seq", 1).put("kind", "message").put("ref", c.id).put("at", "2026-12-02T09:00:00.000Z"));
        JSONArray first = p.community.checkForNotices();
        assertEquals(first.toString(), 1, first.length());
        assertEquals(1, first.getJSONObject(0).getLong("unread"));

        // the second message of the stretch: the gateway only rings, no event
        c.messages.add(new JSONObject().put("seq", 2));
        JSONArray second = p.community.checkForNotices();
        assertEquals(second.toString(), 1, second.length());
        assertEquals(c.id, second.getJSONObject(0).getString("id"));
        assertEquals(2, second.getJSONObject(0).getLong("unread"));
        assertEquals("a ring with nothing new (a read, an edit): nothing told again", 0, p.community.checkForNotices().length());

        old.messages.add(new JSONObject().put("seq", 2));
        JSONArray grown = p.community.checkForNotices();
        assertEquals("the old conversation got a new message: told now", 1, grown.length());
        assertEquals(old.id, grown.getJSONObject(0).getString("id"));
    }

    /* ------------------------------------------------------------------ enrolment */

    @Test
    public void withoutADeviceItSaysSoAndAsksNothing() throws Exception {
        Phone p = new Phone();
        JSONObject a = p.get("");
        assertFalse(a.getBoolean("ok"));
        assertEquals("not_enrolled", a.getString("reason"));
        assertEquals("Open PA Studio on this phone at home once, so the community works away from home too.", a.getString("message"));
        assertEquals("not_enrolled", p.post("/conversations", new JSONObject().put("handle", "friend_one")).getString("reason"));
        assertTrue("the gateway was not asked", p.gw.calls.isEmpty());
        assertFalse(p.cloud.hasDevice());
    }

    @Test
    public void onlyTheKeyMadeHereIsEnrolled() throws Exception {
        Phone p = new Phone();
        assertFalse("no key was made yet", p.cloud.enrolDevice(p.answerOfTheComputer("dev_000000000000000000000000").toString()));
        String pub = p.cloud.newPublicKey();
        String id = CloudCrypto.deviceId(pub);
        assertFalse("another device", p.cloud.enrolDevice(p.answerOfTheComputer("dev_000000000000000000000000").toString()));
        assertFalse("the computer itself", p.cloud.enrolDevice(p.answerOfTheComputer(id).put("computer", id).toString()));
        assertFalse("not an https address", p.cloud.enrolDevice(p.answerOfTheComputer(id).put("gateway", "http://community.example").toString()));
        assertFalse("an address with a path", p.cloud.enrolDevice(p.answerOfTheComputer(id).put("gateway", ADDRESS + "/x").toString()));
        assertFalse("no account", p.cloud.enrolDevice(p.answerOfTheComputer(id).put("account", JSONObject.NULL).toString()));
        assertFalse("not JSON", p.cloud.enrolDevice("no"));
        assertFalse(p.cloud.hasDevice());
        assertTrue(p.store.plain.isEmpty() && p.store.secrets.isEmpty());

        assertTrue(p.cloud.enrolDevice(p.answerOfTheComputer(id).toString()));
        assertTrue(p.cloud.hasDevice());
        assertTrue(p.community.hasAccount());
        assertEquals(id, p.cloud.device());
        assertFalse("cloud sync is another thing: it is not set up by this", p.cloud.enrolled());
        assertEquals("", p.store.get("cloud.computer"));
        assertEquals("", p.store.secret("cloud.sync"));
        assertEquals("the device key is kept encrypted only", "", p.store.get("cloud.seed"));
        assertFalse(p.store.secret("cloud.seed").isEmpty());
        assertEquals(ME, new JSONObject(p.store.get("community.account")).getString("id"));

        // set up for cloud sync later: the same key, so the same device at the gateway
        assertEquals(pub, p.cloud.newPublicKey());
        String sync = CloudCrypto.b64u(CloudCrypto.random(32));
        assertTrue(p.cloud.enrol(new JSONObject().put("gateway", ADDRESS).put("computer", p.gw.computer.id).put("device", id).put("syncKey", sync).toString()));
        assertTrue(p.cloud.enrolled());
        assertTrue(p.cloud.hasDevice());
        assertEquals(id, p.cloud.device());
        assertTrue("the account stays", p.community.hasAccount());
        // and the other way round: a phone set up for sync that asks for the community keeps its sync
        assertEquals(pub, p.cloud.newPublicKey());
        assertTrue(p.cloud.enrolDevice(p.answerOfTheComputer(id).toString()));
        assertTrue(p.cloud.enrolled());
        assertEquals(sync, p.store.secret("cloud.sync"));
    }

    /* ------------------------------------------------------------------ the view and the check */

    @Test
    public void theViewAndTheCheck() throws Exception {
        Phone p = new Phone();
        assertTrue(p.enrol());
        JSONObject v = p.data(p.get(""));
        assertTrue(v.getBoolean("available"));
        assertTrue(v.getBoolean("joined"));
        JSONObject account = v.getJSONObject("account");
        assertEquals(ME, account.getString("id"));
        assertEquals("me_myself", account.getString("handle"));
        assertEquals("Maker", account.getString("headline"));
        assertEquals("active", account.getString("status"));
        assertEquals(5, account.length());
        assertEquals("About me", v.getJSONObject("profile").getString("about"));
        assertFalse(v.getBoolean("pending"));
        assertEquals(0, v.getJSONArray("events").length());
        assertTrue(v.isNull("lastCheck"));

        for (int i = 1; i <= 60; i++) p.gw.events.add(new JSONObject().put("seq", i).put("kind", "message").put("ref", "cnv_" + i).put("at", "2026-12-02T09:00:00.000Z"));
        v = p.data(p.post("/check", null));
        JSONArray events = v.getJSONArray("events");
        assertEquals("the newest 50", 50, events.length());
        assertEquals("newest first", 60, events.getJSONObject(0).getLong("seq"));
        assertEquals(11, events.getJSONObject(49).getLong("seq"));
        assertEquals(4, events.getJSONObject(0).length());
        assertFalse(v.getBoolean("pending"));
        assertTrue(v.getJSONObject("lastCheck").getString("at").matches("\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d\\.\\d{3}Z"));
        assertTrue(v.getJSONObject("lastCheck").isNull("error"));
        assertEquals("the gateway was told what was taken", 60, p.gw.seenByPhone);
        assertTrue("the pulse was read with a ticket", p.gw.calls.contains("GET /v1/pf/pulse"));

        // a ticket the gateway no longer takes is replaced, once
        int before = p.gw.tickets;
        p.gw.ticket = "";
        p.gw.events.add(new JSONObject().put("seq", 61).put("kind", "connection").put("ref", "x").put("at", "2026-12-02T09:30:00.000Z"));
        v = p.data(p.post("/check", null));
        assertEquals(before + 1, p.gw.tickets);
        assertEquals(61, v.getJSONArray("events").getJSONObject(0).getLong("seq"));
        // the events stay when the app starts again; the ticket is not kept anywhere
        p.community = new Community(p.cloud, p.store, p.gw, p.clock);
        assertEquals(61, p.data(p.get("")).getJSONArray("events").getJSONObject(0).getLong("seq"));
        for (String value : p.store.plain.values()) assertFalse(value.contains("ticket-"));
        for (String value : p.store.secrets.values()) assertFalse(value.contains("ticket-"));

        // the gateway cannot be reached
        p.gw.down = true;
        v = p.data(p.post("/check", null));
        assertEquals("The community could not be reached.", v.getJSONObject("lastCheck").getString("error"));
        JSONObject a = p.get("/conversations");
        assertFalse(a.getBoolean("ok"));
        assertEquals("offline", a.getString("reason"));
        assertFalse(a.getString("message").isEmpty());
        assertEquals("offline", p.post("/conversations/cnv_0000000000000000000000d1/messages", new JSONObject().put("text", "hello")).getString("reason"));
        // an app that started away from home with no gateway has nothing to show
        p.community = new Community(p.cloud, p.store, p.gw, p.clock);
        assertEquals("offline", p.get("").getString("reason"));
    }

    @Test
    public void aPhoneTheGatewayForgotIsSetUpAgainAtHome() throws Exception {
        Phone p = new Phone();
        assertTrue(p.enrol());
        p.gw.unknownDevice = 1;
        JSONObject a = p.get("/connections");
        assertEquals("not_enrolled", a.getString("reason"));
        assertFalse("the computer is asked again at home", p.community.hasAccount());
        assertEquals("not_enrolled", p.get("").getString("reason"));
        // at home: the same key is registered again, and it works
        String pub = p.cloud.newPublicKey();
        assertEquals(p.gw.phonePublicKey, pub);
        assertTrue(p.cloud.enrolDevice(p.answerOfTheComputer(p.gw.phone).toString()));
        assertTrue(p.data(p.get("")).getBoolean("joined"));
    }

    /* ------------------------------------------------------------------ what stays on the computer */

    @Test
    public void whatThePhoneDoesNotDoAwayFromHome() throws Exception {
        Phone p = new Phone();
        assertTrue(p.enrol());
        String message = "This works when the phone reaches your computer.";
        String circle = "cir_0123456789abcdef01234567";
        String conv = "cnv_0123456789abcdef01234567";
        String[][] no = {
            { "POST", "/join" }, { "POST", "/profile" }, { "POST", "/photo" }, { "DELETE", "" }, { "POST", "" }, { "POST", "/phone" },
            { "POST", "/feed" }, { "POST", "/pictures/upl_0123456789abcdef01234567" }, { "GET", "/pictures" }, { "GET", "/posts/pst_0123456789abcdef01234567/like" }, { "GET", "/comments/cmt_0123456789abcdef01234567/delete" },
            { "POST", "/posts/pst_0123456789abcdef01234567" }, { "POST", "/uploads" }, { "GET", "/uploads/upl_0123456789abcdef01234567" },
            { "POST", "/circles" }, { "POST", "/circles/" + circle }, { "POST", "/circles/" + circle + "/invite" }, { "POST", "/circles/" + circle + "/delete" }, { "POST", "/circles/" + circle + "/channels" },
            { "POST", "/circles/" + circle + "/channels/" + conv }, { "POST", "/connections/remove" }, { "POST", "/blocks/remove" },
            { "POST", "/conversations/" + conv + "/assets" }, { "POST", "/conversations/" + conv + "/messages/3/take" }, { "GET", "/sharing" }, { "GET", "/listings" }, { "POST", "/listings" },
            { "GET", "/nothing" }, { "GET", "/conversations/../../v1/account" }, { "PUT", "/conversations" },
        };
        for (String[] r : no) refusedWith(p.ask(r[0], r[1], null, new JSONObject()), 403, "denied", message);
        assertTrue("none of it reached the gateway", p.gw.calls.isEmpty());

        // what is checked here before the gateway is asked, with the computer's words
        refusedWith(p.get("/conversations/nothing/messages"), 404, "not-found", "There is no such conversation.");
        refusedWith(p.post("/conversations/" + conv + "/messages", new JSONObject().put("text", "  ")), 400, "invalid", "Write something first.");
        refusedWith(p.post("/conversations", new JSONObject().put("handle", "x")), 404, "not-found", "There is no such person.");
        refusedWith(p.ask("GET", "/people", new JSONObject().put("q", "@a"), null), 400, "invalid", "Type at least 2 characters.");
        refusedWith(p.post("/conversations/" + conv + "/read", new JSONObject().put("upTo", "3")), 400, "invalid", "upTo is a number.");
        refusedWith(p.post("/conversations/" + conv + "/messages/2/status", new JSONObject().put("status", "lost")), 400, "invalid", "The status is one of open, done, declined, cancelled.");
        refusedWith(p.post("/conversations/" + conv + "/tasks", new JSONObject().put("assignee", "friend_one").put("title", "T").put("due", "soon")), 400, "invalid", "The due date is not a date.");
        refusedWith(p.post("/reports", new JSONObject().put("kind", "post").put("ref", "pst_1").put("reason", "no")), 400, "invalid", null);
        refusedWith(p.get("/circles/nothing"), 404, "not-found", "There is no such Circle.");
        refusedWith(p.get("/posts"), 404, "not-found", "There is no such person.");
        refusedWith(p.ask("GET", "/posts", new JSONObject().put("of", "x y"), null), 404, "not-found", "There is no such person.");
        refusedWith(p.get("/posts/nothing"), 404, "not-found", "There is no such post.");
        refusedWith(p.post("/posts/pst_0123456789abcdef01234567/share", new JSONObject()), 404, "not-found", "Unknown API route.");
        refusedWith(p.post("/posts/nothing/like", new JSONObject()), 404, "not-found", "There is no such post.");
        refusedWith(p.post("/comments/nothing/delete", new JSONObject()), 404, "not-found", "There is no such comment.");
        refusedWith(p.get("/pictures/nothing"), 404, "not-found", "There is no such picture.");
        refusedWith(p.get("/pictures/upl_0123456789ABCDEF01234567"), 404, "not-found", "There is no such picture.");
        String picture = "A picture is a JPEG, PNG or WebP file of at most 400 KB.";
        refusedWith(p.post("/posts", new JSONObject().put("body", "x").put("image", "<svg onload=alert(1)>")), 400, "invalid", picture);
        refusedWith(p.post("/posts", new JSONObject().put("body", "x").put("image", 7)), 400, "invalid", picture);
        char[] big = new char[Community.IMAGE_B64_MAX + 1];
        java.util.Arrays.fill(big, 'A');
        JSONObject tooBig = p.post("/posts", new JSONObject().put("body", "x").put("image", new String(big)));
        refusedWith(tooBig, 400, "invalid", picture);
        assertEquals("image", tooBig.getJSONObject("data").getJSONObject("error").getString("field"));
        assertTrue(p.gw.calls.isEmpty());
        // the gateway's own refusals come through as the computer says them
        refusedWith(p.post("/conversations", new JSONObject().put("handle", "somebody_else")), 403, "denied", "You are not connected with this person.");
        refusedWith(p.get("/conversations/" + conv + "/messages"), 404, "not-found", "There is no such conversation.");
        // what is asked is passed on
        assertEquals("q=an%20na", p.data(p.ask("GET", "/people", new JSONObject().put("q", " an na "), null)).getJSONArray("people").getJSONObject(0).getString("q"));
    }

    /* ------------------------------------------------------------------ conversations */

    @Test
    public void aDirectConversationFromTheFirstKeyToTheReport() throws Exception {
        Phone p = new Phone();
        assertTrue(p.enrol());
        FakeGateway gw = p.gw;

        // opening it makes the first key, sealed for every device that signed its box key, and for no other
        JSONObject opened = p.data(p.post("/conversations", new JSONObject().put("handle", "@Friend_One"))).getJSONObject("conversation");
        assertFalse(opened.getBoolean("locked"));
        assertEquals("friend_one", opened.getJSONObject("with").getString("handle"));
        assertEquals(6, opened.length());
        Conversation c = gw.conversations.get(opened.getString("id"));
        assertEquals(1, c.epoch);
        assertNotNull("the phone's box key is at the gateway", gw.phoneBox);
        assertEquals(1, gw.keyPosts.size());
        JSONObject made = gw.keyPosts.get(0);
        assertTrue(made.getBoolean("create"));
        assertEquals(1, made.getLong("epoch"));
        JSONObject forDevices = made.getJSONObject("keys");
        assertEquals(3, forDevices.length());
        assertTrue(forDevices.has(gw.phone) && forDevices.has(gw.computer.id) && forDevices.has(gw.friend.id));
        assertFalse("a box key nobody signed gets no copy", forDevices.has(gw.unsigned.id));
        assertFalse("a box key signed by somebody else gets no copy", forDevices.has(gw.wronglySigned.id));
        byte[] key = gw.keyOf(c, gw.computer, 1);
        assertNotNull("the computer opens its copy", key);
        assertEquals(CloudCrypto.b64u(key), CloudCrypto.b64u(gw.keyOf(c, gw.friend, 1)));
        assertNull("a copy cannot be used by another device", CommunitySeal.openKey(gw.friend.box[0], gw.friend.box[1], forDevices.getString(gw.computer.id), c.id, 1, gw.friend.id));

        // a message: the gateway gets sealed bytes, the other devices read it, and it reads back plain
        String text = "Zebra crossing at nine, ünïcödé 🙂";
        JSONObject sent = p.data(p.post("/conversations/" + c.id + "/messages", new JSONObject().put("text", "  " + text + "\r\n").put("clientId", "page-made-id-0001")));
        assertEquals(1, sent.getLong("seq"));
        assertEquals("page-made-id-0001", sent.getString("clientId"));
        assertEquals(3, sent.length());
        assertFalse("the gateway never sees the text", gw.sent.toString().contains("Zebra"));
        JSONObject stored = c.messages.get(0);
        assertEquals(text, new JSONObject(CommunitySeal.openMessage(key, c.id, ME, 1, "page-made-id-0001", stored.getString("body"))).getString("t"));
        gw.otherWrites(c, gw.friend, key, new JSONObject().put("t", "Fine, see you"), null);
        p.step[0] = 0;
        JSONObject page = p.data(p.ask("GET", "/conversations/" + c.id + "/messages", new JSONObject().put("after", "0"), null));
        assertFalse(page.getBoolean("more"));
        JSONArray messages = page.getJSONArray("messages");
        assertEquals(2, messages.length());
        JSONObject mine = messages.getJSONObject(0);
        assertEquals(text, mine.getString("text"));
        assertTrue(mine.getBoolean("mine"));
        assertEquals(ME, mine.getString("sender"));
        assertFalse(mine.getBoolean("deleted"));
        assertFalse(mine.has("kind") || mine.has("unreadable") || mine.has("body") || mine.has("epoch"));
        assertEquals("Fine, see you", messages.getJSONObject(1).getString("text"));
        assertFalse(messages.getJSONObject(1).getBoolean("mine"));
        // asked again at once: the answer is "wait", and the gateway is not asked
        int calls = gw.calls.size();
        refusedWith(p.ask("GET", "/conversations/" + c.id + "/messages", new JSONObject().put("after", "2"), null), 429, "rate_limited", null);
        assertEquals(calls, gw.calls.size());
        p.step[0] = 1000;

        // the list shows the last message opened
        JSONObject listed = p.data(p.get("/conversations")).getJSONArray("conversations").getJSONObject(0);
        assertEquals("Fine, see you", listed.getJSONObject("last").getString("text"));
        assertEquals(c.id, listed.getString("id"));
        assertEquals(2, listed.getLong("unread"));
        assertEquals(8, listed.length());

        // a task is a task only when the gateway's own record says so
        JSONObject taskContent = new JSONObject().put("t", "Task: Send the list").put("task", new JSONObject().put("title", "Send the list").put("details", "For March").put("due", "2027-01-15T00:00:00.000Z"));
        gw.otherWrites(c, gw.friend, key, taskContent, "task");
        gw.otherWrites(c, gw.friend, key, taskContent, null);
        // an asset: the key of its package is inside the sealed text and stays on the phone
        String packageKey = CloudCrypto.b64u(CloudCrypto.random(32));
        JSONObject assetContent = new JSONObject().put("t", "Shared: Stock").put("asset", new JSONObject().put("name", "Stock").put("kind", "app").put("description", "Counts things").put("contains", new JSONArray().put("Items").put(7)).put("bytes", 1234).put("key", packageKey));
        gw.otherWrites(c, gw.friend, key, assetContent, "asset");
        JSONObject answer = p.ask("GET", "/conversations/" + c.id + "/messages", new JSONObject().put("after", "2"), null);
        messages = p.data(answer).getJSONArray("messages");
        assertEquals(3, messages.length());
        JSONObject task = messages.getJSONObject(0);
        assertEquals("task", task.getString("kind"));
        assertEquals("Send the list", task.getJSONObject("task").getString("title"));
        assertEquals("For March", task.getJSONObject("task").getString("details"));
        assertEquals("2027-01-15T00:00:00.000Z", task.getJSONObject("task").getString("due"));
        assertEquals("me_myself", task.getJSONObject("task").getString("assignee"));
        assertEquals("open", task.getJSONObject("task").getString("status"));
        JSONObject notATask = messages.getJSONObject(1);
        assertFalse("the sealed text alone does not make a task", notATask.has("kind") || notATask.has("task"));
        assertEquals("Task: Send the list", notATask.getString("text"));
        JSONObject asset = messages.getJSONObject(2);
        assertEquals("asset", asset.getString("kind"));
        assertEquals("Stock", asset.getJSONObject("asset").getString("name"));
        assertEquals("7", asset.getJSONObject("asset").getJSONArray("contains").getString(1));
        assertEquals(1234, asset.getJSONObject("asset").getLong("bytes"));
        assertEquals("pkg_000000000000000000000001", asset.getJSONObject("asset").getString("package"));
        assertFalse("the asset's key is not given to a page", asset.getJSONObject("asset").has("key"));
        assertFalse(answer.toString().contains(packageKey));
        assertFalse(p.data(p.get("/conversations")).toString().contains(packageKey));

        // the tasks: as the computer lists them, and nothing is made on the phone
        JSONObject given = p.data(p.post("/conversations/" + c.id + "/tasks", new JSONObject().put("assignee", "@Friend_One").put("title", "  Bring   the keys ").put("details", "Both").put("due", "2027-02-01")));
        assertEquals(6, given.getLong("seq"));
        JSONObject givenStored = c.messages.get(5);
        assertEquals("task", givenStored.getString("kind"));
        assertEquals("friend_one", givenStored.getJSONObject("task").getString("assignee"));
        JSONObject givenContent = new JSONObject(CommunitySeal.openMessage(key, c.id, ME, 1, given.getString("clientId"), givenStored.getString("body")));
        assertEquals("Task: Bring the keys", givenContent.getString("t"));
        assertEquals("Bring the keys", givenContent.getJSONObject("task").getString("title"));
        assertEquals("2027-02-01T00:00:00.000Z", givenContent.getJSONObject("task").getString("due"));
        assertFalse(gw.sent.toString().contains("Bring the keys"));
        JSONArray tasks = p.data(p.get("/tasks")).getJSONArray("tasks");
        assertEquals(2, tasks.length());
        JSONObject first = tasks.getJSONObject(0);
        assertEquals("Send the list", first.getString("title"));
        assertEquals("For March", first.getString("details"));
        assertEquals("2027-01-15T00:00:00.000Z", first.getString("due"));
        assertEquals(c.id, first.getString("conversation"));
        assertEquals(3, first.getLong("seq"));
        assertEquals("open", first.getString("status"));
        assertTrue(first.getBoolean("mine"));
        assertEquals("friend_one", first.getJSONObject("from").getString("handle"));
        assertEquals(2, first.getJSONObject("from").length());
        assertTrue("nothing is made locally on the phone", first.has("localTask") && first.isNull("localTask"));
        assertFalse(first.has("unreadable") || first.has("message"));

        // a report of a message carries the text as this phone opened it
        JSONObject reported = p.data(p.post("/reports", new JSONObject().put("kind", "message").put("conversation", c.id).put("seq", 3).put("reason", "Not for me").put("evidence", "words a page made up")));
        assertTrue(reported.getBoolean("ok"));
        JSONObject report = gw.reports.get(0);
        assertEquals("message", report.getString("kind"));
        assertEquals(c.id + ":3", report.getString("ref"));
        assertEquals("Not for me", report.getString("reason"));
        assertEquals("Task: Send the list\nTask: Send the list\nFor March", report.getString("evidence"));
        refusedWith(p.post("/reports", new JSONObject().put("kind", "message").put("conversation", c.id).put("seq", 99).put("reason", "Not for me")), 404, "not-found", "There is no such message.");
        p.data(p.post("/reports", new JSONObject().put("kind", "account").put("ref", "friend_one").put("reason", "Rude words")));
        assertFalse(gw.reports.get(1).has("evidence"));

        // a key the gateway no longer takes: fetched or made again, once, and the message goes
        c.rekey = true;
        int posts = 0;
        for (String call : gw.calls) if (call.equals("POST /v1/pf/conversations/" + c.id + "/messages")) posts++;
        sent = p.data(p.post("/conversations/" + c.id + "/messages", new JSONObject().put("text", "After the change")));
        int after = 0;
        for (String call : gw.calls) if (call.equals("POST /v1/pf/conversations/" + c.id + "/messages")) after++;
        assertEquals("refused once, sent once", posts + 2, after);
        assertEquals(2, c.epoch);
        assertFalse(c.rekey);
        assertEquals(2, c.messages.get(6).getLong("epoch"));
        byte[] second = gw.keyOf(c, gw.computer, 2);
        assertNotEquals(CloudCrypto.b64u(key), CloudCrypto.b64u(second));
        assertEquals("After the change", new JSONObject(CommunitySeal.openMessage(second, c.id, ME, 2, sent.getString("clientId"), c.messages.get(6).getString("body"))).getString("t"));
        // what was written with the earlier key still opens: that key is kept beside the new one
        messages = p.data(p.ask("GET", "/conversations/" + c.id + "/messages", new JSONObject().put("after", "0"), null)).getJSONArray("messages");
        assertEquals(7, messages.length());
        assertEquals(text, messages.getJSONObject(0).getString("text"));
        assertEquals("After the change", messages.getJSONObject(6).getString("text"));

        // the app starts again: the keys come from what is kept, not from the gateway
        p.community = new Community(p.cloud, p.store, gw, p.clock);
        calls = gw.calls.size();
        messages = p.data(p.ask("GET", "/conversations/" + c.id + "/messages", new JSONObject().put("after", "5"), null)).getJSONArray("messages");
        assertEquals("Bring the keys", messages.getJSONObject(0).getJSONObject("task").getString("title"));
        assertEquals("After the change", messages.getJSONObject(1).getString("text"));
        for (int i = calls; i < gw.calls.size(); i++) assertFalse(gw.calls.get(i), gw.calls.get(i).contains("/keys"));

        // no key is ever kept in clear, and none went to the gateway unsealed
        String boxPrivate = new JSONObject(p.store.secret("community.box")).getString("privateKey");
        assertTrue(CommunitySeal.boxKeyIsWhole(gw.phoneBox, boxPrivate));
        String[] secrets = { boxPrivate, CloudCrypto.b64u(key), CloudCrypto.b64u(second), p.store.secret("cloud.seed"), packageKey };
        assertTrue(p.store.secret("community.keys").contains(CloudCrypto.b64u(key)) && p.store.secret("community.keys").contains(CloudCrypto.b64u(second)));
        for (Map.Entry<String, String> kept : p.store.plain.entrySet()) {
            assertFalse(kept.getKey(), kept.getKey().matches("community\\.(box|keys).*") || kept.getKey().equals("cloud.seed"));
            for (String secret : secrets) assertFalse(kept.getKey() + " holds a key in clear", kept.getValue().contains(secret));
        }
        for (String secret : secrets) assertFalse("a key went to the gateway", gw.sent.toString().contains(secret));

        // a message that was changed on the way is shown as unreadable, never guessed at
        JSONObject forged = gw.otherWrites(c, gw.friend, second, new JSONObject().put("t", "real"), null);
        forged.put("sender", ME);
        JSONObject deleted = gw.otherWrites(c, gw.friend, second, new JSONObject().put("t", "gone"), null);
        deleted.put("deleted", true);
        messages = p.data(p.ask("GET", "/conversations/" + c.id + "/messages", new JSONObject().put("after", "7"), null)).getJSONArray("messages");
        assertTrue(messages.getJSONObject(0).isNull("text") && messages.getJSONObject(0).getBoolean("unreadable"));
        assertTrue(messages.getJSONObject(1).isNull("text") && messages.getJSONObject(1).getBoolean("deleted") && !messages.getJSONObject(1).has("unreadable"));
    }

    @Test
    public void withoutAKeyADirectConversationIsLockedAndAChannelStartsItsOwn() throws Exception {
        Phone p = new Phone();
        assertTrue(p.enrol());
        FakeGateway gw = p.gw;
        String lockedMessage = "This conversation is locked on this phone. It opens when another person in it, or another device of yours, is online with PA Studio.";

        // a direct conversation the computer started before the phone was a device: no copy of the key for the phone
        Conversation direct = gw.add("cnv_0000000000000000000000d1", "direct");
        byte[] theirs = CommunitySeal.newConversationKey();
        direct.epoch = 1;
        Map<String, String> copies = new HashMap<>();
        copies.put(gw.computer.id, CommunitySeal.sealKey(theirs, gw.computer.box[0], direct.id, 1, gw.computer.id));
        direct.keys.put(1L, copies);
        gw.otherWrites(direct, gw.friend, theirs, new JSONObject().put("t", "Written before"), null);

        JSONObject opened = p.data(p.post("/conversations", new JSONObject().put("handle", "friend_one"))).getJSONObject("conversation");
        assertTrue(opened.getBoolean("locked"));
        refusedWith(p.post("/conversations/" + direct.id + "/messages", new JSONObject().put("text", "Can you read me")), 409, "conflict", lockedMessage);
        assertEquals("nothing was sent", 1, direct.messages.size());
        assertEquals("no key was made for it", 1, direct.epoch);
        assertTrue(gw.keyPosts.isEmpty());
        JSONArray messages = p.data(p.ask("GET", "/conversations/" + direct.id + "/messages", null, null)).getJSONArray("messages");
        assertTrue(messages.getJSONObject(0).isNull("text"));
        assertTrue(messages.getJSONObject(0).getBoolean("unreadable"));
        assertTrue(p.data(p.get("/conversations")).getJSONArray("conversations").getJSONObject(0).getJSONObject("last").getBoolean("unreadable"));

        // a key sealed for another device, put where the phone's copy belongs, does not open: still locked
        copies.put(gw.phone, copies.get(gw.computer.id));
        refusedWith(p.post("/conversations/" + direct.id + "/messages", new JSONObject().put("text", "Can you read me")), 409, "conflict", lockedMessage);
        // the computer hands the key on: it opens, and the phone hands it to the device that still has none
        copies.put(gw.phone, CommunitySeal.sealKey(theirs, gw.phoneBox, direct.id, 1, gw.phone));
        assertEquals(2, p.data(p.post("/conversations/" + direct.id + "/messages", new JSONObject().put("text", "Now I can"))).getLong("seq"));
        assertEquals(1, direct.epoch);
        assertEquals(1, gw.keyPosts.size());
        assertFalse(gw.keyPosts.get(0).optBoolean("create"));
        JSONObject handedOn = gw.keyPosts.get(0).getJSONObject("keys");
        assertEquals(1, handedOn.length());
        assertTrue(handedOn.has(gw.friend.id));
        assertEquals(CloudCrypto.b64u(theirs), CloudCrypto.b64u(gw.keyOf(direct, gw.friend, 1)));
        p.time[0] += 5000;
        messages = p.data(p.ask("GET", "/conversations/" + direct.id + "/messages", null, null)).getJSONArray("messages");
        assertEquals("Written before", messages.getJSONObject(0).getString("text"));
        assertEquals("Now I can", messages.getJSONObject(1).getString("text"));

        // a channel the phone joined later: it starts a key of its own, a new epoch
        Conversation channel = gw.add("cnv_0000000000000000000000c1", "channel");
        byte[] old = CommunitySeal.newConversationKey();
        channel.epoch = 4;
        Map<String, String> channelCopies = new HashMap<>();
        channelCopies.put(gw.computer.id, CommunitySeal.sealKey(old, gw.computer.box[0], channel.id, 4, gw.computer.id));
        channel.keys.put(4L, channelCopies);
        gw.otherWrites(channel, gw.friend, old, new JSONObject().put("t", "Before the phone joined"), null);
        gw.keyPosts.clear();
        assertEquals(2, p.data(p.post("/conversations/" + channel.id + "/messages", new JSONObject().put("text", "Hello channel"))).getLong("seq"));
        assertEquals(5, channel.epoch);
        assertEquals(1, gw.keyPosts.size());
        assertTrue(gw.keyPosts.get(0).getBoolean("create"));
        assertEquals(5, gw.keyPosts.get(0).getLong("epoch"));
        byte[] fresh = gw.keyOf(channel, gw.computer, 5);
        assertEquals("Hello channel", new JSONObject(CommunitySeal.openMessage(fresh, channel.id, ME, 5, channel.messages.get(1).getString("clientId"), channel.messages.get(1).getString("body"))).getString("t"));
        // what was written before it joined stays closed to it, and the gateway is asked for that key once
        p.time[0] += 5000;
        messages = p.data(p.ask("GET", "/conversations/" + channel.id + "/messages", null, null)).getJSONArray("messages");
        assertTrue(messages.getJSONObject(0).getBoolean("unreadable"));
        assertEquals("Hello channel", messages.getJSONObject(1).getString("text"));
        int asked = 0;
        p.time[0] += 5000;
        p.data(p.ask("GET", "/conversations/" + channel.id + "/messages", null, null));
        for (String call : gw.calls) if (call.equals("GET /v1/pf/conversations/" + channel.id + "/keys?epoch=4")) asked++;
        assertEquals(1, asked);

        // a channel a member left: the gateway takes nothing until there is a new key, and the phone makes it
        channel.rekey = true;
        p.data(p.post("/conversations/" + channel.id + "/messages", new JSONObject().put("text", "After somebody left")));
        assertEquals(6, channel.epoch);
        assertFalse(channel.rekey);
        assertEquals(6, channel.messages.get(2).getLong("epoch"));
        assertFalse(gw.sent.toString().contains("After somebody left"));
    }

    @Test
    public void joiningACircleRegistersTheBoxKeyAndMakesTheChannelKeys() throws Exception {
        Phone p = new Phone();
        assertTrue(p.enrol());
        FakeGateway gw = p.gw;
        String circle = "cir_0123456789abcdef01234567";
        Conversation channel = gw.add("cnv_0000000000000000000000c1", "channel");
        assertNull(gw.phoneBox);
        JSONObject out = p.data(p.post("/circles/" + circle + "/accept", new JSONObject()));
        assertEquals("Makers", out.getJSONObject("circle").getString("name"));
        assertEquals(1, out.length());
        assertNotNull(gw.phoneBox);
        assertEquals("the channel has its first key, so the first message does not wait", 1, channel.epoch);
        assertNotNull(gw.keyOf(channel, gw.computer, 1));
        assertTrue(gw.calls.indexOf("POST /v1/pf/boxkey") < gw.calls.indexOf("POST /v1/pf/circles/" + circle + "/accept"));
        assertTrue(p.data(p.post("/circles/" + circle + "/leave", null)).getBoolean("ok"));
        assertEquals(circle, p.data(p.get("/circles/" + circle)).getJSONObject("circle").getString("id"));
    }

    /* ------------------------------------------------------------------ the feed, posts and pictures */

    @Test
    public void theFeedPostsCommentsAndPicturesAwayFromHome() throws Exception {
        Phone p = new Phone();
        assertTrue(p.enrol());
        FakeGateway gw = p.gw;
        String jpeg = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=";

        // a post with a picture: the picture goes first, the post names it; what the page sent besides is passed on as it is
        JSONObject made = p.data(p.post("/posts", new JSONObject().put("body", "Look at this").put("link", "https://example.org/a").put("visibility", "public").put("image", jpeg).put("upload", "upl_ffffffffffffffffffffffff").put("id", "pst_made_up")));
        JSONObject post = made.getJSONObject("post");
        String upload = gw.uploads.keySet().iterator().next();
        assertEquals("the post carries the picture's id, never the picture", upload, post.getJSONArray("images").getString(0));
        assertEquals(1, post.getJSONArray("images").length());
        assertEquals("Look at this", post.getString("body"));
        assertEquals("https://example.org/a", post.getString("link"));
        assertEquals("public", post.getString("visibility"));
        assertFalse("a field the computer does not pass on is not passed on here either", gw.sent.toString().contains("upl_ffffffffffffffffffffffff") || gw.sent.toString().contains("pst_made_up"));
        assertTrue(gw.calls.indexOf("POST /v1/pf/uploads") >= 0 && gw.calls.indexOf("POST /v1/pf/uploads") < gw.calls.indexOf("POST /v1/pf/posts"));
        // without a picture nothing is uploaded; null and "" mean "no picture", as on the computer
        int uploads = gw.uploads.size();
        p.data(p.post("/posts", new JSONObject().put("body", "Words only").put("image", JSONObject.NULL)));
        p.data(p.post("/posts", new JSONObject().put("body", "Words only, again").put("image", "")));
        assertEquals(uploads, gw.uploads.size());
        // what the gateway does not take as a picture is said with the computer's words; no post is made
        int posts = gw.posts.size();
        refusedWith(p.post("/posts", new JSONObject().put("body", "Not a picture").put("image", "AAAA")), 400, "invalid", "A picture is a JPEG, PNG or WebP file of at most 400 KB.");
        refusedWith(p.post("/posts", new JSONObject().put("image", jpeg)), 400, "invalid", "Write something first.");
        assertEquals(posts, gw.posts.size());

        // the feed and the posts of one person: the scope and the page are passed on, and nothing else of the query
        JSONObject feed = p.data(p.get("/feed"));
        assertEquals(3, feed.getJSONArray("posts").length());
        assertEquals("", feed.getString("asked"));
        assertEquals("scope=public&before=12", p.data(p.ask("GET", "/feed", new JSONObject().put("scope", "public").put("before", "12").put("of", "x"), null)).getString("asked"));
        assertEquals("before=5", p.data(p.ask("GET", "/feed", new JSONObject().put("scope", "mine").put("before", "5"), null)).getString("asked"));
        assertEquals("", p.data(p.ask("GET", "/feed", new JSONObject().put("before", "5&scope=public"), null)).getString("asked"));
        assertEquals("of=friend_one", p.data(p.ask("GET", "/posts", new JSONObject().put("of", "@Friend_One"), null)).getString("asked"));
        assertEquals("of=friend_one&before=9", p.data(p.ask("GET", "/posts", new JSONObject().put("of", "friend_one").put("before", "9"), null)).getString("asked"));

        // one post, a like, a comment and its removal
        String id = post.getString("id");
        assertEquals(id, p.data(p.get("/posts/" + id)).getJSONObject("post").getString("id"));
        assertEquals(1, p.data(p.post("/posts/" + id + "/like", new JSONObject())).getInt("likes"));
        assertEquals(0, p.data(p.post("/posts/" + id + "/unlike", null)).getInt("likes"));
        JSONObject comment = p.data(p.post("/posts/" + id + "/comments", new JSONObject().put("body", "Nice one").put("post", "pst_other"))).getJSONObject("comment");
        assertEquals("Nice one", comment.getString("body"));
        assertTrue("only the words of a comment are sent", gw.sent.toString().contains("POST /v1/pf/posts/" + id + "/comments {\"body\":\"Nice one\"}\n"));
        assertTrue("a like carries nothing", gw.sent.toString().contains("POST /v1/pf/posts/" + id + "/like {}\n"));
        assertEquals(1, p.data(p.get("/posts/" + id)).getJSONArray("comments").length());
        assertTrue(p.data(p.post("/comments/" + comment.getString("id") + "/delete", null)).getBoolean("ok"));
        refusedWith(p.post("/comments/" + comment.getString("id") + "/delete", null), 403, "denied", "Only its writer deletes a comment.");
        refusedWith(p.get("/posts/pst_0123456789abcdef01234567"), 404, "not-found", "There is no such post.");

        // a picture: fetched once, then from what is kept; exactly { mime, data }
        int before = gw.calls.size();
        JSONObject pic = p.data(p.get("/pictures/" + upload));
        assertEquals(2, pic.length());
        assertEquals("image/jpeg", pic.getString("mime"));
        assertEquals(jpeg, pic.getString("data"));
        assertEquals(before + 1, gw.calls.size());
        assertEquals(jpeg, p.data(p.get("/pictures/" + upload)).getString("data"));
        assertEquals("the second time the gateway is not asked", before + 1, gw.calls.size());
        refusedWith(p.get("/pictures/upl_0123456789abcdef01234567"), 404, "not-found", "There is no such picture.");
        // what is not a picture is never handed to a page, whatever the gateway says, and is not kept
        String[][] bad = { { "image/svg+xml", "PHN2Zz48L3N2Zz4=" }, { "text/html", "PGI+" }, { "image/png", "<svg onload=alert(1)>" }, { "image/png", "" }, { "image/jpeg\nX", "AAAA" }, { "IMAGE/PNG", "AAAA" } };
        for (int i = 0; i < bad.length; i++) {
            String badId = String.format("upl_%024x", 100 + i);
            gw.uploads.put(badId, new JSONObject().put("mime", bad[i][0]).put("data", bad[i][1]));
            refusedWith(p.get("/pictures/" + badId), 404, "not-found", "There is no such picture.");
            gw.uploads.put(badId, new JSONObject().put("mime", "image/png").put("data", "iVBORw0KGgo="));
            assertEquals("the refusal was not kept", "image/png", p.data(p.get("/pictures/" + badId)).getString("mime"));
        }
        gw.uploads.put("upl_0000000000000000000000aa", new JSONObject().put("mime", "image/webp").put("data", "UklGRg==").put("account", ME).put("script", "x"));
        assertEquals("only the type and the bytes", 2, p.data(p.get("/pictures/upl_0000000000000000000000aa")).length());

        // the cache is small: the oldest go, the newest stay
        for (int i = 0; i < Community.PICTURES_KEPT + 3; i++) {
            String more = String.format("upl_%024x", 1000 + i);
            gw.uploads.put(more, new JSONObject().put("mime", "image/png").put("data", "iVBORw0KGgo="));
            p.data(p.get("/pictures/" + more));
        }
        before = gw.calls.size();
        p.data(p.get("/pictures/" + String.format("upl_%024x", 1000 + Community.PICTURES_KEPT + 2)));
        assertEquals("the newest is kept", before, gw.calls.size());
        p.data(p.get("/pictures/" + upload));
        assertEquals("the oldest was let go and is fetched again", before + 1, gw.calls.size());
        // and not much of them: large pictures push earlier ones out before the count is reached
        char[] large = new char[Community.PICTURES_KEPT_CHARS / 3];
        java.util.Arrays.fill(large, 'A');
        for (int i = 0; i < 4; i++) {
            String more = String.format("upl_%024x", 2000 + i);
            gw.uploads.put(more, new JSONObject().put("mime", "image/png").put("data", new String(large)));
            p.data(p.get("/pictures/" + more));
        }
        before = gw.calls.size();
        p.data(p.get("/pictures/" + String.format("upl_%024x", 2003)));
        assertEquals(before, gw.calls.size());
        p.data(p.get("/pictures/" + String.format("upl_%024x", 2000)));
        assertEquals("three large ones do not fit beside a fourth", before + 1, gw.calls.size());

        // nothing of a post or a picture is kept on the phone
        for (String value : p.store.plain.values()) assertFalse(value.contains("Look at this") || value.contains("/9j/"));
        for (String value : p.store.secrets.values()) assertFalse(value.contains("Look at this") || value.contains("/9j/"));
        // deleting a post, and the gateway away
        assertTrue(p.data(p.post("/posts/" + id + "/delete", new JSONObject())).getBoolean("ok"));
        gw.down = true;
        assertEquals("offline", p.get("/feed").getString("reason"));
        assertEquals("offline", p.post("/posts", new JSONObject().put("body", "Later")).getString("reason"));
        assertEquals("a picture that is kept is still shown", "image/png", p.data(p.get("/pictures/" + String.format("upl_%024x", 2003))).getString("mime"));
        // the profile photo stays on the computer
        refusedWith(p.post("/photo", new JSONObject().put("image", jpeg)), 403, "denied", "This works when the phone reaches your computer.");
    }

    @Test
    public void aNewDeviceKeyMeansANewBoxKeyAndNoOldConversationKeys() throws Exception {
        Phone p = new Phone();
        assertTrue(p.enrol());
        Conversation c = p.openDirect();
        p.data(p.post("/conversations/" + c.id + "/messages", new JSONObject().put("text", "First")));
        String firstBox = p.gw.phoneBox;
        assertTrue(p.store.secret("community.keys").contains(c.id));
        assertEquals(p.gw.phone, new JSONObject(p.store.secret("community.box")).getString("device"));

        // the phone was paired anew: another device key, so another device at the gateway
        p.cloud.forget();
        assertTrue(p.enrol());
        p.gw.phoneBox = null;
        p.gw.phoneBoxSignature = null;
        p.time[0] += 5000;
        JSONArray messages = p.data(p.ask("GET", "/conversations/" + c.id + "/messages", null, null)).getJSONArray("messages");
        assertTrue("the old key is gone with the old box key", messages.getJSONObject(0).getBoolean("unreadable"));
        assertNotNull(p.gw.phoneBox);
        assertNotEquals(firstBox, p.gw.phoneBox);
        assertEquals(p.gw.phone, new JSONObject(p.store.secret("community.box")).getString("device"));
        assertFalse(p.store.secret("community.keys").contains(c.id));
    }
}
