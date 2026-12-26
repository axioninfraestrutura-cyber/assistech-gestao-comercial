package br.com.assistech.assisprint;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

/**
 * Notificações na barra do Android: canal, exibição e agendamento da consulta periódica (AvisosJob).
 * O aparelho guarda só um código próprio (gerado pelo servidor), nunca a senha do técnico.
 */
final class Avisos {
    static final String CANAL = "chamados";
    static final int JOB = 7001;
    private static final String PREFS = "avisos";

    private Avisos() {}

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    static void criarCanal(Context c) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CANAL, "Chamados", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Chamados novos, transferidos para você e atualizações");
            ch.enableVibration(true);
            c.getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
    }

    static int idDoChamado(String chamado) {
        try { return Integer.parseInt(chamado); } catch (Exception e) { return 1; }
    }

    static void mostrar(Context c, String titulo, String texto, String chamado) {
        criarCanal(c);
        Intent abrir = new Intent(c, MainActivity.class);
        abrir.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (chamado != null && chamado.matches("\\d+")) abrir.putExtra("chamado", chamado);
        int id = idDoChamado(chamado);
        PendingIntent pi = PendingIntent.getActivity(c, id, abrir, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, CANAL) : new Notification.Builder(c);
        b.setSmallIcon(R.drawable.ic_notificacao)
            .setContentTitle(titulo)
            .setContentText(texto)
            .setStyle(new Notification.BigTextStyle().bigText(texto))
            .setColor(0xFF2B1FB0)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .setWhen(System.currentTimeMillis())
            .setShowWhen(true);
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL);
        try { c.getSystemService(NotificationManager.class).notify(id, b.build()); } catch (SecurityException e) { /* sem permissão de notificação */ }
    }

    static void limpar(Context c, String chamado) {
        c.getSystemService(NotificationManager.class).cancel(idDoChamado(chamado));
    }

    static void limparTudo(Context c) { c.getSystemService(NotificationManager.class).cancelAll(); }

    static void registrar(Context c, String token, String url, String chave) {
        prefs(c).edit().putString("token", token).putString("url", url).putString("chave", chave).apply();
        criarCanal(c);
        AvisosServico.iniciar(c);   // avisos na hora (confere a cada 20 s)
        JobScheduler js = c.getSystemService(JobScheduler.class);
        if (js.getPendingJob(JOB) != null) return;
        JobInfo job = new JobInfo.Builder(JOB, new ComponentName(c, AvisosJob.class))
            .setPeriodic(15 * 60 * 1000L)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPersisted(true)
            .build();
        js.schedule(job);
    }

    static void sair(Context c) {
        prefs(c).edit().clear().apply();
        AvisosServico.parar(c);
        GpsServico.parar(c);
        c.getSystemService(JobScheduler.class).cancel(JOB);
        limparTudo(c);
    }
}
