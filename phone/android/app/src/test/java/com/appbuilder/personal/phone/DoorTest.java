package com.appbuilder.personal.phone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Test;

/** The rules of the phone app that need no phone: the address, the code, the name, the pin, what the web view may show. */
public class DoorTest {
    private static String problem(String typed) {
        try {
            Door.origin(typed);
            return "";
        } catch (Door.Problem p) {
            return p.getMessage();
        }
    }

    @Test
    public void addressAsTyped() throws Exception {
        assertEquals("https://192.168.1.20:54442", Door.origin("192.168.1.20:54442"));
        assertEquals("https://192.168.1.20:54442", Door.origin("  https://192.168.1.20:54442/  "));
        assertEquals("https://192.168.1.20:54442", Door.origin("HTTPS://192.168.1.20:54442"));
        assertEquals("https://my-pc.local:8443", Door.origin("My-PC.local:8443"));
        assertEquals("https://127.0.0.1:1", Door.origin("127.0.0.1:1"));
    }

    @Test
    public void addressRefused() {
        assertTrue(problem("").contains("Type the address"));
        assertTrue(problem(null).contains("Type the address"));
        assertTrue(problem("http://192.168.1.20:54442").contains("https://"));
        assertTrue(problem("192.168.1.20").contains("needs its port"));
        assertTrue(problem("192.168.1.20:0").contains("needs its port"));
        assertTrue(problem("192.168.1.20:70000").contains("needs its port"));
        for (String bad : new String[] { "https://user:pw@192.168.1.20:54442", "https://:54442", "not an address", "x".repeat(300) + ":1" }) assertTrue(bad, problem(bad).contains("not an address"));
        for (String bad : new String[] { "192.168.1.20:54442/api", "192.168.1.20:54442/?x=1", "192.168.1.20:54442/#x" }) assertTrue(bad, problem(bad).contains("only the address"));
    }

    @Test
    public void codeAndName() throws Exception {
        assertEquals("12345678", Door.code(" 1234 5678 "));
        assertEquals("12345678", Door.code("1234-5678"));
        for (String bad : new String[] { "", null, "1234567", "123456789", "abcdefgh" }) {
            try {
                Door.code(bad);
                fail(String.valueOf(bad));
            } catch (Door.Problem p) {
                assertTrue(p.getMessage().contains("8 digits"));
            }
        }
        assertEquals("Asha's phone", Door.name("  Asha's\u0000 \n  phone "));
        assertEquals(40, Door.name("x".repeat(100)).length());
        for (String bad : new String[] { "", null, "   ", "\u0001\u0002" }) {
            try {
                Door.name(bad);
                fail(String.valueOf(bad));
            } catch (Door.Problem p) {
                assertTrue(p.getMessage().contains("name"));
            }
        }
    }

    @Test
    public void fingerprintAndPin() {
        // SHA-256 of the three bytes "abc"
        String abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assertEquals(abc, Door.fingerprint(new byte[] { 'a', 'b', 'c' }));
        assertEquals("ba78 16bf 8f01 cfea", Door.shortFingerprint(abc));
        assertEquals(abc, Door.cleanFingerprint("BA:78:16:BF:8F:01:CF:EA:41:41:40:DE:5D:AE:22:23:B0:03:61:A3:96:17:7A:9C:B4:10:FF:61:F2:00:15:AD"));
        assertTrue(Door.samePin(abc, abc.toUpperCase()));
        assertTrue(Door.samePin(abc, Door.fingerprint(new byte[] { 'a', 'b', 'c' })));
        String other = Door.fingerprint(new byte[] { 'a', 'b', 'd' });
        assertFalse(Door.samePin(abc, other));
        // nothing pinned, or something that is not a fingerprint, matches nothing (also not itself)
        for (String bad : new String[] { "", null, "ba78", abc.substring(1), abc + "00", "z".repeat(64) }) {
            assertFalse(String.valueOf(bad), Door.samePin(bad, abc));
            assertFalse(String.valueOf(bad), Door.samePin(abc, bad));
            assertFalse(String.valueOf(bad), Door.samePin(bad, bad));
            assertEquals("", Door.shortFingerprint(bad));
        }
    }

    @Test
    public void whatTheWebViewMayShow() {
        String door = "https://192.168.1.20:54442";
        for (String in : new String[] { door, door + "/", door + "/#u-tasks", door + "/api/v1/clipboard/x/data?download=1", "HTTPS://192.168.1.20:54442/whiteboard/?id=1" }) assertTrue(in, Door.inside(door, in));
        for (String out : new String[] {
            "http://192.168.1.20:54442/", "https://192.168.1.20:54443/", "https://192.168.1.21:54442/", "https://192.168.1.20/", "https://evil.example/", "https://192.168.1.20:54442@evil.example/",
            "https://user@192.168.1.20:54442/", "file:///sdcard/x.html", "javascript:alert(1)", "data:text/html,x", "content://x", "intent://x#Intent;end", "about:blank", "", null, "not a url",
        }) assertFalse(String.valueOf(out), Door.inside(door, out));
        assertFalse(Door.inside("", door));
        assertFalse(Door.inside(null, door));
        // a door on the usual https port
        assertTrue(Door.inside("https://pc.local:443", "https://pc.local/x"));
    }

    @Test
    public void whatGoesToThePhonesBrowser() {
        for (String ok : new String[] { "https://example.com/", "http://example.com", "mailto:a@example.com", "HTTPS://EXAMPLE.COM" }) assertTrue(ok, Door.external(ok));
        for (String no : new String[] { "file:///x", "javascript:alert(1)", "intent://x#Intent;end", "content://x", "tel:123", "market://details?id=x", "", null }) assertFalse(String.valueOf(no), Door.external(no));
    }

    @Test
    public void sessionCookie() {
        assertEquals("ab_session=abc123", Door.sessionCookie("ab_session=abc123; HttpOnly; SameSite=Strict; Path=/; Secure"));
        assertEquals("ab_session=abc123", Door.sessionCookie("ab_session=abc123"));
        for (String no : new String[] { "ab_session=; Max-Age=0", "other=1; Path=/", "", null, "xab_session=1" }) assertEquals(String.valueOf(no), "", Door.sessionCookie(no));
    }

    @Test
    public void startingWithoutTheComputer() {
        long day = 24L * 3600_000L;
        long last = 1_800_000_000_000L;
        assertTrue(Door.mayStartOffline(last, last));
        assertTrue(Door.mayStartOffline(last, last + 14 * day));
        assertFalse(Door.mayStartOffline(last, last + 14 * day + 1));
        // never reached the computer; or the phone's clock was set back before the last contact
        assertFalse(Door.mayStartOffline(0, last));
        assertFalse(Door.mayStartOffline(last, last - 1));
    }

    @Test
    public void theKeyRecord() {
        String good = "{\"userId\":\"usr_ab12\",\"key\":\"AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcdef\",\"epoch\":3}";
        assertEquals(good, Door.cleanKeyRecord(good));
        // written anew from its parts: order, spaces and anything else in the text do not survive
        assertEquals(good, Door.cleanKeyRecord("{ \"epoch\" : 3, \"key\" : \"AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcdef\", \"x\":\"</script><script>alert(1)</script>\", \"userId\" : \"usr_ab12\" }"));
        for (String bad : new String[] {
            "", null, "{}", "not json", "{\"userId\":\"u\",\"key\":\"short\",\"epoch\":1}", "{\"userId\":\"u\",\"key\":\"AbCdEfGhIjKlMnOpQrStUvWxYz\"}",
            "{\"userId\":\"</script>\",\"key\":\"AbCdEfGhIjKlMnOpQrStUvWxYz\",\"epoch\":1}", "{\"userId\":\"u\",\"key\":\"AbCdEfGhIjKlMnOp<QrStUvWxYz\",\"epoch\":1}", "x".repeat(3000),
        }) assertEquals(String.valueOf(bad), "", Door.cleanKeyRecord(bad));
    }

    @Test
    public void thePageWithItsKey() {
        String key = "{\"userId\":\"usr_ab12\",\"key\":\"AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcdef\",\"epoch\":3}";
        String page = "<!doctype html><html><head><meta charset=\"utf-8\"><title>x</title></head><body><div id=\"root\"></div><script>" + "/* app */".repeat(2000) + "</script></body></html>";
        assertTrue(Door.looksLikeThePage(page));
        String out = Door.pageWithKey(page, key);
        assertTrue(out.startsWith("<!doctype html><html><head><script>window.__appbuilderPhoneBoot=" + key + ";</script><meta charset"));
        assertEquals(page.length() + ("<script>window.__appbuilderPhoneBoot=" + key + ";</script>").length(), out.length());
        // not the product's page (an error page, a cut-off download, nothing): never shown as the page
        for (String bad : new String[] { null, "", "<html><head></head><body>Bad gateway</body></html>", page.substring(0, page.length() - 20), page.replace("id=\"root\"", "id=\"other\"") }) {
            assertFalse(Door.looksLikeThePage(bad));
            assertEquals(null, Door.pageWithKey(bad, key));
        }
        assertEquals(null, Door.pageWithKey(page, ""));
        assertEquals(null, Door.pageWithKey(page, null));
    }

    private static String qrProblem(String text) {
        try {
            Door.fromQr(text);
            return "";
        } catch (Door.Problem p) {
            return p.getMessage();
        }
    }

    /** the text of the computer's QR code, as server/core/devices/index.ts writes it */
    private static String qr(int v, String app, String url, String fp, String code) throws Exception {
        return new org.json.JSONObject().put("v", v).put("app", app).put("url", url).put("fp", fp).put("code", code).toString();
    }

    @Test
    public void qrCodeFromTheComputer() throws Exception {
        Door.Scan s = Door.fromQr(qr(1, "appbuilder-personal", "https://192.168.1.9:60538", "AB".repeat(32), "01234567"));
        assertEquals("https://192.168.1.9:60538", s.origin);
        assertEquals("ab".repeat(32), s.fingerprint);
        assertEquals("01234567", s.code);
    }

    @Test
    public void otherQrCodesRefused() throws Exception {
        String fp = "ab".repeat(32);
        String ok = "https://1.2.3.4:5";
        for (String bad : new String[] { null, "", "https://example.com", "{}", "x".repeat(2000),
                qr(2, "appbuilder-personal", ok, fp, "01234567"), qr(1, "other", ok, fp, "01234567"), qr(1, "appbuilder-personal", ok, "abc", "01234567") })
            assertTrue(String.valueOf(bad), qrProblem(bad).contains("not the QR code"));
        assertTrue(qrProblem(qr(1, "appbuilder-personal", "", fp, "01234567")).contains("no address"));
        assertTrue(qrProblem(qr(1, "appbuilder-personal", "http://1.2.3.4:5", fp, "01234567")).contains("https://"));
        assertTrue(qrProblem(qr(1, "appbuilder-personal", ok, fp, "123")).contains("8 digits"));
    }
}
