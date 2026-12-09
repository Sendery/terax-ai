package app.crynta.terax.companion

import org.json.JSONException
import org.json.JSONObject

data class ReaderSegment(val index: Int, val key: String, val text: String)

/**
 * What `TeraxCompanion.readerPlay(json)` hands over:
 * `{docId, title, voiceKey, speed, start, segments: [{index, key, text}], engine?}`.
 * `start` is a segment index; segments keep the page's order. `engine` is `edge` when the page
 * asks for the phone's own voice; anything else means the desktop's.
 */
data class ReaderRequest(
    val docId: String,
    val title: String,
    val voiceKey: String,
    val speed: Float,
    val start: Int,
    val segments: List<ReaderSegment>,
    val engine: SpeechMode = SpeechMode.REMOTE,
) {
    /** Position in [segments] of the segment with index [segmentIndex], or the closest one after it. */
    fun positionOf(segmentIndex: Int): Int {
        val exact = segments.indexOfFirst { it.index == segmentIndex }
        if (exact >= 0) return exact
        val after = segments.indexOfFirst { it.index > segmentIndex }
        return if (after >= 0) after else 0
    }

    companion object {
        private val ID = Regex("^[A-Za-z0-9_-]{1,96}$")
        private const val MAX_SEGMENTS = 20_000
        private const val MAX_TITLE = 200

        fun isValidId(value: String): Boolean = ID.matches(value)

        fun parse(text: String?): ReaderRequest? {
            val json = try {
                JSONObject(text ?: return null)
            } catch (e: JSONException) {
                return null
            }
            val docId = json.optStringOrNull("docId").orEmpty()
            val voiceKey = json.optStringOrNull("voiceKey").orEmpty()
            if (!isValidId(docId) || !isValidId(voiceKey)) return null
            val array = json.optJSONArray("segments") ?: return null
            val segments = ArrayList<ReaderSegment>()
            for (i in 0 until minOf(array.length(), MAX_SEGMENTS)) {
                val item = array.optJSONObject(i) ?: continue
                val key = item.optStringOrNull("key").orEmpty()
                if (!isValidId(key)) continue
                segments.add(ReaderSegment(item.optInt("index", i), key, item.optStringOrNull("text").orEmpty()))
            }
            if (segments.isEmpty()) return null
            return ReaderRequest(
                docId = docId,
                title = json.optStringOrNull("title").orEmpty().trim().take(MAX_TITLE),
                voiceKey = voiceKey,
                speed = normalizeSpeed(json.optDouble("speed", 1.0)),
                start = json.optInt("start", segments[0].index),
                segments = segments,
                engine = SpeechMode.of(json.optStringOrNull("engine")),
            )
        }

        /** Accepts a multiplier (1.2) or a percentage (120); clamps to 0.5x..3x. */
        fun normalizeSpeed(value: Double): Float {
            if (value.isNaN() || value <= 0.0) return 1f
            val multiplier = if (value > 4.0) value / 100.0 else value
            return multiplier.coerceIn(0.5, 3.0).toFloat()
        }
    }
}

/** `TeraxCompanion.readerControl(op)` and the notification / headset actions. */
sealed class ReaderOp {
    object Pause : ReaderOp()
    object Resume : ReaderOp()
    object Toggle : ReaderOp()
    object Next : ReaderOp()
    object Previous : ReaderOp()
    object Stop : ReaderOp()
    object Mark : ReaderOp()
    object CycleSpeed : ReaderOp()
    data class Speed(val speed: Float) : ReaderOp()
    /** The reading was deleted on the desktop: stop it if it is the one playing. */
    data class Forget(val docId: String) : ReaderOp()

    companion object {
        private val DOC_ID = Regex("^[0-9a-f]{12}$")

        fun parse(op: String?): ReaderOp? {
            val value = op?.trim()?.lowercase() ?: return null
            return when {
                value.startsWith("forget:") -> {
                    val docId = value.removePrefix("forget:")
                    if (DOC_ID.matches(docId)) Forget(docId) else null
                }
                value == "pause" -> Pause
                value == "resume" || value == "play" -> Resume
                value == "toggle" -> Toggle
                value == "next" -> Next
                value == "previous" -> Previous
                value == "stop" -> Stop
                value == "mark" -> Mark
                value == "cycle-speed" -> CycleSpeed
                value.startsWith("speed:") -> {
                    val percent = value.removePrefix("speed:").toDoubleOrNull() ?: return null
                    Speed(ReaderRequest.normalizeSpeed(percent / 100.0))
                }
                else -> null
            }
        }

        /** Headset button: one press plays or pauses, two mark the spot, three go back a segment. */
        fun forTaps(taps: Int): ReaderOp? = when {
            taps <= 0 -> null
            taps == 1 -> Toggle
            taps == 2 -> Mark
            else -> Previous
        }

        val SPEED_STEPS = floatArrayOf(0.8f, 1.0f, 1.2f, 1.5f, 2.0f)

        fun nextSpeed(current: Float): Float {
            val next = SPEED_STEPS.firstOrNull { it > current + 0.01f }
            return next ?: SPEED_STEPS[0]
        }

        fun speedLabel(speed: Float): String {
            val rounded = Math.round(speed * 10) / 10.0
            return if (rounded == Math.floor(rounded)) "${rounded.toInt()}x" else "${rounded}x"
        }
    }
}

/** What the shell tells the page: `window.teraxReaderEvent({segmentIndex, playing, positionMs, mark?})`. */
data class ReaderEvent(
    val desktopId: String,
    val docId: String,
    val segmentIndex: Int,
    val playing: Boolean,
    val positionMs: Long,
    val mark: Boolean = false,
    val waiting: Boolean = false,
    val stopped: Boolean = false,
    val speed: Float = 1f,
) {
    fun toJson(): JSONObject {
        val json = JSONObject()
            .put("docId", docId)
            .put("segmentIndex", segmentIndex)
            .put("playing", playing)
            .put("positionMs", positionMs)
            .put("speed", speed.toDouble())
        if (mark) json.put("mark", true)
        if (waiting) json.put("waiting", true)
        if (stopped) json.put("stopped", true)
        return json
    }
}
