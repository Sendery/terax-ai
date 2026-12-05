package app.crynta.terax.companion

import org.json.JSONArray
import org.json.JSONObject

/** How a desktop task (an agent session in a pane) is drawn on its card ring. */
enum class TaskState(val key: String) {
    WORKING("working"),
    WAITING("waiting"),
    ERROR("error"),
    IDLE("idle"),
}

/** One arc of the ring: where it starts and how much of the circle it covers, both in 0..1. */
data class RingSegment(val state: TaskState, val count: Int, val start: Double, val sweep: Double)

data class DesktopStats(
    val working: Int = 0,
    val waiting: Int = 0,
    val error: Int = 0,
    val idle: Int = 0,
    val terminals: Int = 0,
    val tabs: Int = 0,
    val version: String = "",
    val theme: String? = null,
    val latencyMs: Long = 0L,
    val updatedAtMs: Long = 0L,
    /** The desktop's bridge protocol from its hello; 0 when it did not say. */
    val protocol: Int = 0,
) {
    val tasks: Int get() = working + waiting + error + idle

    fun count(state: TaskState): Int = when (state) {
        TaskState.WORKING -> working
        TaskState.WAITING -> waiting
        TaskState.ERROR -> error
        TaskState.IDLE -> idle
    }

    fun toJson(): JSONObject {
        val ring = JSONArray()
        for (segment in StatsAggregator.ring(this)) {
            ring.put(
                JSONObject()
                    .put("state", segment.state.key)
                    .put("count", segment.count)
                    .put("start", segment.start)
                    .put("sweep", segment.sweep)
            )
        }
        return JSONObject()
            .put("working", working)
            .put("waiting", waiting)
            .put("error", error)
            .put("idle", idle)
            .put("tasks", tasks)
            .put("terminals", terminals)
            .put("tabs", tabs)
            .put("version", version)
            .put("theme", theme ?: JSONObject.NULL)
            .put("latencyMs", latencyMs)
            .put("updatedAtMs", updatedAtMs)
            .put("protocol", protocol)
            .put("ring", ring)
    }

    companion object {
        fun fromJson(json: JSONObject?): DesktopStats? {
            if (json == null) return null
            return DesktopStats(
                working = json.optInt("working", 0).coerceAtLeast(0),
                waiting = json.optInt("waiting", 0).coerceAtLeast(0),
                error = json.optInt("error", 0).coerceAtLeast(0),
                idle = json.optInt("idle", 0).coerceAtLeast(0),
                terminals = json.optInt("terminals", 0).coerceAtLeast(0),
                tabs = json.optInt("tabs", 0).coerceAtLeast(0),
                version = if (json.isNull("version")) "" else json.optString("version", ""),
                theme = if (json.isNull("theme")) null else json.optString("theme", "").ifEmpty { null },
                latencyMs = json.optLong("latencyMs", 0L),
                updatedAtMs = json.optLong("updatedAtMs", 0L),
                protocol = json.optInt("protocol", 0).coerceAtLeast(0),
            )
        }
    }
}

/**
 * Turns the desktop's answers to remote.agents, remote.tabs and terminal.list into card stats.
 * Every argument is the command's `value`; any of them may be missing.
 */
object StatsAggregator {
    fun stateOf(status: String?, reason: String?): TaskState {
        val s = status.orEmpty().lowercase()
        val r = reason.orEmpty().lowercase()
        return when {
            s == "error" || s == "failed" || r == "error" -> TaskState.ERROR
            s == "working" || s == "running" -> TaskState.WORKING
            s == "waiting" && r == "idle" -> TaskState.IDLE
            s == "waiting" || s == "needs-input" -> TaskState.WAITING
            else -> TaskState.IDLE
        }
    }

    fun aggregate(
        agents: JSONObject?,
        tabs: JSONObject?,
        terminals: JSONObject?,
    ): DesktopStats {
        val states = LinkedHashMap<Long, TaskState>()
        agents?.optJSONArray("agents")?.forEachObject { agent ->
            val leaf = agent.optLong("leafId", -1L)
            if (leaf >= 0) states[leaf] = stateOf(agent.optStringOrNull("status"), agent.optStringOrNull("reason"))
        }

        var paneCount = 0
        var tabCount = 0
        val tabList = tabs?.optJSONArray("tabs")
        if (tabList != null) {
            tabCount = tabList.length()
            tabList.forEachObject { tab ->
                tab.optJSONArray("panes")?.forEachObject { pane ->
                    paneCount += 1
                    val leaf = pane.optLong("leafId", -1L)
                    val agent = pane.optJSONObject("agent")
                    if (leaf >= 0 && agent != null && !states.containsKey(leaf)) {
                        states[leaf] = stateOf(agent.optStringOrNull("status"), agent.optStringOrNull("reason"))
                    }
                }
            }
        }

        val paneList = terminals?.optJSONArray("panes")
        if (paneList != null) {
            val tabIds = HashSet<Long>()
            var listed = 0
            paneList.forEachObject { pane ->
                listed += 1
                tabIds.add(pane.optLong("tabId", -1L))
                val leaf = pane.optLong("leafId", -1L)
                val agent = pane.optJSONObject("agent")
                if (leaf >= 0 && agent != null && !states.containsKey(leaf)) {
                    states[leaf] = stateOf(agent.optStringOrNull("status"), null)
                }
            }
            if (tabList == null) {
                paneCount = listed
                tabCount = tabIds.size
            }
        }

        var working = 0
        var waiting = 0
        var error = 0
        var idle = 0
        for (state in states.values) {
            when (state) {
                TaskState.WORKING -> working += 1
                TaskState.WAITING -> waiting += 1
                TaskState.ERROR -> error += 1
                TaskState.IDLE -> idle += 1
            }
        }
        return DesktopStats(
            working = working,
            waiting = waiting,
            error = error,
            idle = idle,
            terminals = paneCount,
            tabs = tabCount,
        )
    }

    /** Arcs in a fixed order (working, waiting, error, idle), skipping empty states. */
    fun ring(stats: DesktopStats): List<RingSegment> {
        val total = stats.tasks
        if (total <= 0) return emptyList()
        val segments = ArrayList<RingSegment>(4)
        var start = 0.0
        for (state in TaskState.values()) {
            val count = stats.count(state)
            if (count <= 0) continue
            val sweep = count.toDouble() / total
            segments.add(RingSegment(state, count, start, sweep))
            start += sweep
        }
        return segments
    }
}

internal inline fun JSONArray.forEachObject(action: (JSONObject) -> Unit) {
    for (index in 0 until length()) {
        val item = optJSONObject(index) ?: continue
        action(item)
    }
}

internal fun JSONObject.optStringOrNull(key: String): String? =
    if (!has(key) || isNull(key)) null else optString(key, "")
