package com.appbuilder.personal.phone;

import android.app.job.JobParameters;
import android.app.job.JobService;

/**
 * Every 15 minutes with a network, while the switch is on: the service started again if Android or the phone's
 * maker stopped it (Android may refuse that from the background), and one check, so a ring that was missed is found.
 */
public final class BellJob extends JobService {
    @Override
    public boolean onStartJob(JobParameters params) {
        if (!Background.switchOn(this)) return false;
        Background.startService(this);
        new Thread(() -> {
            Background.init(this);
            Background.checkAndTell();
            jobFinished(params, false);
        }, "pa-studio-check").start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return false;
    }
}
