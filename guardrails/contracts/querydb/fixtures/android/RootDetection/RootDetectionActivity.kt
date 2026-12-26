
package no.such.pkg

import android.support.v7.app.AppCompatActivity
import android.os.Bundle
import java.io.File

class RootDetectionActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (isRooted()) { println("Device is rooted") }
    }

    fun isRooted(): Boolean {
      val paths = arrayOf("/system/app/Superuser/Superuser.apk", "/system/app/Superuser.apk","/sbin/su", "/system/bin/su", "/system/xbin/su", "/data/local/xbin/su", "/data/local/bin/su", "/system/sd/xbin/su", "/system/bin/failsafe/su", "/data/local/su", "/su/bin/su", "re.robv.android.xposed.installer-1.apk","/data/app/eu.chainfire.supersu-1/base.apk");
      for(path in paths) {
          val f = File(path)
          if (f.exists()) {
            return true
          }
      }
      return false
    }
}
