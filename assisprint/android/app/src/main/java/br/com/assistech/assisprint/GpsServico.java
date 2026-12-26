package br.com.assistech.assisprint;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.HandlerThread;
import android.os.IBinder;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/**
 * Localização do técnico e do motorista: serviço com o ícone "Localização ligada" que manda a posição
 * para o AssisPrint (a Logística vê no mapa; na rota de entrega, o cliente acompanha o motorista).
 * Modo "rota": a cada 15 segundos; modo "trabalho": a cada minuto. Desliga quando a pessoa sai da conta.
 */
public class GpsServico extends Service implements LocationListener {
    private static final int ID = 990020;
    private HandlerThread fio;
    private LocationManager lm;
    private volatile long ultimoEnvio;
    private volatile String modo = "trabalho";

    static boolean temPermissao(Context c) {
        return c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || c.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    static void iniciar(Context ctx, String modo) {
        Context c = ctx.getApplicationContext();
        Avisos.prefs(c).edit().putString("gps_modo", "rota".equals(modo) ? "rota" : "trabalho").apply();
        if (Avisos.prefs(c).getString("token", null) == null || !temPermissao(c)) return;   // liga quando o aparelho for cadastrado
        try {
            Intent i = new Intent(c, GpsServico.class);
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
        } catch (Exception ignorado) { /* o Android não deixou ligar agora: liga na próxima vez que o app abrir */ }
    }

    static void parar(Context c) {
        Avisos.prefs(c).edit().remove("gps_modo").apply();
        c.getApplicationContext().stopService(new Intent(c, GpsServico.class));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        SharedPreferences p = Avisos.prefs(this);
        String m = p.getString("gps_modo", null);
        if (m == null || p.getString("token", null) == null || !temPermissao(this)) { stopSelf(); return START_NOT_STICKY; }
        boolean mudou = !m.equals(modo) || lm == null;
        modo = m;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(AvisosServico.CANAL_SERVICO, "Serviço de avisos", NotificationManager.IMPORTANCE_MIN);
            ch.setShowBadge(false);
            getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
        Intent abrir = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, ID, abrir, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, AvisosServico.CANAL_SERVICO) : new Notification.Builder(this);
        boolean rota = "rota".equals(modo);
        b.setSmallIcon(R.drawable.ic_notificacao).setContentTitle(rota ? "AssisPrint · entrega em andamento" : "AssisPrint · localização ligada")
            .setContentText(rota ? "Os clientes acompanham a entrega no mapa." : "A Assistech vê onde você está durante o trabalho.")
            .setColor(0xFF2B1FB0).setOngoing(true).setShowWhen(false).setContentIntent(pi);
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_MIN);
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(ID, b.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            else startForeground(ID, b.build());
        } catch (Exception e) { stopSelf(); return START_NOT_STICKY; }
        if (mudou) ouvir();
        return START_STICKY;
    }

    private void ouvir() {
        try {
            if (fio == null) { fio = new HandlerThread("assisprint-gps"); fio.start(); }
            if (lm == null) lm = getSystemService(LocationManager.class);
            lm.removeUpdates(this);
            long intervalo = "rota".equals(modo) ? 10_000L : 45_000L;
            float metros = "rota".equals(modo) ? 15f : 50f;
            boolean algum = false;
            for (String prov : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER}) {
                if (!lm.isProviderEnabled(prov)) continue;
                lm.requestLocationUpdates(prov, intervalo, metros, this, fio.getLooper());
                algum = true;
                Location ult = lm.getLastKnownLocation(prov);
                if (ult != null && System.currentTimeMillis() - ult.getTime() < 120_000L) onLocationChanged(ult);
            }
            if (!algum) lm.requestLocationUpdates(LocationManager.PASSIVE_PROVIDER, intervalo, metros, this, fio.getLooper());
        } catch (SecurityException e) { stopSelf(); }
        catch (Exception ignorado) { /* sem GPS neste aparelho */ }
    }

    @Override
    public void onLocationChanged(Location l) {
        long agora = System.currentTimeMillis(), minimo = "rota".equals(modo) ? 12_000L : 55_000L;
        if (agora - ultimoEnvio < minimo) return;
        ultimoEnvio = agora;
        final double lat = l.getLatitude(), lng = l.getLongitude();
        final float precisao = l.hasAccuracy() ? l.getAccuracy() : -1, velocidade = l.hasSpeed() ? l.getSpeed() : -1;
        new Thread(() -> enviar(lat, lng, precisao, velocidade)).start();
    }

    private void enviar(double lat, double lng, float precisao, float velocidade) {
        SharedPreferences p = Avisos.prefs(this);
        String token = p.getString("token", null), url = p.getString("url", null), chave = p.getString("chave", null);
        if (token == null || url == null || chave == null || !url.startsWith("https://")) { stopSelf(); return; }
        HttpURLConnection con = null;
        try {
            con = (HttpURLConnection) new URL(url + "/rest/v1/rpc/loc_enviar").openConnection();
            con.setRequestMethod("POST");
            con.setConnectTimeout(15000);
            con.setReadTimeout(20000);
            con.setDoOutput(true);
            con.setRequestProperty("apikey", chave);
            con.setRequestProperty("Content-Type", "application/json");
            JSONObject corpo = new JSONObject().put("p_token", token).put("p_lat", lat).put("p_lng", lng);
            if (precisao >= 0) corpo.put("p_precisao", precisao);
            if (velocidade >= 0) corpo.put("p_velocidade", velocidade);
            try (OutputStream os = con.getOutputStream()) { os.write(corpo.toString().getBytes(StandardCharsets.UTF_8)); }
            if (con.getResponseCode() == 200) {
                byte[] r = new byte[16]; int n = con.getInputStream().read(r);
                if (n > 0 && new String(r, 0, n, StandardCharsets.UTF_8).trim().startsWith("false")) parar(this);   // saiu da conta ou sem acesso
            }
        } catch (Exception ignorado) { /* sem internet agora: manda na próxima posição */ }
        finally { if (con != null) con.disconnect(); }
    }

    @Override public void onStatusChanged(String provider, int status, Bundle extras) { }
    @Override public void onProviderEnabled(String provider) { ouvir(); }
    @Override public void onProviderDisabled(String provider) { }

    @Override
    public void onDestroy() {
        try { if (lm != null) lm.removeUpdates(this); } catch (Exception ignorado) { }
        if (fio != null) fio.quitSafely();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent i) { return null; }
}
