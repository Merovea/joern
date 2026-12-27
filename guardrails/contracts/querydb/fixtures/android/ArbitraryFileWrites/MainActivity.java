package io.vrooom.vulnerableapp;

import android.content.Intent;
import android.content.IntentFilter;
import android.net.Uri;
import android.os.Bundle;
import android.support.v7.app.AppCompatActivity;
import android.webkit.WebView;

public class MainActivityJava extends AppCompatActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        IntentFilter filter = new IntentFilter();
        filter.addAction(getPackageName() + "io.vrooom.intent.action.WRITE_FILE");
        WriteFileBroadcastReceiver myReceiver = new WriteFileBroadcastReceiver();
        registerReceiver(myReceiver, filter);
    }
}
