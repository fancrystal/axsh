package cn.com.maishikeji.axsh

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SitePolicyTest {
    @Test fun createsPhoneReferralAtTheShop() {
        val referral = "https://axsh.maishikeji.com.cn/?ref=13800000001"
        assertEquals(referral, SitePolicy.referralForPhone("13800000001"))
        assertEquals(referral, SitePolicy.normalizeReferral("https://AXSH.maishikeji.com.cn:443/?ref=13800000001"))
        assertNull(SitePolicy.referralForPhone("13800000001&other=value"))
        assertNull(SitePolicy.referralForPhone("13800000000 "))
    }

    @Test fun rejectsForeignMalformedOrAmbiguousReferralLinks() {
        for (link in listOf(
            "http://axsh.maishikeji.com.cn/?ref=13800000001",
            "https://axsh.maishikeji.com.cn.evil.example/?ref=13800000001",
            "https://x@axsh.maishikeji.com.cn/?ref=13800000001",
            "https://axsh.maishikeji.com.cn:8443/?ref=13800000001",
            "https://axsh.maishikeji.com.cn/admin/?ref=13800000001",
            "https://axsh.maishikeji.com.cn/?ref=13800000001&ref=13800000002",
            "https://axsh.maishikeji.com.cn/?ref=13800000001#extra"
        )) assertNull(link, SitePolicy.normalizeReferral(link))
    }

    @Test fun opensDownloadAndExternalDestinationsOutsideTheWebView() {
        assertTrue(SitePolicy.openInStore("https://axsh.maishikeji.com.cn/?ref=13800000001"))
        assertFalse(SitePolicy.openInStore("https://axsh.maishikeji.com.cn/download"))
        assertFalse(SitePolicy.openInStore("https://axsh.maishikeji.com.cn/admin/"))
        assertFalse(SitePolicy.openInStore("https://cym.green/"))
    }
}
