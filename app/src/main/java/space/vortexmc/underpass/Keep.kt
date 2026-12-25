package space.vortexmc.underpass

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.net.VpnService
import android.os.PowerManager
import android.provider.Settings

/** Keeping the VPN on while nobody is looking at it. */
object Keep {
    private const val JOB = 1
    /** The shortest that Android allows. */
    private const val EVERY = 15 * 60_000L

    /** True when the VPN has to be started again: it was left on, nothing runs it, and Android still allows it. */
    fun lost(wanted: Boolean, running: Boolean, allowed: () -> Boolean, server: () -> Boolean) =
        wanted && !running && allowed() && server()

    /** Starts the VPN again if something other than the owner stopped it. */
    fun restore(c: Context) {
        if (!lost(Prefs(c).wanted, Vpn.alive, { VpnService.prepare(c) == null }, { Store(c).active != null })) return
        // Android refuses a start from the background unless its battery saving leaves Underpass alone.
        runCatching { Vpn.connect(c) }
    }

    /**
     * Looks every quarter of an hour, in case a phone's battery saver closed the app and
     * Android didn't bring it back. It isn't kept over a restart of the phone: [Updated] does that.
     */
    fun watch(c: Context) {
        val jobs = c.getSystemService(JobScheduler::class.java)
        if (jobs.getPendingJob(JOB) != null) return
        jobs.schedule(JobInfo.Builder(JOB, ComponentName(c, Watchdog::class.java)).setPeriodic(EVERY).build())
    }

    fun forget(c: Context) = c.getSystemService(JobScheduler::class.java).cancel(JOB)

    /** True when Android's battery saving leaves Underpass alone. */
    fun unrestricted(c: Context) = c.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(c.packageName)

    /** Android's own question about it. */
    fun askUnrestricted(c: Context) =
        Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.fromParts("package", c.packageName, null))
}

class Watchdog : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        Keep.restore(this)
        return false
    }

    override fun onStopJob(params: JobParameters) = false
}
