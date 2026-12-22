package br.com.assistech.assisprint;

import android.app.job.JobParameters;
import android.app.job.JobService;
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
 * Roda a cada ~15 minutos (o Android decide o momento exato), mesmo com o app fechado:
 * pergunta ao servidor se há notificações novas para este aparelho e mostra na barra.
 */
public class AvisosJob extends JobService {
    @Override
    public boolean onStartJob(final JobParameters params) {
        new Thread(() -> {
            try { buscar(); } catch (Exception ignorado) { /* tenta de novo na próxima rodada */ }
            jobFinished(params, false);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) { return true; }

    private void buscar() throws Exception {
        Atualizador.verificar(this, false);   // app fechado: aproveita para procurar atualização
        SharedPreferences p = Avisos.prefs(this);
        String token = p.getString("token", null), url = p.getString("url", null), chave = p.getString("chave", null);
        if (token == null || url == null || chave == null || !url.startsWith("https://")) return;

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
        if (con.getResponseCode() != 200) { con.disconnect(); return; }

        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        try (InputStream in = con.getInputStream()) {
            byte[] b = new byte[4096]; int n;
            while ((n = in.read(b)) > 0) buf.write(b, 0, n);
        }
        con.disconnect();
        JSONArray lista = new JSONArray(buf.toString("UTF-8"));
        for (int i = 0; i < lista.length(); i++) {
            JSONObject a = lista.getJSONObject(i);
            Avisos.mostrar(this, a.optString("titulo", "Chamado atualizado"), a.optString("texto", ""),
                a.isNull("chamado_id") ? "" : String.valueOf(a.optLong("chamado_id")));
        }
    }
}
