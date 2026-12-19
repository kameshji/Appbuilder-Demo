package com.appbuilder.personal.phone;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/** the clip's time: Android's time since boot, or (some phones) the date itself; never later than now */
public class PhoneClipTimeTest {
    private static final long NOW = 1_797_000_000_000L; // Dec 2026
    private static final long BOOT = 3_600_000L; // an hour since the phone started

    @Test
    public void timeSinceBootBecomesTheDate() {
        assertEquals(NOW - 60_000L, PhoneClip.clockTime(BOOT - 60_000L, NOW, BOOT));
    }

    @Test
    public void aDateStaysTheDate() {
        assertEquals(NOW - 5_000L, PhoneClip.clockTime(NOW - 5_000L, NOW, BOOT));
    }

    @Test
    public void noTimeOrALaterOneIsNow() {
        assertEquals(NOW, PhoneClip.clockTime(0, NOW, BOOT));
        assertEquals(NOW, PhoneClip.clockTime(NOW + 99_000L, NOW, BOOT));
    }
}
