# Revisão final da agenda PARTEC/UFC — 2 de dezembro de 2026

## Resultado e escopo

O participante envia uma solicitação e aguarda aprovação explícita do mentor. O horário fica bloqueado no Supabase; o evento definitivo e o Meet são criados durante a aprovação administrativa. O modo demo e a autorização restrita para testes continuam separados das reservas reais.

Esta revisão retoma os commits `335009f` e `f8063a7`. Não houve acesso ao VPS/Supabase, execução de migrations, envio de e-mail real, criação de evento real, mudança de credenciais ou publicação da aplicação. Os testes usam mocks. As capturas locais usam dados fictícios e bloqueiam chamadas às APIs reais.

## Desenvolvimento e achados corrigidos

| ID | Achado | Correção e evidência |
| --- | --- | --- |
| SEC-01 — alto | Uma aprovação que perdesse sua trava, ou recebesse resposta incerta do banco, poderia apagar o evento determinístico de outra operação ou de uma confirmação já gravada. | O tratamento de erro em `src/app/api/admin/bookings/route.ts:113` e `:127` não exclui mais o evento. Uma tentativa posterior o recupera. Somente a reconciliação de registros encerrados o apaga. Testes simulam commit com resposta perdida e troca de posse da operação. |
| SEC-02 — médio | A recusa após uma aprovação técnica interrompida não deixava marcador durável para remover eventual evento tardio. | Migration incremental `supabase/migrations/202612020002_approval_rejection_cleanup.sql:10` marca a recusa e os registros já recusados para reconciliação. Mantém autenticação, RLS e permissões das RPCs. Normaliza também o rótulo de negócio de cancelamentos históricos sem mudar seu estado técnico. |
| QA-01 | O formulário gerava outra chave de idempotência a cada clique e não indicava envio em andamento. | Trava imediata no cliente, botão desabilitado com carregamento e mesma chave enquanto o conteúdo normalizado da solicitação não mudar. Teste de cliques repetidos e perda da resposta. |
| QA-02 | Os eixos do primeiro e-mail podiam seguir a ordem fixa do catálogo em vez da prioridade escolhida. | Os títulos são buscados separadamente por prioridade. |
| QA-03 | Letras no telefone eram descartadas silenciosamente na validação do servidor, e espaços internos da startup não eram normalizados. | Backend rejeita letras no WhatsApp e normaliza espaços da startup. Mantém máscara brasileira, DDD e armazenamento E.164. |
| UX-01 | Os modais não continham o foco nem restauravam o botão de origem. | Componente compartilhado gerencia foco inicial, Tab, Shift+Tab, Escape e retorno ao botão; Escape fica bloqueado durante mutações. Testes automatizados e verificação no Chrome. |
| UX-02 | Textos dos botões administrativos eram cortados em desktop; o monograma invadia a introdução no celular. | Ajustes de largura, espaço para ícone e área reservada ao monograma, conferidos por captura. |
| UX-03 | O calendário em 768 px ultrapassava a tela em 8 px, por falta de espaço no painel lateral. | Colunas flexíveis no intervalo de tablet e botão limitado ao painel. |
| UX-04 | O filtro Canceladas também mostrava recusadas e expiradas, pois compartilham o status técnico `cancelled`. | O filtro passa a considerar o estado de negócio; mantém compatibilidade com registros antigos. |

Arquivos centrais: `src/app/api/bookings/route.ts`, `src/app/api/admin/bookings/route.ts`, `src/lib/booking-approval.ts`, `src/lib/booking-email.ts`, `src/lib/contact-validation.ts`, `src/components/booking-app.tsx`, `src/components/ui/admin-modal.tsx`, `src/app/globals.css`, `src/app/privacidade/page.tsx`, testes correspondentes e migrations incrementais. Nenhuma dependência foi adicionada nesta retomada.

## Fluxo, estados e expiração

1. A solicitação grava `status=pending`, `approval_status=awaiting_approval` e `provisioning_status=not_started`.
2. A constraint existente `bookings_no_overlap` inclui `pending` e `confirmed`; solicitações sobrepostas são rejeitadas atomicamente.
3. A aprovação usa UUID de operação e lease no relógio do banco. Revalida regras de disponibilidade, bloqueios, Supabase e Google Calendar antes de criar/recuperar um evento de ID determinístico.
4. A finalização exige a mesma operação e lease válido. Um erro de resposta não autoriza apagar o evento, porque o commit pode ter ocorrido.
5. A recusa registra decisão e motivo opcional, libera o horário e deixa um tombstone para limpar eventos de tentativas interrompidas. Não cria evento.
6. A expiração muda o estado para `expired`, libera o horário e tenta notificar. Registros confirmados passados recebem estado de negócio `completed`.

Prazo proposto: 48 horas, configurável entre 1 e 168 por `BOOKING_APPROVAL_TTL_HOURS`, sempre limitado ao início da sessão. Trata-se de um padrão técnico inicial que precisa ser validado pelo responsável. A recuperação de 15 minutos continua exclusiva das pendências técnicas da versão anterior; não cancela pedidos legítimos aguardando o mentor.

A execução é sob demanda: disponibilidade, nova solicitação ou abertura do painel. Sem tráfego, não há execução pontual no horário do vencimento; a próxima consulta faz a transição. A verificação de validade no banco impede aprovação após o prazo. A fila de limpeza usa lotes e pode exigir várias consultas.

## Notificações auditadas

Antes das alterações, `sendBookingEmail` já usava o e-mail do painel e enviava mensagens separadas ao participante e mentor. A rota pública enviava `confirmed`, e PATCH/DELETE administrativos enviavam `rescheduled`/`cancelled`. Não foi comprovada entrega em caixa de entrada; essa conclusão vem do código da revisão anterior `79544c0`.

| Evento | Situação anterior | Destinatários | Gatilho atual |
| --- | --- | --- | --- |
| Solicitação recebida | Não existia como estado separado | Participante e mentor | Depois de persistir o pedido aguardando análise |
| Aprovação | Existia confirmação automática | Participante e mentor | Após criação/recuperação do evento e finalização no banco |
| Recusa | Não existia | Participante e mentor | Após decisão atômica; inclui motivo se informado |
| Expiração | Não existia | Participante e mentor | Após transição de validade na rotina sob demanda |
| Reagendamento | Já existia | Participante e mentor | Após atualizar banco e evento existente; informa antes/depois |
| Cancelamento | Já existia | Participante e mentor | Após cancelar registro e remover evento |

O participante recebe no endereço validado do formulário. O mentor recebe em `mentor_settings.notification_email`, configurado no painel; `MENTOR_EMAIL` é fallback legado. Não há destinatário fixo de produção no código. O botão Analisar solicitação aponta ao `/admin`, protegido por sessão; não há aprovação pública por link.

Datas seguem português brasileiro e America/Fortaleza. HTML e texto escapam conteúdo; links de Meet são limitados a HTTPS no domínio `meet.google.com`. Meet só é incluído em comunicações de sessões online confirmadas/reagendadas. O Google recebe `sendUpdates=all` nas alterações previstas.

Falha do Resend não desfaz uma decisão ou alteração já concluída. `emailAccepted` significa aceitação pela API, sem confirmar entrega. Chaves por evento/operação/destinatário reduzem duplicações, sujeitas à janela do provedor; não equivalem a uma outbox persistente. Expirações com falha são retentadas na leitura administrativa; novas solicitações permitem retentativa idempotente. Não existe reenvio automático persistente para todas as decisões, reagendamentos e cancelamentos. Essa limitação exige consulta ao painel Resend e tratamento operacional.

Entregas reais verificadas nesta revisão: **nenhuma**. Nenhum terceiro recebeu e-mail de teste.

## Segurança administrativa, OAuth e rate limiting

- Ações administrativas exigem sessão assinada HMAC, validade de oito horas e cookie HttpOnly, Secure em produção e SameSite=Lax.
- Mutações administrativas validam a origem pública de `APP_URL`; aprovação/recusa usam POST, sem URLs públicas de decisão.
- OAuth mantém state obrigatório, tokens criptografados e substituição protegida por UUID de posse da trava. A guarda de conta já bloqueia troca/desconexão quando existe qualquer `pending` ou reserva confirmada futura; cobre os pedidos aguardando aprovação.
- Login permanece 5/15 min, criação de pedidos 5/10 min e disponibilidade 120/10 min. Decisões, reagendamento e cancelamento administrativos compartilham 30/10 min. Retry-After e cache mensal permanecem ativos.
- `RATE_LIMIT_TRUSTED_PROXY_HOPS=1` é a configuração prevista para CloudPanel com Cloudflare somente DNS. A aplicação deve ser acessível externamente apenas pelo proxy confiável. Não houve alteração de infraestrutura.
- Modo restrito mantém e-mail autorizado + sessão administrativa + autorização temporária; exige produção para gravações reais. Demo continua sem reservas reais.
- RPCs usam `security invoker`, search_path vazio e execução somente por `service_role`; não abrem policies públicas. As migrations não excluem histórico nem convertem confirmadas em pedidos.

Ainda dependem do console Google: estado Testing/In production, usuários autorizados, eventual verificação de escopos, consentimento e configuração efetiva da conta de produção. Renovação/revogação são cobertas por mocks existentes; não foram executadas contra credenciais reais.

## Privacidade e retenção

O aviso da agenda foi atualizado com controlador e prazo institucional fornecidos no pedido, dados coletados, finalidades, serviços e direitos. Informa expressamente que não há exclusão automática. A página específica da mentoria não pôde ser confirmada independentemente pela ferramenta web; o aviso geral `https://metrodesign.com.br/privacidade` foi consultado, mas cobre outro formulário e não comprova a retenção deste programa.

Antes de publicar o aviso, o controlador deve validar sua identificação, base legal, canal aplicável, prazo das solicitações sem sessão e contratos/regiões/mecanismos de transferência internacional dos fornecedores. A revisão do código não certifica esses fatos jurídicos ou contratuais.

Proposta de retenção: definir formalmente o marco e prazo para cada estado; selecionar somente registros elegíveis sem reconciliação pendente; remover/minimizar dados pessoais de forma auditável e tratar também cópias em Calendar, e-mail e backups. Uma outbox/fila persistente e rotina programada exigem desenho próprio antes de uma migration de retenção. Nenhuma regra de exclusão automática ou migration destrutiva foi preparada sem esses critérios definidos.

## QA visual e acessibilidade

Chrome local controlado por Playwright, servidor exclusivamente local, modo demo, APIs interceptadas e dados fictícios. Larguras: 320, 375, 390, 430, 768, 1024, 1280, 1440 e 1920 px, altura de 1000 px e preferência por movimento reduzido. Foram capturados calendário, eixos, formulário, sucesso, painel e modal. Máscara por colagem internacional, ausência de rolagem horizontal, Escape e restauração de foco foram verificados.

As capturas e resultados ficam em `/tmp/agenda-mentor-review/`, fora do Git. Não havia capturas anteriores à implementação original; existem evidências da revisão atual. Trata-se de Chrome desktop com viewports simulados, sem alegação de teste em aparelhos físicos, teclado virtual, Safari ou leitor de tela. Não foi realizada auditoria completa de conformidade WCAG 2.2 AA.

## Validação automatizada

| Verificação | Resultado |
| --- | --- |
| `npm test -- --maxWorkers=4` | 168 aprovados, 0 reprovados, 28 arquivos |
| `npm run lint` | Sem erros ou avisos |
| `npx next typegen` | Aprovado |
| `npm run typecheck` | Aprovado |
| `npm run build` | Aprovado; 21 páginas geradas |
| Chrome local | 54 combinações, 0 transbordamentos horizontais; Escape e retorno de foco aprovados |

Após ajustar somente a forma de construção do elemento no teste do modal para atender ao ESLint, seus dois testes foram reexecutados e passaram. Além da cobertura anterior, a retomada inclui posse de operação, resposta incerta do banco, recuperação do evento, sessão presencial sem Meet, ciclo de expiração, teclado de modal, telefone com letras e reenvio idempotente do formulário.

Não há PostgreSQL local disponível; a sintaxe e as disputas reais das RPCs/constraints exigem execução numa cópia isolada de staging. Os mocks não substituem esse teste. A concorrência externa com edições diretas no Google Calendar não forma transação atômica com o Supabase; a revalidação reduz a janela, mas não elimina alterações externas entre consulta e escrita.

## Preparação de publicação — não executada

Ordem incremental, depois das seis migrations antigas já documentadas:

1. `202612020001_mentor_approval_workflow.sql`.
2. `202612020002_approval_rejection_cleanup.sql`.
3. Versão atual da aplicação.

A aplicação nova requer ambas antes de atender requisições. A migration inicial preserva valores padrão compatíveis com a versão anterior e sua recuperação de pendências técnicas. Mesmo assim, uma publicação deve usar janela sem novos pedidos e concluir operações antigas antes da troca, evitando misturar comportamentos de aprovação automática e manual.

Procedimento operacional: obter backup consistente do banco no Supabase e conferir restauração em staging; preservar também a revisão da aplicação e configuração de processo em local protegido, fora do Git. Aplicar primeiro em staging com integrações simuladas, verificando RLS, grants, dados históricos, disputas de aprovação/expiração/recusa e limpeza tardia. Só depois autorizar banco e atualização do servidor de produção.

Comandos ilustrativos para a janela autorizada, dentro da pasta correta deste projeto no VPS; não foram executados:

```bash
git status --short
git rev-parse HEAD
git fetch origin main
git diff --stat HEAD..origin/main
# Backup validado e migrations aprovadas devem preceder a versão nova.
git merge --ff-only origin/main
npm ci
npm test -- --maxWorkers=4
npm run lint
npx next typegen
npm run typecheck
npm run build
# Somente após identificar o processo exclusivo desta agenda:
pm2 reload 'NOME_EXATO_DO_PROCESSO_DA_AGENDA'
```

Não executar `pm2 reload all`. Manter modos e credenciais existentes; o build precisa refletir o modo público autorizado. O modo demo e o modo de teste não devem ser alterados como parte desta publicação.

Rollback: preservar backup e hash anterior antes de começar. Não voltar cegamente à aplicação anterior se a nova versão já recebeu pedidos aguardando aprovação: a versão antiga interpreta `pending` como processamento técnico. Primeiro impedir novas gravações, inventariar e preservar solicitações/eventos, decidir o tratamento dos novos estados e então escolher uma versão compatível ou correção para frente. Não apagar colunas, funções ou histórico com DROP automático. A restauração integral do banco pode perder gravações posteriores e exige decisão operacional explícita.
