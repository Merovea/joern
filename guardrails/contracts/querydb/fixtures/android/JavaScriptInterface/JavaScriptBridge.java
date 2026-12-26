package io.vroooom.vulnerableapp;

import android.content.Context;
import android.os.Build;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import java.io.IOException;

public class JavaScriptBridge {
    Context mContext;
    JavaScriptBridge(Context c) {
        mContext = c;
    }

    @JavascriptInterface
    public int getAndroidVersion() {
        return Build.VERSION.SDK_INT;
    }

    @JavascriptInterface
    public void showToast(String text) {
        Toast.makeText(mContext, text, Toast.LENGTH_SHORT).show();
    }

    @JavascriptInterface
    public void forgottenDebugFn(String cmd) {
        String[] cmdArray = new String[3];
        cmdArray[0] = "sh";
        cmdArray[1] = "-c";
        cmdArray[2] = cmd;

        try {
            Runtime.getRuntime().exec(cmdArray);
        } catch (IOException e) {
            System.out.print("error");
        }
    }
}
