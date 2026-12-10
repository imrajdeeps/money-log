package io.github.imrajdeeps.hisaab;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Android tells this receiver which app was picked in the share sheet (2.5.3): only then does a calendar file count as sent. Closing the
 * sheet sends nothing. Not exported: only this app's own share sheet request can reach it.
 */
public class ShareChosen extends BroadcastReceiver {

    private static volatile boolean chosen;

    static void reset() {
        chosen = false;
    }

    static boolean wasChosen() {
        return chosen;
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        chosen = true;
    }
}
