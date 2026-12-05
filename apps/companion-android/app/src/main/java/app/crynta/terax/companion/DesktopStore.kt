package app.crynta.terax.companion

import android.content.Context
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

data class Desktop(
    val id: String,
    val name: String,
    val address: String,
    val token: String,
    val addedAtMs: Long,
)

class DesktopStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun list(): List<Desktop> = synchronized(LOCK) { read() }

    fun find(id: String): Desktop? = list().firstOrNull { it.id == id }

    fun upsert(desktop: Desktop) {
        synchronized(LOCK) {
            val others = read().filter { it.id != desktop.id && it.address != desktop.address }
            write(others + desktop)
        }
    }

    fun remove(id: String) {
        synchronized(LOCK) {
            write(read().filter { it.id != id })
        }
    }

    private fun read(): List<Desktop> {
        val raw = prefs.getString(KEY_DESKTOPS, null) ?: return emptyList()
        val desktops = ArrayList<Desktop>()
        try {
            val array = JSONArray(raw)
            for (index in 0 until array.length()) {
                val item = array.optJSONObject(index) ?: continue
                val id = item.optString("id", "")
                val address = item.optString("address", "")
                val token = item.optString("token", "")
                if (id.isEmpty() || address.isEmpty() || token.isEmpty()) continue
                desktops.add(
                    Desktop(
                        id = id,
                        name = item.optString("name", ""),
                        address = address,
                        token = token,
                        addedAtMs = item.optLong("addedAtMs", 0L),
                    )
                )
            }
        } catch (e: JSONException) {
            return emptyList()
        }
        return desktops
    }

    private fun write(desktops: List<Desktop>) {
        val array = JSONArray()
        for (desktop in desktops) {
            val item = JSONObject()
            item.put("id", desktop.id)
            item.put("name", desktop.name)
            item.put("address", desktop.address)
            item.put("token", desktop.token)
            item.put("addedAtMs", desktop.addedAtMs)
            array.put(item)
        }
        prefs.edit().putString(KEY_DESKTOPS, array.toString()).apply()
    }

    private companion object {
        const val PREFS = "desktops"
        const val KEY_DESKTOPS = "desktops"
        val LOCK = Any()
    }
}
