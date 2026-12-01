import Link from 'next/link';

export default function PrivacyPage() {
  return <main className="privacy-page">
    <Link href="/">← Voltar ao agendamento</Link>
    <p className="overline">PARTEC / UFC · MENTORIA</p>
    <h1>Aviso de privacidade</h1>
    <p>Este aviso explica como os dados enviados nesta agenda são tratados para receber, analisar e organizar solicitações de mentoria.</p>

    <h2>Controlador e contato</h2>
    <p>Para este programa, o controlador informado pela página institucional da mentoria é Humberto Mascarenhas. Para exercer direitos ou fazer perguntas sobre seus dados, use o canal indicado no <a href="https://metrodesign.com.br/privacidade" target="_blank" rel="noreferrer">aviso de privacidade da Metro Design</a>.</p>

    <h2>Dados e finalidades</h2>
    <p>Coletamos nome completo, startup, e-mail, WhatsApp, modalidade, data e horário solicitados, dois eixos da mentoria, descrição opcional do desafio e o registro de aceite deste aviso (data, hora e versão). Usamos esses dados para avaliar a solicitação, administrar a agenda, entrar em contato e, somente após a aprovação do mentor, organizar a sessão e enviar as comunicações correspondentes.</p>
    <p>O tratamento necessário para atender ao pedido e organizar a sessão se baseia em procedimentos preliminares relacionados a contrato, a pedido do titular, conforme a LGPD. O aceite confirma que você leu este aviso; ele não é apresentado como a única base legal do tratamento. O sistema pode processar temporariamente o endereço IP em memória para rate limiting e proteção contra abuso; não o grava na reserva.</p>

    <h2>Serviços e compartilhamento</h2>
    <ul>
      <li><strong>Supabase:</strong> armazena a solicitação e os dados necessários à gestão da agenda.</li>
      <li><strong>Google Calendar:</strong> recebe os dados necessários para criar ou atualizar o evento somente depois da aprovação. O Google Meet é criado para sessões online aprovadas.</li>
      <li><strong>Resend:</strong> processa e-mails de recebimento, aprovação, recusa, expiração, reagendamento e cancelamento para o participante e para o endereço de notificações configurado pelo mentor.</li>
    </ul>
    <p>Esses fornecedores podem tratar dados em outros países conforme a arquitetura e os termos de cada serviço. A localização efetiva dos dados e o mecanismo contratual aplicável precisam ser confirmados nos contratos e configurações das contas antes da ativação; este aviso não afirma uma localização ou salvaguarda específica que a aplicação não verifica.</p>

    <h2>Retenção</h2>
    <p>A página institucional da mentoria informa retenção de até 60 dias após a sessão. A aplicação ainda não executa exclusão automática: os registros permanecem no Supabase até uma ação operacional de remoção. Para solicitações recusadas ou expiradas, que não geram uma sessão, o prazo de retenção precisa ser definido pelo controlador. Não envie dados sensíveis ou informações confidenciais no campo de desafio.</p>

    <h2>Seus direitos</h2>
    <p>Você pode solicitar confirmação e acesso, correção, informação sobre compartilhamento, anonimização, bloqueio ou eliminação quando aplicável, além de outras medidas previstas na LGPD. O canal para essas solicitações é o indicado no <a href="https://metrodesign.com.br/privacidade" target="_blank" rel="noreferrer">aviso oficial de privacidade da Metro Design</a>.</p>

    <p className="privacy-version">Versão 2.0 · Esta agenda não altera o aviso nem o tratamento de dados da página institucional.</p>
  </main>;
}
