package com.appbuilder.personal.phone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import org.json.JSONObject;
import org.junit.Test;

/** the clipboard link's decisions (ClipLink.next, ClipLink.backoffMs); the network and Android's clipboard are not here */
public class ClipLinkTest {
    private static JSONObject latest(String clip, String newest) throws Exception {
        return new JSONObject("{\"me\":\"phone\",\"clip\":" + clip + ",\"newest\":" + newest + ",\"sent\":[],\"unsorted\":0}");
    }

    @Test
    public void firstAnswerOnlyMarksWhereTheComputerIs() throws Exception {
        ClipLink.Step s = ClipLink.next(latest("{\"id\":\"c1\",\"kind\":\"text\",\"text\":\"old copy\",\"source\":\"pc\",\"syncOn\":\"2026-12-19T10:00:00.000Z\"}",
            "{\"id\":\"c1\",\"source\":\"pc\",\"syncOn\":\"2026-12-19T10:00:00.000Z\"}"), "");
        assertNull("what was copied before the link started is not pushed", s.clip);
        assertEquals("2026-12-19T10:00:00.000Z", s.after);
        // nothing synced yet: the mark is now
        ClipLink.Step none = ClipLink.next(latest("null", "null"), null);
        assertNull(none.clip);
        assertFalse(none.after.isEmpty());
    }

    @Test
    public void aNewCopyOfTheComputerIsTaken() throws Exception {
        ClipLink.Step s = ClipLink.next(latest("{\"id\":\"c2\",\"kind\":\"image\",\"mime\":\"image/png\",\"source\":\"pc\",\"syncOn\":\"2026-12-19T10:05:00.000Z\"}",
            "{\"id\":\"c2\",\"source\":\"pc\",\"syncOn\":\"2026-12-19T10:05:00.000Z\"}"), "2026-12-19T10:00:00.000Z");
        assertNotNull(s.clip);
        assertEquals("c2", s.clip.optString("id"));
        assertEquals("2026-12-19T10:05:00.000Z", s.after);
    }

    @Test
    public void nothingNewFilesPrivateAndThePhonesOwnAreNotTaken() throws Exception {
        String after = "2026-12-19T10:00:00.000Z";
        ClipLink.Step quiet = ClipLink.next(latest("null", "{\"id\":\"c1\",\"source\":\"pc\",\"syncOn\":\"" + after + "\"}"), after);
        assertNull(quiet.clip);
        assertEquals(after, quiet.after);
        for (String clip : new String[] {
            "{\"id\":\"f\",\"kind\":\"file\",\"source\":\"pc\",\"syncOn\":\"2026-12-19T10:06:00.000Z\"}",
            "{\"id\":\"p\",\"kind\":\"text\",\"private\":true,\"source\":\"pc\",\"syncOn\":\"2026-12-19T10:06:00.000Z\"}",
            "{\"id\":\"m\",\"kind\":\"text\",\"source\":\"phone\",\"syncOn\":\"2026-12-19T10:06:00.000Z\"}",
        }) {
            ClipLink.Step s = ClipLink.next(latest(clip, "null"), after);
            assertNull(clip, s.clip);
            // the mark still moves on: it is not asked about again
            assertEquals("2026-12-19T10:06:00.000Z", s.after);
        }
    }

    @Test
    public void afterAFailureTheLinkWaitsLongerUpToFiveMinutes() {
        assertEquals(0, ClipLink.backoffMs(0));
        assertEquals(5_000, ClipLink.backoffMs(1));
        assertEquals(10_000, ClipLink.backoffMs(2));
        assertEquals(160_000, ClipLink.backoffMs(6));
        assertEquals(300_000, ClipLink.backoffMs(7));
        assertEquals(300_000, ClipLink.backoffMs(50));
    }
}
