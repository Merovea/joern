package io.vroooom.vulnerableapp;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.os.Environment;
import android.support.v4.app.ActivityCompat;
import android.support.v4.content.ContextCompat;
import android.support.v7.app.AppCompatActivity;
import android.util.Log;

import java.io.File;
import java.lang.reflect.Method;

import dalvik.system.DexClassLoader;

public class DexClassLoaderActivity extends AppCompatActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_EXTERNAL_STORAGE)
                != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, new String[] { Manifest.permission.READ_EXTERNAL_STORAGE }, 1234);
        } else {
            String externalStorageRoot = Environment.getExternalStorageDirectory().toString();
            listFiles(externalStorageRoot);

            String pathToDex = externalStorageRoot + "/Beep.zip";
            loadDexFromPath(pathToDex);
        }
    }

    private void listFiles(String path) {
        Log.d("Files", "Path: " + path);
        File directory = new File(path);
        File[] files = directory.listFiles();
        Log.d("Files", "Size: "+ files.length);
        for (int i = 0; i < files.length; i++) {
            Log.d("Files", "FileName:" + files[i].getName());
        }
    }

    private void loadDexFromPath(String path) {
        try {
            File tmpDir = getDir("dex", 0);

            DexClassLoader classloader = new DexClassLoader(path, tmpDir.getAbsolutePath(), null, this.getClass().getClassLoader());
            final Class<Object> classToLoad = (Class<Object>) classloader.loadClass("Beep");
            final Object myInstance  = classToLoad.newInstance();
            final Method returnString = classToLoad.getMethod("getName");
            String result = (String) returnString.invoke(myInstance);
            Log.e("Test", result);
        } catch (Exception e) {
            e.printStackTrace();
        }
    }
}
