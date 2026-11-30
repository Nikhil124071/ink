import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router-dom';

export type Tone = 'red' | 'orange' | 'green' | 'blue' | 'neutral';

/** Accent text colour for each tone (used for numbers, status words, dots). */
export const toneColor: Record<Tone, string> = {
  red: 'var(--red-text)',
  orange: 'var(--orange-text)',
  green: 'var(--green-text)',
  blue: 'var(--blue-text)',
  neutral: 'var(--text-4)',
};
export const toneBg: Record<Tone, string> = {
  red: 'var(--red-bg)',
  orange: 'var(--orange-bg)',
  green: 'var(--green-bg)',
  blue: 'var(--blue-bg)',
  neutral: 'var(--surface-3)',
};

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ');

/* ---------- Shells ---------- */

export function PhoneScreen({ children }: { children: ReactNode }) {
  return (
    <div className="phone-stage">
      <div className="phone">{children}</div>
    </div>
  );
}

export function AppHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="app-header">
      <div className="brand">ALIENS.</div>
      {children}
    </header>
  );
}

export function RolePill({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="role-pill">
      {children}
    </Link>
  );
}

export function ScrollArea({ children, withNav, style }: { children: ReactNode; withNav?: boolean; style?: CSSProperties }) {
  return (
    <main className={cx('scroll', withNav && 'scroll--nav')} style={style}>
      {children}
    </main>
  );
}

export function PageTitle({ title, sub, sample }: { title: ReactNode; sub?: ReactNode; sample?: boolean | string }) {
  return (
    <div>
      <h1 className="page-title">{title}</h1>
      {sub && <div className="page-sub">{sub}</div>}
      {sample && (
        <div style={{ marginTop: 10 }}>
          <SampleBadge>{typeof sample === 'string' ? sample : undefined}</SampleBadge>
        </div>
      )}
    </div>
  );
}

/**
 * Marks anything built from sample or simulated data. Required wherever such data is
 * shown, so it is never mistaken for live data (directive §2). Text, not colour alone.
 */
export function SampleBadge({ children }: { children?: ReactNode }) {
  return (
    <span
      role="note"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        fontSize: 12,
        fontWeight: 700,
        letterSpacing: 0.3,
        padding: '4px 10px',
        borderRadius: 99,
        border: '1px dashed var(--border-button)',
        color: 'var(--text-2)',
      }}
    >
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 8v5M12 16.5v.5" />
      </svg>
      {children ?? 'SAMPLE DATA · not live'}
    </span>
  );
}

/** Today's date as staff in India see it, e.g. "Monday, 30 November". */
export function todayLabel(now = new Date()) {
  return now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' });
}

/* ---------- Building blocks ---------- */

export function Card({
  children,
  size = 'md',
  filled,
  className,
  style,
}: {
  children: ReactNode;
  size?: 'md' | 'lg';
  filled?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div className={cx('card', size === 'lg' && 'card--lg', filled && 'card--filled', className)} style={style}>
      {children}
    </div>
  );
}

type ButtonVariant = 'primary' | 'outline' | 'success' | 'ghost' | 'small';

export function Button({
  variant = 'primary',
  size,
  block,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: 'md';
  block?: boolean;
}) {
  return (
    <button
      type="button"
      className={cx(
        'btn',
        variant === 'small' ? 'btn--sm' : `btn--${variant}`,
        size === 'md' && 'btn--md',
        block && 'btn--block',
        className,
      )}
      {...rest}
    />
  );
}

export function ButtonLink({
  to,
  variant = 'primary',
  size,
  children,
}: {
  to: string;
  variant?: 'primary' | 'outline';
  size?: 'md';
  children: ReactNode;
}) {
  return (
    <Link to={to} className={cx('btn', `btn--${variant}`, size === 'md' && 'btn--md')}>
      {children}
    </Link>
  );
}

/** A button that switches to a green "done" state once it has been pressed. */
export function ConfirmButton({
  done,
  onClick,
  label,
  doneLabel,
  size,
}: {
  done: boolean;
  onClick: () => void;
  label: string;
  doneLabel: string;
  size?: 'md';
}) {
  return (
    <Button variant={done ? 'success' : 'primary'} size={size} onClick={onClick} aria-live="polite">
      {done ? doneLabel : label}
    </Button>
  );
}

export function Tag({ tone, children, large }: { tone: Tone; children: ReactNode; large?: boolean }) {
  return <span className={cx('tag', large && 'tag--lg', `tone-${tone}`)}>{children}</span>;
}

export function Chip({
  selected,
  onClick,
  children,
  small,
  style,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
  small?: boolean;
  style?: CSSProperties;
}) {
  return (
    <button type="button" className={cx('chip', small && 'chip--sm')} aria-pressed={selected} onClick={onClick} style={style}>
      {children}
    </button>
  );
}

export function Stat({
  value,
  label,
  color,
  icon,
  valueSize,
}: {
  value: ReactNode;
  label: ReactNode;
  color?: string;
  icon?: ReactNode;
  valueSize?: number;
}) {
  return (
    <div className="stat">
      {icon}
      <div className="stat__value" style={{ color, fontSize: valueSize, marginTop: icon ? 6 : undefined }}>
        {value}
      </div>
      <div className="stat__label">{label}</div>
    </div>
  );
}

export function StatGrid({ columns, children }: { columns: number; children: ReactNode }) {
  return (
    <div className="stat-grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {children}
    </div>
  );
}

export function Dot({ color, size = 10 }: { color: string; size?: number }) {
  return <span className="dot" style={{ background: color, width: size, height: size }} />;
}

export function Notice({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <div className="notice" style={style}>
      {children}
    </div>
  );
}

export function AiBadge() {
  return (
    <span
      style={{
        fontSize: 11,
        fontWeight: 700,
        background: 'var(--ai-bg)',
        color: 'var(--ai-text)',
        padding: '2px 7px',
        borderRadius: 6,
      }}
    >
      AI
    </span>
  );
}

export function BottomNav<K extends string>({
  tabs,
  active,
  onChange,
}: {
  tabs: { key: K; label: string }[];
  active: K;
  onChange: (key: K) => void;
}) {
  return (
    <nav className="bottom-nav" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          aria-current={active === t.key ? 'page' : undefined}
          onClick={() => onChange(t.key)}
          style={tabs.length <= 3 ? { fontSize: 14 } : undefined}
        >
          {t.label}
        </button>
      ))}
    </nav>
  );
}

export function Segmented<K extends string>({
  options,
  value,
  onChange,
}: {
  options: { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
}) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button key={o.key} type="button" aria-pressed={value === o.key} onClick={() => onChange(o.key)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Small day badge, e.g. "DAY 45", tinted by tone. */
export function DayBadge({ day, tone }: { day: string; tone: Tone }) {
  return (
    <div
      style={{
        width: 48,
        height: 48,
        borderRadius: 14,
        background: toneBg[tone],
        color: tone === 'neutral' ? 'var(--text-2)' : toneColor[tone],
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      <span style={{ fontSize: 10, fontWeight: 700 }}>DAY</span>
      <span style={{ fontSize: 17, fontWeight: 700 }}>{day}</span>
    </div>
  );
}
