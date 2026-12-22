package br.com.assistech.assisprint;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Atualização automática do app: procura no GitHub a versão mais nova do AssisPrint-Tecnicos.apk,
 * baixa e instala por cima (o Android confere que o APK novo tem a mesma assinatura da Assistech).
 * No Android 12 ou mais novo a instalação acontece sozinha, sem perguntar; nos mais antigos o Android
 * mostra uma vez a tela "Atualizar" (aparece como notificação "Atualização pronta").
 */
final class Atualizador {
    private static final String API = "https://api.github.com/repos/axioninfraestrutura-cyber/assistech-gestao-comercial/releases?per_page=10";
    private static final String PREFIXO = "app-tecnicos-v";
    private static final long INTERVALO = 3 * 60 * 60 * 1000L;   // procura no máximo a cada 3 horas
    static final String ACAO = "br.com.assistech.assisprint.ATUALIZACAO";
    private static final int NOTIF = 990001;
    private static volatile boolean rodando;
    static volatile boolean emUso;   // app aberto na tela: não instala agora (fecharia o app no meio do atendimento)

    private Atualizador() {}

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("atualizacao", Context.MODE_PRIVATE); }

    static long versaoAtual(Context c) {
        try {
            PackageInfo pi = c.getPackageManager().getPackageInfo(c.getPackageName(), 0);
            return Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
        } catch (Exception e) { return Long.MAX_VALUE; }
    }

    /** O app pode instalar atualizações? (permissão "Instalar apps desconhecidos" para o AssisPrint) */
    static boolean podeInstalar(Context c) {
        return Build.VERSION.SDK_INT < 26 || c.getPackageManager().canRequestPackageInstalls();
    }

    static Intent telaPermissao(Context c) {
        return new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + c.getPackageName()));
    }

    /** Verifica em segundo plano. forcar = ignora o intervalo de 3 horas. */
    static void verificar(final Context ctx, boolean forcar) {
        final Context c = ctx.getApplicationContext();
        long agora = System.currentTimeMillis();
        if (emUso) return;
        if (rodando || (!forcar && agora - prefs(c).getLong("verificado", 0) < INTERVALO)) return;
        rodando = true;
        new Thread(() -> {
            try { verificarAgora(c); } catch (Exception ignorado) { /* tenta de novo mais tarde */ }
            finally { rodando = false; }
        }).start();
    }

    private static void verificarAgora(Context c) throws Exception {
        prefs(c).edit().putLong("verificado", System.currentTimeMillis()).apply();
        JSONArray rels = new JSONArray(baixarTexto(API));
        long melhor = 0; String link = null;
        for (int i = 0; i < rels.length(); i++) {
            JSONObject r = rels.getJSONObject(i);
            String tag = r.optString("tag_name", "");
            if (!tag.startsWith(PREFIXO) || r.optBoolean("draft") || r.optBoolean("prerelease")) continue;
            long n;
            try { String[] p = tag.substring(PREFIXO.length()).split("\\."); n = Long.parseLong(p[p.length - 1]); } catch (Exception e) { continue; }
            JSONArray assets = r.optJSONArray("assets");
            if (assets == null) continue;
            for (int j = 0; j < assets.length(); j++) {
                JSONObject a = assets.getJSONObject(j);
                String url = a.optString("browser_download_url", "");
                if (a.optString("name").endsWith(".apk") && url.startsWith("https://github.com/") && n > melhor) { melhor = n; link = url; }
            }
        }
        if (link == null || melhor <= versaoAtual(c)) return;
        if (emUso) return;
        if (!podeInstalar(c)) { avisarPermissao(c); return; }
        instalar(c, link, melhor);
    }

    private static String baixarTexto(String endereco) throws Exception {
        HttpURLConnection con = (HttpURLConnection) new URL(endereco).openConnection();
        con.setConnectTimeout(15000); con.setReadTimeout(20000);
        con.setRequestProperty("Accept", "application/vnd.github+json");
        con.setRequestProperty("User-Agent", "AssisPrintApp");
        if (con.getResponseCode() != 200) { con.disconnect(); throw new Exception("HTTP " + con.getResponseCode()); }
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        try (InputStream in = con.getInputStream()) { byte[] b = new byte[8192]; int n; while ((n = in.read(b)) > 0) buf.write(b, 0, n); }
        con.disconnect();
        return buf.toString("UTF-8");
    }

    private static void instalar(Context c, String link, long versao) throws Exception {
        PackageInstaller pi = c.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams sp = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        sp.setAppPackageName(c.getPackageName());
        if (Build.VERSION.SDK_INT >= 31) sp.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        int id = pi.createSession(sp);
        try (PackageInstaller.Session s = pi.openSession(id)) {
            HttpURLConnection con = (HttpURLConnection) new URL(link).openConnection();   // o GitHub redireciona para o arquivo
            con.setInstanceFollowRedirects(true);
            con.setConnectTimeout(20000); con.setReadTimeout(60000);
            con.setRequestProperty("User-Agent", "AssisPrintApp");
            if (con.getResponseCode() != 200) { con.disconnect(); s.abandon(); return; }
            try (InputStream in = con.getInputStream(); OutputStream out = s.openWrite("app.apk", 0, -1)) {
                byte[] b = new byte[65536]; int n; while ((n = in.read(b)) > 0) out.write(b, 0, n);
                s.fsync(out);
            } finally { con.disconnect(); }
            Intent i = new Intent(c, Retorno.class).setAction(ACAO).putExtra("versao", versao);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            s.commit(PendingIntent.getBroadcast(c, 1, i, flags).getIntentSender());
        } catch (Exception e) { try { pi.abandonSession(id); } catch (Exception ignorado) { } throw e; }
    }

    private static void notificar(Context c, String titulo, String texto, Intent abrir) {
        Avisos.criarCanal(c);
        PendingIntent p = PendingIntent.getActivity(c, NOTIF, abrir, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, Avisos.CANAL) : new Notification.Builder(c);
        b.setSmallIcon(R.drawable.ic_notificacao).setContentTitle(titulo).setContentText(texto)
            .setStyle(new Notification.BigTextStyle().bigText(texto)).setColor(0xFF2B1FB0).setAutoCancel(true).setContentIntent(p);
        try { c.getSystemService(NotificationManager.class).notify(NOTIF, b.build()); } catch (SecurityException e) { /* sem permissão de notificação */ }
    }

    private static void avisarPermissao(Context c) {
        notificar(c, "Atualização do AssisPrint disponível",
            "Toque aqui e ative \"Permitir desta fonte\" para o app se atualizar sozinho daqui em diante.",
            telaPermissao(c).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    /** Resposta do Android sobre a instalação. */
    public static class Retorno extends BroadcastReceiver {
        @Override
        public void onReceive(Context c, Intent i) {
            if (!ACAO.equals(i.getAction())) return;
            int st = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
            if (st == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                // Android antigo: precisa de um toque em "Atualizar"
                Intent confirmar = i.getParcelableExtra(Intent.EXTRA_INTENT);
                if (confirmar == null) return;
                confirmar.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                notificar(c, "Atualização do AssisPrint pronta", "Toque para atualizar o aplicativo (leva poucos segundos).", confirmar);
            }
        }
    }
}
