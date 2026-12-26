package br.com.assistech.assisprint;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

/**
 * App dos técnicos da Assistech: abre a área de chamados do AssisPrint (assisprint/app).
 * Câmera (com a marca de data/hora e logo feita pelo próprio site), galeria, WhatsApp e telefone.
 * As telas vêm do site: toda melhoria publicada chega no app sem reinstalar.
 */
public class MainActivity extends Activity {
    private static final String URL_APP = "https://axioninfraestrutura-cyber.github.io/assistech-gestao-comercial/assisprint/app/";
    private static final String HOST = "axioninfraestrutura-cyber.github.io";
    private static final int PEDIR_CAMERA = 10, ESCOLHER_ARQUIVO = 11, PEDIR_NOTIFICACAO = 12, PEDIR_LOCAL = 13;

    private WebView web;
    private PermissionRequest pedidoCamera;
    private ValueCallback<Uri[]> retornoArquivo;
    private boolean erroCarregando;
    private String gpsPedido;   // modo pedido pelo site enquanto o Android pergunta a permissão
    private android.webkit.GeolocationPermissions.Callback geoRetorno;
    private String geoOrigem;
    private boolean perguntouLocal;   // pergunta a permissão de localização uma vez por abertura do app

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle salvo) {
        super.onCreate(salvo);
        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setGeolocationEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " AssisPrintApp/" + BuildConfigVersao());
        CookieManager.getInstance().setAcceptCookie(true);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                String esquema = u.getScheme() == null ? "" : u.getScheme();
                // páginas do próprio app ficam dentro do app; WhatsApp, telefone, fotos e links de fora abrem no aparelho
                if (esquema.startsWith("http") && HOST.equals(u.getHost()) && u.getPath() != null && u.getPath().contains("/assisprint/app")) return false;
                abrirFora(u);
                return true;
            }
            @Override
            public void onPageStarted(WebView v, String url, Bitmap icone) { erroCarregando = false; paginaAtual = url; }
            @Override
            public void doUpdateVisitedHistory(WebView v, String url, boolean recarregou) { paginaAtual = url; }
            @Override
            public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError e) {
                if (req.isForMainFrame() && !erroCarregando) { erroCarregando = true; mostrarSemInternet(); }
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            // localização pedida pela tela (refazer a rota a partir de onde o motorista está)
            @Override
            public void onGeolocationPermissionsShowPrompt(String origem, android.webkit.GeolocationPermissions.Callback cb) {
                if (!origem.contains(HOST)) { cb.invoke(origem, false, false); return; }
                if (GpsServico.temPermissao(MainActivity.this)) { cb.invoke(origem, true, false); return; }
                geoRetorno = cb; geoOrigem = origem;
                runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, PEDIR_LOCAL));
            }
            @Override
            public void onPermissionRequest(final PermissionRequest req) {
                runOnUiThread(() -> {
                    if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                        req.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                    } else {
                        pedidoCamera = req;
                        requestPermissions(new String[]{Manifest.permission.CAMERA}, PEDIR_CAMERA);
                    }
                });
            }
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> retorno, FileChooserParams params) {
                if (retornoArquivo != null) retornoArquivo.onReceiveValue(null);
                retornoArquivo = retorno;
                // o site diz o que aceita (accept="image/*" ou "video/*"); vídeo: galeria ou gravar na hora
                boolean video = false;
                for (String t : params.getAcceptTypes()) if (t != null && t.startsWith("video")) video = true;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType(video ? "video/*" : "image/*");
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                Intent escolha = Intent.createChooser(i, video ? "Escolher ou gravar vídeo" : "Escolher foto");
                if (video && checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    Intent gravar = new Intent(android.provider.MediaStore.ACTION_VIDEO_CAPTURE);
                    gravar.putExtra(android.provider.MediaStore.EXTRA_DURATION_LIMIT, 60);
                    gravar.putExtra(android.provider.MediaStore.EXTRA_VIDEO_QUALITY, 0);
                    escolha.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{gravar});
                }
                try { startActivityForResult(escolha, ESCOLHER_ARQUIVO); }
                catch (ActivityNotFoundException e) { retornoArquivo = null; return false; }
                return true;
            }
        });

        // ponte com o site: notificações na barra do Android (só responde às páginas do próprio app)
        web.addJavascriptInterface(new Ponte(), "AssisPrintNativo");
        Avisos.criarCanal(this);
        // Android 13+: pede logo ao abrir a permissão de mostrar avisos na barra (chamado direcionado, atualizações)
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, PEDIR_NOTIFICACAO);

        String ch = chamadoDo(getIntent());
        if (ch != null) web.loadUrl(URL_APP + "#/chamado?id=" + ch + "&aviso=1");
        else if (salvo != null) web.restoreState(salvo);
        else web.loadUrl(URL_APP);
    }

    private static String chamadoDo(Intent i) {
        String ch = i == null ? null : i.getStringExtra("chamado");
        return ch != null && ch.matches("\\d{1,9}") ? ch : null;
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        String ch = chamadoDo(i);
        if (ch != null) web.evaluateJavascript("location.hash='#/chamado?id=" + ch + "'", null);
    }

    private volatile String paginaAtual = "";

    private boolean paginaDoApp() {
        Uri u = Uri.parse(paginaAtual == null ? "" : paginaAtual);
        return "https".equals(u.getScheme()) && HOST.equals(u.getHost()) && u.getPath() != null && u.getPath().contains("/assisprint/app");
    }

    /** Métodos chamados pelo site (window.AssisPrintNativo). */
    private class Ponte {
        @JavascriptInterface
        public void registrar(String token, String url, String chave) {
            if (!paginaDoApp() || token == null || token.length() < 64 || url == null || !url.startsWith("https://")) return;
            Avisos.registrar(getApplicationContext(), token, url, chave);
            String gm = Avisos.prefs(getApplicationContext()).getString("gps_modo", null);
            if (gm != null) GpsServico.iniciar(getApplicationContext(), gm);
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
                runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, PEDIR_NOTIFICACAO));
        }
        @JavascriptInterface
        public void notificar(String id, String titulo, String texto, String chamado) {
            if (paginaDoApp()) Avisos.mostrar(getApplicationContext(), titulo, texto, chamado);
        }
        @JavascriptInterface
        public void limpar(String chamado) { if (paginaDoApp()) Avisos.limpar(getApplicationContext(), chamado); }
        @JavascriptInterface
        public void limparTudo() { if (paginaDoApp()) Avisos.limparTudo(getApplicationContext()); }
        @JavascriptInterface
        public void sair() { if (paginaDoApp()) Avisos.sair(getApplicationContext()); }
        // localização em segundo plano: "trabalho" (a cada minuto) ou "rota" (entrega em andamento, a cada 15 s)
        @JavascriptInterface
        public void gpsLigar(String modo) {
            if (!paginaDoApp()) return;
            if (GpsServico.temPermissao(getApplicationContext())) { GpsServico.iniciar(getApplicationContext(), modo); return; }
            Avisos.prefs(getApplicationContext()).edit().putString("gps_modo", "rota".equals(modo) ? "rota" : "trabalho").apply();
            if (perguntouLocal) return;
            perguntouLocal = true; gpsPedido = modo;
            runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, PEDIR_LOCAL));
        }
        @JavascriptInterface
        public void gpsDesligar() { if (paginaDoApp()) GpsServico.parar(getApplicationContext()); }
        // Relatório de atendimento: abre a impressão do Android (imprimir ou "Salvar como PDF")
        @JavascriptInterface
        public void imprimir(String titulo) {
            if (!paginaDoApp()) return;
            final String nome = titulo == null || titulo.trim().isEmpty() ? "Relatorio AssisPrint" : titulo.replaceAll("[^\\p{L}\\p{N} _.-]", "").trim();
            runOnUiThread(() -> {
                try {
                    android.print.PrintManager pm = (android.print.PrintManager) getSystemService(PRINT_SERVICE);
                    pm.print(nome, web.createPrintDocumentAdapter(nome),
                        new android.print.PrintAttributes.Builder().setMediaSize(android.print.PrintAttributes.MediaSize.ISO_A4).build());
                } catch (Exception e) { Toast.makeText(MainActivity.this, "Não foi possível abrir a impressão", Toast.LENGTH_LONG).show(); }
            });
        }
    }

    private String BuildConfigVersao() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception e) { return "1"; }
    }

    private void abrirFora(Uri u) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, u)); }
        catch (ActivityNotFoundException e) { Toast.makeText(this, "Nenhum app para abrir este link", Toast.LENGTH_SHORT).show(); }
    }

    private void mostrarSemInternet() {
        String html = "<html><head><meta name='viewport' content='width=device-width,initial-scale=1'></head>"
            + "<body style='font-family:sans-serif;background:#1E1A78;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center'>"
            + "<div><h2>Sem internet</h2><p>Verifique a conexão e toque para tentar de novo.</p>"
            + "<button onclick=\"location.href='" + URL_APP + "'\" style='padding:14px 28px;border-radius:12px;border:0;font-size:17px'>Tentar de novo</button></div></body></html>";
        web.loadDataWithBaseURL(URL_APP, html, "text/html", "utf-8", null);
    }

    @Override
    public void onRequestPermissionsResult(int codigo, String[] perms, int[] resultados) {
        if (codigo == PEDIR_LOCAL) {
            boolean ok = GpsServico.temPermissao(this);
            if (geoRetorno != null) { geoRetorno.invoke(geoOrigem, ok, false); geoRetorno = null; }
            if (ok && gpsPedido != null) GpsServico.iniciar(getApplicationContext(), gpsPedido);
            else if (!ok && gpsPedido != null) Toast.makeText(this, "Sem permissão de localização. Libere em Configurações > Apps > AssisPrint Técnicos > Localização.", Toast.LENGTH_LONG).show();
            gpsPedido = null;
            return;
        }
        if (codigo == PEDIR_CAMERA && pedidoCamera != null) {
            if (resultados.length > 0 && resultados[0] == PackageManager.PERMISSION_GRANTED)
                pedidoCamera.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            else {
                pedidoCamera.deny();
                Toast.makeText(this, "Sem permissão da câmera. Libere em Configurações > Apps > AssisPrint Técnicos.", Toast.LENGTH_LONG).show();
            }
            pedidoCamera = null;
        }
    }

    @Override
    protected void onActivityResult(int codigo, int resultado, Intent dados) {
        if (codigo == ESCOLHER_ARQUIVO && retornoArquivo != null) {
            Uri[] uris = null;
            if (resultado == RESULT_OK && dados != null) {
                if (dados.getClipData() != null) {
                    int n = dados.getClipData().getItemCount();
                    uris = new Uri[n];
                    for (int k = 0; k < n; k++) uris[k] = dados.getClipData().getItemAt(k).getUri();
                } else if (dados.getData() != null) uris = new Uri[]{dados.getData()};
            }
            retornoArquivo.onReceiveValue(uris);
            retornoArquivo = null;
            return;
        }
        super.onActivityResult(codigo, resultado, dados);
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack(); else super.onBackPressed();
    }

    @Override
    protected void onSaveInstanceState(Bundle estado) { super.onSaveInstanceState(estado); web.saveState(estado); }

    @Override
    protected void onResume() {
        super.onResume(); web.onResume(); Atualizador.emUso = true;
        AvisosServico.iniciar(this);   // avisos na hora, também com o app fechado
        if (!pedirBateria()) pedirPermissaoAtualizar();
    }

    // Uma vez: pede para o Android não "economizar bateria" no AssisPrint (senão o aviso pode atrasar com a tela apagada)
    @SuppressLint("BatteryLife")
    private boolean pedirBateria() {
        android.os.PowerManager pm = getSystemService(android.os.PowerManager.class);
        if (Avisos.prefs(this).getString("token", null) == null || pm.isIgnoringBatteryOptimizations(getPackageName())) return false;
        android.content.SharedPreferences p = getSharedPreferences("atualizacao", MODE_PRIVATE);
        if (p.getBoolean("pediu_bateria", false)) return false;
        p.edit().putBoolean("pediu_bateria", true).apply();
        try { startActivity(new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()))); return true; }
        catch (Exception e) { return false; }
    }

    @Override
    protected void onPause() {
        web.onPause(); CookieManager.getInstance().flush();
        // ao sair do app (nunca no meio de um atendimento) procura a versão nova e instala por cima
        Atualizador.emUso = false; Atualizador.verificar(this, false);
        super.onPause();
    }

    // Uma vez: pede a permissão "Instalar apps desta fonte" para o app conseguir se atualizar sozinho
    private void pedirPermissaoAtualizar() {
        if (Atualizador.podeInstalar(this)) return;
        android.content.SharedPreferences p = getSharedPreferences("atualizacao", MODE_PRIVATE);
        if (p.getBoolean("pediu", false)) return;
        p.edit().putBoolean("pediu", true).apply();
        new android.app.AlertDialog.Builder(this)
            .setTitle("Atualização automática")
            .setMessage("Para o AssisPrint se atualizar sozinho (sem baixar o APK de novo), ative \"Permitir desta fonte\" na próxima tela.")
            .setPositiveButton("Ativar", (d, w) -> { try { startActivity(Atualizador.telaPermissao(this)); } catch (Exception ignorado) { } })
            .setNegativeButton("Agora não", null)
            .show();
    }
}
