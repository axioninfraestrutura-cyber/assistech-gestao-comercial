package br.com.assistech.assisprint;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Reserva: roda a cada ~15 minutos (o Android decide o momento exato), mesmo com o app fechado.
 * Garante que o serviço de avisos (AvisosServico, que confere a cada 20 s) continue ligado e
 * pergunta ao servidor se há notificações novas para este aparelho.
 */
public class AvisosJob extends JobService {
    @Override
    public boolean onStartJob(final JobParameters params) {
        AvisosServico.iniciar(this);
        new Thread(() -> {
            Atualizador.verificar(this, false);   // app fechado: aproveita para procurar atualização
            try { buscar(this); } catch (Exception ignorado) { /* tenta de novo na próxima rodada */ }
            jobFinished(params, false);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) { return true; }

    /** Busca as notificações pendentes deste aparelho e mostra na barra. Devolve false se o aparelho não está cadastrado. */
    static synchronized boolean buscar(Context c) throws Exception {
        SharedPreferences p = Avisos.prefs(c);
        String token = p.getString("token", null), url = p.getString("url", null), chave = p.getString("chave", null);
        if (token == null || url == null || chave == null || !url.startsWith("https://")) return false;

        HttpURLConnection con = (HttpURLConnection) new URL(url + "/rest/v1/rpc/notificacoes_pendentes").openConnection();
        con.setRequestMethod("POST");
        con.setConnectTimeout(15000);
        con.setReadTimeout(20000);
        con.setDoOutput(true);
        con.setRequestProperty("apikey", chave);
        con.setRequestProperty("Content-Type", "application/json");
        con.setRequestProperty("Accept", "application/json");
        JSONObject corpo = new JSONObject().put("p_token", token);
        try (OutputStream os = con.getOutputStream()) { os.write(corpo.toString().getBytes(StandardCharsets.UTF_8)); }
        if (con.getResponseCode() != 200) { con.disconnect(); return true; }

        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        try (InputStream in = con.getInputStream()) {
            byte[] b = new byte[4096]; int n;
            while ((n = in.read(b)) > 0) buf.write(b, 0, n);
        }
        con.disconnect();
        JSONArray lista = new JSONArray(buf.toString("UTF-8"));
        for (int i = 0; i < lista.length(); i++) {
            JSONObject a = lista.getJSONObject(i);
            Avisos.mostrar(c, a.optString("titulo", "Chamado atualizado"), a.optString("texto", ""),
                a.isNull("chamado_id") ? "" : String.valueOf(a.optLong("chamado_id")));
        }
        return true;
    }
}
