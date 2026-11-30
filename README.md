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
npm run typecheck
npm run build
```

Os testes automatizados verificam validação, eixos distintos, horário no passado, conflito de reserva, idempotência, FreeBusy, cancelamento e reagendamento usando um adaptador mock. Não usam nem alteram uma agenda real.

## Integrações para ativar reservas reais

1. **Supabase:** crie um projeto. No SQL Editor do painel Supabase, execute na ordem os arquivos `supabase/migrations/202611260001_booking_core.sql` e `supabase/migrations/202611270001_date_availability_overrides.sql`. O segundo adiciona exceções por data: editar 19 de dezembro, por exemplo, altera apenas aquele dia; datas sem exceção continuam usando a disponibilidade semanal. Em Project Settings → API, copie a Project URL e a `service_role` key para `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` em `.env.local` (somente no servidor; nunca use prefixo `NEXT_PUBLIC_` nem envie essa chave ao navegador). A chave service role é exclusivamente server-side. As tabelas têm RLS sem políticas públicas e a restrição GiST impede sobreposição simultânea. A primeira migration cria extensão `btree_gist`.
2. **Admin:** configure `ADMIN_PASSWORD` forte e `ADMIN_SESSION_SECRET` aleatório com pelo menos 32 caracteres. A sessão é assinada, HttpOnly, SameSite=Strict e expira em oito horas. O login básico precisa de limitação de tentativas no proxy/WAF antes de produção. Não use a senha de demo.
3. **Google Calendar:** no Google Cloud Console, habilite Calendar API, crie credenciais OAuth de tipo Web Application e cadastre `GOOGLE_REDIRECT_URI` como URI autorizada. Configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `GOOGLE_CALENDAR_ID`, Supabase e uma chave AES-256 aleatória de 32 bytes hex em `GOOGLE_TOKEN_ENCRYPTION_KEY`. Humberto pode entrar em `/admin` e usar “Conectar Google Agenda” enquanto `BOOKING_MODE=demo`; a sessão administrativa e o `state` anti-CSRF são verificados, e o token de atualização é criptografado com AES-256-GCM antes de ser salvo no Supabase. Essa configuração não ativa reservas reais. O escopo lê disponibilidade e grava eventos quando o modo de produção estiver ativo. Eventos online solicitam Meet. Revise consentimento/tela OAuth e publique o app conforme a política de uso da organização.
4. **Disponibilidade:** a migration cria a configuração inicial de segunda a sexta, 9h–12h e 13h–17h. Humberto pode alterar dias, janela de atendimento, buffer e datas bloqueadas em `/admin`. Horários seguem chaves de dia (`0` domingo a `6` sábado), intervalos `HH:mm-HH:mm`, duração de 60 min e buffer; datas bloqueadas usam America/Fortaleza.
5. **Resend:** valide um domínio, crie a API key e configure `RESEND_API_KEY`, `RESEND_FROM` e `MENTOR_EMAIL`. A API envia a confirmação ao endereço informado; configure também notificações ao mentor conforme a operação desejar.
6. **Anti-spam:** configure Turnstile e `TURNSTILE_SECRET_KEY` + `NEXT_PUBLIC_TURNSTILE_SITE_KEY`; o widget é carregado no formulário quando a chave pública está configurada. Configure também rate limiting no edge/proxy para o login administrativo e endpoints públicos.
7. **LGPD:** antes da produção, valide controlador, contato para direitos do titular, prazo de retenção e texto/versão do aviso. A aplicação exige aceite e registra data e versão do consentimento. Minimize o texto do desafio e não peça dados sensíveis.
8. **Ativar reservas reais:** mantenha `BOOKING_MODE=demo` e `NEXT_PUBLIC_BOOKING_MODE=demo` enquanto configura. Depois de preencher as variáveis em `.env.local`, reinicie o servidor local, conecte a agenda Google pelo `/admin` e confirme que o estado mostra a conta conectada. A conexão pode ser testada enquanto o agendamento continua em demo; a API de reservas permanece bloqueada. Antes de mudar ambos os modos para `production`, aplique as duas migrations, replique as variáveis no ambiente de hospedagem e valide reservas e cancelamentos de ponta a ponta. Deploy/publicação não foi executado.

## Rotas e limites do estado atual

- `/`: agendamento em três etapas; escolha de formato presencial/online; o modo real usa slots servidos pelo backend. O modo demo identifica horários fictícios e armazena os dados somente em localStorage.
- `/admin`: login com senha e sessão assinada; conexão OAuth, listagem, cancelamento, reagendamento, dias/horas de atendimento, intervalo e bloqueios.
- `/api/google/start` e `/api/google/callback`: OAuth com state anti-CSRF, escopos Calendar e token de refresh criptografado com AES-256-GCM no banco.
- `/api/availability`: consulta FreeBusy e combina intervalos configurados com reservas locais, sem retornar detalhes pessoais dos compromissos.
- `/api/bookings`: validação server-side, Turnstile configurável, checagem de conflito na agenda, constraint contra corrida no banco, evento de 60 minutos, Meet opcional e confirmação Resend. Desativada enquanto o modo for demo.
- `/api/admin/bookings`: lista, cancela e reagenda reservas com sessão de administrador.
- `/api/admin/settings`: lê e grava disponibilidade e bloqueios com sessão de administrador.

A configuração visual utiliza tokens CSS (`--color-*`, `--font-*`, `--space-page`) para facilitar uma adaptação posterior à identidade original da Metro. Nenhuma imagem de Humberto foi inventada; o monograma é apenas um identificador tipográfico temporário.
