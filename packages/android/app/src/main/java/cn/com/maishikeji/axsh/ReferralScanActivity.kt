package cn.com.maishikeji.axsh

import android.app.Activity
import android.widget.Button
import com.journeyapps.barcodescanner.CaptureActivity
import com.journeyapps.barcodescanner.DecoratedBarcodeView

class ReferralScanActivity : CaptureActivity() {
    override fun initializeContent(): DecoratedBarcodeView {
        setContentView(R.layout.referral_scan)
        findViewById<Button>(R.id.close_scanner).setOnClickListener {
            setResult(Activity.RESULT_CANCELED)
            finish()
        }
        return findViewById(R.id.zxing_barcode_scanner)
    }
}
