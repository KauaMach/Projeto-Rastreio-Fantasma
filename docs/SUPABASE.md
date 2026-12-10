# Fantasmão na nuvem: passo a passo (Supabase, grátis e sem cartão)

Depois deste guia você terá: o ESP32 mandando posições para a nuvem, o app web publicado com link fixo,
o app Android com alerta de chegada e widget, tudo **sem notebook ligado** e **sem pagar nada**.

```
ESP32 --HTTPS--> Supabase (função "ingest" + banco) --tempo real--> app web (link público)
                                   |                             --> app Android
                                   +--> alerta --> Expo Push --> FCM --> notificação
```

**Tempo estimado:** 40 min para ESP32 + web; mais 30 min para o app Android (a maior parte é esperar o build).

| Passo | O que é | Obrigatório? |
|---|---|---|
| 1–3 | Conta, projeto, ferramentas | sim |
| 4–6 | Banco, chave do ESP32, funções | sim |
| 7–8 | Usuário admin e a rota | sim |
| 9 | Teste com `curl` | recomendado |
| 10 | Publicar o app web | sim (para o web) |
| 11 | Configurar o ESP32 | sim (para o campo) |
| 12 | App Android | opcional |
| 13 | Firebase + EAS (notificações) | opcional (só para alertas) |

---

## 1. Criar a conta e o projeto

1. Acesse **https://supabase.com** → **Start your project** → entre com o **GitHub** (ou e-mail). Não pede cartão.
2. **New project**:
   - **Name:** `fantasmao`
   - **Database Password:** clique em *Generate a password* e **guarde** (você usa no passo 3).
   - **Region:** `South America (São Paulo)` (menor latência).
   - Plano: **Free**.
3. Espere ~2 min até o projeto ficar pronto.

## 2. Anotar as chaves

No painel: **Project Settings → API** (ou *API Keys*). Anote:

| Nome | Para quê | Pode ser pública? |
|---|---|---|
| **Project URL** (`https://xxxxxxxx.supabase.co`) | endereço do projeto | sim |
| **anon** (JWT, começa com `eyJ…`) **ou** **publishable** (`sb_publishable_…`) | web e app Android (só leitura) | **sim**, é feita para ir no app |
| **service_role** / **secret** | ferramentas do seu computador | **NÃO!** ignora toda a segurança. Nunca no app, no web, no git |

O trecho `xxxxxxxx` da URL é o **project ref** (usado no passo 3).

## 3. Instalar as ferramentas e ligar ao projeto

Precisa de **Node.js 20+** (`node -v`) e **Python 3.10+**. Na pasta do projeto:

```bash
npx supabase@latest login                     # abre o navegador; autorize
npx supabase@latest link --project-ref xxxxxxxx   # pede a senha do banco (passo 1)
```

> Dica: para não repetir `@latest`, use sempre `npx supabase …`. No Windows o comando é o mesmo no PowerShell.

Crie também o arquivo `.env` (para os scripts Python; ele já está no `.gitignore`):

```bash
cp .env.example .env
# edite o .env: SUPABASE_URL=https://xxxxxxxx.supabase.co   e   SUPABASE_SERVICE_KEY=<a service_role>
pip install -r requirements-dev.txt
```

## 4. Criar as tabelas

```bash
npx supabase db push
```

Responda `Y`. Isso aplica `supabase/migrations/20260101000000_init.sql`: cria `route`, `vehicle_state`, `fixes`,
`alerts`, `admins`, liga a segurança (RLS) e ativa o tempo real.

**Sem a CLI?** Abra **SQL Editor → New query**, cole o conteúdo do arquivo `.sql` e clique **Run**.

✅ **Conferir:** *Table Editor* mostra as 5 tabelas. Em *Database → Publications → supabase_realtime*, `route` e
`vehicle_state` aparecem marcadas.

## 5. Criar a chave do ESP32

O ESP32 não faz login; ele prova quem é com uma chave secreta compartilhada (`INGEST_KEY`). Gere uma e guarde:

```bash
openssl rand -hex 24          # Windows sem openssl: use qualquer senha longa de 32+ letras/números
npx supabase secrets set INGEST_KEY=COLE_A_CHAVE_AQUI
```

Você vai colocar **a mesma chave** no `config.h` do ESP32 (passo 11).

## 6. Publicar as funções

```bash
npx supabase functions deploy
```

Isso publica `ingest` (recebe do ESP32), `alerts` (alertas do app) e `save-route` (editor de rota). A configuração
de segurança de cada uma está em `supabase/config.toml`.

> Se aparecer erro sobre **Docker**: `npx supabase functions deploy --use-api`.

✅ **Conferir:** painel → **Edge Functions** lista as três funções como *Active*.

## 7. Criar o usuário administrador

Só ele poderá editar a rota em `admin.html`.

1. Painel → **Authentication → Users → Add user → Create new user**. Informe **seu e-mail** e uma **senha**,
   marque *Auto Confirm User*.
2. **Authentication → Sign In / Providers → Email**: desligue **Allow new users to sign up** (ninguém mais cria conta).
3. **SQL Editor** → rode (e-mail em **minúsculas**):
   ```sql
   insert into admins (email) values ('seu@email.com');
   ```

## 8. Enviar a rota

```bash
python tools/push_route.py
```

Mostra `Rota válida: 1850 m, 6 paradas` e `Rota enviada ao Supabase`. (O `route.json` do projeto tem coordenadas
**aproximadas**: depois do teste em campo, ajuste no editor web ou rode `calibrate.py` + `push_route.py` de novo.)

## 9. Testar o recebimento (sem ESP32)

Troque `xxxxxxxx` e `SUA_CHAVE`:

```bash
# deve responder {"ok":true,"received":1,"rejected":{}}
curl -s -X POST https://xxxxxxxx.supabase.co/functions/v1/ingest \
  -H "X-API-Key: SUA_CHAVE" -H "Content-Type: application/json" \
  -d '{"id":"fantasmao-1","fixes":[{"lat":-5.0592,"lon":-42.7981,"speed_kmh":15,"sats":8,"hdop":1.1,"age_ms":500}]}'

# chave errada -> 401 ;   JSON inválido -> 400
curl -s -o /dev/null -w "%{http_code}\n" -X POST https://xxxxxxxx.supabase.co/functions/v1/ingest -H "X-API-Key: errada" -d '{}'
```

✅ **Conferir:** no *Table Editor*, `vehicle_state` tem uma linha `fantasmao-1` e `fixes` tem o ponto.

Teste com o simulador (ônibus andando pelo mapa):

```bash
python tools/simulator.py --url https://xxxxxxxx.supabase.co --path /functions/v1/ingest --key SUA_CHAVE --speedup 5 --interval 5
```

**Segurança (confirme uma vez):** a chave `anon` **não** pode ler `fixes`/`alerts` nem escrever na rota:
```bash
curl -s "https://xxxxxxxx.supabase.co/rest/v1/fixes?select=*" -H "apikey: SUA_ANON"   # deve dar erro de permissão ou []
```

## 10. Publicar o app web

1. Edite **`web/config.js`**: `SUPABASE_URL` e `SUPABASE_KEY` (anon/publishable do passo 2).
2. Teste local: `python -m http.server -d web 8080` → http://localhost:8080 (com o simulador rodando, o ônibus anda).
   Para rodar em outro PC (Windows, por exemplo): [WEB-OUTRO-PC.md](WEB-OUTRO-PC.md).
3. Publique a pasta `web/` (grátis, sem cartão), escolha **uma**:
   - **Cloudflare Pages:** painel Cloudflare → *Workers & Pages → Create → Pages → Upload assets* → arraste a pasta `web`.
   - **Netlify:** https://app.netlify.com/drop → arraste a pasta `web`.
4. Você recebe um link `https://….pages.dev` (ou `.netlify.app`). Esse é o endereço do app para todo mundo.
   O editor de rota é `…/admin.html` (entre com o usuário do passo 7).

## 11. Configurar o ESP32 (DevKit V1)

Em `firmware/fantasmao_tracker/config.h` (copie de `config.example.h` se não existir):

```c
#define WIFI_SSID  "nome-do-hotspot"           // 2,4 GHz, sem acentos
#define WIFI_PASS  "senha-do-hotspot"
#define SERVER_URL "https://xxxxxxxx.supabase.co/functions/v1/ingest"
#define API_KEY    "A_MESMA_INGEST_KEY_DO_PASSO_5"
```

Arduino IDE: placa **DOIT ESP32 DEVKIT V1**, biblioteca **TinyGPSPlus**, grave e abra o Monitor Serial (115200).
Você deve ver `[HTTP] enviados N pontos`. Códigos de erro comuns: `401` = `API_KEY` diferente da `INGEST_KEY`;
`503` = esqueceu o passo 8; `-1` = sem internet no hotspot.

O ESP32 lê o GPS a cada 5 s e envia um lote a cada 30 s (quedas de Wi-Fi ficam em buffer por ~12 min).

## 12. App Android

```bash
cd mobile
cp .env.example .env          # preencha EXPO_PUBLIC_SUPABASE_URL e EXPO_PUBLIC_SUPABASE_KEY (anon/publishable)
npm install
npm run typecheck             # confere os tipos
```

Também preencha os dois valores em `mobile/eas.json` (bloco `base → env`): é de lá que o **build na nuvem** lê.

**Gerar o APK (sem Android Studio):**
```bash
npx eas-cli login             # crie uma conta grátis em expo.dev se não tiver
npx eas-cli init              # cria o projeto no EAS e mostra o projectId
```
Coloque o `projectId` em `mobile/.env` (`EAS_PROJECT_ID=...`) **e** em `mobile/eas.json` (`base → env → EAS_PROJECT_ID`).
```bash
npx eas-cli build -p android --profile preview
```
O plano grátis do EAS tem fila (pode levar 10–30 min). Ao terminar, abra o link do APK no celular e instale
(permita "instalar apps desconhecidos"). Sem a parte 13 o app funciona, só **sem notificações**.

Rodar direto no aparelho/emulador (precisa do Android SDK): `npm run android`.

**Widget:** segure a tela inicial → *Widgets* → *Fantasmão*. Escolha antes uma parada favorita no app.
O Android só deixa o widget atualizar a cada ~30 min (e o app o atualiza quando abre), então ele **não é em tempo real**.

## 13. Notificações de chegada (Firebase + EAS)

O push do Android passa pelo FCM do Google. O **projeto Firebase é grátis no plano Spark, sem cartão** (você
**não** precisa do plano Blaze: nenhuma função roda no Firebase).

1. https://console.firebase.google.com → **Add project** (pode desligar o Analytics).
2. **Project settings → General → Your apps → Android**: pacote **`br.ufpi.fantasmao`** → baixe o
   **`google-services.json`** e salve em `mobile/google-services.json` (já está no `.gitignore`).
3. **Project settings → Service accounts → Generate new private key** → baixa um `.json`.
4. Envie essa chave ao EAS: `cd mobile && npx eas-cli credentials` → *Android* → perfil *preview* →
   *Google Service Account* → *Manage your Google Service Account Key for Push Notifications (FCM V1)* → *Upload*.
5. Como o `google-services.json` não vai para o git, envie-o ao build como arquivo secreto:
   `npx eas-cli env:create --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --visibility secret`
   (se o comando mudar na sua versão, veja `eas env:create --help`). O `app.config.ts` já lê `GOOGLE_SERVICES_JSON`.
6. Gere o APK de novo (passo 12) e instale.

✅ **Testar:** no app, abra uma parada → **Avisar-me quando faltar 3 min**. Rode o simulador (passo 9) e, quando o
ônibus chegar perto, a notificação aparece **mesmo com o app fechado**. Toque nela: abre a tela da parada.

> Notificações só funcionam em celular de verdade (não em emulador).

---

## Como saber se está tudo certo

| Sintoma | Causa provável |
|---|---|
| Web mostra "Configure o web/config.js" | `config.js` ainda com `SEU-PROJETO` |
| Web mostra "A rota ainda não foi cadastrada" | faltou o passo 8 |
| Web/app: "reconectando…" fixo | rede bloqueia WebSocket; o app continua atualizando a cada 30 s |
| Web: ônibus em "sem sinal" | ESP32 parado há mais de 90 s, ou **o relógio do celular está errado** (use hora automática) |
| Web: "gps fraco" | o ESP32 manda, mas os pontos têm poucos satélites/HDOP alto (vá para céu aberto) |
| ESP32 `401` | `API_KEY` ≠ `INGEST_KEY` |
| ESP32 `-1` / sem envio | sem internet no hotspot, ou `SERVER_URL` errada |
| `admin.html` não salva: "não é administrador" | faltou `insert into admins` (e-mail em minúsculas) |
| Alerta não chega | push só em aparelho real; faltou `google-services.json`/chave FCM; permissão de notificação negada |

Logs das funções: painel → **Edge Functions → (função) → Logs**.

## Limites do plano grátis (e como não estourar)

| Recurso | Limite grátis | Uso do Fantasmão |
|---|---|---|
| Chamadas de função | 500 mil/mês | ESP32 a cada 30 s ≈ 86 mil/mês |
| Banco | 500 MB | ~3 MB por dia de uso |
| Mensagens Realtime | 2 milhões/mês | cada atualização × cada tela aberta; web e app **desligam o canal em segundo plano** |
| Inatividade | projeto **pausa após 7 dias sem uso** | o ESP32 enviando conta como uso; nas férias, 1 clique em *Restore* |

Para apagar pontos antigos automaticamente, veja o bloco "limpeza" no fim de
`supabase/migrations/20260101000000_init.sql` (usa `pg_cron`).

## Calibrar com os dados da nuvem

```bash
python tools/export_fixes.py --date 2026-12-10          # baixa os pontos do dia para server/logs/2026-12-10.csv
python tools/calibrate.py calibrate server/logs/2026-12-10.csv --write
python tools/push_route.py                              # envia os tempos calibrados para a nuvem
```

## Mexeu na lógica? Rode os testes

A lógica de ETA existe em Python (`server/eta.py`, servidor local) e em JavaScript (`shared/`, nuvem/web/app).
Os testes garantem que as duas dão o mesmo resultado.

```bash
python tools/gen_golden.py     # roda o Python e grava os casos de referência (shared/golden.json)
tools/sync_shared.sh           # copia shared/ para as funções, o web e o app (NUNCA edite as cópias)
npm test                       # 57 testes: JS == Python, funções, validação, alertas
python -m pytest               # servidor local
```
Depois de mudar `shared/` ou `supabase/functions`, publique de novo: `npx supabase functions deploy`.

## Trocar a chave do ESP32

`npx supabase secrets set INGEST_KEY=NOVA` e atualize o `API_KEY` no `config.h` (regrave o ESP32).
