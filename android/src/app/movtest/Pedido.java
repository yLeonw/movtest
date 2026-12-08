package app.movtest;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Pedidos à internet da versão com tudo dentro do APK. Java puro, para dar para testar no computador.
 * As chaves ficam aqui: a página só conhece nomes de mentira, trocados na hora e só no endereço
 * do dono de cada chave. Assim nenhum pedido consegue levá-las para outro lugar.
 */
class Pedido {
    String gateway = "gateway.apilib.prefeitura.sp.gov.br";
    String olhovivo = "api.olhovivo.sptrans.com.br";
    String tomtom = "api.tomtom.com";
    String esquema = "https";
    final Set<String> hosts = new HashSet<String>(Arrays.asList(
        gateway, olhovivo, tomtom, "rest-emtu.noxxonsat.com.br", "www.sptrans.com.br",
        "dadosabertos.artesp.sp.gov.br", "routing.openstreetmap.de", "photon.komoot.io"));

    private final Map<String, String> chaves = new HashMap<String, String>();

    static class Resposta {
        int status;
        String cookies = "";
        byte[] corpo = new byte[0];
    }

    Pedido(String texto) {
        for (String linha : texto.split("\n")) {
            int i = linha.indexOf('=');
            if (i > 0) chaves.put(linha.substring(0, i), linha.substring(i + 1));
        }
    }

    static String abrirCofre(byte[] a, byte[] b, byte[] iv, byte[] dados) throws Exception {
        byte[] segredo = new byte[a.length];
        for (int i = 0; i < a.length; i++) segredo[i] = (byte) (a[i] ^ b[i]);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(segredo, "AES"), new GCMParameterSpec(128, iv));
        return new String(c.doFinal(dados), "UTF-8");
    }

    /** Quais chaves existem (só os nomes) */
    String tem() {
        StringBuilder s = new StringBuilder();
        if (chaves.containsKey("APILIB_KEY") && chaves.containsKey("APILIB_SECRET")) s.append("apilib,");
        if (chaves.containsKey("SPTRANS_TOKEN")) s.append("token,");
        if (chaves.containsKey("TOMTOM_KEY")) s.append("tomtom,");
        return s.toString();
    }

    private URL conferir(String texto) throws IOException {
        URL u = new URL(texto);
        if (!esquema.equals(u.getProtocol()) || !hosts.contains(u.getHost()) || u.getUserInfo() != null) {
            throw new IOException("endereco nao permitido");
        }
        return u;
    }

    private String comChave(URL u) {
        String s = u.toString();
        if (u.getHost().equals(olhovivo) && chaves.containsKey("SPTRANS_TOKEN")) {
            s = s.replace("token-no-cofre", chaves.get("SPTRANS_TOKEN"));
        }
        if (u.getHost().equals(tomtom) && chaves.containsKey("TOMTOM_KEY")) {
            s = s.replace("tomtom-no-cofre", chaves.get("TOMTOM_KEY"));
        }
        return s;
    }

    /** cabecalhos: nome e valor em linhas alternadas */
    Resposta fazer(String url, String metodo, String cabecalhos, String corpo) throws IOException {
        URL u = conferir(url);
        for (int volta = 0; ; volta++) {
            HttpURLConnection c = (HttpURLConnection) new URL(comChave(u)).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(10000);
            c.setReadTimeout(25000);
            c.setRequestMethod("POST".equals(metodo) ? "POST" : "GET");
            String[] linhas = cabecalhos == null || cabecalhos.length() == 0 ? new String[0] : cabecalhos.split("\n", -1);
            for (int i = 0; i + 1 < linhas.length; i += 2) c.setRequestProperty(linhas[i], linhas[i + 1]);
            if (u.getHost().equals(gateway) && u.getPath().equals("/token") && chaves.containsKey("APILIB_KEY")) {
                String par = chaves.get("APILIB_KEY") + ":" + chaves.get("APILIB_SECRET");
                c.setRequestProperty("authorization", "Basic " + base64(par.getBytes("UTF-8")));
            }
            if ("POST".equals(metodo)) {
                byte[] dados = corpo == null ? new byte[0] : corpo.getBytes("UTF-8");
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(dados.length);
                OutputStream o = c.getOutputStream();
                o.write(dados);
                o.close();
            }
            int status = c.getResponseCode();
            String destino = c.getHeaderField("location");
            if (status >= 300 && status < 400 && destino != null && volta < 3 && !"POST".equals(metodo)) {
                u = conferir(new URL(u, destino).toString());
                c.disconnect();
                continue;
            }
            Resposta r = new Resposta();
            r.status = status;
            StringBuilder cookies = new StringBuilder();
            for (Map.Entry<String, List<String>> e : c.getHeaderFields().entrySet()) {
                if (e.getKey() == null || !e.getKey().equalsIgnoreCase("set-cookie")) continue;
                for (String v : e.getValue()) cookies.append(cookies.length() > 0 ? "\n" : "").append(v);
            }
            r.cookies = cookies.toString();
            InputStream entrada = status >= 400 ? c.getErrorStream() : c.getInputStream();
            if (entrada != null) {
                ByteArrayOutputStream tudo = new ByteArrayOutputStream();
                copiar(entrada, tudo, 20L << 20);
                r.corpo = tudo.toByteArray();
            }
            return r;
        }
    }

    /** Arquivo grande, sem chave nenhuma. Pode ser redirecionado, mas sempre por https. */
    int baixar(String url, OutputStream saida) throws IOException {
        URL u = conferir(url);
        for (int volta = 0; volta < 5; volta++) {
            HttpURLConnection c = (HttpURLConnection) u.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(120000);
            c.setRequestProperty("user-agent", "MovTest/1.0");
            int status = c.getResponseCode();
            String destino = c.getHeaderField("location");
            if (status >= 300 && status < 400 && destino != null) {
                u = new URL(u, destino);
                if (!esquema.equals(u.getProtocol())) throw new IOException("redirecionamento inseguro");
                c.disconnect();
                continue;
            }
            if (status == 200) copiar(c.getInputStream(), saida, 400L << 20);
            return status;
        }
        throw new IOException("redirecionamentos demais");
    }

    private static void copiar(InputStream de, OutputStream para, long maximo) throws IOException {
        byte[] pedaco = new byte[65536];
        long total = 0;
        try {
            for (int n; (n = de.read(pedaco)) > 0; ) {
                total += n;
                if (total > maximo) throw new IOException("resposta grande demais");
                para.write(pedaco, 0, n);
            }
        } finally {
            de.close();
        }
    }

    static String base64(byte[] b) {
        String letras = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        StringBuilder s = new StringBuilder();
        for (int i = 0; i < b.length; i += 3) {
            int n = (b[i] & 255) << 16 | (i + 1 < b.length ? (b[i + 1] & 255) << 8 : 0) | (i + 2 < b.length ? b[i + 2] & 255 : 0);
            s.append(letras.charAt(n >> 18)).append(letras.charAt((n >> 12) & 63));
            s.append(i + 1 < b.length ? letras.charAt((n >> 6) & 63) : '=');
            s.append(i + 2 < b.length ? letras.charAt(n & 63) : '=');
        }
        return s.toString();
    }
}
