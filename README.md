# Caixa Certo + AssessorIA

O **Caixa Certo** registra e organiza a operação do mercado (PDV, caixa por turno, estoque por unidade, fiado, compras, transferências).
A **AssessorIA** interpreta esses dados, identifica oportunidades e recomenda decisões — cada recomendação vem com impacto em R$ e uma ação que pode ser aplicada com um clique (repor, ajustar preço, criar promoção, cobrar fiado, registrar perda).

## Rodar localmente

Requisitos: Docker com Compose v2.

```bash
cp .env.example .env
# edite o .env: SECRET_KEY (openssl rand -hex 32) e POSTGRES_PASSWORD são obrigatórios
docker compose up -d --build
```

Abra **http://localhost:8080**. Na primeira subida as migrações rodam sozinhas; com `SEED_DEMO=true` é criado um mercado de demonstração com 90 dias de vendas.

| Acesso | Login |
|---|---|
| Dono (admin) | `admin@demo.com` / `demo1234` |
| Gerente | `gerente@demo.com` / `demo1234` (PIN 1111) |
| Operadores (terminal, "Trocar operador") | João 2222 · Marina 3333 · Pedro 4444 (Loja Bairro Novo) |

O terminal por PIN só funciona num navegador em que alguém já entrou uma vez com e-mail e senha (vincula o aparelho à loja).

Comandos úteis:

```bash
docker compose logs -f backend          # logs da API
docker compose down                     # para (dados ficam no volume pgdata)
docker compose down -v                  # para e APAGA o banco
```

### AssessorIA com IA generativa (opcional)

Sem chave, a AssessorIA funciona por regras: recomendações, impacto em R$, ações e briefing do dia.
Com `ANTHROPIC_API_KEY` no `.env`, o briefing passa a ser escrito pela IA e o chat ("Conversar com a AssessorIA") é liberado.
Para testar sem chave e sem custo, defina `ADVISOR_MODEL=fake`: o chat e o briefing passam a usar respostas simuladas, montadas a partir dos dados reais da loja (sem IA). Serve para testar telas e fluxo, não a qualidade das respostas.
A IA consulta os dados por ferramentas **somente leitura** (indicadores, produtos, vendas, estoque, fiado, fechamentos, simulação de preço); não altera nada sozinha.

```bash
# .env
ANTHROPIC_API_KEY=sk-ant-...
docker compose up -d backend
```

O modelo padrão é `claude-opus-5-5` (`ADVISOR_MODEL`), com `ADVISOR_EFFORT=medium` e fallback automático do lado do servidor quando o modelo recusa uma solicitação (`ADVISOR_FALLBACKS=true`).

## Testes

```bash
INSTALL_DEV=true docker compose build backend
docker compose run --rm -e TEST_DATABASE_URL=postgresql+psycopg://caixacerto:SENHA@db:5432/caixacerto_test backend pytest -q
```

Use o mesmo usuário/senha do `.env`; o banco `caixacerto_test` é criado e recriado pelos testes. Cobrem: concorrência de estoque (8 vendas simultâneas sobre 5 unidades), idempotência, troco, caixa (diferença, limite de sangria), cancelamento com estorno, limite e baixa FIFO do fiado, permissões, bloqueio de PIN, isolamento entre lojas, custo médio, e as recomendações da AssessorIA.

## Desenvolvimento sem Docker

```bash
# backend (Python 3.12, Postgres rodando)
cd backend && pip install -r requirements-dev.txt
export DATABASE_URL=postgresql+psycopg://... SECRET_KEY=$(openssl rand -hex 32)
alembic upgrade head && python -m app.seed && uvicorn app.main:app --reload

# frontend
cd frontend && npm ci && npm run dev   # http://localhost:5173, proxy /api -> :8000
```

## Arquitetura

- `db` — PostgreSQL 16 (não exposto no host).
- `backend` — FastAPI + SQLAlchemy 2 + Alembic. Toda regra de negócio fica no servidor.
- `frontend` — React + Vite + Tailwind servido por nginx, que também faz proxy de `/api` para o backend.

Decisões que corrigem falhas do sistema original documentado:

| Problema original | Como ficou |
|---|---|
| Venda calculada e gravada pelo navegador | Servidor recalcula preço, desconto, troco e custo; o cliente só envia itens e pagamentos |
| Estoque duplicado em várias tabelas, venda sem trava | Uma tabela de saldo por produto/unidade + histórico de movimentações; `SELECT … FOR UPDATE` em ordem fixa impede vender o mesmo item duas vezes |
| Venda podia ser excluída | Venda é cancelada com motivo; estoque, caixa e fiado são estornados |
| Clique duplo gerava duas vendas | `client_ref` idempotente |
| Caixa sem conferência | Caixa por turno/operador: esperado = abertura + vendas em dinheiro + suprimentos + recebimentos − sangrias − estornos; diferença registrada |
| Fiado sem limite nem baixa parcial | Limite por cliente (0 = sem fiado) e baixa FIFO de pagamentos parciais |
| Lucro estimado | Custo gravado em cada item vendido; lucro bruto real |
| Datas em UTC | Fuso da loja aplicado nas consultas |
| Senhas/PIN fracos | bcrypt, bloqueio após 5 PINs errados por 15 min, operador com desconto máximo de 10% e cancelamento só no próprio caixa aberto |

## Limitações conhecidas (não implementado)

- **Emissão fiscal (NFC-e/SAT)**: o recibo é não fiscal. Integração fiscal exige certificado A1 e um emissor homologado por UF.
- **Impressora térmica / gaveta / balança**: impressão via navegador (`window.print`); sem driver ESC/POS.
- **Modo offline**: o PDV depende da API; sem rede, não vende.
- **Backup**: faça `pg_dump` do volume `pgdata` (ex.: `docker compose exec db pg_dump -U caixacerto caixacerto > backup.sql`).
- **Token no `localStorage`**: exposto a XSS. Aceitável em rede local; para internet pública, troque por cookie `HttpOnly` + CSRF e sirva com HTTPS.
- **Um único processo uvicorn**: o recálculo periódico da AssessorIA roda numa thread do processo. Para escalar com vários workers, mova-o para um job separado.
