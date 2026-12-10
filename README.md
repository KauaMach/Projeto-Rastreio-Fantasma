# 👻 Fantasmão GPS — UFPI

Monitoramento do circular do campus com previsão de chegada (estilo Cittamobi).
Trabalho de Tópicos em Redes — Prof. Érico.

Há **dois modos**, com o mesmo firmware e a mesma lógica de previsão:

```
MODO NUVEM (Supabase, grátis, recomendado)            MODO LOCAL (sem internet no campo)
[GPS] -> [ESP32] --HTTPS--> Supabase ----+            [GPS] -> [ESP32] --hotspot--> [FastAPI no notebook]
                       (função + banco)  |                                              |  app web local
        app web (link público) <---------+ tempo real                  celulares <-----+
        app Android (alerta + widget) <--+
```

| | Nuvem (Supabase) | Local (FastAPI) |
|---|---|---|
| Precisa de notebook ligado | não | sim |
| Funciona fora do hotspot | sim | só no hotspot |
| App Android, alerta e widget | sim | não |
| Guia | **[docs/SUPABASE.md](docs/SUPABASE.md)** | seções 3, 5 e 6 abaixo |

## Estrutura

| Pasta | O que é |
|---|---|
| `firmware/fantasmao_tracker/` | Código do ESP32 DevKit V1 (Arduino). Edite só o `config.h` (modelo: `config.example.h`). |
| `supabase/` | **Nuvem:** banco (`migrations/`) e funções (`functions/`: `ingest`, `alerts`, `save-route`) |
| `web/` | **Nuvem:** app web (mapa + minutos, tempo real) e editor de rota. Publicar no Cloudflare Pages/Netlify ou rodar em outro PC: **[docs/WEB-OUTRO-PC.md](docs/WEB-OUTRO-PC.md)**. |
| `mobile/` | **Nuvem:** app Android (Expo/React Native): mapa OSM, alerta de chegada, minha localização, widget |
| `shared/` | Lógica de ETA em JavaScript (fonte única de funções, web e app), testada contra o Python |
| `server/` | **Local:** API FastAPI + cálculo de ETA (`eta.py`) + app (`static/index.html`) + editor (`static/admin.html`) |
| `server/data/route.json` | Trajeto, paradas, paradas críticas e tempos do circular (**rascunho v3** gerado das vias do OpenStreetMap: conferir com GPS e ajustar em `admin.html`). Publicar com `python tools/push_route.py`. |
| `tools/simulator.py` | Finge ser o ESP32 (local ou nuvem). Testa tudo sem hardware. |
| `tools/calibrate.py` | Depois do teste em campo: gera o trajeto real, calibra tempos e velocidade por trecho e mede o erro. |
| `tools/push_route.py`, `export_fixes.py` | Sobem a rota para a nuvem / baixam os pontos de GPS dela (para calibrar) |
| `tests/`, `shared/*.test.js`, `supabase/functions/_tests/` | Testes (`python -m pytest` e `npm test`). Usam a rota fixa `tests/fixtures/route_teste.json`, não a rota real. |
| `fantasmao.apk` | App Android compilado (arm64, assinado com chave de debug, sem notificações). |

---

## 1. Hardware

### Ligação (GPS NEO-6M / GY-GPS6MV2 → ESP32 DevKit)

| GPS | ESP32 |
|---|---|
| VCC | 3V3 (se o LED do GPS não acender ou ficar instável, use VIN/5V) |
| GND | GND |
| TX | **GPIO16** (RX2) |
| RX | GPIO17 (TX2), opcional |

TX do GPS vai no RX do ESP32 (cruzado). É o erro mais comum.

### Sobre o cabo que falta
- **Cabo USB do ESP32**: precisa ser de **dados**. Muitos cabos de carregador só carregam, e aí o PC não reconhece a placa. Verifique se é micro-USB ou USB-C, conforme a sua placa.
- **Jumpers fêmea-fêmea** (4 unidades) para ligar GPS ↔ ESP32. Se o módulo GPS vier sem os pinos soldados, é preciso soldar a barra de pinos (ou usar uma protoboard).
- Driver USB (se o PC não achar a porta): **CP210x** ou **CH340**, conforme o chip da placa.

### Alimentação no teste
Powerbank → cabo USB → ESP32. Alguns powerbanks desligam sozinhos com consumo baixo. Se desligar no meio do teste, use outro powerbank ou ligue junto algo que consuma mais (ex.: um LED USB).

### Hotspot do celular (importante)
- O ESP32 **só conecta em 2,4 GHz**. Android: Hotspot → Banda **2,4 GHz**. iPhone: ative **"Maximizar compatibilidade"**.
- Nome e senha sem acentos.

---

## 2. Firmware (ESP32 DevKit V1)

1. Arduino IDE → Preferências → URLs adicionais:
   `https://espressif.github.io/arduino-esp32/package_esp32_index.json`
2. Gerenciador de Placas → instale **esp32 (Espressif)**. Placa: **DOIT ESP32 DEVKIT V1**.
3. Gerenciador de Bibliotecas → instale **TinyGPSPlus** (Mikal Hart).
4. Edite `config.h`: nome/senha do hotspot e o endereço do servidor (nuvem: URL da função do Supabase; local: IP do notebook, passo 3).
   O ESP32 lê o GPS a cada 5 s e envia um lote a cada 30 s.
5. Faça o upload. Se travar em "Connecting…", segure o botão **BOOT** da placa.
6. Abra o Monitor Serial (115200). Você deve ver:
   - `[GPS] NENHUM dado chegando` → fiação (TX→GPIO16, GND).
   - `fix=nao sats=0..3` → normal em ambiente fechado. **Leve para céu aberto**; a primeira vez pode levar de 1 a 5 min.
   - `fix=SIM` e `[HTTP] enviados N pontos` → funcionando.

LED da placa: pisca rápido = sem GPS · pisca lento = sem Wi-Fi (guarda até 4 min de pontos e envia depois) · aceso = enviando.

---

## 3. Servidor local (opcional: notebook ou Raspberry Pi no mesmo hotspot)

> Para o modo nuvem, pule a seção 3 e siga o [docs/SUPABASE.md](docs/SUPABASE.md).

```bash
cd server
pip install -r requirements.txt
API_KEY=fantasmao123 ADMIN_KEY=troque-isto uvicorn app:app --host 0.0.0.0 --port 8000
```

- Descubra o IP: `ip a` (Linux/RPi) ou `ipconfig` (Windows). Coloque em `SERVER_URL` no `config.h`.
- Windows: libere a porta 8000 no firewall.
- App: `http://IP:8000` · Editor de rota: `http://IP:8000/admin.html`
- Para quem **não** está no hotspot ver o app (ex.: na apresentação):
  `cloudflared tunnel --url http://localhost:8000` gera um link https público. O ESP32 pode continuar mandando pelo IP local.

### API
| Método | Rota | Uso |
|---|---|---|
| POST | `/api/position` | ESP32 envia ponto único ou lote (`fixes`). Header `X-API-Key`. |
| GET | `/api/state` | Veículos + ETA para todas as paradas (usado pelo app) |
| GET | `/api/eta?stop=ccn` | ETA para uma parada |
| GET/PUT | `/api/route` | Lê/salva a rota (PUT exige `X-Admin-Key`) |

Todo ponto recebido é gravado em `server/logs/AAAA-MM-DD.csv` (inclusive os descartados, com a coluna `flag`).
O servidor descarta pontos com poucos satélites (`MIN_SATS`, padrão 4), HDOP alto (`MAX_HDOP`, padrão 5) e saltos
impossíveis (> 120 km/h). O horário de pico segue o fuso de Teresina (UTC-3), mesmo que o notebook esteja em UTC.

---

## 4. Como a previsão funciona (`server/eta.py`)

1. Cada posição é **projetada no trajeto** → vira a distância `s` percorrida na volta. A projeção usa a posição anterior para não confundir trechos de ida e volta próximos.
2. `distância até a parada = (s_parada − s_ônibus) mod comprimento_da_volta`, já que a rota é circular.
3. `velocidade = 60% média histórica + 40% velocidade atual` (se estiver andando), com piso de 8 km/h.
4. `ETA = distância / velocidade + Σ tempo nas paradas intermediárias`
5. **Paradas críticas** (RU entrada, RU saída, CCN) somam `extra_s`, e `peak_extra_s` nos horários de pico (`11:00–13:30`, `17:30–19:00`, configurável).
6. Estados: `ok`, `fora da rota` (> 80 m do trajeto), `sem sinal` (> 60 s sem dados).

Os valores iniciais são estimativas. A calibração (passo 6) troca pelos valores medidos.

---

## 5. Testar sem hardware (já dá para fazer hoje)

```bash
# terminal 1
cd server && uvicorn app:app --host 0.0.0.0 --port 8000
# terminal 2
cd tools && python simulator.py --speedup 5
```
Abra `http://localhost:8000`: o ônibus anda no mapa e os minutos atualizam.

---

## 6. Roteiro do teste em campo

1. **Bancada:** GPS com fix e `/api/state` mostrando o veículo.
2. **Volta 1 (mapear):** ESP32 + powerbank na moto/carro, dê uma volta completa no trajeto do Fantasmão. Depois:
   `python tools/calibrate.py build-path server/logs/AAAA-MM-DD.csv --write`
   Abra `/admin.html`, arraste as paradas para os pontos reais e salve.
3. **Voltas 2 a 4 (medir):** repita o percurso **parando em cada parada** por um tempo realista. Pare mais tempo nas críticas (RU e CCN). Se possível, faça uma volta no horário de almoço. Alguém acompanha o app no celular e anota, em 2 ou 3 paradas, o previsto e a hora real de chegada.
4. **Calibrar:**
   `python tools/calibrate.py calibrate server/logs/AAAA-MM-DD.csv` (mostra velocidade média, tempo parado por parada e **erro médio da previsão em minutos**)
   `... --write` grava no `route.json`. Reinicie o servidor.
5. **Volta final (validar):** uma volta com a rota calibrada. Rode o `calibrate` de novo e compare o erro antes e depois. Esse número vai para o relatório.

### Checklist do dia
- [ ] Hotspot em 2,4 GHz e celular com dados
- [ ] Servidor rodando e IP conferido no `config.h`
- [ ] Powerbank carregado e cabo de **dados**
- [ ] GPS com antena virada para o céu (em cima do painel ou na mochila do garupa, não dentro de baú metálico)
- [ ] Tirar fotos/prints para o relatório

---

## Testes e o que foi verificado
```bash
pip install -r requirements-dev.txt && python -m pytest      # servidor local: ETA, projeção, API, filtro de GPS, rota
npm test                                                     # nuvem: JS == Python (2.896 ETAs), funções, alertas
cd mobile && npm install && npm run typecheck                # app Android
```
- **Testado automaticamente:** cálculo de ETA e projeção (Python e JS idênticos), filtro de GPS, API local,
  funções `ingest`/`alerts`/`save-route` (com banco em memória), alertas de chegada, validação de rota.
- **Testado de ponta a ponta (local):** servidor + simulador com GPS defeituoso + calibração (erro médio ~0,8 min).
  Web testado em Firefox com o Supabase simulado.
- **Ainda não testado (precisa de hardware/contas reais):** o firmware **não foi compilado**; as funções **não foram
  publicadas** em um projeto Supabase de verdade; o app Android passou em typecheck, bundle, `prebuild` e `expo-doctor`,
  mas **não foi executado em um aparelho**; push e widget dependem de celular real. O guia
  [docs/SUPABASE.md](docs/SUPABASE.md) tem um teste para cada etapa.
