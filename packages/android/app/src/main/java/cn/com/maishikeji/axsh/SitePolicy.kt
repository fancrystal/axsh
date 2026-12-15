package cn.com.maishikeji.axsh

import java.net.URI

internal object SitePolicy {
    const val origin = "https://axsh.maishikeji.com.cn"
    const val home = "$origin/"
    private const val host = "axsh.maishikeji.com.cn"
    private val phonePattern = Regex("1[0-9]{10}")

    fun referralForPhone(phone: String): String? =
        phone.takeIf(phonePattern::matches)?.let { "${home}?ref=$it" }

    fun normalizeReferral(raw: String): String? {
        val uri = siteUri(raw) ?: return null
        if (uri.rawPath.orEmpty() !in listOf("", "/") || uri.rawFragment != null) return null
        val query = uri.rawQuery ?: return null
        if (!query.startsWith("ref=")) return null
        return referralForPhone(query.removePrefix("ref="))
    }

    fun openInStore(raw: String): Boolean {
        val uri = siteUri(raw) ?: return false
        val path = uri.path.orEmpty()
        return path !in listOf("/download", "/download/", "/admin") && !path.startsWith("/admin/")
    }

    private fun siteUri(raw: String): URI? {
        val uri = try { URI(raw) } catch (_: Exception) { return null }
        return uri.takeIf {
            it.scheme.equals("https", ignoreCase = true) &&
                it.host.equals(host, ignoreCase = true) && it.rawUserInfo == null && it.port in listOf(-1, 443)
        }
    }
}
