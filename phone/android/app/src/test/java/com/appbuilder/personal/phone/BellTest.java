package com.appbuilder.personal.phone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Test;

/**
 * The phone's doorbell client (Bell) against a small websocket server of this test that speaks like Supabase Realtime
 * (protocol 2.0.0): join, rings, heartbeat, token replaced on the live socket, refusals, a dropped connection.
 */
public class BellTest {
    private static final String TOPIC = "pf:acc_0123456789abcdef01234567";

    /** what the test server does with each message from the phone */
    interface Behaviour {
        void on(Conn c, JSONArray m) throws Exception;
    }

    /** one connection of the test server */
    static final class Conn {
        final Socket s;
        final OutputStream out;
        Conn(Socket s) throws IOException {
            this.s = s;
            this.out = s.getOutputStream();
        }
        synchronized void send(String text) throws IOException {
            byte[] d = text.getBytes(StandardCharsets.UTF_8);
            ByteArrayOutputStream f = new ByteArrayOutputStream();
            f.write(0x81);
            if (d.length < 126) f.write(d.length);
            else { f.write(126); f.write(d.length >>> 8); f.write(d.length); }
            f.write(d);
            out.write(f.toByteArray());
            out.flush();
        }
        synchronized void ping() throws IOException {
            out.write(new byte[] {(byte) 0x89, 2, 'h', 'i'});
            out.flush();
        }
        void reply(JSONArray m, String status) throws Exception {
            send(new JSONArray().put(m.opt(0)).put(m.opt(1)).put(m.optString(2)).put("phx_reply").put(new JSONObject().put("status", status).put("response", new JSONObject().put("reason", "test"))).toString());
        }
        void ring(long s) throws Exception {
            send(new JSONArray().put(JSONObject.NULL).put(JSONObject.NULL).put("realtime:" + TOPIC).put("broadcast").put(new JSONObject().put("type", "broadcast").put("event", "ring").put("payload", new JSONObject().put("s", s))).toString());
        }
        void close() {
            try { s.close(); } catch (IOException ignored) { }
        }
    }

    /** the test server */
    static final class Server {
        final ServerSocket ss;
        final List<Conn> conns = new CopyOnWriteArrayList<>();
        final List<JSONArray> got = new CopyOnWriteArrayList<>();
        final List<String> paths = new CopyOnWriteArrayList<>();
        final List<String> pongs = new CopyOnWriteArrayList<>();
        volatile Behaviour behaviour;
        Server(Behaviour b) throws IOException {
            behaviour = b;
            ss = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
            Thread t = new Thread(() -> {
                while (!ss.isClosed()) {
                    try {
                        Socket s = ss.accept();
                        new Thread(() -> serve(s)).start();
                    } catch (IOException e) {
                        return;
                    }
                }
            });
            t.setDaemon(true);
            t.start();
        }
        String url() {
            return "http://127.0.0.1:" + ss.getLocalPort();
        }
        void serve(Socket s) {
            try {
                InputStream in = s.getInputStream();
                String key = null;
                String first = line(in);
                paths.add(first);
                for (String h = line(in); !h.isEmpty(); h = line(in)) {
                    if (h.toLowerCase().startsWith("sec-websocket-key:")) key = h.substring(18).trim();
                }
                String accept = Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-1").digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.US_ASCII)));
                OutputStream out = s.getOutputStream();
                out.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                out.flush();
                Conn c = new Conn(s);
                conns.add(c);
                while (true) {
                    int b0 = in.read();
                    if (b0 == -1) return;
                    int b1 = in.read();
                    int len = b1 & 0x7F;
                    if (len == 126) len = (in.read() << 8) | in.read();
                    assertTrue("a client frame is masked", (b1 & 0x80) != 0);
                    byte[] mask = in.readNBytes(4);
                    byte[] d = in.readNBytes(len);
                    for (int i = 0; i < d.length; i++) d[i] ^= mask[i & 3];
                    int op = b0 & 0x0F;
                    if (op == 0xA) { pongs.add(new String(d, StandardCharsets.UTF_8)); continue; }
                    if (op != 0x1) continue;
                    JSONArray m = new JSONArray(new String(d, StandardCharsets.UTF_8));
                    got.add(m);
                    behaviour.on(c, m);
                }
            } catch (Exception e) {
                // the connection ended
            }
        }
        static String line(InputStream in) throws IOException {
            StringBuilder b = new StringBuilder();
            for (int c; (c = in.read()) != -1 && c != '\n';) if (c != '\r') b.append((char) c);
            return b.toString();
        }
        List<JSONArray> events(String event) {
            List<JSONArray> out = new ArrayList<>();
            for (JSONArray m : got) if (event.equals(m.optString(3))) out.add(m);
            return out;
        }
        void close() throws IOException {
            ss.close();
            for (Conn c : conns) c.close();
        }
    }

    /** Supabase as it behaves when all is well: join ok, heartbeat answered */
    static final Behaviour WELL = (c, m) -> {
        String ev = m.optString(3);
        if ("phx_join".equals(ev)) c.reply(m, "ok");
        else if ("heartbeat".equals(ev)) c.reply(m, "ok");
    };

    /** what the hooks saw */
    static final class Seen implements Bell.Hooks {
        final List<Long> rings = Collections.synchronizedList(new ArrayList<>());
        final List<String> states = Collections.synchronizedList(new ArrayList<>());
        final AtomicInteger joins = new AtomicInteger();
        final AtomicInteger tokens = new AtomicInteger();
        volatile Server server;
        volatile String url;
        volatile boolean off;
        volatile int failFirst;
        volatile long ttlMs = 600_000;
        @Override public Bell.Token token() throws Exception {
            int n = tokens.incrementAndGet();
            if (n <= failFirst) throw new IOException("the gateway is away");
            if (off) return null;
            return new Bell.Token(url != null ? url : server.url(), "sb_publishable_test", TOPIC, "token-" + n, ttlMs);
        }
        @Override public void ring(long s) { rings.add(s); }
        @Override public void joined() { joins.incrementAndGet(); }
        @Override public void state(String s) { states.add(s); }
    }

    private Server server;
    private Bell bell;

    @After
    public void end() throws IOException {
        if (bell != null) bell.stop();
        if (server != null) server.close();
    }

    private static Bell.Options fast() {
        Bell.Options o = new Bell.Options();
        o.backoffMs = new long[] {50, 100};
        o.offRetryMs = 200;
        o.connectTimeoutMs = 2_000;
        return o;
    }

    private static boolean until(BooleanSupplier ok, long ms) throws InterruptedException {
        long end = System.currentTimeMillis() + ms;
        while (System.currentTimeMillis() < end) {
            if (ok.getAsBoolean()) return true;
            Thread.sleep(10);
        }
        return ok.getAsBoolean();
    }

    private Seen start(Behaviour b, Bell.Options o) throws Exception {
        server = new Server(b);
        Seen seen = new Seen();
        seen.server = server;
        bell = new Bell(seen, o);
        return seen;
    }

    @Test
    public void theLoggedReasonNamesTheTroubleButNoAddressQuery() {
        String r = Bell.reason(new IOException("not a websocket: GET /realtime/v1/websocket?apikey=sb_publishable_x&vsn=2.0.0 refused"));
        assertEquals("IOException: not a websocket: GET /realtime/v1/websocket refused", r);
        assertEquals("SocketTimeoutException", Bell.reason(new java.net.SocketTimeoutException()));
        assertTrue(Bell.reason(new IOException("x".repeat(500))).length() <= 140);
    }

    @Test
    public void joinsTheOwnPrivateTopicAndPassesRingsOn() throws Exception {
        Seen seen = start(WELL, fast());
        bell.start();
        assertTrue(until(() -> Bell.LIVE.equals(bell.state()), 3_000));
        assertEquals(1, seen.joins.get());
        assertTrue(server.paths.get(0).startsWith("GET /realtime/v1/websocket?apikey=sb_publishable_test&vsn=2.0.0 "));
        JSONArray join = server.events("phx_join").get(0);
        assertEquals("realtime:" + TOPIC, join.getString(2));
        JSONObject cfg = join.getJSONObject(4).getJSONObject("config");
        assertTrue(cfg.getBoolean("private"));
        assertEquals(false, cfg.getJSONObject("presence").getBoolean("enabled"));
        assertEquals("token-1", join.getJSONObject(4).getString("access_token"));
        server.conns.get(0).ring(41);
        server.conns.get(0).ring(42);
        assertTrue(until(() -> seen.rings.size() == 2, 2_000));
        assertEquals(List.of(41L, 42L), new ArrayList<>(seen.rings));
    }

    @Test
    public void aRefusedJoinIsNotLiveAndIsTriedAgain() throws Exception {
        AtomicInteger n = new AtomicInteger();
        Seen seen = start((c, m) -> { if ("phx_join".equals(m.optString(3))) c.reply(m, n.incrementAndGet() == 1 ? "error" : "ok"); }, fast());
        bell.start();
        assertTrue(until(() -> Bell.LIVE.equals(bell.state()), 3_000));
        assertTrue(seen.states.contains(Bell.DOWN));
        assertEquals(2, server.events("phx_join").size());
    }

    @Test
    public void offAtTheGatewayMeansOffAndAskedAgainLater() throws Exception {
        Seen seen = start(WELL, fast());
        seen.off = true;
        bell.start();
        assertTrue(until(() -> Bell.OFF.equals(bell.state()), 2_000));
        assertTrue(until(() -> seen.tokens.get() >= 2, 2_000));
        assertTrue(server.paths.isEmpty());
        seen.off = false;
        assertTrue(until(() -> Bell.LIVE.equals(bell.state()), 3_000));
    }

    @Test
    public void aGatewayAwayAtFirstIsTriedAgain() throws Exception {
        Seen seen = start(WELL, fast());
        seen.failFirst = 2;
        bell.start();
        assertTrue(until(() -> Bell.LIVE.equals(bell.state()), 3_000));
        assertEquals(Bell.DOWN, seen.states.get(0));
        assertEquals(3, seen.tokens.get());
    }

    @Test
    public void aDroppedConnectionJoinsAgainAndSaysSo() throws Exception {
        Seen seen = start(WELL, fast());
        bell.start();
        assertTrue(until(() -> seen.joins.get() == 1, 3_000));
        server.conns.get(0).close();
        assertTrue(until(() -> seen.joins.get() == 2, 3_000));
        assertTrue(seen.states.contains(Bell.DOWN));
        assertEquals(Bell.LIVE, bell.state());
    }

    @Test
    public void heartbeatsAreSentAndAnUnansweredOneEndsTheConnection() throws Exception {
        Bell.Options o = fast();
        o.heartbeatMs = 150;
        AtomicInteger beats = new AtomicInteger();
        Seen seen = start((c, m) -> {
            String ev = m.optString(3);
            if ("phx_join".equals(ev)) c.reply(m, "ok");
            // the first two heartbeats are answered, then none: the phone must notice and connect again
            else if ("heartbeat".equals(ev) && beats.incrementAndGet() <= 2) c.reply(m, "ok");
        }, o);
        bell.start();
        assertTrue(until(() -> seen.joins.get() == 1, 3_000));
        assertTrue(until(() -> seen.joins.get() >= 2, 5_000));
        JSONArray beat = server.events("heartbeat").get(0);
        assertTrue(beat.isNull(0));
        assertEquals("phoenix", beat.getString(2));
    }

    @Test
    public void theTokenIsReplacedOnTheLiveSocket() throws Exception {
        Bell.Options o = fast();
        o.refreshBeforeMs = 595_000; // a 600 s token is replaced after 5 s, the shortest wait
        Seen seen = start(WELL, o);
        bell.start();
        assertTrue(until(() -> Bell.LIVE.equals(bell.state()), 3_000));
        assertTrue(until(() -> !server.events("access_token").isEmpty(), 8_000));
        JSONArray t = server.events("access_token").get(0);
        assertEquals("realtime:" + TOPIC, t.getString(2));
        assertEquals("token-2", t.getJSONObject(4).getString("access_token"));
        assertEquals("the same connection", 1, server.conns.size());
        assertEquals(1, seen.joins.get());
    }

    @Test
    public void aPingIsAnsweredWithAPong() throws Exception {
        start(WELL, fast());
        bell.start();
        assertTrue(until(() -> Bell.LIVE.equals(bell.state()), 3_000));
        server.conns.get(0).ping();
        assertTrue(until(() -> server.pongs.contains("hi"), 2_000));
    }

    @Test
    public void plainWsIsRefusedExceptToThisDevice() throws Exception {
        Seen seen = start(WELL, fast());
        seen.url = "http://example.com";
        bell.start();
        assertTrue(until(() -> seen.tokens.get() >= 2, 2_000));
        assertTrue(server.paths.isEmpty());
        assertTrue(seen.states.contains(Bell.DOWN));
    }

    @Test
    public void stopEndsItAll() throws Exception {
        Seen seen = start(WELL, fast());
        bell.start();
        assertTrue(until(() -> Bell.LIVE.equals(bell.state()), 3_000));
        bell.stop();
        int tokens = seen.tokens.get();
        Thread.sleep(400);
        assertEquals(tokens, seen.tokens.get());
        assertEquals(1, server.events("phx_join").size());
    }

    @Test
    public void onlyAWholeAnswerIsAToken() throws Exception {
        JSONObject ok = new JSONObject().put("on", true).put("url", "https://x.supabase.co").put("apikey", "sb_publishable_x").put("topic", TOPIC).put("token", "t").put("ttlMs", 600_000);
        assertNotNull(Bell.Token.of(ok));
        assertNull(Bell.Token.of(new JSONObject().put("on", false)));
        assertNull(Bell.Token.of(new JSONObject(ok.toString()).put("topic", "pf:somebody")));
        assertNull(Bell.Token.of(new JSONObject(ok.toString()).put("token", "")));
        assertNull(Bell.Token.of(null));
    }
}
