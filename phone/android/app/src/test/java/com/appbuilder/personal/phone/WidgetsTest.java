package com.appbuilder.personal.phone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.time.LocalDate;
import java.util.List;

public class WidgetsTest {
    private static JSONObject task(String subject, String due) throws Exception {
        JSONObject t = new JSONObject().put("Subject", subject);
        t.put("DueOn", due == null ? JSONObject.NULL : due);
        return t;
    }

    @Test
    public void aWidgetOpensOnlyPagesAppsAndTwoQuickActions() {
        assertTrue(Widgets.allowed("#u-tasks"));
        assertTrue(Widgets.allowed("#u-app_3f9a-x"));
        assertTrue(Widgets.allowed("#u"));
        assertTrue(Widgets.allowed("quick:new-note"));
        assertTrue(Widgets.allowed("quick:new-task"));
        for (String bad : new String[]{null, "", "#settings", "#u-x';alert(1)//", "quick:delete", "javascript:1", "#u-a?b=1"}) {
            assertFalse(String.valueOf(bad), Widgets.allowed(bad));
        }
    }

    @Test
    public void theTodayWidgetShowsTheLateTasksFirstThenByDueDayUndatedLast() throws Exception {
        LocalDate today = LocalDate.of(2026, 12, 19);
        JSONArray items = new JSONArray()
                .put(task("No date", null))
                .put(task("Tomorrow", "2026-12-20T09:00:00.000Z"))
                .put(task("Last week", "2026-12-12"))
                .put(task("Today", "2026-12-19"));
        List<Widgets.Task> first = Widgets.tasks(items, today, 3);
        assertEquals(3, first.size());
        assertEquals("Last week", first.get(0).subject);
        assertTrue(first.get(0).late);
        assertEquals("Today", first.get(1).subject);
        assertFalse(first.get(1).late);
        assertEquals("Tomorrow", first.get(2).subject);
        assertEquals(1, Widgets.lateCount(items, today));
        assertEquals(0, Widgets.tasks(new JSONArray(), today, 3).size());
    }

    @Test
    public void aTaskWithStepsLeftIsOpenedNotDoneAndTheStepsAreCounted() {
        org.junit.Assert.assertArrayEquals(new int[]{3, 2}, Widgets.steps("Order\n- [ ] call\n- [x] quote\n[ ] deliver"));
        org.junit.Assert.assertArrayEquals(new int[]{2, 1}, Widgets.steps("<ul><li>[ ] one</li><li>[x] two</li></ul>"));
        org.junit.Assert.assertArrayEquals(new int[]{0, 0}, Widgets.steps("just [a note]"));
        org.junit.Assert.assertArrayEquals(new int[]{0, 0}, Widgets.steps(null));
        assertTrue(Widgets.allowed("#u-tasks?open=act_9f2-x"));
        assertFalse(Widgets.allowed("#u-notes?open=x"));
        assertFalse(Widgets.allowed("#u-tasks?open=a';x"));
        assertTrue(Widgets.TASK_ID.matcher("act_9f2-x").matches());
        assertFalse(Widgets.TASK_ID.matcher("../x").matches());
    }
}
