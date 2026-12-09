# CertSign A1 — Guia de Instalação, Configuração e Implantação

## 1. Visão Geral da Arquitetura

O **CertSign A1** é organizado em módulos independentes:

- `src/modules/authentication` — Autenticação individual com hash `scrypt`, tokens HMAC Bearer em memória e bloqueio contra força bruta.
- `src/modules/users` — Gestão de operadores, auditores e administradores (RBAC).
- `src/modules/certificates` — Parser PKCS#12 (`.PFX`/`.P12`), extrator de OIDs ICP-Brasil (CPF/CNPJ), cofre local (Modalidade A · IndexedDB + WebCrypto AES-GCM) e cliente do cofre centralizado (Modalidade B).
- `src/modules/documents` — Importação múltipla, detecção de PDF protegido/corrompido e cálculo SHA-256.
- `src/modules/pdf_viewer` — Renderizador PDF.js com zoom, ajuste à largura, rolagem contínua e tela cheia.
- `src/modules/signature_position` — Posicionamento interativo (arrastar/redimensionar), coordenadas relativas, assinatura invisível e modos de lote (1, 2 e 3).
- `src/modules/signature_engine` — Motor criptográfico PAdES/PKCS#7 (`adbe.pkcs7.detached`, SHA-256, `/ByteRange`, `/Contents` e stream visual `/AP`).
- `src/modules/batch_processing` — Processamento assíncrono em lote, recuperação de falhas, prevenção de duplicidade e compactação ZIP.
- `src/modules/signature_templates` — Modelos reutilizáveis com coordenadas normalizadas.
- `src/modules/audit` — Auditoria cronológica com operador, titular do certificado e hashes SHA-256.
- `server.ts` & `src/server/` — API Express, cofre AES-256-GCM no servidor e controle de arquivos temporários.

## 2. Execução em Desenvolvimento

1. Instale as dependências:
   ```bash
   npm install
   ```
2. Copie `.env.example` para `.env` e configure as variáveis obrigatórias:
   ```env
   VAULT_MASTER_KEY="chave-secreta-de-32-bytes-ou-mais"
   SESSION_SECRET="chave-hmac-de-sessao-de-32-bytes"
   ADMIN_BOOTSTRAP_PASSWORD=""
   ```
3. Inicie a aplicação:
   ```bash
   npm run dev
   ```
4. Acesse `http://localhost:3000`. Se `ADMIN_BOOTSTRAP_PASSWORD` estiver vazio, o sistema exibirá a tela de configuração inicial para criar a primeira conta de Administrador.

## 3. Implantação em Servidor Linux com Docker Compose

Para ambientes corporativos com **PostgreSQL**, **Redis** e serviço opcional **Python/FastAPI + pyHanko** (para Carimbo do Tempo RFC 3161 e cadeias LTV):

```bash
cp .env.example .env
# Defina VAULT_MASTER_KEY, SESSION_SECRET e POSTGRES_PASSWORD no .env
docker compose up -d --build
```

Para habilitar também o microserviço opcional `pyHanko`:

```bash
docker compose --profile pyhanko up -d --build
```

Recomenda-se publicar a porta `3000` atrás de um proxy reverso (Nginx, Caddy ou Traefik) com certificado TLS/HTTPS válido.

## 4. Verificação de Assinaturas (Adobe Acrobat e VALIDAR ITI)

- Todos os PDFs assinados utilizam assinatura criptográfica destacada (`adbe.pkcs7.detached`) com algoritmo **SHA-256**, `/ByteRange` cobrindo integralmente o documento e cadeia X.509 completa do arquivo `.PFX`/`.P12`.
- Certificados emitidos por Autoridades Certificadoras credenciadas na **ICP-Brasil** são reconhecidos pelo **Adobe Acrobat Reader** e pelo portal **VALIDAR do ITI** (https://validar.iti.gov.br).
- Certificados gerados pela ferramenta interna de homologação servem apenas para testes técnicos e não possuem cadeia raiz ICP-Brasil.
