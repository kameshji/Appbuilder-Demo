package com.appbuilder.personal.phone;

import android.app.Activity;
import android.os.Bundle;
import android.widget.Toast;

/**
 * "Send clipboard" (the Quick Settings tile, the button on the clipboard link's notification): Android 10+ lets an app
 * read the clipboard only while it is in front, so this see-through screen comes to the front, reads the clip once it
 * has the focus, hands it to ClipLink to send to the computer, and goes. Nothing is shown but a short note.
 */
public class ClipSendActivity extends Activity {
    private boolean done;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (!Background.vault(this).paired()) {
            say(R.string.share_pair_first);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (!focus || done || isFinishing()) return;
        done = true;
        String json = PhoneClip.read(this);
        if (json.isEmpty()) {
            say(R.string.clip_nothing);
            return;
        }
        boolean sensitive;
        try {
            sensitive = new org.json.JSONObject(json).optBoolean("sensitive", false);
        } catch (org.json.JSONException e) {
            sensitive = true;
        }
        if (sensitive) {
            say(R.string.clip_sensitive);
            return;
        }
        if (PhoneClip.ours(this)) {
            say(R.string.clip_from_computer);
            return;
        }
        Toast.makeText(this, R.string.share_working, Toast.LENGTH_SHORT).show();
        ClipLink.send(this, json);
        finish();
    }

    private void say(int text) {
        done = true;
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
        finish();
    }
}
