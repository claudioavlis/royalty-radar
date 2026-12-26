# Royalty Radar

Painel de royalties do Amazon KDP: vendas, páginas KENP, retenção de 30% na Amazon.com,
dólar do último dia útil de cada mês, projeções do mês e abertura por escritor e por livro.

**Endereço:** https://royaltyradar.web.app

## Como usar

1. Abra o endereço e entre com e-mail/senha ou Google (pode ser a mesma conta do Trilha da Saúde).
2. Toque em **Enviar relatório** e escolha o `.xlsx` exportado do painel do KDP
   (pode enviar vários de uma vez ou arrastar o arquivo para a página).
3. Os dados ficam guardados na sua conta. Nas próximas vezes é só enviar o relatório novo.

Um arquivo novo **substitui** os dados já guardados nos dias que ele cobre (da primeira à última
data do arquivo), então dá para reenviar o mês corrente todo dia sem somar em dobro.
Em **Dados** você vê os meses guardados e os últimos envios, e pode apagar um mês ou tudo.

No celular: menu do navegador → **Adicionar à tela inicial** para abrir como app.

## Onde ficam os dados

Usa o projeto Firebase `trilha-da-saude` (login e Firestore), mas é um site e um repositório separados.
Os dados ficam em `users/{uid}/kdp/` e as regras do Firestore (no repositório trilha-da-saude) já
garantem que cada conta só lê e grava o que é dela.

- `meta`: preferências, cotações do dólar, histórico de envios e aba *Resumo* do KDP
- `m_AAAA-MM`: vendas e KENP do mês (formato compacto, dividido em partes se for grande)

## Configuração (uma vez só)

1. **Criar o site:** Firebase Console → projeto *trilha-da-saude* → **Hosting** → **Adicionar outro site** → `royaltyradar`.
2. **Autorizar o login no endereço novo:** **Authentication → Configurações → Domínios autorizados → Adicionar domínio** → `royaltyradar.web.app`.
3. **Chave para o GitHub publicar:** Google Cloud Console → projeto *trilha-da-saude* → **IAM e administrador → Contas de serviço** →
   conta `github-hosting` → **Chaves → Adicionar chave → JSON**. No GitHub deste repositório:
   **Settings → Secrets and variables → Actions → New repository secret**, nome `FIREBASE_SERVICE_ACCOUNT`, valor = conteúdo do .json.
   Depois apague o arquivo do computador.
4. GitHub → **Actions → Publicar no Firebase Hosting → Run workflow**.

Depois disso, cada atualização no `main` publica sozinha.

## Arquivos

```text
index.html, manifest.json, firebase.json
assets/
├── css/styles.css
├── fonts/            # Inter
├── icons/            # ícones do app
├── vendor/           # SheetJS, Chart.js, Firebase
└── js/
    ├── firebase-config.js   # identifica o projeto Firebase (não é senha)
    ├── config.js            # lojas, formatação PT-BR, números BR/US
    ├── fxService.js         # dólar do último dia útil (AwesomeAPI → BCB PTAX → Frankfurter)
    ├── kdpParser.js         # leitura do .xlsx do KDP (PT/EN)
    ├── store.js             # formato salvo e junção de envios
    ├── analyticsEngine.js   # retenção EUA, calibração KENP, projeções
    ├── fiscal.js            # Simples Nacional: CNAEs, anexos, Fator R (regras 2026/2027), DAS e pró-labore
    ├── company.js           # empresa e CNAEs, reserva mínima no caixa e lucro distribuível
    ├── expenses.js          # despesas e DRE da empresa
    ├── charts.js, exporter.js
    ├── cloud.js             # login + Firestore
    └── app.js               # tela e eventos
```

## Testar localmente

Com o repositório trilha-da-saude ao lado (para as regras do Firestore):

```bash
cd ../trilha-da-saude && npx firebase-tools emulators:start --only auth,firestore --project demo-trilha
```

Em outro terminal, nesta pasta: `python3 -m http.server 8000` e abra `http://localhost:8000/?emu=1`.

### Tabelas brutas do relatório

Cada envio também guarda **todas as abas** do Excel do KDP:

- `users/{uid}/kdp/r_AAAA-MM` → `{ "<nome da aba>": { h: [cabeçalhos], d: índice da coluna de data, r: [linhas] } }`
- `users/{uid}/kdp/r_misc` → abas sem coluna de data (última versão enviada)
- `users/{uid}/kdp/covers` → capas enviadas no Catálogo: imagens soltas ou o .zip da pasta do Google Drive; casadas pelo ASIN no nome, por "Capa XX - Título" (título no idioma ou o original + idioma) ou pelo título. O app não busca nada no site da Amazon.
- `meta.catalog` → correções de série, volume, idioma e ASIN; `meta.expenses` → despesas (fixas, variáveis e % do faturamento), imposto (Simples ou % fixo) e `meta.expenses.fiscal`:
  dados da empresa (`company`), CNAEs com a regra no Simples e o % da receita de cada um (`cnaes`), modo do pró-labore, regime, exportação,
  salário mínimo, teto do INSS, janelas de 2027, pró-labore pago por mês (`paid`), lucro distribuído por mês (`distributed`) e a reserva mínima (`reserve`)
- `meta.prefs` → retenção EUA, dólar manual por mês, reconciliação com o painel KDP, modo de calibração do KENP (`kenpMode`) e taxas KENP manuais (`manualKenpRates`)
- `meta.seriesMap` → planilha de séries importada no Catálogo (`byAsin`/`byTitle` → série, nº, idioma). Ordem de prioridade: correção manual > planilha (ASIN, depois título) > título do KDP. Colunas aceitas: Livro/Nome do livro, ASIN ou ASIN/ISBN, Nome da Série ou Série (vazio, "-", "Não" ou "standalone" = livro único), Série (Sim/Não), Nº na Série, Idioma.

Veja e exporte as tabelas na aba **Planilhas KDP**.
