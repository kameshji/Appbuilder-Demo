package com.appbuilder.personal.phone;

import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

/**
 * The Quick Settings tile "Send clipboard": one tap sends what is copied on this phone to the paired computer
 * (ClipSendActivity reads it; Android lets only the app in front read the clipboard). Unavailable until the phone is paired.
 */
public final class ClipTileService extends TileService {
    @Override
    public void onStartListening() {
        Tile t = getQsTile();
        if (t == null) return;
        t.setState(Background.vault(this).paired() ? Tile.STATE_INACTIVE : Tile.STATE_UNAVAILABLE);
        t.updateTile();
    }

    @Override
    @SuppressWarnings("deprecation") // startActivityAndCollapse(Intent) is the way before Android 14
    public void onClick() {
        Intent send = new Intent(this, ClipSendActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        Runnable go = () -> {
            if (Build.VERSION.SDK_INT >= 34) startActivityAndCollapse(PendingIntent.getActivity(this, 0, send, PendingIntent.FLAG_IMMUTABLE));
            else startActivityAndCollapse(send);
        };
        if (isLocked()) unlockAndRun(go);
        else go.run();
    }
}
