package app.crynta.terax.companion

import java.io.IOException
import java.net.HttpURLConnection
import java.net.Proxy
import java.net.URL
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * Settings > Check for updates: the newest companion APK published on the repository's
 * releases (`Pi-Terax-Companion_<version>.apk`, pre-releases included, because every dev
 * release carries one) compared with this app's version.
 */
object ReleaseCheck {
    sealed class Result {
        /** A newer APK exists. */
        data class Available(val version: String, val url: String, val prerelease: Boolean) : Result()
        /** The newest APK published is this version or older. */
        data class Current(val latest: String) : Result()
        /** No release carries a companion APK. */
        object NoneFound : Result()
        data class Failed(val message: String) : Result()
    }

    /** Releases API of the repository the APKs are published on. */
    const val RELEASES_URL = "https://api.github.com/repos/${VersionCheck.REPOSITORY}/releases?per_page=20"
    private const val DOWNLOAD_PREFIX = "https://github.com/${VersionCheck.REPOSITORY}/releases/download/"
    private const val MAX_BYTES = 4L * 1024 * 1024

    data class Apk(val version: String, val url: String, val prerelease: Boolean)

    /**
     * Every companion APK in a releases answer. A release counts only when its tag is a
     * version, it is not a draft, and it carries the asset named after that version on this
     * repository's download path; anything else is ignored.
     */
    fun apks(releases: JSONArray): List<Apk> {
        val found = ArrayList<Apk>()
        for (i in 0 until releases.length()) {
            val release = releases.optJSONObject(i) ?: continue
            if (release.optBoolean("draft", false)) continue
            val tag = release.optStringOrNull("tag_name")?.trim() ?: continue
            if (!VersionCheck.isVersion(tag)) continue
            val version = tag.removePrefix("v")
            val wanted = "Pi-Terax-Companion_$version.apk"
            val assets = release.optJSONArray("assets") ?: continue
            for (j in 0 until assets.length()) {
                val asset = assets.optJSONObject(j) ?: continue
                if (asset.optStringOrNull("name") != wanted) continue
                val url = asset.optStringOrNull("browser_download_url") ?: continue
                if (!url.startsWith(DOWNLOAD_PREFIX)) continue
                found.add(Apk(version, url, release.optBoolean("prerelease", false)))
                break
            }
        }
        return found
    }

    /** What a releases answer means for an app at [currentVersion]. */
    fun evaluate(releases: JSONArray, currentVersion: String): Result {
        val newest = apks(releases).maxWithOrNull { a, b -> VersionCheck.compare(a.version, b.version) }
            ?: return Result.NoneFound
        if (!VersionCheck.isVersion(currentVersion)) {
            return Result.Available(newest.version, newest.url, newest.prerelease)
        }
        return if (VersionCheck.compare(newest.version, currentVersion) > 0) {
            Result.Available(newest.version, newest.url, newest.prerelease)
        } else {
            Result.Current(newest.version)
        }
    }

    /** Asks GitHub; blocking, call it off the main thread. */
    fun check(currentVersion: String): Result {
        val connection = try {
            URL(RELEASES_URL).openConnection(Proxy.NO_PROXY) as HttpURLConnection
        } catch (e: IOException) {
            return Result.Failed(e.message ?: "The release list could not be reached")
        }
        try {
            connection.connectTimeout = 10_000
            connection.readTimeout = 20_000
            connection.useCaches = false
            connection.setRequestProperty("Accept", "application/vnd.github+json")
            connection.setRequestProperty("User-Agent", ClientInfo.header)
            val status = connection.responseCode
            if (status != 200) {
                return Result.Failed(
                    if (status == 403 || status == 429) "GitHub is rate limiting this network; try again later"
                    else "GitHub answered HTTP $status"
                )
            }
            val body = connection.inputStream.use { input ->
                val out = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(16 * 1024)
                var total = 0L
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    total += count
                    if (total > MAX_BYTES) throw IOException("The release list is too large")
                    out.write(buffer, 0, count)
                }
                out.toString("UTF-8")
            }
            return evaluate(JSONArray(body), currentVersion)
        } catch (e: IOException) {
            return Result.Failed(e.message ?: e.javaClass.simpleName)
        } catch (e: JSONException) {
            return Result.Failed("GitHub sent an answer this app does not understand")
        } finally {
            connection.disconnect()
        }
    }

    fun toJson(result: Result?, checking: Boolean, checkedAtMs: Long): JSONObject {
        val json = JSONObject().put("checking", checking).put("checkedAtMs", checkedAtMs)
        when (result) {
            null -> json.put("state", if (checking) "checking" else "idle")
            is Result.Available -> json.put("state", "available")
                .put("version", result.version)
                .put("url", result.url)
                .put("prerelease", result.prerelease)
            is Result.Current -> json.put("state", "current").put("version", result.latest)
            Result.NoneFound -> json.put("state", "none")
            is Result.Failed -> json.put("state", "failed").put("message", result.message)
        }
        if (checking) json.put("state", "checking")
        return json
    }
}
