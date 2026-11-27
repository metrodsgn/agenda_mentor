import Link from 'next/link';

export default function PrivacyPage() {
  return <main className="privacy-page">
    <Link href="/">← Voltar ao agendamento</Link>
    <h1>Aviso de privacidade da mentoria</h1>
    <p>Os dados informados nesta aplicação destinam-se à organização da sessão de mentoria. No modo de demonstração, reservas e configurações fictícias ficam somente no armazenamento local deste navegador e não são enviados a serviços externos. Você pode apagá-los limpando os dados locais do navegador.</p>
    <p>Na configuração de produção, os dados necessários para agendar serão armazenados no Supabase e usados para criar o evento solicitado no Google Calendar e enviar as comunicações de confirmação. O responsável pelo tratamento deverá publicar os dados de contato, prazo de retenção e canal para solicitações LGPD antes de ativar as reservas reais.</p>
    <p>Não informe dados sensíveis ou informações confidenciais da startup no campo de desafio. A sessão e os dados de contato só serão compartilhados com Humberto Mascarenhas para realizar a mentoria.</p>
  </main>;
}
