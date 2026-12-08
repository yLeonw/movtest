#!/usr/bin/env bash
# Gera o APK sem Android Studio. Dois jeitos:
#   ./gerar-apk.sh seu-app.vercel.app        aponta para o site publicado (chaves no servidor)
#   ./gerar-apk.sh --tudo-dentro [chaves]    não precisa de site; [chaves] é um arquivo NOME=valor
# No primeiro, sem o endereço o app pergunta na primeira vez que abrir.
# No segundo, as chaves vão embaralhadas dentro do APK: quem insistir consegue extraí-las.
# Precisa de: aapt, dalvik-exchange (dx), zipalign, apksigner, JDK e um android.jar (ANDROID_JAR).
set -euo pipefail
aqui="$(cd "$(dirname "$0")" && pwd)"
endereco="${1:-}"
tudo_dentro=""; arquivo_chaves=""
if [ "$endereco" = "--tudo-dentro" ]; then
  tudo_dentro=1; endereco=""; arquivo_chaves="${2:-}"
  if [ -n "$arquivo_chaves" ] && [ ! -f "$arquivo_chaves" ]; then echo "Não achei $arquivo_chaves" >&2; exit 1; fi
fi
ANDROID_JAR="${ANDROID_JAR:-/usr/lib/android-sdk/platforms/android-23/android.jar}"
saida="${SAIDA:-$aqui/mov-test.apk}"
# a chave de assinatura fica FORA do projeto; guarde-a para poder atualizar o app sem desinstalar
chave="${KEYSTORE:-$HOME/.movtest/movtest.keystore}"
senha_arquivo="$(dirname "$chave")/senha.txt"

if [ -n "$endereco" ] && ! [[ "$endereco" =~ ^(https://)?[A-Za-z0-9.-]+/?$ ]]; then
  echo "Endereço inválido: use algo como seu-app.vercel.app" >&2; exit 1
fi

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
cp -r "$aqui/res" "$tmp/res"
mkdir -p "$tmp/res/values"
printf '<?xml version="1.0" encoding="utf-8"?>\n<resources><string name="endereco_padrao">%s</string></resources>\n' "$endereco" > "$tmp/res/values/endereco.xml"
mkdir -p "$tmp/gen" "$tmp/classes" "$tmp/assets" "$tmp/cofre"
if [ -n "$tudo_dentro" ]; then node "$aqui/../app/montar-www.mjs" "$tmp/assets/www"; fi
node "$aqui/../app/gerar-cofre.mjs" ${arquivo_chaves:+"$arquivo_chaves"} > "$tmp/cofre/Cofre.java"

aapt package -f -m -J "$tmp/gen" -M "$aqui/AndroidManifest.xml" -S "$tmp/res" -I "$ANDROID_JAR"
javac -nowarn -encoding utf-8 -source 8 -target 8 -bootclasspath "$ANDROID_JAR" -d "$tmp/classes" \
  "$tmp/gen/app/movtest/R.java" "$tmp/cofre/Cofre.java" "$aqui"/src/app/movtest/*.java
"${DX:-dalvik-exchange}" --dex --output="$tmp/classes.dex" "$tmp/classes"
aapt package -f -0 arsc -M "$aqui/AndroidManifest.xml" -S "$tmp/res" -A "$tmp/assets" -I "$ANDROID_JAR" -F "$tmp/sem-assinar.apk"
(cd "$tmp" && aapt add sem-assinar.apk classes.dex > /dev/null)
zipalign -f -p 4 "$tmp/sem-assinar.apk" "$tmp/alinhado.apk"

if [ ! -f "$chave" ]; then
  mkdir -p "$(dirname "$chave")"; chmod 700 "$(dirname "$chave")"
  (umask 077; head -c 24 /dev/urandom | base64 | tr -d '/+=' > "$senha_arquivo")
  keytool -genkeypair -keystore "$chave" -storepass:file "$senha_arquivo" -keypass:file "$senha_arquivo" \
    -alias movtest -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Mov Test" > /dev/null 2>&1
  echo "Criei a chave de assinatura em $chave"
fi
apksigner sign --ks "$chave" --ks-pass "file:$senha_arquivo" --out "$saida" "$tmp/alinhado.apk"
rm -f "$saida.idsig"
echo "APK pronto: $saida"
