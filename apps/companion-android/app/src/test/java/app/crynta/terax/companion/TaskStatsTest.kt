package app.crynta.terax.companion

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TaskStatsTest {
    private fun agent(leafId: Long, status: String, reason: String? = null): JSONObject =
        JSONObject().put("leafId", leafId).put("status", status).put("reason", reason ?: JSONObject.NULL)

    private fun pane(leafId: Long, agent: JSONObject? = null): JSONObject {
        val pane = JSONObject().put("leafId", leafId).put("title", "t")
        if (agent != null) pane.put("agent", agent)
        return pane
    }

    private fun tabs(vararg panesPerTab: List<JSONObject>): JSONObject {
        val array = JSONArray()
        panesPerTab.forEachIndexed { index, panes -> array.put(JSONObject().put("tabId", index).put("panes", JSONArray(panes))) }
        return JSONObject().put("tabs", array)
    }

    @Test
    fun mapsStatusAndReasonToRingStates() {
        assertEquals(TaskState.WORKING, StatsAggregator.stateOf("working", null))
        assertEquals(TaskState.WAITING, StatsAggregator.stateOf("waiting", "permission"))
        assertEquals(TaskState.WAITING, StatsAggregator.stateOf("waiting", "question"))
        assertEquals(TaskState.WAITING, StatsAggregator.stateOf("waiting", null))
        assertEquals(TaskState.IDLE, StatsAggregator.stateOf("waiting", "idle"))
        assertEquals(TaskState.ERROR, StatsAggregator.stateOf("error", null))
        assertEquals(TaskState.ERROR, StatsAggregator.stateOf("waiting", "error"))
        assertEquals(TaskState.IDLE, StatsAggregator.stateOf(null, null))
        assertEquals(TaskState.IDLE, StatsAggregator.stateOf("stopped", null))
    }

    @Test
    fun countsAgentsAndPanesFromAgentsAndTabs() {
        val agents = JSONObject().put(
            "agents",
            JSONArray(listOf(agent(1, "working"), agent(2, "waiting", "question"), agent(3, "waiting", "idle"))),
        )
        val tabs = tabs(
            listOf(pane(1, agent(1, "working")), pane(2)),
            listOf(pane(3), pane(4, agent(4, "working")), pane(5)),
        )
        val stats = StatsAggregator.aggregate(agents, tabs, null)
        assertEquals(2, stats.working)
        assertEquals(1, stats.waiting)
        assertEquals(1, stats.idle)
        assertEquals(0, stats.error)
        assertEquals(4, stats.tasks)
        assertEquals(5, stats.terminals)
        assertEquals(2, stats.tabs)
    }

    @Test
    fun agentsWinOverThePaneCopyOfTheSameLeaf() {
        val agents = JSONObject().put("agents", JSONArray(listOf(agent(7, "waiting", "permission"))))
        val tabs = tabs(listOf(pane(7, agent(7, "working"))))
        val stats = StatsAggregator.aggregate(agents, tabs, null)
        assertEquals(1, stats.tasks)
        assertEquals(1, stats.waiting)
    }

    @Test
    fun fallsBackToTerminalListWithoutTabs() {
        val panes = JSONArray(
            listOf(
                JSONObject().put("leafId", 1).put("tabId", 10).put("agent", JSONObject().put("name", "claude").put("status", "working")),
                JSONObject().put("leafId", 2).put("tabId", 10),
                JSONObject().put("leafId", 3).put("tabId", 11),
            )
        )
        val stats = StatsAggregator.aggregate(null, null, JSONObject().put("panes", panes))
        assertEquals(3, stats.terminals)
        assertEquals(2, stats.tabs)
        assertEquals(1, stats.working)
    }

    @Test
    fun emptyAnswersGiveAnEmptyRing() {
        val stats = StatsAggregator.aggregate(null, null, null)
        assertEquals(0, stats.tasks)
        assertTrue(StatsAggregator.ring(stats).isEmpty())
    }

    @Test
    fun ringSegmentsFollowTheFixedOrderAndCoverTheCircle() {
        val stats = DesktopStats(working = 3, waiting = 1, error = 1, idle = 1)
        val ring = StatsAggregator.ring(stats)
        assertEquals(listOf(TaskState.WORKING, TaskState.WAITING, TaskState.ERROR, TaskState.IDLE), ring.map { it.state })
        assertEquals(0.0, ring[0].start, 1e-9)
        assertEquals(0.5, ring[0].sweep, 1e-9)
        assertEquals(0.5, ring[1].start, 1e-9)
        assertEquals(1.0, ring.sumOf { it.sweep }, 1e-9)
        val last = ring.last()
        assertEquals(1.0, last.start + last.sweep, 1e-9)
    }

    @Test
    fun ringSkipsEmptyStates() {
        val ring = StatsAggregator.ring(DesktopStats(working = 2, idle = 2))
        assertEquals(listOf(TaskState.WORKING, TaskState.IDLE), ring.map { it.state })
        assertEquals(0.5, ring[1].start, 1e-9)
    }

    @Test
    fun statsRoundTripThroughJson() {
        val stats = DesktopStats(1, 2, 3, 4, 9, 3, "0.9.0", "nord", 18, 1234)
        val json = stats.toJson()
        assertEquals(10, json.getInt("tasks"))
        assertEquals(4, json.getJSONArray("ring").length())
        assertEquals(stats, DesktopStats.fromJson(JSONObject(json.toString())))
        assertNull(DesktopStats.fromJson(JSONObject(DesktopStats().toJson().toString()))?.theme)
    }
}
