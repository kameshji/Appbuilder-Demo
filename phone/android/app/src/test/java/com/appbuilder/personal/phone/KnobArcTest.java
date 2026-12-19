package com.appbuilder.personal.phone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** the arc around the held knob: actions fanned towards the middle of the screen; a slide picks the nearest */
public class KnobArcTest {
    private static final float DEAD = 28;

    @Test
    public void onTheRightTheActionsFanLeftFromTopToBottom() {
        double[] a = KnobArc.anglesFor(5, false);
        // the middle one points straight left, the first above it, the last below
        assertEquals(Math.PI, a[2], 1e-9);
        assertTrue(Math.sin(a[0]) > 0.9);
        assertTrue(Math.sin(a[4]) < -0.9);
    }

    @Test
    public void onTheLeftTheyFanRight() {
        double[] a = KnobArc.anglesFor(5, true);
        assertEquals(0, a[2], 1e-9);
        assertTrue(Math.sin(a[0]) > 0.9);
    }

    @Test
    public void aSlidePicksTheNearestAndNothingNearTheKnobOrOffTheEdge() {
        double[] a = KnobArc.anglesFor(5, false);
        assertEquals(2, KnobArc.pick(-100, 0, a, false, DEAD));
        assertEquals(0, KnobArc.pick(-10, -100, a, false, DEAD));
        assertEquals(4, KnobArc.pick(-10, 100, a, false, DEAD));
        assertEquals(-1, KnobArc.pick(-10, 5, a, false, DEAD));
        assertEquals(-1, KnobArc.pick(80, 0, a, false, DEAD));
        assertEquals(2, KnobArc.pick(100, 0, KnobArc.anglesFor(5, true), true, DEAD));
    }
}
