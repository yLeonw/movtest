package app.movtest;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.util.Base64;
import android.view.WindowManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Janela do app, mais o que o navegador não dá: notificações, compartilhar e tela sempre ligada.
 * Dois jeitos de gerar:
 *   - aponta para o site publicado (as chaves ficam no servidor);
 *   - com tudo dentro (pasta assets/www): o celular faz o papel do servidor.
 * Compilado contra a API 23, por isso o que é mais novo é chamado por reflexão.
 */
public class Principal extends Activity {
    private static final int PEDIDO_LOCAL = 1, PEDIDO_AVISO = 2;
    private static final String CANAL = "viagem", PERMISSAO_AVISO = "android.permission.POST_NOTIFICATIONS";

    private WebView tela;
    private Uri endereco;
    private AlertDialog janela;
    private final List<GeolocationPermissions.Callback> esperandoLocal = new ArrayList<GeolocationPermissions.Callback>();
    private String origemLocal;

    // só na versão com tudo dentro
    private static final String LOCAL = "movtest.local";
    private boolean autonomo, fechado;
    private Pedido pedido;
    private final Map<Integer, byte[]> respostas = new ConcurrentHashMap<Integer, byte[]>();
    private final ExecutorService fila = Executors.newFixedThreadPool(6);

    @Override
    protected void onCreate(Bundle salvo) {
        super.onCreate(salvo);
        getWindow().setStatusBarColor(0xFF232227);
        criarCanal();

        tela = new WebView(this);
        WebSettings s = tela.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setGeolocationEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        // a página não amplia com dois dedos: quem dá zoom é o mapa
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setUserAgentString(s.getUserAgentString() + " MovTestApp/1.0");
        tela.addJavascriptInterface(new Ponte(), "MovTestApp");
        tela.setWebViewClient(new Paginas());
        tela.setWebChromeClient(new Permissoes());
        setContentView(tela);

        // barra do celular no amarelo da Mov, com ícones escuros
        getWindow().setStatusBarColor(0xFFFFC800);
        getWindow().getDecorView().setSystemUiVisibility(android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);

        autonomo = temArquivo("www/index.html");
        if (autonomo) {
            String chaves = "";
            try {
                chaves = Pedido.abrirCofre(Cofre.A, Cofre.B, Cofre.IV, Cofre.DADOS);
            } catch (Exception e) {
                android.util.Log.w("MovTest", "cofre", e);
            }
            pedido = new Pedido(chaves);
            endereco = Uri.parse("https://" + LOCAL + "/");
        } else {
            String texto = getSharedPreferences("app", MODE_PRIVATE).getString("endereco", getString(R.string.endereco_padrao));
            endereco = conferir(texto);
        }
        if (endereco == null) pedirEndereco(null);
        else tela.loadUrl(endereco.toString());
    }

    /** Só aceita endereço https com nome de site */
    private static Uri conferir(String texto) {
        if (texto == null) return null;
        String t = texto.trim();
        if (t.length() == 0) return null;
        if (!t.contains("://")) t = "https://" + t;
        Uri u = Uri.parse(t);
        if (!"https".equalsIgnoreCase(u.getScheme()) || u.getHost() == null || !u.getHost().contains(".")) return null;
        return Uri.parse("https://" + u.getAuthority() + "/");
    }

    private boolean doApp(Uri u) {
        return endereco != null && "https".equalsIgnoreCase(u.getScheme()) && endereco.getHost().equalsIgnoreCase(u.getHost());
    }

    private void pedirEndereco(String erro) {
        if (isFinishing() || (janela != null && janela.isShowing())) return;
        final EditText campo = new EditText(this);
        campo.setSingleLine(true);
        campo.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        campo.setHint("seu-app.vercel.app");
        if (endereco != null) campo.setText(endereco.getHost());
        AlertDialog.Builder b = new AlertDialog.Builder(this)
            .setTitle("Endereço do Mov Test")
            .setMessage(erro != null ? erro : "Digite o endereço do site publicado.")
            .setView(campo)
            .setCancelable(false)
            .setPositiveButton("Abrir", new DialogInterface.OnClickListener() {
                public void onClick(DialogInterface d, int qual) {
                    final Uri novo = conferir(campo.getText().toString());
                    tela.post(new Runnable() {
                        public void run() {
                            if (novo == null) { pedirEndereco("Esse endereço não parece certo. Exemplo: seu-app.vercel.app"); return; }
                            endereco = novo;
                            getSharedPreferences("app", MODE_PRIVATE).edit().putString("endereco", novo.toString()).apply();
                            tela.loadUrl(novo.toString());
                        }
                    });
                }
            });
        if (endereco != null) {
            b.setNeutralButton("Tentar de novo", new DialogInterface.OnClickListener() {
                public void onClick(DialogInterface d, int qual) { tela.loadUrl(endereco.toString()); }
            });
        }
        janela = b.show();
    }

    private void abrirFora(Uri u) {
        if (!"https".equalsIgnoreCase(u.getScheme())) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (ActivityNotFoundException e) {
            // aparelho sem navegador: não há o que fazer
        }
    }

    private class Paginas extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView v, String url) {
            Uri u = Uri.parse(url);
            if (doApp(u)) return false;
            abrirFora(u);
            return true;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest p) {
            Uri u = p.getUrl();
            if (!autonomo || !LOCAL.equals(u.getHost())) return null;
            return servir(u);
        }

        @Override
        public void onReceivedError(WebView v, int codigo, String descricao, String url) {
            if (!autonomo) pedirEndereco("Não consegui abrir o app. Confira a internet e o endereço.");
        }

        @Override
        public void onReceivedHttpError(WebView v, WebResourceRequest pedido, WebResourceResponse resposta) {
            if (!autonomo && pedido.isForMainFrame()) pedirEndereco("O site respondeu com erro " + resposta.getStatusCode() + ". Confira o endereço.");
        }
    }

    private boolean temArquivo(String nome) {
        try {
            getAssets().open(nome).close();
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    /** Entrega à página os arquivos de dentro do APK, as linhas baixadas e as imagens do trânsito */
    private WebResourceResponse servir(Uri u) {
        try {
            String caminho = u.getPath();
            if (caminho == null || caminho.equals("/") || caminho.length() == 0) caminho = "/index.html";
            if (caminho.contains("..")) return naoAchou();
            if (caminho.equals("/api/transito")) {
                String q = u.getQueryParameter("quadro");
                if (q == null || !q.matches("\\d{1,2}/\\d{1,6}/\\d{1,6}") || !pedido.tem().contains("tomtom")) return naoAchou();
                Pedido.Resposta r = pedido.fazer("https://api.tomtom.com/traffic/map/4/tile/flow/relative0/" + q + ".png?key=tomtom-no-cofre", "GET", "", null);
                return r.status == 200 ? new WebResourceResponse("image/png", null, new ByteArrayInputStream(r.corpo)) : naoAchou();
            }
            if (caminho.startsWith("/resposta/")) {
                byte[] corpo = respostas.remove(Integer.valueOf(caminho.substring(10)));
                return corpo == null ? naoAchou() : new WebResourceResponse("application/octet-stream", null, new ByteArrayInputStream(corpo));
            }
            if (caminho.startsWith("/dados/")) {
                File f = arquivoBaixado(caminho.substring(7));
                return f != null && f.exists() ? new WebResourceResponse("application/zip", null, new FileInputStream(f)) : naoAchou();
            }
            return new WebResourceResponse(tipo(caminho), "utf-8", getAssets().open("www" + caminho));
        } catch (IOException e) {
            return naoAchou();
        } catch (NumberFormatException e) {
            return naoAchou();
        }
    }

    private static WebResourceResponse naoAchou() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Nao encontrado",
            new HashMap<String, String>(), new ByteArrayInputStream(new byte[0]));
    }

    private static String tipo(String caminho) {
        if (caminho.endsWith(".html")) return "text/html";
        if (caminho.endsWith(".js")) return "text/javascript";
        if (caminho.endsWith(".css")) return "text/css";
        if (caminho.endsWith(".svg")) return "image/svg+xml";
        if (caminho.endsWith(".png")) return "image/png";
        if (caminho.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }

    private File arquivoBaixado(String nome) {
        return nome.equals("sptrans.zip") || nome.equals("emtu.zip") ? new File(getCacheDir(), nome) : null;
    }

    /** Avisa a página que há resposta (window.__movtest); o conteúdo ela busca em /resposta/<id> */
    private void entregar(int id, int status, String cookies, byte[] motivo) {
        final String codigo = "window.__movtest&&window.__movtest(" + id + "," + status + ",'"
            + Base64.encodeToString(utf8(cookies), Base64.NO_WRAP) + "','"
            + Base64.encodeToString(motivo, Base64.NO_WRAP) + "')";
        runOnUiThread(new Runnable() {
            public void run() { if (!fechado) tela.evaluateJavascript(codigo, null); }
        });
    }

    private static byte[] utf8(String s) {
        try {
            return s.getBytes("UTF-8");
        } catch (java.io.UnsupportedEncodingException e) {
            return new byte[0];
        }
    }

    /** Só o nome do tipo do erro: a mensagem completa poderia trazer o endereço com a chave */
    private static byte[] motivo(Exception e) {
        String nome = e.getClass().getSimpleName();
        return utf8(nome.startsWith("SSL") ? "CERT " + nome : nome);
    }

    private class Permissoes extends WebChromeClient {
        @Override
        public void onGeolocationPermissionsShowPrompt(String origem, GeolocationPermissions.Callback resposta) {
            if (!doApp(Uri.parse(origem))) {
                resposta.invoke(origem, false, false);
            } else if (temLocal()) {
                resposta.invoke(origem, true, false);
            } else {
                origemLocal = origem;
                esperandoLocal.add(resposta);
                if (esperandoLocal.size() == 1) {
                    requestPermissions(new String[] { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, PEDIDO_LOCAL);
                }
            }
        }
    }

    private boolean temLocal() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int pedido, String[] nomes, int[] respostas) {
        if (pedido != PEDIDO_LOCAL) return;
        boolean liberou = temLocal();
        for (GeolocationPermissions.Callback c : esperandoLocal) c.invoke(origemLocal, liberou, false);
        esperandoLocal.clear();
    }

    private void criarCanal() {
        if (Build.VERSION.SDK_INT < 26) return;
        try {
            Class<?> tipo = Class.forName("android.app.NotificationChannel");
            Object canal = tipo.getConstructor(String.class, CharSequence.class, int.class)
                .newInstance(CANAL, "Avisos da viagem", 4 /* importância alta */);
            tipo.getMethod("enableVibration", boolean.class).invoke(canal, true);
            NotificationManager.class.getMethod("createNotificationChannel", tipo)
                .invoke(getSystemService(Context.NOTIFICATION_SERVICE), canal);
        } catch (Exception e) {
            android.util.Log.w("MovTest", "canal de notificação", e);
        }
    }

    private boolean liberouAviso() {
        return Build.VERSION.SDK_INT < 33 || checkSelfPermission(PERMISSAO_AVISO) == PackageManager.PERMISSION_GRANTED;
    }

    private void mostrarAviso(String id, String titulo, String texto) {
        if (!liberouAviso()) return;
        try {
            Intent abrir = new Intent(this, Principal.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent toque = PendingIntent.getActivity(this, 0, abrir, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification.Builder b = new Notification.Builder(this)
                .setSmallIcon(R.drawable.aviso)
                .setContentTitle(titulo)
                .setContentText(texto)
                .setStyle(new Notification.BigTextStyle().bigText(texto))
                .setColor(0xFF232227)
                .setPriority(Notification.PRIORITY_HIGH)
                .setDefaults(Notification.DEFAULT_ALL)
                .setAutoCancel(true)
                .setContentIntent(toque);
            if (Build.VERSION.SDK_INT >= 26) Notification.Builder.class.getMethod("setChannelId", String.class).invoke(b, CANAL);
            ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE)).notify(id, 1, b.build());
        } catch (Exception e) {
            android.util.Log.w("MovTest", "notificação", e);
        }
    }

    /** O que a página pode pedir (window.MovTestApp). Roda fora da linha principal. */
    private class Ponte {
        @JavascriptInterface
        public String chaves() { return autonomo ? pedido.tem() : ""; }

        @JavascriptInterface
        public void pedir(final int id, final String url, final String metodo, final String cabecalhos, final String corpo) {
            if (!autonomo) return;
            fila.execute(new Runnable() {
                public void run() {
                    try {
                        Pedido.Resposta r = pedido.fazer(url, metodo, cabecalhos, corpo);
                        respostas.put(id, r.corpo);
                        entregar(id, r.status, r.cookies, new byte[0]);
                    } catch (Exception e) {
                        entregar(id, 0, "", motivo(e));
                    }
                }
            });
        }

        @JavascriptInterface
        public void baixar(final int id, final String url, final String nome) {
            if (!autonomo) return;
            fila.execute(new Runnable() {
                public void run() {
                    File destino = arquivoBaixado(nome);
                    if (destino == null) return;
                    File parte = new File(destino.getPath() + ".parte");
                    try {
                        OutputStream saida = new FileOutputStream(parte);
                        int status;
                        try {
                            status = pedido.baixar(url, saida);
                        } finally {
                            saida.close();
                        }
                        if (status == 200 && !parte.renameTo(destino)) throw new IOException("sem espaco");
                        entregar(id, status, "", new byte[0]);
                    } catch (Exception e) {
                        entregar(id, 0, "", motivo(e));
                    } finally {
                        parte.delete();
                    }
                }
            });
        }

        @JavascriptInterface
        public boolean podeNotificar() { return liberouAviso(); }

        @JavascriptInterface
        public void pedirNotificacao() {
            runOnUiThread(new Runnable() {
                public void run() { if (!liberouAviso()) requestPermissions(new String[] { PERMISSAO_AVISO }, PEDIDO_AVISO); }
            });
        }

        @JavascriptInterface
        public void notificar(final String id, final String titulo, final String texto) {
            runOnUiThread(new Runnable() {
                public void run() { mostrarAviso(id, titulo, texto); }
            });
        }

        @JavascriptInterface
        public void compartilhar(final String texto) {
            runOnUiThread(new Runnable() {
                public void run() {
                    Intent i = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, texto);
                    startActivity(Intent.createChooser(i, "Compartilhar rota"));
                }
            });
        }

        @JavascriptInterface
        public void abrir(final String url) {
            runOnUiThread(new Runnable() {
                public void run() { abrirFora(Uri.parse(url)); }
            });
        }

        @JavascriptInterface
        public void manterTelaLigada(final boolean ligada) {
            runOnUiThread(new Runnable() {
                public void run() {
                    if (ligada) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (tela.canGoBack()) tela.goBack();
        else moveTaskToBack(true);
    }

    @Override
    protected void onDestroy() {
        fechado = true;
        fila.shutdownNow();
        tela.destroy();
        super.onDestroy();
    }
}
