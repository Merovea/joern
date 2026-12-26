package io.vrooom.vulnerableapp;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

import java.io.FileOutputStream;
import java.io.IOException;

public class WriteFileBroadcastReceiver extends BroadcastReceiver {
    public WriteFileBroadcastReceiver() {}

    @Override
    public void onReceive(Context context, Intent intent) {
        String fileNameFromBroadcast = intent.getStringExtra("filename");
        String contentFromBroadcast = intent.getStringExtra("content");
        try {
            String filePath = context.getFilesDir().toString() + fileNameFromBroadcast;
            FileOutputStream outputStream = new FileOutputStream(filePath);
            byte[] strToBytes = contentFromBroadcast.getBytes();
            outputStream.write(strToBytes);
            outputStream.close();
            Log.d("WriteFileBroadcastReceiver", "filePath: " + filePath);
            Log.d("WriteFileBroadcastReceiver", "content: " + contentFromBroadcast);
        } catch (IOException ex) {
            Log.d("exception", ex.getLocalizedMessage());
        }
    }
}
