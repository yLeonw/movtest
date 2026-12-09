# Mov Test

Rotas de ônibus em São Paulo e região, com os ônibus ao vivo no mapa. Funciona no navegador (computador e celular) e como app Android (APK).

- Rota com até 3 ônibus, indo o mais perto possível do destino. Metrô e trem se você marcar.
- Ônibus da capital (SPTrans) e metropolitanos (EMTU).
- Sua posição ao vivo, lugar marcado segurando o dedo no mapa, Casa, Trabalho e rotas salvas.
- Tela de cada linha: horários, duração, paradas e os ônibus andando no mapa (toque no ônibus mostra a próxima parada).
- Buscar linha pelo número ou nome, "Ônibus perto" e tela do ponto com todas as linhas e os ônibus chegando ao vivo.
- "Ver a rua": abre o Street View do ponto no Google Maps.
- Agendar a saída (até 7 dias): usa a tabela de horários e o trânsito típico do dia e da hora (TomTom, se houver chave; senão uma tabela aproximada de pico).
- Acompanhamento passo a passo e notificações ("hora de sair", "ônibus chegando", "desça na próxima parada").
- Trânsito (TomTom) e avisos das próprias pessoas (acidente, buraco, alagamento...).

## Endereço do site

https://movteste.vercel.app — o APK sem chaves (`android/gerar-apk.sh https://movteste.vercel.app`) abre este site.

Com o Upstash ligado ao projeto (Storage → Upstash), a frota da cidade, os acidentes e o trânsito medido
ficam guardados no banco e são divididos entre todos: a cota das chaves gasta pelo relógio, não pelo número de pessoas.

## Publicar na Vercel (passo a passo)

1. Coloque o projeto num repositório do GitHub (privado serve).
2. Em vercel.com, **Add New → Project**, escolha o repositório, Framework **Other**, e não mude os comandos.
3. Antes do **Deploy**, abra **Environment Variables** e crie as chaves abaixo.
4. Clique em **Deploy**. Demora alguns minutos: ele baixa as linhas, os endereços e os locais.
5. Abra o endereço que a Vercel mostrar (algo como `seu-app.vercel.app`).

| Variável | Para quê | Onde conseguir |
|---|---|---|
| `APILIB_KEY` e `APILIB_SECRET` | ônibus da capital ao vivo | apilib.prefeitura.sp.gov.br/store (assine a API OlhoVivo v2.1) |
| `SPTRANS_TOKEN` | o mesmo, pelo caminho antigo (use um ou outro) | sptrans.com.br/desenvolvedores |
| `TOMTOM_KEY` | trânsito ao vivo (opcional) | developer.tomtom.com |
| `KV_REST_API_URL` e `KV_REST_API_TOKEN` | avisos das pessoas (opcional) | na Vercel: Storage → Upstash Redis → conectar ao projeto (ele cria as duas) |
| `TRANSITO_MINUTOS` | de quanto em quanto tempo buscar acidentes (padrão 15) | opcional |
| `EMTU_AOVIVO` | `0` desliga o GPS da EMTU | opcional |

**No site, as chaves ficam só no servidor.** Quem usa o app não digita nada. Nunca escreva chave no código nem envie ao GitHub, nem "criptografada". Se uma chave apareceu em print ou conversa, gere outra.

Criou ou mudou uma variável depois do deploy? Faça **Redeploy**.

Sem uma chave, só aquela parte fica desligada: o resto funciona.

## App Android (APK)

Dois jeitos de gerar. Os dois pedem Linux com `aapt`, `dalvik-exchange`, `zipalign`, `apksigner`, JDK e um `android.jar` (rode `npm install` antes).

**1. Com tudo dentro (não precisa de site):**

    android/gerar-apk.sh --tudo-dentro ~/.movtest/chaves.env

O arquivo de chaves tem uma por linha (`APILIB_KEY=...`, `APILIB_SECRET=...`, `SPTRANS_TOKEN=...`, `TOMTOM_KEY=...`). Guarde-o **fora** do projeto. Sem ele, o app funciona só com a tabela de horários, sem ônibus ao vivo da capital.

- Na primeira vez o app baixa as linhas e paradas por trás (use Wi-Fi) e depois renova a cada semana. A tela abre na hora; a primeira busca espera o download.
- Não tem nesta versão: avisos de acidente feitos pelas pessoas, locais por perto e busca por número com a base do IBGE (precisam de servidor ou são grandes demais).
- As chaves vão embaralhadas dentro do APK. **Isso só dificulta**: quem tiver o arquivo e insistir consegue tirá-las, gastar a sua cota ou fazer a chave ser bloqueada. Use chaves só deste app, que você possa cancelar, e não espalhe o APK.

**2. Apontando para o site publicado (chaves ficam no servidor):**

    android/gerar-apk.sh seu-app.vercel.app

Mudanças no site chegam sozinhas a esse app. Para abrir para muita gente, é o jeito recomendado.

**Instalar:** mande o `.apk` para o celular, toque nele e permita "instalar de fontes desconhecidas".

O script cria uma chave de assinatura em `~/.movtest/`, fora do projeto. Um APK assinado com outra chave não atualiza o anterior: é preciso desinstalar antes. Para a Play Store ainda faltaria gerar o formato AAB.

## iPhone
Por enquanto: abra o site no Safari e use **Compartilhar → Adicionar à Tela de Início**. Um app de verdade para iPhone precisa de um Mac e da conta de desenvolvedor da Apple.

## Rodar no PC
**Windows:** instale o Node.js (LTS), extraia o .zip e dê dois cliques em `INICIAR.bat`. Não abra o `index.html` direto.

**Na mão** (Node.js 20 ou mais novo):

    npm install
    npm run build      # linhas e paradas (SPTrans, metrô, trem e EMTU)
    npm run enderecos  # busca por número (IBGE, cerca de 177 MB)
    npm run locais     # farmácia, mercado etc.
    npm start          # http://localhost:3000

Chaves no PC: copie `.env.example` para `.env`, ou cole as da SPTrans no próprio site ("Chaves do rastreamento"). Se o download da SPTrans falhar, salve o GTFS como `gtfs.zip` nesta pasta.

## O que saber sobre as notificações
Funcionam com o app aberto ou por um tempo em segundo plano. Com a tela apagada por muito tempo, o Android pode parar o app e o aviso não chega. Resolver isso exige um serviço nativo de localização, que ainda não existe.

## Trânsito e Waze
- O Waze não tem API pública de trânsito. O app mostra o mapa oficial do Waze à parte.
- O trânsito usado no cálculo vem da TomTom, que tem cota grátis mensal. Os atrasos são estimativas: ônibus em corredor pode andar diferente dos carros.
- Os avisos de acidente e buraco no nosso mapa são os feitos por quem usa o app (e os da TomTom), não os do Waze.

## De onde vêm os dados
| Para quê | Serviço | Chave |
|---|---|---|
| GPS e previsão, capital | SPTrans Olho Vivo v2.1 | com chave |
| GPS, EMTU | serviço da rastreadora (rest-emtu.noxxonsat.com.br), **sem documentação oficial** | sem |
| Linhas e paradas | GTFS da SPTrans e da ARTESP (CC BY) | sem |
| Rua e número, capital | Censo 2022 do IBGE (CNEFE) | sem |
| Nome de lugar | Photon (OpenStreetMap) | sem, uso leve |
| Caminho a pé | routing.openstreetmap.de (FOSSGIS) | sem, uso leve |
| Mapa | OpenFreeMap + MapLibre | sem |
| Trânsito | TomTom | com chave |
| Ícones | Phosphor (MIT) | |

## Antes de abrir para muita gente
1. O plano grátis (Hobby) da Vercel é só para uso pessoal, sem fins comerciais.
2. Confira os termos e limites da TomTom, e confirme com a SPTrans o uso comercial.
3. Peça autorização à ARTESP para o GPS da EMTU: o serviço não é documentado e pode parar.
4. A busca por nome e o caminho a pé usam servidores comunitários, feitos para pouco uso.
5. Avisos são anônimos e há só um limite simples contra abuso.
6. Teste com pessoas em bairros diferentes.

## Como ler os tempos
- **ao vivo**: previsão da própria SPTrans.
- **pelo GPS**: calculado pela posição do ônibus.
- **programado**: horário marcado da EMTU, sem GPS no momento. Não considera feriados.
- **a cada N min, pela tabela**: não há ônibus rastreado agora.
- "Passa primeiro" ignora o ônibus que passa antes de dar tempo de chegar no ponto.

## Testes
    npm run build && npm test
