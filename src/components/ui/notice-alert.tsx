import type { ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, TriangleAlert } from 'lucide-react';

export type NoticeAlertTone = 'primary' | 'info' | 'success' | 'warning' | 'destructive';

type Props = {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  tone?: NoticeAlertTone;
  className?: string;
  id?: string;
  compact?: boolean;
};

export function NoticeAlert({ title, description, children, tone = 'info', className = '', id, compact = false }: Props) {
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'warning' ? TriangleAlert : tone === 'destructive' ? AlertCircle : Info;
  return <div id={id} className={`notice-alert notice-alert--${tone}${compact ? ' notice-alert--compact' : ''}${className ? ` ${className}` : ''}`} role={tone === 'destructive' || tone === 'warning' ? 'alert' : 'status'}>
    <Icon className="notice-alert__icon" aria-hidden="true" />
    <div className="notice-alert__content"><strong className="notice-alert__title">{title}</strong>{description && <div className="notice-alert__description">{description}</div>}{children && <div className="notice-alert__actions">{children}</div>}</div>
  </div>;
}
