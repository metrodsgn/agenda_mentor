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

1. **Supabase:** crie um projeto. No SQL Editor do painel Supabase, execute as migrations, em ordem, começando por `202611260001_booking_core.sql`, `202611270001_date_availability_overrides.sql`, `202611300001_booking_safety.sql`, `202612010001_pending_booking_recovery.sql`, `202612010002_google_account_management.sql`, `202612010003_google_account_lock_ownership.sql`, `202612020001_mentor_approval_workflow.sql` e `202612020002_approval_rejection_cleanup.sql`. As migrations anteriores não devem ser editadas; a penúltima separa aprovação de mentor da etapa técnica sem transformar reservas confirmadas em solicitações pendentes; a última preserva a limpeza durável após recusas e normaliza o rótulo de cancelamentos antigos. Em Project Settings → API, copie a Project URL e a `service_role` key para `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` em `.env.local` (somente no servidor; nunca use prefixo `NEXT_PUBLIC_` nem envie essa chave ao navegador). A chave service role é exclusivamente server-side. As tabelas têm RLS sem políticas públicas e a restrição GiST impede sobreposição simultânea. A primeira migration cria extensão `btree_gist`.
2. **Admin:** configure `ADMIN_PASSWORD` forte e `ADMIN_SESSION_SECRET` aleatório com pelo menos 32 caracteres. A sessão é assinada, HttpOnly, SameSite=Lax e expira em oito horas. O login tem limite de cinco tentativas por IP em quinze minutos. Não use a senha de demo.
3. **Google Calendar:** no Google Cloud Console, habilite Calendar API, crie credenciais OAuth de tipo Web Application e cadastre `GOOGLE_REDIRECT_URI` como URI autorizada. Configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `GOOGLE_CALENDAR_ID`, Supabase e uma chave AES-256 aleatória de 32 bytes hex em `GOOGLE_TOKEN_ENCRYPTION_KEY`. Humberto pode entrar em `/admin` e usar “Conectar Google Agenda” enquanto `BOOKING_MODE=demo`; a sessão administrativa e o `state` anti-CSRF são verificados, e o token de atualização é criptografado com AES-256-GCM antes de ser salvo no Supabase. Essa configuração não ativa reservas reais. O escopo lê disponibilidade e grava eventos quando o modo de produção estiver ativo. Eventos online solicitam Meet. Revise consentimento/tela OAuth e publique o app conforme a política de uso da organização.
4. **Disponibilidade:** a migration cria a configuração inicial de segunda a sexta, 9h–12h e 13h–17h. Humberto pode alterar dias, janela de atendimento, buffer e datas bloqueadas em `/admin`. Horários seguem chaves de dia (`0` domingo a `6` sábado), intervalos `HH:mm-HH:mm`, duração de 60 min e buffer; datas bloqueadas usam America/Fortaleza.
5. **Resend:** valide um domínio, crie a API key e configure `RESEND_API_KEY` e `RESEND_FROM`. Configure o endereço do mentor em `/admin` → E-mail para notificações; `MENTOR_EMAIL` permanece como fallback legado quando o campo do painel está vazio. Respostas sem erro da API significam que o Resend aceitou a solicitação de envio, não comprovam entrega na caixa de entrada.
6. **Anti-spam e limites:** Turnstile é opcional; se desejar, configure `TURNSTILE_SECRET_KEY` + `NEXT_PUBLIC_TURNSTILE_SITE_KEY`; o widget é carregado quando a chave pública está configurada. A aplicação aplica limites em memória por IP: login 5/15 min, solicitações de reserva 5/10 min e disponibilidade 120/10 min. Respostas limitadas usam HTTP 429 e `Retry-After`. O endereço é obtido apenas do último item de `X-Forwarded-For`, que o proxy confiável deve acrescentar; a aplicação ignora os itens anteriores fornecidos pelo cliente. Mantenha o Next acessível somente pelo proxy local e configure o proxy para sobrescrever/acrescentar corretamente esse último endereço. A estratégia é local a cada processo Node, limitada a 10.000 buckets e tem um bucket conservador de overflow; contadores reiniciam ao reiniciar o processo e não são compartilhados entre workers/instâncias. Ela não substitui limitação distribuída no proxy para uma instalação com múltiplas instâncias.
7. **LGPD:** a agenda identifica Humberto Mascarenhas como controlador conforme as informações fornecidas para a página institucional e direciona solicitações ao canal informado no aviso oficial da Metro. A política institucional informa retenção de até 60 dias após a sessão, mas o projeto não apaga registros automaticamente e ainda não define prazo de retenção para solicitações sem sessão (recusadas/expiradas). Confirme esses pontos com o controlador antes de ativar produção. O checkbox registra ciência, data e versão; a base indicada para a solicitação é a adoção de medidas pré-contratuais a pedido do titular. Não peça dados sensíveis.
8. **Ativar reservas reais:** mantenha `BOOKING_MODE=demo` e `NEXT_PUBLIC_BOOKING_MODE=demo` enquanto configura. Depois de preencher as variáveis em `.env.local`, reinicie o servidor local, conecte a agenda Google pelo `/admin` e confirme que o estado mostra a conta conectada. A conexão pode ser testada enquanto o agendamento continua em demo; a API de reservas permanece bloqueada. Antes de mudar ambos os modos para `production`, faça backup, aplique as migrations listadas, replique as variáveis no ambiente de hospedagem e valide reservas e cancelamentos de ponta a ponta. Deploy/publicação não foi executado.

## Rotas e limites do estado atual

- `/`: solicitação em três etapas; o modo real bloqueia a vaga como `pending` e aguarda decisão do mentor. Nenhum evento ou Meet definitivo é criado antes da aprovação. O modo demo usa horários fictícios e guarda solicitações locais no navegador, sem enviar dados às integrações.
- `/admin`: login com senha e sessão assinada; fila de solicitações pendentes com contador, detalhes, aceite/recusa confirmados, motivo opcional, sessões futuras, concluídas, recusadas, canceladas e expiradas; conexão OAuth, notificações, reagendamento, disponibilidade e bloqueios.
- `/api/google/start` e `/api/google/callback`: OAuth com state anti-CSRF, escopos Calendar e token de refresh criptografado com AES-256-GCM no banco.
- `/api/availability`: consulta FreeBusy e combina intervalos configurados com reservas locais, sem retornar detalhes pessoais dos compromissos.
- `/api/bookings`: validação/normalização server-side, Turnstile opcional, checagem de conflito, idempotência e criação de solicitação `awaiting_approval`. Envia pedido ao participante e ao mentor; não cria evento nem Meet nesta etapa. Desativada enquanto o modo for demo.
- `/api/admin/bookings`: lista estados de negócio, aprova atomicamente após revalidar Supabase e Google Calendar e criar o evento, recusa com motivo opcional, cancela e reagenda com autenticação, CSRF e rate limiting.
- `/api/admin/settings`: lê e grava disponibilidade e bloqueios com sessão de administrador.

A configuração visual utiliza tokens CSS (`--color-*`, `--font-*`, `--space-page`) para facilitar uma adaptação posterior à identidade original da Metro. Nenhuma imagem de Humberto foi inventada; o monograma é apenas um identificador tipográfico temporário.

## Aprovação, concorrência e recuperação

Toda solicitação real é gravada com `status=pending`, `approval_status=awaiting_approval` e `provisioning_status=not_started`. A constraint existente `bookings_no_overlap` continua incluindo `pending` e `confirmed`, então pedidos aguardando aprovação reservam a faixa no Supabase. Só a ação autenticada do mentor inicia provisionamento. A rota usa uma trava com identificador de operação, verifica a disponibilidade semanal, exceções e bloqueios, procura conflitos no Supabase e no Google Calendar/FreeBusy, recupera ou cria um evento determinístico e finaliza com uma transição condicional. O evento e o Meet não são divulgados antes da conclusão no banco. A aprovação simultânea perde se outra operação já possui a trava; chamadas repetidas não criam um segundo evento.

`BOOKING_APPROVAL_TTL_HOURS` configura a validade entre 1 e 168 horas; o padrão inicial proposto é 48 horas e o prazo é limitado ao início da sessão. A decisão de 48 horas é configurável, não validada como prazo definitivo pelo controlador. Quando o prazo termina ou a sessão passa, a solicitação muda para `expired`, o bloqueio é liberado e uma notificação idempotente é tentada. A limpeza ocorre sob demanda ao consultar disponibilidade, enviar uma nova solicitação ou abrir o painel; sem tráfego, a rotina aguarda a próxima chamada. Não existe cron nem serviço externo. A recuperação técnica de 15 minutos trata somente operações antigas com `approval_status=approved` e estado de provisionamento `processing` ou `complete` (o padrão usado pela versão anterior), não pedidos legítimos esperando o mentor.

Se uma chamada externa falhar, o registro permanece aguardando aprovação e a trava pode ser reobtida. O handler não apaga o evento determinístico diante de erro ou resposta incerta: o commit pode ter ocorrido ou outra operação pode ter adquirido a trava. A próxima aprovação recupera esse evento; recusa e expiração deixam tombstones para limpeza durável de eventos tardios. O evento usa ID derivado da chave de idempotência para recuperar uma criação interrompida. Se uma operação expirar durante a criação do evento, a finalização do banco exige o mesmo identificador e lease; o evento fica disponível para recuperação e só é removido pela reconciliação de uma solicitação encerrada. As reservas já confirmadas não são convertidas em solicitações. A migration é incremental e a aplicação precisa executar a sequência no README; não a aplique automaticamente em produção.

As reservas e seus detalhes continuam restritos pela RLS já existente e são acessados no servidor com a service role. As novas RPCs revogam execução de `public`, `anon` e `authenticated` e concedem acesso apenas a `service_role`. Não alteram a constraint de exclusão nem as migrations anteriores. Os testes de concorrência usam mocks; a função SQL ainda requer validação numa cópia de staging antes de produção.

## Preparação de migração e rollback

As migrations novas são `supabase/migrations/202612020001_mentor_approval_workflow.sql` e `supabase/migrations/202612020002_approval_rejection_cleanup.sql`, nessa ordem; aplique-a somente depois de gerar e verificar um backup do banco, antes de publicar a versão de aplicação que usa as novas colunas/RPCs. As migrations anteriores não foram alteradas e nenhuma foi executada nesta revisão. Em staging, confira constraints e policies, crie uma solicitação fictícia isolada, aprove/recuse, teste uma expiração e verifique que uma reserva histórica confirmada continua confirmada. Não use o modo teste para gerar reservas reais durante a validação.

Para rollback de aplicação, volte para a revisão anterior somente se não houver solicitações aguardando aprovação criadas pela nova versão; a versão anterior interpreta todo `pending` como operação técnica e pode expirá-los após quinze minutos. Não remova as novas colunas/funções sem avaliar os registros novos. A reversão do banco exige plano separado e não é segura por `DROP` automático; preserve dados e registros históricos. Backup, aplicação de migration, atualização do servidor e PM2 não foram executados.

## Teste controlado com integrações reais

`BOOKING_TEST_EMAIL` é opcional e fica somente no servidor. Vazia ou ausente, mantém o funcionamento normal. Quando preenchida, o backend bloqueia reservas para qualquer outro e-mail (comparação sem distinguir maiúsculas de minúsculas). Um valor preenchido inválido bloqueia as reservas com erro de configuração, sem liberar o agendamento público. Não use prefixo `NEXT_PUBLIC_` para essa variável.

Reservas reais de teste também exigem `BOOKING_MODE=production`; `BOOKING_TEST_EMAIL` nunca libera gravações em modo demo. Para usar o formulário real, `NEXT_PUBLIC_BOOKING_MODE` também deve estar em `production` durante o build. A configuração não foi ativada nesta implementação e nenhum `.env.local` ou segredo foi alterado.

Com o teste configurado em produção, entre em `/admin` e selecione **Autorizar teste por 15 min**. A ação exige sessão administrativa e origem confiável de `APP_URL`, emite uma autorização assinada em cookie HttpOnly, Secure em produção e SameSite=Lax e abre o formulário de agendamento. Informe o endereço configurado em `BOOKING_TEST_EMAIL`. O backend exige simultaneamente esse e-mail, a sessão administrativa e a autorização de teste; apenas conhecer o e-mail não permite reservar. A autorização expira em quinze minutos, é vinculada à sessão atual e ao e-mail configurado e deixa de funcionar após logout, troca de sessão ou alteração do e-mail. Para renovar, volte ao painel. A emissão da autorização não cria reservas.

A faixa discreta de ambiente de testes aparece no formulário e no painel. Somente o indicador de teste é público; o e-mail autorizado e os tokens não são expostos por `/api/booking-mode`. Reservas autorizadas usam os mesmos fluxos de Supabase, disponibilidade, Google Calendar, Google Meet e Resend, com os limites de requisição, validações, idempotência, Turnstile opcional e recuperação de pendências existentes. São reservas reais e podem enviar notificações ao endereço autorizado e ao mentor. A restrição não altera a administração de reservas existentes. Nenhuma migration é necessária. Os testes automatizados substituem as integrações por mocks e não criam reservas reais.

## Notificações

| Evento | Participante | Mentor | Envio e garantia |
| --- | --- | --- | --- |
| Nova solicitação | Recebimento e estado aguardando aprovação | Nova solicitação com contato, eixos, desafio e botão protegido para `/admin` | Enviado após gravar a solicitação; chave idempotente por destinatário |
| Aprovação | Confirmação e Meet somente para formato online | Confirmação | Depois de revalidar disponibilidade, criar evento e finalizar o estado no banco |
| Recusa | Recusa e motivo opcional informado pelo mentor | Estado da decisão | Depois da transição atômica e liberação do horário |
| Expiração | Aviso de prazo encerrado | Aviso de expiração | Na rotina de expiração sob demanda |
| Reagendamento | Horário anterior/novo e Meet atualizado | Horário anterior/novo | Depois de atualizar evento, banco e liberar/bloquear horários |
| Cancelamento | Cancelamento | Cancelamento | Depois de remover o evento; Calendar recebe `sendUpdates=all` |

Os templates HTML/texto são responsivos, em português brasileiro e usam America/Fortaleza. O endereço do mentor vem de `mentor_settings.notification_email` do painel administrativo, com fallback legado para `MENTOR_EMAIL`; não há destinatário fixo no código. Mensagens são enviadas separadamente para não revelar endereços. A API reporta `emailAccepted` quando o Resend aceita as chamadas sem erro; esse estado não comprova entrega. Falhas de e-mail não desfazem aprovação, recusa, reagendamento ou cancelamento; a interface exibe aviso. IDs idempotentes evitam duplicar uma mesma tentativa, mas uma entrega efetiva deve ser verificada no painel do Resend.

As notificações de solicitação/aprovação/recusa/expiração usam a integração existente. Os lembretes de 24 horas continuam sem implementação: para entrega confiável, a proposta é adicionar uma tabela outbox e um agendador persistente (cron/worker) que reivindique lotes com `SKIP LOCKED`, registre tentativas e respeite cancelamento/reagendamento. Isso não exige um serviço pago por si só, mas precisa de processo sempre ativo e observabilidade. Veja [fluxos, limitações de envio e infraestrutura proposta](docs/notifications-and-reminders.md).

## Disponibilidade mensal no calendário público

O traço vermelho identifica dias com ao menos um horário futuro disponível; dias passados, sem horários ou com consulta indisponível ficam desabilitados. O formulário usa uma única chamada `GET /api/availability?month=AAAA-MM`, incluindo os horários de todos os dias do mês. O backend combina disponibilidade semanal, exceções por data, bloqueios, reservas `pending`/`confirmed` e uma consulta Google FreeBusy para o período inteiro. As reservas do mês são consultadas de uma vez com contagem exata; resultados incompletos ou erros não liberam horários. A rota diária `?date=AAAA-MM-DD` continua disponível ao reagendamento administrativo.

O mês é atualizado ao navegar, a cada cinco minutos enquanto a página está visível, ao retornar à página (com intervalo mínimo de 60 segundos entre atualizações automáticas), após conflito de reserva e ao reiniciar o formulário. Selecionar dias não gera novas consultas. Requisições antigas são canceladas/ignoradas ao trocar de mês e HTTP 429 mostra uma mensagem específica, respeita `Retry-After` e tenta novamente automaticamente após o bloqueio. A validação final da reserva continua no backend, pois a exibição é uma fotografia da agenda e não bloqueia horários.

Consultas mensais agora usam cache em memória de 30 segundos por processo, com deduplicação de chamadas simultâneas e invalidação após reservas ou alterações na disponibilidade; a expiração cobre atualizações externas ou outros processos. O limite público é 120 consultas por identidade em dez minutos; login e criação de reservas mantêm seus limites próprios. O cliente atualiza o mês a cada cinco minutos e compartilha pedidos simultâneos, respeitando o `Retry-After` com aviso HTTP 429 e nova tentativa automática ao fim do bloqueio. Configure `RATE_LIMIT_TRUSTED_PROXY_HOPS` para o número de proxies que acrescentam endereços ao `X-Forwarded-For` (1 para CloudPanel sozinho; 2 para Cloudflare seguido de CloudPanel). O processo não deve ficar acessível diretamente fora dos proxies confiáveis. Rate limiting e cache em memória são locais ao processo e reinicializações os limpam; em múltiplos processos, a invalidação se propaga pela expiração curta.

Em demo, os indicadores usam apenas a disponibilidade e as reservas fictícias locais, sem consultar integrações reais. Não são necessárias novas variáveis, migrations ou mudanças de infraestrutura.

## Revisão final

Consulte [o relatório de desenvolvimento, segurança, QA e preparação de publicação](docs/final-review-2026-12-02.md) para evidências, limitações e procedimento operacional.
