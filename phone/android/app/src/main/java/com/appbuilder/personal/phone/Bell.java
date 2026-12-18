package com.appbuilder.personal.phone;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Locale;

import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The community doorbell on the phone (docs/plan/community-realtime.md section 2.4): one websocket to Supabase
 * Realtime, joined to the account's own private topic with the short token the gateway signs. A ring says only
 * "something changed" ({ s: the account's last event number }); what changed is then read from the gateway as before.
 * The same rules as the computer's server/core/community/bell.ts: protocol 2.0.0, a heartbeat every 25 s, the token
 * replaced on the live socket a minute before it ends, joined again with growing waits after any trouble.
 *
 * Plain Java (no Android): tested on the build machine (BellTest) against a small websocket server of the test.
 * One thread of its own does everything (connect, read, heartbeat, token); stop() may be called from any thread.
 * TLS: the platform's certificate authorities AND the host name are checked (Supabase has a public certificate; the
 * pin is for the computer's door only). Plain ws:// is refused except to this device itself (tests).
 */
final class Bell {
    static final String OFF = "off";
    static final String CONNECTING = "connecting";
    static final String LIVE = "live";
    static final String DOWN = "down";

    /** the gateway's answer to POST /v1/pf/realtime when the doorbell is on */
    static final class Token {
        final String url;
        final String apikey;
        final String topic;
        final String token;
        final long ttlMs;
        Token(String url, String apikey, String topic, String token, long ttlMs) {
            this.url = url;
            this.apikey = apikey;
            this.topic = topic;
            this.token = token;
            this.ttlMs = ttlMs;
        }
        /** null when the answer says off or is not whole */
        static Token of(JSONObject a) {
            if (a == null || !a.optBoolean("on")) return null;
            String url = a.optString("url"), apikey = a.optString("apikey"), topic = a.optString("topic"), token = a.optString("token");
            long ttl = a.optLong("ttlMs", 600_000);
            if (url.isEmpty() || apikey.isEmpty() || !topic.matches("pf:acc_[0-9a-f]{24}") || token.isEmpty() || ttl < 10_000) return null;
            return new Token(url, apikey, topic, token, ttl);
        }
    }

    interface Hooks {
        /** the gateway's token; null: the doorbell is off there. Throws when the gateway cannot be reached. */
        Token token() throws Exception;
        /** a ring: s is the account's last event number at the gateway */
        void ring(long s);
        /** joined (first time or again): what was rung while not live is to be asked for now */
        void joined();
        /** off, connecting, live or down */
        void state(String state);
    }

    static final class Options {
        long heartbeatMs = 25_000;
        long[] backoffMs = {1_000, 2_000, 5_000, 10_000, 30_000, 60_000};
        long refreshBeforeMs = 60_000;
        long offRetryMs = 15 * 60_000;
        int connectTimeoutMs = 10_000;
    }

    private static final String GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    private static final int MAX_MESSAGE = 1 << 20;
    private static final SecureRandom RANDOM = new SecureRandom();

    private final Hooks hooks;
    private final Options o;
    private final Object lock = new Object();
    private volatile boolean stopped;
    private volatile String state = CONNECTING;
    private volatile Socket socket;
    private Thread thread;
    private int ref;
    private int fails;
    private volatile String lastError = "";

    Bell(Hooks hooks, Options options) {
        this.hooks = hooks;
        this.o = options == null ? new Options() : options;
    }

    String state() {
        return state;
    }

    void start() {
        synchronized (lock) {
            if (thread != null) return;
            thread = new Thread(this::run, "pa-studio-doorbell");
            thread.setDaemon(true);
            thread.start();
        }
    }

    void stop() {
        stopped = true;
        // the socket goes; the reading thread ends on it (Supabase takes a closed socket as leaving)
        closeQuietly(socket);
        synchronized (lock) {
            lock.notifyAll();
        }
    }

    private void setState(String s) {
        if (s.equals(state)) return;
        state = s;
        try {
            hooks.state(s);
        } catch (RuntimeException ignored) {
            // the hook's own trouble
        }
    }

    /** waits, unless stopped first; false when stopped */
    private boolean pause(long ms) {
        long until = System.currentTimeMillis() + ms;
        synchronized (lock) {
            while (!stopped) {
                long left = until - System.currentTimeMillis();
                if (left <= 0) return true;
                try {
                    lock.wait(left);
                } catch (InterruptedException e) {
                    return false;
                }
            }
        }
        return false;
    }

    private void run() {
        while (!stopped) {
            Token t;
            try {
                t = hooks.token();
            } catch (Exception e) {
                lastError = "token: " + reason(e);
                if (!failAndWait()) return;
                continue;
            }
            if (stopped) return;
            if (t == null) {
                fails = 0;
                setState(OFF);
                if (!pause(o.offRetryMs)) return;
                continue;
            }
            if (!LIVE.equals(state)) setState(CONNECTING);
            try {
                session(t);
            } catch (Exception e) {
                // any trouble ends this connection: not live, another try after the wait
                lastError = reason(e);
            }
            closeQuietly(socket);
            socket = null;
            if (stopped) return;
            if (!failAndWait()) return;
        }
    }

    private boolean failAndWait() {
        long wait = o.backoffMs[Math.min(fails, o.backoffMs.length - 1)];
        fails++;
        setState(DOWN);
        return pause(wait);
    }

    /** one connection: open, join, then read until something goes wrong or stop() */
    private void session(Token t) throws Exception {
        URI base = URI.create(t.url.replaceAll("/+$", ""));
        String scheme = base.getScheme() == null ? "" : base.getScheme().toLowerCase(Locale.ROOT);
        String host = base.getHost();
        if (host == null) throw new IOException("no host");
        boolean tls = scheme.equals("https") || scheme.equals("wss");
        boolean local = host.equals("127.0.0.1") || host.equals("localhost");
        if (!tls && !(local && (scheme.equals("http") || scheme.equals("ws")))) throw new IOException("only https, or this device itself");
        int port = base.getPort() > 0 ? base.getPort() : (tls ? 443 : 80);
        Socket plain = new Socket();
        socket = plain;
        plain.connect(new InetSocketAddress(host, port), o.connectTimeoutMs);
        Socket s = plain;
        if (tls) {
            plain.setSoTimeout(o.connectTimeoutMs);
            SSLSocket ss = (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault()).createSocket(plain, host, port, true);
            SSLParameters p = ss.getSSLParameters();
            // the host name is checked too, not only the authority
            p.setEndpointIdentificationAlgorithm("HTTPS");
            ss.setSSLParameters(p);
            ss.startHandshake();
            s = ss;
        }
        socket = s;
        if (stopped) return;
        s.setSoTimeout(o.connectTimeoutMs);
        String path = (base.getRawPath() == null ? "" : base.getRawPath()) + "/realtime/v1/websocket?apikey=" + URLEncoder.encode(t.apikey, "UTF-8") + "&vsn=2.0.0";
        InputStream in = new BufferedInputStream(s.getInputStream());
        OutputStream out = s.getOutputStream();
        handshake(in, out, host + (base.getPort() > 0 ? ":" + port : ""), path);

        String topic = "realtime:" + t.topic;
        String joinRef = next();
        JSONObject config = new JSONObject()
            .put("broadcast", new JSONObject().put("ack", false).put("self", false))
            .put("presence", new JSONObject().put("enabled", false).put("key", ""))
            .put("postgres_changes", new JSONArray())
            .put("private", true);
        send(out, new JSONArray().put(joinRef).put(joinRef).put(topic).put("phx_join").put(new JSONObject().put("config", config).put("access_token", t.token)));

        // the reading loop wakes at least every second to keep the heartbeat and the token on time
        s.setSoTimeout(1_000);
        long now = System.currentTimeMillis();
        long beatAt = now + o.heartbeatMs;
        String beatOpen = null;
        long refreshAt = now + Math.max(5_000, t.ttlMs - o.refreshBeforeMs);
        while (!stopped) {
            String text = null;
            try {
                text = readMessage(in, out);
            } catch (SocketTimeoutException quiet) {
                // nothing arrived this second
            }
            now = System.currentTimeMillis();
            if (text != null) {
                JSONArray m;
                try {
                    m = new JSONArray(text);
                } catch (Exception e) {
                    m = null;
                }
                if (m != null && m.length() == 5) {
                    String mref = m.isNull(1) ? null : m.optString(1);
                    String mtopic = m.optString(2);
                    String event = m.optString(3);
                    JSONObject payload = m.optJSONObject(4);
                    if ("phoenix".equals(mtopic) && "phx_reply".equals(event)) {
                        if (mref != null && mref.equals(beatOpen)) beatOpen = null;
                    } else if (topic.equals(mtopic)) {
                        if ("phx_reply".equals(event) && joinRef.equals(mref)) {
                            if (payload != null && "ok".equals(payload.optString("status"))) {
                                fails = 0;
                                setState(LIVE);
                                try {
                                    hooks.joined();
                                } catch (RuntimeException ignored) {
                                    // the hook's own trouble
                                }
                            } else {
                                throw new IOException("refused");
                            }
                        } else if ("broadcast".equals(event)) {
                            if (payload != null && "ring".equals(payload.optString("event"))) {
                                JSONObject p = payload.optJSONObject("payload");
                                long sNo = p == null ? 0 : p.optLong("s", 0);
                                try {
                                    hooks.ring(sNo < 0 ? 0 : sNo);
                                } catch (RuntimeException ignored) {
                                    // the hook's own trouble
                                }
                            }
                        } else if ("system".equals(event) && payload != null && "error".equals(payload.optString("status"))) {
                            throw new IOException("ended");
                        } else if ("phx_close".equals(event) || "phx_error".equals(event)) {
                            throw new IOException("the channel closed");
                        }
                    }
                }
            }
            if (now >= beatAt) {
                if (beatOpen != null) throw new IOException("no answer to the heartbeat");
                beatOpen = next();
                send(out, new JSONArray().put(JSONObject.NULL).put(beatOpen).put("phoenix").put("heartbeat").put(new JSONObject()));
                beatAt = now + o.heartbeatMs;
            }
            if (now >= refreshAt) {
                Token fresh;
                try {
                    fresh = hooks.token();
                } catch (Exception e) {
                    // the gateway is away for a moment: try again in 30 s; the token still holds a while
                    refreshAt = now + 30_000;
                    continue;
                }
                if (fresh == null) {
                    setState(OFF);
                    return;
                }
                send(out, new JSONArray().put(joinRef).put(next()).put(topic).put("access_token").put(new JSONObject().put("access_token", fresh.token)));
                refreshAt = now + Math.max(5_000, fresh.ttlMs - o.refreshBeforeMs);
            }
        }
    }

    /** why the last connection ended, for the log: the kind of trouble and its message, never an address's query */
    String lastError() {
        return lastError;
    }

    static String reason(Throwable e) {
        String m = e.getMessage() == null ? "" : e.getMessage().replaceAll("\\?\\S*", "").replaceAll("\\s+", " ").trim();
        String r = e.getClass().getSimpleName() + (m.isEmpty() ? "" : ": " + m);
        return r.length() > 140 ? r.substring(0, 140) : r;
    }

    private String next() {
        return String.valueOf(++ref);
    }

    private void send(OutputStream out, JSONArray frame) throws IOException {
        synchronized (lock) {
            sendText(out, frame.toString());
        }
    }

    /* ------------------------------------------------------------------ the websocket itself (RFC 6455) */

    private static void handshake(InputStream in, OutputStream out, String hostHeader, String path) throws Exception {
        byte[] nonce = new byte[16];
        RANDOM.nextBytes(nonce);
        String key = Base64.getEncoder().encodeToString(nonce);
        String req = "GET " + path + " HTTP/1.1\r\n"
            + "Host: " + hostHeader + "\r\n"
            + "Upgrade: websocket\r\n"
            + "Connection: Upgrade\r\n"
            + "Sec-WebSocket-Key: " + key + "\r\n"
            + "Sec-WebSocket-Version: 13\r\n"
            + "User-Agent: PA Studio phone\r\n\r\n";
        out.write(req.getBytes(StandardCharsets.US_ASCII));
        out.flush();
        String status = line(in);
        if (!status.startsWith("HTTP/1.1 101")) throw new IOException("not a websocket: " + status);
        String accept = null;
        for (String h = line(in); !h.isEmpty(); h = line(in)) {
            int c = h.indexOf(':');
            if (c > 0 && h.substring(0, c).trim().equalsIgnoreCase("Sec-WebSocket-Accept")) accept = h.substring(c + 1).trim();
        }
        String want = Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-1").digest((key + GUID).getBytes(StandardCharsets.US_ASCII)));
        if (!want.equals(accept)) throw new IOException("the websocket answer does not match");
    }

    private static String line(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        for (int c; (c = in.read()) != -1;) {
            if (c == '\n') break;
            if (c != '\r') b.write(c);
            if (b.size() > 8192) throw new IOException("header too long");
        }
        return b.toString("US-ASCII");
    }

    /** a text frame from the client: always masked */
    static void sendText(OutputStream out, String text) throws IOException {
        byte[] data = text.getBytes(StandardCharsets.UTF_8);
        writeFrame(out, 0x1, data);
    }

    private static void writeFrame(OutputStream out, int opcode, byte[] data) throws IOException {
        ByteArrayOutputStream f = new ByteArrayOutputStream(data.length + 14);
        f.write(0x80 | opcode);
        if (data.length < 126) {
            f.write(0x80 | data.length);
        } else if (data.length < 65536) {
            f.write(0x80 | 126);
            f.write(data.length >>> 8);
            f.write(data.length);
        } else {
            f.write(0x80 | 127);
            for (int i = 7; i >= 0; i--) f.write((int) ((long) data.length >>> (8 * i)));
        }
        byte[] mask = new byte[4];
        RANDOM.nextBytes(mask);
        f.write(mask);
        for (int i = 0; i < data.length; i++) f.write(data[i] ^ mask[i & 3]);
        out.write(f.toByteArray());
        out.flush();
    }

    /**
     * The next whole text message; pings are answered, pongs ignored, a close ends the connection. Throws
     * SocketTimeoutException only when nothing at all arrived (between frames), so a quiet second is not an error.
     */
    private String readMessage(InputStream in, OutputStream out) throws IOException {
        ByteArrayOutputStream text = null;
        while (true) {
            int b0 = in.read();
            if (b0 == -1) throw new IOException("closed");
            // a frame has begun: its rest is read even across quiet seconds
            int b1 = readByte(in);
            int opcode = b0 & 0x0F;
            boolean fin = (b0 & 0x80) != 0;
            long len = b1 & 0x7F;
            if (len == 126) len = ((long) readByte(in) << 8) | readByte(in);
            else if (len == 127) {
                len = 0;
                for (int i = 0; i < 8; i++) len = (len << 8) | readByte(in);
            }
            if (len < 0 || len > MAX_MESSAGE) throw new IOException("message too large");
            byte[] mask = null;
            if ((b1 & 0x80) != 0) {
                mask = new byte[4];
                readFully(in, mask);
            }
            byte[] data = new byte[(int) len];
            readFully(in, data);
            if (mask != null) for (int i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
            if (opcode == 0x8) throw new IOException("closed by the server");
            if (opcode == 0x9) {
                synchronized (lock) {
                    writeFrame(out, 0xA, data);
                }
                if (text == null) return null;
                continue;
            }
            if (opcode == 0xA) {
                if (text == null) return null;
                continue;
            }
            if (opcode == 0x1 || opcode == 0x0) {
                if (text == null) text = new ByteArrayOutputStream();
                text.write(data);
                if (text.size() > MAX_MESSAGE) throw new IOException("message too large");
                if (fin) return text.toString("UTF-8");
                continue;
            }
            throw new IOException("unknown frame");
        }
    }

    private int readByte(InputStream in) throws IOException {
        long giveUp = System.currentTimeMillis() + 30_000;
        while (true) {
            try {
                int c = in.read();
                if (c == -1) throw new IOException("closed");
                return c;
            } catch (SocketTimeoutException quiet) {
                if (stopped || System.currentTimeMillis() > giveUp) throw new IOException("stopped mid-frame");
            }
        }
    }

    private void readFully(InputStream in, byte[] into) throws IOException {
        long giveUp = System.currentTimeMillis() + 30_000;
        int at = 0;
        while (at < into.length) {
            try {
                int n = in.read(into, at, into.length - at);
                if (n == -1) throw new IOException("closed");
                at += n;
            } catch (SocketTimeoutException quiet) {
                if (stopped || System.currentTimeMillis() > giveUp) throw new IOException("stopped mid-frame");
            }
        }
    }

    private static void closeQuietly(Socket s) {
        if (s == null) return;
        try {
            s.close();
        } catch (IOException ignored) {
            // gone
        }
    }
}
