#pragma once
// ===== EDITE AQUI =====
// Copie este arquivo para config.h e preencha (config.h não vai para o git).

// Hotspot do celular: SÓ 2,4 GHz, nome e senha sem acentos
#define WIFI_SSID     "NOME_DO_HOTSPOT"
#define WIFI_PASS     "SENHA_DO_HOTSPOT"

// Para onde enviar as posições. Escolha UMA das duas opções:
//
// (A) NUVEM (Supabase, recomendado): funciona de qualquer rede com internet, sem notebook ligado.
//     https://SEU-PROJETO.supabase.co/functions/v1/ingest
//     API_KEY = a INGEST_KEY definida com `supabase secrets set INGEST_KEY=...`
//
// (B) LOCAL (servidor FastAPI no notebook/Raspberry ligado no MESMO hotspot):
//     http://IP_DO_NOTEBOOK:8000/api/position   (descubra o IP com `ip a` ou `ipconfig`)
//     API_KEY = a variável API_KEY do servidor
#define SERVER_URL    "https://SEU-PROJETO.supabase.co/functions/v1/ingest"
#define API_KEY       "TROQUE-PELA-SUA-CHAVE"
#define VEHICLE_ID    "fantasmao-1"        // só letras, números, - _ .

// Pinos do GPS no ESP32 DevKit V1 (UART2, marcados RX2/TX2 ou D16/D17)
#define GPS_RX_PIN    16   // ligar no TX do módulo GPS
#define GPS_TX_PIN    17   // ligar no RX do módulo GPS (opcional)
#define GPS_BAUD      9600 // NEO-6M/7M/8M saem de fábrica em 9600

// Qualidade mínima do ponto (pontos piores são descartados no ESP32)
#define MIN_SATS      4
#define MAX_HDOP      5.0

#define SAMPLE_INTERVAL_MS 5000   // lê/guarda uma posição a cada 5 s
#define SEND_INTERVAL_MS  30000   // envia o lote acumulado a cada 30 s
#define LED_PIN           2      // LED azul da DevKit V1
