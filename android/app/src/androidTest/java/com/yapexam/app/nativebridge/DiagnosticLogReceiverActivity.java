package com.yapexam.app.nativebridge;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Parcel;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import android.os.ResultReceiver;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/**
 * Runs in the instrumentation APK's own process/UID. Java is intentional:
 * the test APK excludes Kotlin runtime classes supplied by the target APK,
 * which are unavailable when this receiver runs outside instrumentation.
 */
public class DiagnosticLogReceiverActivity extends Activity {
    public static final String CALLBACK = "diagnosticFixtureCallback";
    public static final int INITIAL = 1;
    public static final int DELAYED = 2;
    public static final int FINISH = 3;
    public static final int FAILED = 4;
    private static final String AUTHORITY = "com.yapexam.app.oauthfixture.fileprovider";

    @SuppressWarnings("deprecation")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ResultReceiver callback = getIntent().getParcelableExtra(CALLBACK);
        Uri uri = getIntent().getParcelableExtra(Intent.EXTRA_STREAM);
        if (callback == null || uri == null || !AUTHORITY.equals(uri.getAuthority())
                || !Intent.ACTION_SEND.equals(getIntent().getAction())
                || !"application/json".equals(getIntent().getType())) {
            finish();
            return;
        }
        try {
            ResultReceiver controls = new ResultReceiver(new Handler(Looper.getMainLooper())) {
                @Override
                protected void onReceiveResult(int resultCode, Bundle resultData) {
                    if (resultCode == FINISH) {
                        finish();
                        return;
                    }
                    try {
                        if (resultCode != DELAYED || resultData == null)
                            throw new IllegalArgumentException("Invalid receiver command");
                        Uri sibling = resultData.getParcelable("sibling");
                        if (sibling == null || !AUTHORITY.equals(sibling.getAuthority()) || sibling.equals(uri))
                            throw new IllegalArgumentException("Invalid sibling URI");
                        Bundle reply = new Bundle();
                        reply.putString("body", read(uri));
                        reply.putBoolean("siblingDenied", denied(sibling, "r"));
                        callback.send(DELAYED, reply);
                    } catch (Exception error) {
                        fail(callback, error);
                    }
                }
            };
            Bundle reply = new Bundle();
            reply.putInt("uid", Process.myUid());
            reply.putString("body", read(uri));
            reply.putString("mime", getContentResolver().getType(uri));
            reply.putBoolean("writeDenied", denied(uri, "rw"));
            reply.putBoolean("readGrant", checkUriPermission(uri, Process.myPid(), Process.myUid(),
                    Intent.FLAG_GRANT_READ_URI_PERMISSION) == PackageManager.PERMISSION_GRANTED);
            Parcel parcel = Parcel.obtain();
            try {
                controls.writeToParcel(parcel, 0);
                parcel.setDataPosition(0);
                reply.putParcelable("controls", ResultReceiver.CREATOR.createFromParcel(parcel));
            } finally {
                parcel.recycle();
            }
            callback.send(INITIAL, reply);
        } catch (Exception error) {
            fail(callback, error);
        }
    }

    private void fail(ResultReceiver callback, Exception error) {
        Bundle result = new Bundle();
        result.putString("error", error.getClass().getSimpleName());
        callback.send(FAILED, result);
        finish();
    }

    private String read(Uri uri) throws Exception {
        try (InputStream input = getContentResolver().openInputStream(uri)) {
            if (input == null) throw new IllegalStateException("Missing fixture stream");
            byte[] buffer = new byte[4096];
            int length = 0;
            while (length < buffer.length) {
                int count = input.read(buffer, length, buffer.length - length);
                if (count == -1) return new String(buffer, 0, length, StandardCharsets.UTF_8);
                length += count;
            }
            throw new IllegalStateException("Unexpected fixture size");
        }
    }

    private boolean denied(Uri uri, String mode) throws Exception {
        // rw does not truncate if a regression unexpectedly grants writes.
        try (ParcelFileDescriptor ignored = getContentResolver().openFileDescriptor(uri, mode)) {
            return false;
        } catch (SecurityException expected) {
            return true;
        }
    }
}
