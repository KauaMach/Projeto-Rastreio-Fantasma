# Rodar o site (`web/`) em outro PC (Windows, Linux ou Mac)

O app web é **estático** (HTML + JavaScript puro): não precisa instalar pacotes nem rodar o resto do
projeto. Ele só precisa ser servido por HTTP e ter internet, porque fala direto com o Supabase.

## 1. O que levar para o outro PC

Só a pasta **`web/`**. Ela já traz o `config.js` com a URL do projeto e a chave *publishable*, que são
públicas por design (a segurança vem das regras do banco). Você **não** precisa de `.env`, `.venv`,
`node_modules` nem de nenhum segredo.

Formas de levar: `git clone` do repositório (a pasta `web/` vem junto), pendrive ou Drive.

## 2. Dependências

**Nada para instalar** (sem `npm install`, sem `pip install`). O que o site usa:

| De onde | O quê |
|---|---|
| Dentro de `web/` | `index.html`, `admin.html`, `config.js` e `lib/` (cálculo de previsão e tempo real) |
| Baixado da internet a cada abertura | Leaflet 1.9.4 (mapa, `cdnjs.cloudflare.com`), supabase-js (`cdn.jsdelivr.net`) e as imagens do mapa (OpenStreetMap) |

Por isso o PC precisa de **internet**. Sem ela o mapa não carrega e o Supabase não responde.

Só o servidor de arquivos precisa existir no PC: Python **ou** Node.js **ou** o VS Code (opções abaixo).
Todos já vêm prontos, sem pacotes extras.

## 3. Como servir

Abra um terminal **dentro da pasta `web`**. No Windows: botão direito na pasta com Shift e
**Abrir no Terminal** (ou PowerShell).

**Opção 1: Python** (python.org; no instalador marque *Add Python to PATH*)
```powershell
python -m http.server 8080
```
Se o Windows não achar o `python`, use `py -m http.server 8080`. No Linux/Mac: `python3 -m http.server 8080`.

**Opção 2: Node.js** (nodejs.org)
```powershell
npx serve -l 8080 .
```
Na primeira vez o `npx` baixa o `serve` sozinho e pergunta se pode instalar: responda `y`.

**Opção 3: VS Code**
Instale a extensão **Live Server**, abra a pasta `web` e clique em **Go Live** (no canto inferior direito).

Depois abra **http://localhost:8080** no navegador. O editor de rota é **http://localhost:8080/admin.html**
(entre com o usuário administrador cadastrado no Supabase).

## 4. Detalhes importantes

- **Não abra o `index.html` com duplo clique.** O site usa módulos JavaScript e não funciona em `file://`.
  Precisa passar pelo servidor.
- **O PC precisa ficar ligado**, com o servidor rodando, enquanto alguém usar o site.
- Para parar o servidor, volte ao terminal e aperte **Ctrl+C**.

## 5. Acessar de outros aparelhos (celulares na mesma rede)

1. No PC que serve o site, descubra o IP: `ipconfig` no Windows (procure *Endereço IPv4*) ou `ip a` no Linux.
2. No celular, na **mesma rede Wi-Fi**, abra `http://IP-DO-PC:8080` (por exemplo `http://192.168.0.204:8080`).
3. O firewall do Windows pode perguntar se libera o acesso: permita em **Redes privadas**.

## 6. Problemas comuns

| Sintoma | Causa e solução |
|---|---|
| `python` não é reconhecido | Python fora do PATH. Use `py -m http.server 8080` ou reinstale marcando *Add Python to PATH*. |
| "Porta em uso" / `address already in use` | Outro programa usa a 8080. Troque o número: `python -m http.server 8081` e abra `localhost:8081`. |
| Página em branco | Aberta com duplo clique (`file://`). Use o servidor. Aperte F12 e veja o *Console* para a mensagem de erro. |
| Mapa cinza ou sem ruas | Sem internet ou CDN bloqueada pela rede (escola, empresa). Teste em outra rede. |
| Mapa abre, mas sem ônibus | O ESP32 não está enviando (desligado, sem internet ou GPS sem fix). Veja o *status* no topo da página. |
| Erro ao carregar dados do Supabase | `config.js` com URL ou chave erradas, ou projeto pausado (plano grátis pausa após 7 dias sem uso): reative no painel do Supabase. |
| Celular não abre `http://IP:8080` | Redes diferentes, firewall bloqueando ou IP errado. Confira os três itens da seção 5. |

## 7. Alternativa melhor: publicar o site

Em vez de manter um PC ligado, publique a pasta `web/` no **Cloudflare Pages** ou no **Netlify**
(grátis, sem cartão, arrastando a pasta). O site fica no ar com um link fixo, sem PC ligado e sem instalar
nada. O passo a passo está no **passo 10 de [SUPABASE.md](SUPABASE.md)**.
