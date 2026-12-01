# Mentoria PARTEC/UFC

Aplicação independente de agendamento para as sessões de Humberto Mascarenhas. O modo inicial é **demonstração**: os horários e reservas são fictícios; reservas e configurações ficam em chaves próprias do `localStorage` deste navegador. Reservas fictícias não são enviadas ao Supabase, Google Calendar ou Resend. A configuração OAuth do Google é uma etapa administrativa separada: pode ser conectada em modo demo, e o token de atualização é armazenado criptografado no Supabase. A rota de criação de reservas reais responde `503` enquanto `BOOKING_MODE` não for `production`.

## Rodar localmente

```bash
npm install
npm run dev
```

Abra http://localhost:3000. O painel está em http://localhost:3000/admin. Senha local de demonstração: `demo-humberto-123`. O `.env.local` local serve apenas para desenvolvimento; gere segredos novos antes de publicar.

## Verificações

```bash
npm test
npm run lint
npx next typegen
npm run typecheck
npm run build
npm audit --omit=dev
```

Os testes automatizados verificam validação, limites de requisição, janelas de rate limit, sessão administrativa, eixos distintos, horários, conflito de reserva, idempotência, FreeBusy, cancelamento e reagendamento usando adaptadores mock. Não usam nem alteram uma agenda real.

## Integrações para ativar reservas reais

1. **Supabase:** crie um projeto. No SQL Editor do painel Supabase, execute na ordem `supabase/migrations/202611260001_booking_core.sql`, `supabase/migrations/202611270001_date_availability_overrides.sql`, `supabase/migrations/202611300001_booking_safety.sql` e `supabase/migrations/202612010001_pending_booking_recovery.sql`. A segunda adiciona exceções por data, a terceira habilita estados pendentes, fingerprint idempotente e controle de envio de e-mail, e a quarta inclui `pending` e `confirmed` na exclusão de horários e instala a recuperação de pendências. Em Project Settings → API, copie a Project URL e a `service_role` key para `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` em `.env.local` (somente no servidor; nunca use prefixo `NEXT_PUBLIC_` nem envie essa chave ao navegador). A chave service role é exclusivamente server-side. As tabelas têm RLS sem políticas públicas e a restrição GiST impede sobreposição simultânea. A primeira migration cria extensão `btree_gist`.
2. **Admin:** configure `ADMIN_PASSWORD` forte e `ADMIN_SESSION_SECRET` aleatório com pelo menos 32 caracteres. A sessão é assinada, HttpOnly, SameSite=Lax e expira em oito horas. O login tem limite de cinco tentativas por IP em quinze minutos. Não use a senha de demo.
3. **Google Calendar:** no Google Cloud Console, habilite Calendar API, crie credenciais OAuth de tipo Web Application e cadastre `GOOGLE_REDIRECT_URI` como URI autorizada. Configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `GOOGLE_CALENDAR_ID`, Supabase e uma chave AES-256 aleatória de 32 bytes hex em `GOOGLE_TOKEN_ENCRYPTION_KEY`. Humberto pode entrar em `/admin` e usar “Conectar Google Agenda” enquanto `BOOKING_MODE=demo`; a sessão administrativa e o `state` anti-CSRF são verificados, e o token de atualização é criptografado com AES-256-GCM antes de ser salvo no Supabase. Essa configuração não ativa reservas reais. O escopo lê disponibilidade e grava eventos quando o modo de produção estiver ativo. Eventos online solicitam Meet. Revise consentimento/tela OAuth e publique o app conforme a política de uso da organização.
4. **Disponibilidade:** a migration cria a configuração inicial de segunda a sexta, 9h–12h e 13h–17h. Humberto pode alterar dias, janela de atendimento, buffer e datas bloqueadas em `/admin`. Horários seguem chaves de dia (`0` domingo a `6` sábado), intervalos `HH:mm-HH:mm`, duração de 60 min e buffer; datas bloqueadas usam America/Fortaleza.
5. **Resend:** valide um domínio, crie a API key e configure `RESEND_API_KEY`, `RESEND_FROM` e `MENTOR_EMAIL`. A API envia a confirmação ao endereço informado; configure também notificações ao mentor conforme a operação desejar.
6. **Anti-spam e limites:** Turnstile é opcional; se desejar, configure `TURNSTILE_SECRET_KEY` + `NEXT_PUBLIC_TURNSTILE_SITE_KEY`; o widget é carregado quando a chave pública está configurada. A aplicação aplica limites em memória por IP: login 5/15 min, solicitações de reserva 5/10 min e disponibilidade 30/10 min. Respostas limitadas usam HTTP 429 e `Retry-After`. O endereço é obtido apenas do último item de `X-Forwarded-For`, que o proxy confiável deve acrescentar; a aplicação ignora os itens anteriores fornecidos pelo cliente. Mantenha o Next acessível somente pelo proxy local e configure o proxy para sobrescrever/acrescentar corretamente esse último endereço. A estratégia é local a cada processo Node, limitada a 10.000 buckets e tem um bucket conservador de overflow; contadores reiniciam ao reiniciar o processo e não são compartilhados entre workers/instâncias. Ela não substitui limitação distribuída no proxy para uma instalação com múltiplas instâncias.
7. **LGPD:** antes da produção, valide controlador, contato para direitos do titular, prazo de retenção e texto/versão do aviso. A aplicação exige aceite e registra data e versão do consentimento. Minimize o texto do desafio e não peça dados sensíveis.
8. **Ativar reservas reais:** mantenha `BOOKING_MODE=demo` e `NEXT_PUBLIC_BOOKING_MODE=demo` enquanto configura. Depois de preencher as variáveis em `.env.local`, reinicie o servidor local, conecte a agenda Google pelo `/admin` e confirme que o estado mostra a conta conectada. A conexão pode ser testada enquanto o agendamento continua em demo; a API de reservas permanece bloqueada. Antes de mudar ambos os modos para `production`, aplique as quatro migrations, replique as variáveis no ambiente de hospedagem e valide reservas e cancelamentos de ponta a ponta. Deploy/publicação não foi executado.

## Rotas e limites do estado atual

- `/`: agendamento em três etapas; escolha de formato presencial/online; o modo real usa slots servidos pelo backend. O modo demo identifica horários fictícios e armazena os dados somente em localStorage.
- `/admin`: login com senha e sessão assinada; conexão OAuth, listagem, cancelamento, reagendamento, dias/horas de atendimento, intervalo e bloqueios.
- `/api/google/start` e `/api/google/callback`: OAuth com state anti-CSRF, escopos Calendar e token de refresh criptografado com AES-256-GCM no banco.
- `/api/availability`: consulta FreeBusy e combina intervalos configurados com reservas locais, sem retornar detalhes pessoais dos compromissos.
- `/api/bookings`: validação server-side, Turnstile configurável, checagem de conflito na agenda, constraint contra corrida no banco, evento de 60 minutos, Meet opcional e confirmação Resend. Desativada enquanto o modo for demo.
- `/api/admin/bookings`: lista, cancela e reagenda reservas com sessão de administrador.
- `/api/admin/settings`: lê e grava disponibilidade e bloqueios com sessão de administrador.

A configuração visual utiliza tokens CSS (`--color-*`, `--font-*`, `--space-page`) para facilitar uma adaptação posterior à identidade original da Metro. Nenhuma imagem de Humberto foi inventada; o monograma é apenas um identificador tipográfico temporário.

## Pendências, concorrência e recuperação

A constraint `bookings_no_overlap` inclui `pending` e `confirmed`, com intervalos `[start_at, end_at)`: horários adjacentes são permitidos, sobrepostos são rejeitados atomicamente pelo PostgreSQL. Uma disputa na inserção responde HTTP 409 antes de criar qualquer evento no Calendar. A disponibilidade também oculta horários pendentes.

Após quinze minutos, uma reserva ainda pendente é considerada abandonada e cancelada pela função `claim_abandoned_booking_cleanup`, exclusiva da service role. A função usa o relógio do banco, lotes de até dez pendências e `FOR UPDATE SKIP LOCKED`; a confirmação continua condicionada a `status=pending`. Se a confirmação vencer a disputa pela linha, a recuperação não cancela a reserva confirmada. Se a expiração vencer, a confirmação falha e o evento tardio é removido sem enviar e-mail.

A recuperação roda sob demanda nas consultas válidas de disponibilidade e novas tentativas de reserva em produção. Sem tráfego, a execução aguarda a próxima consulta; não há cron ou serviço externo. As pendências expiradas permanecem como registros cancelados, com `pending_cleanup_required=true`. Até dez registros de limpeza são reivindicados por chamada, sem repetir o mesmo registro em menos de um minuto. O evento derivado da chave de idempotência e qualquer ID vinculado são removidos; 404/410 significam evento ausente. Os marcadores persistem mesmo nesses casos para detectar eventos inseridos tardiamente por um processo interrompido. Não reutilize a chave de uma solicitação cancelada; inicie uma nova tentativa. Reservas confirmadas continuam idempotentes.

Falhas do banco ou do Calendar não são interpretadas como disponibilidade livre. Falhas de limpeza preservam os marcadores para novas tentativas; a liberação completa no Calendar depende de sua recuperação. A fila pode levar múltiplas consultas para drenar, e os registros cancelados precisam ser considerados na política de retenção (não os apague enquanto houver limpeza pendente). No modo demo, a recuperação e as integrações reais permanecem desativadas.

A migration incremental é transacional e pode ser aplicada mesmo se a constraint já tiver sido corrigida manualmente. Ela também adiciona as colunas e a função de recuperação: a alteração manual da constraint, sozinha, não substitui sua aplicação. Caso existam pendências sobrepostas antigas, a criação da constraint falhará e a transação será revertida; reconcilie essas pendências antes de tentar novamente, sem apagar registros automaticamente. Nenhuma migration anterior deve ser editada. Os testes de concorrência usam mocks do banco e do Calendar; a constraint não foi executada contra um PostgreSQL real nesta revisão.

## Teste controlado com integrações reais

`BOOKING_TEST_EMAIL` é opcional e fica somente no servidor. Vazia ou ausente, mantém o funcionamento normal. Quando preenchida, o backend bloqueia reservas para qualquer outro e-mail (comparação sem distinguir maiúsculas de minúsculas). Um valor preenchido inválido bloqueia as reservas com erro de configuração, sem liberar o agendamento público. Não use prefixo `NEXT_PUBLIC_` para essa variável.

Reservas reais de teste também exigem `BOOKING_MODE=production`; `BOOKING_TEST_EMAIL` nunca libera gravações em modo demo. Para usar o formulário real, `NEXT_PUBLIC_BOOKING_MODE` também deve estar em `production` durante o build. A configuração não foi ativada nesta implementação e nenhum `.env.local` ou segredo foi alterado.

Com o teste configurado em produção, entre em `/admin` e selecione **Autorizar teste por 15 min**. A ação exige sessão administrativa e origem confiável de `APP_URL`, emite uma autorização assinada em cookie HttpOnly, Secure em produção e SameSite=Lax e abre o formulário de agendamento. Informe o endereço configurado em `BOOKING_TEST_EMAIL`. O backend exige simultaneamente esse e-mail, a sessão administrativa e a autorização de teste; apenas conhecer o e-mail não permite reservar. A autorização expira em quinze minutos, é vinculada à sessão atual e ao e-mail configurado e deixa de funcionar após logout, troca de sessão ou alteração do e-mail. Para renovar, volte ao painel. A emissão da autorização não cria reservas.

A faixa discreta de ambiente de testes aparece no formulário e no painel. Somente o indicador de teste é público; o e-mail autorizado e os tokens não são expostos por `/api/booking-mode`. Reservas autorizadas usam os mesmos fluxos de Supabase, disponibilidade, Google Calendar, Google Meet e Resend, com os limites de requisição, validações, idempotência, Turnstile opcional e recuperação de pendências existentes. São reservas reais e podem enviar notificações ao endereço autorizado e ao mentor. A restrição não altera a administração de reservas existentes. Nenhuma migration é necessária. Os testes automatizados substituem as integrações por mocks e não criam reservas reais.

## Notificações

Confirmação, reagendamento e cancelamento enviam templates HTML responsivos e texto em português via Resend. Configure `MENTOR_EMAIL` para também notificar o mentor. Reagendamentos informam o horário anterior, o novo e o link atualizado do Google Meet. Alterações e cancelamentos notificam os convidados do Calendar com `sendUpdates=all`. Falhas de e-mail não desfazem operações concluídas; o painel mostra avisos de entrega parcial. Pedidos sem alteração e cancelamentos repetidos não reenviam mensagens.

As notificações atuais não exigem migration. Os lembretes de 24 horas foram avaliados, mas permanecem sem implementação/ativação: dependem de agendador persistente e outbox no banco. Veja [fluxos, limitações de envio e infraestrutura proposta](docs/notifications-and-reminders.md) antes de planejar essa etapa.

## Disponibilidade mensal no calendário público

O traço vermelho identifica dias com ao menos um horário futuro disponível; dias passados, sem horários ou com consulta indisponível ficam desabilitados. O formulário usa uma única chamada `GET /api/availability?month=AAAA-MM`, incluindo os horários de todos os dias do mês. O backend combina disponibilidade semanal, exceções por data, bloqueios, reservas `pending`/`confirmed` e uma consulta Google FreeBusy para o período inteiro. As reservas do mês são consultadas de uma vez com contagem exata; resultados incompletos ou erros não liberam horários. A rota diária `?date=AAAA-MM-DD` continua disponível ao reagendamento administrativo.

O mês é atualizado ao navegar, a cada cinco minutos enquanto a página está visível, ao retornar à página (com intervalo mínimo de 60 segundos entre atualizações automáticas), após conflito de reserva e ao reiniciar o formulário. Selecionar dias não gera novas consultas. Requisições antigas são canceladas/ignoradas ao trocar de mês e HTTP 429 mostra uma mensagem específica, respeita `Retry-After` e tenta novamente automaticamente após o bloqueio. A validação final da reserva continua no backend, pois a exibição é uma fotografia da agenda e não bloqueia horários.

Consultas mensais agora usam cache em memória de 30 segundos por processo, com deduplicação de chamadas simultâneas e invalidação após reservas ou alterações na disponibilidade; a expiração cobre atualizações externas ou outros processos. O limite público é 120 consultas por identidade em dez minutos; login e criação de reservas mantêm seus limites próprios. O cliente atualiza o mês a cada cinco minutos e compartilha pedidos simultâneos, respeitando o `Retry-After` com aviso HTTP 429 e nova tentativa automática ao fim do bloqueio. Configure `RATE_LIMIT_TRUSTED_PROXY_HOPS` para o número de proxies que acrescentam endereços ao `X-Forwarded-For` (1 para CloudPanel sozinho; 2 para Cloudflare seguido de CloudPanel). O processo não deve ficar acessível diretamente fora dos proxies confiáveis. Rate limiting e cache em memória são locais ao processo e reinicializações os limpam; em múltiplos processos, a invalidação se propaga pela expiração curta.

Em demo, os indicadores usam apenas a disponibilidade e as reservas fictícias locais, sem consultar integrações reais. Não são necessárias novas variáveis, migrations ou mudanças de infraestrutura.
