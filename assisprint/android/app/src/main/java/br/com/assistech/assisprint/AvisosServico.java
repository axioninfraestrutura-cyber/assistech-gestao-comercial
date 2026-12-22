package br.com.assistech.assisprint;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/**
 * Avisos na hora: serviço leve que fica ligado em segundo plano (com o ícone discreto "Recebendo chamados")
 * e confere a cada 20 segundos se há chamado direcionado ou atualizado para o técnico.
 * Liga ao entrar no app e quando o celular é ligado; desliga quando o técnico sai (logout).
 */
public class AvisosServico extends Service {
    static final String CANAL_SERVICO = "servico";
    private static final int ID = 990010;
    private static final long INTERVALO = 20_000L;
    private volatile boolean ligado;
    private Thread laco;

    static void iniciar(Context ctx) {
        Context c = ctx.getApplicationContext();
        if (Avisos.prefs(c).getString("token", null) == null) return;
        try {
            Intent i = new Intent(c, AvisosServico.class);
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
        } catch (Exception ignorado) { /* o Android não deixou ligar agora (app em segundo plano): o job tenta de novo */ }
    }

    static void parar(Context c) { c.getApplicationContext().stopService(new Intent(c, AvisosServico.class)); }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CANAL_SERVICO, "Serviço de avisos", NotificationManager.IMPORTANCE_MIN);
            ch.setDescription("Mantém o app pronto para avisar na hora quando um chamado for direcionado a você");
            ch.setShowBadge(false);
            getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
        Intent abrir = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, ID, abrir, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CANAL_SERVICO) : new Notification.Builder(this);
        b.setSmallIcon(R.drawable.ic_notificacao).setContentTitle("AssisPrint · recebendo chamados")
            .setContentText("Você será avisado na hora quando um chamado for direcionado a você.")
            .setColor(0xFF2B1FB0).setOngoing(true).setShowWhen(false).setContentIntent(pi);
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_MIN);
        try {
            if (Build.VERSION.SDK_INT >= 34) startForeground(ID, b.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            else startForeground(ID, b.build());
        } catch (Exception e) { stopSelf(); return START_NOT_STICKY; }

        if (laco == null || !laco.isAlive()) {
            ligado = true;
            laco = new Thread(() -> {
                PowerManager.WakeLock wl = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "assisprint:avisos");
                while (ligado) {
                    try {
                        wl.acquire(30_000L);
                        if (!AvisosJob.buscar(this)) { ligado = false; break; }   // saiu do app: não há mais aparelho cadastrado
                    } catch (Exception ignorado) { /* sem internet agora: tenta na próxima */ }
                    finally { if (wl.isHeld()) wl.release(); }
                    try { Thread.sleep(INTERVALO); } catch (InterruptedException e) { break; }
                }
                stopSelf();
            });
            laco.start();
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() { ligado = false; if (laco != null) laco.interrupt(); super.onDestroy(); }

    @Override
    public IBinder onBind(Intent i) { return null; }

    /** Celular ligado (ou app atualizado): volta a receber avisos. */
    public static class AoLigar extends BroadcastReceiver {
        @Override
        public void onReceive(Context c, Intent i) {
            String a = i.getAction();
            if (Intent.ACTION_BOOT_COMPLETED.equals(a) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) iniciar(c);
        }
    }
}
