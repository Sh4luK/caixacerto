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
| Operadores (terminal de funcionários) | João 2222 · Marina 3333 · Pedro 4444 (Loja Bairro Novo) |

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

Use o mesmo usuário/senha do `.env`; o banco `caixacerto_test` é criado e recriado pelos testes. Cobrem: concorrência de estoque (8 vendas simultâneas sobre 5 unidades), idempotência, troco, caixa (diferença, limite de sangria), cancelamento com estorno, limite e baixa FIFO do fiado, permissões, cadastro, configuração da loja, PIN, recuperação de senha, bloqueio de PIN, isolamento entre lojas, custo médio, e as recomendações da AssessorIA.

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
| Senhas/PIN fracos | bcrypt, PIN único na loja, bloqueio da loja após 5 PINs errados seguidos (ou 20 no período) por 15 min, operador com desconto máximo de 10% e cancelamento só no próprio caixa aberto |

## Cadastro, acesso e recuperação de senha

- **Criar conta**: nome da loja, seu nome, e-mail e senha (mínimo 8 caracteres). Quem cria a conta é o administrador da loja.
- **Configurar a loja**: ao entrar pela primeira vez, o administrador preenche 4 etapas.
  1. *Responsável*: nome completo, CPF (validado) e WhatsApp/telefone com DDD.
  2. *Negócio*: com CNPJ (CNPJ, nome fantasia e razão social) ou autônomo, só com o CPF (nome do negócio); segmento. O CNPJ pode ser alfanumérico (formato oficial a partir de julho de 2026). Sem CNPJ, razão social e regime tributário são ignorados.
  3. *Endereço*: CEP, rua, número, complemento (opcional), bairro, cidade e UF.
  4. *Operação*: porte, quantidade de caixas/PDVs e, só com CNPJ, regime tributário.

  Quem se cadastra só com CPF vende e imprime recibos, mas não emite NFC-e; o CNPJ pode ser informado depois em Ajustes (trocar o documento atualiza o tipo CPF/CNPJ). A configuração só roda uma vez; depois, edite em Ajustes.
- **Entrar**: o dono usa só e-mail e senha. Os funcionários usam o **terminal por PIN** (4 a 6 dígitos), escolhendo a unidade quando houver mais de uma. O PIN é único dentro da loja, então basta ele para identificar o funcionário, o cargo e as telas permitidas; PIN repetido na mesma loja é recusado. A tela do terminal mostra só o nome da loja e as unidades ativas, nunca a lista de funcionários. O terminal fica em `/terminal` e só funciona no navegador em que alguém da loja já entrou uma vez com e-mail e senha; a API recebe o id da loja (`GET /auth/terminal/{store_id}`, `POST /auth/pin`).
- **Bloqueio do terminal**: a loja é bloqueada por 15 minutos após 5 erros seguidos ou 20 erros no período; o bloqueio de uma loja não afeta as outras.
- **`SECRET_KEY`**: o índice que garante o PIN único usa a `SECRET_KEY`. Trocar a chave exige **redefinir os PINs** de todos os funcionários (os antigos deixam de funcionar), além de derrubar as sessões abertas.
- **Esqueci a senha**: a pessoa informa o e-mail e recebe um link (vale 60 minutos, uso único) para cadastrar uma nova senha de no mínimo 8 caracteres. A resposta é a mesma exista ou não a conta, são no máximo 3 pedidos por hora por conta, e pedir um novo link ou usar um deles invalida os outros. Trocar a senha encerra as sessões anteriores. O token vai no fragmento da URL (`#token=`), que não chega a logs de servidor.

Variáveis do `.env` para o e-mail de recuperação:

| Variável | Uso |
|---|---|
| `APP_URL` | endereço público do sistema, base do link (padrão `http://localhost:8080`) |
| `SMTP_HOST`, `SMTP_PORT` | servidor de saída; porta 587 usa STARTTLS e 465 usa SSL (padrão 587) |
| `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | credenciais e remetente |

**Sem `SMTP_HOST`** nenhum e-mail é enviado: o link de redefinição aparece no log do backend (`docker compose logs backend`). Falha ao enviar e-mail é registrada no log e não derruba a requisição.

**Consultas externas** (só o administrador, durante a configuração): ao digitar um CNPJ válido, o servidor envia **o CNPJ** à BrasilAPI para sugerir razão social, nome fantasia e endereço; ao digitar o CEP, envia **o CEP** ao ViaCEP para preencher rua, bairro, cidade e UF. Nenhum outro dado é enviado. Se a consulta falhar, o preenchimento é manual.

## Pedidos e boleto em 3x

- **Pedido do cliente**: registra itens e preços combinados sem mexer no estoque; pode ser editado ou cancelado enquanto aberto. "Gerar venda" cria a venda com os preços do pedido, baixa o estoque e entra no caixa aberto. Se a venda falha (estoque, caixa fechado), o pedido continua aberto; ao cancelar a venda, o pedido reabre.
- **Boleto 3x**: pagamento "boleto" (exige cliente) em duas modalidades, contadas a partir do dia da venda no fuso da loja: **10/20/30 dias** ou **20/25/30 dias**. Os centavos são divididos para somar o total exato. Boleto não entra no dinheiro esperado do caixa e não serve para receber fiado.
- **Anexos**: cada parcela guarda o boleto emitido no banco (PDF, PNG ou JPG, até 5 MB) e a linha digitável, para baixar ou remover depois. A nota de venda em PDF lista cada parcela com o vencimento.
- Gerente/admin dá baixa (e reabre) a parcela; a venda com boleto pago só cancela depois de reabri-lo. Operador vê apenas os próprios pedidos e boletos.

## Limitações conhecidas (não implementado)

- **Boleto**: o sistema não emite o boleto; ele é emitido no banco e anexado à parcela. A baixa (pagamento) é manual, sem conciliação bancária nem remessa/retorno.
- **Emissão fiscal (NFC-e/SAT)**: o cupom e a nota de venda em PDF A4 são não fiscais. Integração fiscal exige certificado A1 e um emissor homologado por UF.
- **Impressora térmica / gaveta / balança**: impressão via navegador (`window.print`); sem driver ESC/POS.
- **Modo offline**: o PDV depende da API; sem rede, não vende.
- **Backup**: faça `pg_dump` do volume `pgdata` (ex.: `docker compose exec db pg_dump -U caixacerto caixacerto > backup.sql`).
- **Token no `localStorage`**: exposto a XSS. Aceitável em rede local; para internet pública, troque por cookie `HttpOnly` + CSRF e sirva com HTTPS.
- **Um único processo uvicorn**: o recálculo periódico da AssessorIA roda numa thread do processo. Para escalar com vários workers, mova-o para um job separado.
