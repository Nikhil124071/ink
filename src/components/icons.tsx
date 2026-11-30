import type { ReactNode, SVGProps } from 'react';

type IconProps = { size?: number; color?: string; strokeWidth?: number } & Omit<
  SVGProps<SVGSVGElement>,
  'color'
>;

function Icon({
  size = 24,
  color = 'currentColor',
  strokeWidth = 2,
  children,
  viewBox = '0 0 24 24',
  ...rest
}: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={viewBox}
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const BellIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
    <path d="M13.7 21a2 2 0 0 1-3.4 0" />
  </Icon>
);

export const UserCircleIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="10" />
    <circle cx="12" cy="10" r="3" />
    <path d="M6.2 18.8a7 7 0 0 1 11.6 0" />
  </Icon>
);

export const ChatIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
  </Icon>
);

export const ClockIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </Icon>
);

export const PaletteIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 3a9 9 0 1 0 0 18c1 0 1.5-.7 1.5-1.5 0-1.2-1-1.5-1-2.5s.8-1.5 2-1.5H17a4 4 0 0 0 4-4c0-4.7-4-8.5-9-8.5z" />
    <circle cx="7.5" cy="11" r="1" />
    <circle cx="10" cy="7" r="1" />
    <circle cx="15" cy="7.5" r="1" />
  </Icon>
);

export const CalendarIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </Icon>
);

export const MicIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </Icon>
);

export const BackIcon = (p: IconProps) => (
  <Icon strokeWidth={2.2} {...p}>
    <path d="M15 5l-7 7 7 7" />
  </Icon>
);

export const CheckIcon = (p: IconProps) => (
  <Icon strokeWidth={2.5} {...p}>
    <path d="M5 12l5 5 9-10" />
  </Icon>
);

export const ImageIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3" y="3" width="18" height="18" rx="3" />
    <circle cx="9" cy="9" r="2" />
    <path d="M21 15l-5-5L5 21" />
  </Icon>
);

export const FileIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M14 3H6v18h12V7z" />
    <path d="M14 3v4h4" />
  </Icon>
);

export const StarIcon = ({ filled, ...p }: IconProps & { filled?: boolean }) => (
  <Icon strokeWidth={1.6} fill={filled ? 'var(--star)' : 'none'} color="var(--star)" {...p}>
    <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" />
  </Icon>
);

/** Line-art placeholder for the Shiva design thumbnail. */
export const ShivaArt = ({ width = 56, height = 80, color = '#8A8A8A' }) => (
  <svg width={width} height={height} viewBox="0 0 56 80" fill="none" stroke={color} strokeWidth="1.3" aria-hidden="true">
    <path d="M28 4v72" />
    <path d="M20 10l8-6 8 6" />
    <path d="M22 14h12" />
    <circle cx="28" cy="34" r="10" />
    <path d="M28 28v4M24 38q4 3 8 0" />
    <path d="M14 56q14-10 28 0" />
    <path d="M10 70q18-8 36 0" />
  </svg>
);

/** Line-art placeholder for the Lotus design thumbnail. */
export const LotusArt = () => (
  <svg width="52" height="52" viewBox="0 0 52 52" fill="none" stroke="#333" strokeWidth="1" aria-hidden="true">
    <path d="M26 8v4M26 40v4" />
    <path d="M26 36c-4-5-4-12 0-18 4 6 4 13 0 18z" />
    <path d="M26 36c-7-1-11-7-12-13 6 1 10 6 12 13z" />
    <path d="M26 36c7-1 11-7 12-13-6 1-10 6-12 13z" />
    <path d="M26 36c-9 2-14-1-17-5M26 36c9 2 14-1 17-5" />
  </svg>
);

export const SearchIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </Icon>
);
