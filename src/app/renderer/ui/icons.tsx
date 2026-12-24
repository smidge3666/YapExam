import type { ReactNode } from "react";

interface IconProps {
  readonly size?: number;
  readonly className?: string;
}

function StrokeIcon({ size = 16, className, children }: IconProps & { readonly children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {children}
    </svg>
  );
}

export function HomeIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5.5 9.5V20a1 1 0 0 0 1 1h4v-5.5a1.5 1.5 0 0 1 3 0V21h4a1 1 0 0 0 1-1V9.5" />
    </StrokeIcon>
  );
}

export function SubjectsIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </StrokeIcon>
  );
}

export function PracticeIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="m12 3.5 2.65 5.38 5.93.86-4.29 4.18 1.01 5.9L12 17.03l-5.3 2.79 1.01-5.9-4.29-4.18 5.93-.86L12 3.5Z" />
    </StrokeIcon>
  );
}

export function AnkiIcon({ size = 16, className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect x="2.5" y="2.5" width="19" height="19" rx="4.5" fill="#2a2d34" stroke="currentColor" strokeWidth="1.4" strokeOpacity="0.65" />
      <path
        d="M12.9 5.8 14.7 9.6l4.1.6-3 2.9.7 4.1-3.6-1.9-3.7 1.9.7-4.1-3-2.9 4.1-.6 1.9-3.8Z"
        fill="#39a0ff"
        stroke="#8fd0ff"
        strokeWidth="0.9"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SettingsIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M10 2.5h4l.55 2.8 2 1.15 2.7-.95 1.9 3.3-2.15 1.9v2.6l2.15 1.9-1.9 3.3-2.7-.95-2 1.15L14 21.5h-4l-.55-2.8-2-1.15-2.7.95-1.9-3.3 2.15-1.9v-2.6l-2.15-1.9 1.9-3.3 2.7.95 2-1.15.55-2.8Z" />
      <circle cx="12" cy="12" r="2.8" />
    </StrokeIcon>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m19.5 19.5-3.9-3.9" />
    </StrokeIcon>
  );
}

export function PanelRightIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <rect x="3" y="4.5" width="18" height="15" rx="3" />
      <path d="M15 4.5v15" />
    </StrokeIcon>
  );
}

export function MoreHorizontalIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <circle cx="6" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="18" cy="12" r="1.2" fill="currentColor" stroke="none" />
    </StrokeIcon>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M12 5v14M5 12h14" />
    </StrokeIcon>
  );
}

export function MinimizeIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M6 12h12" />
    </StrokeIcon>
  );
}

export function MaximizeIcon({ active = false, ...props }: IconProps & { readonly active?: boolean }) {
  return (
    <StrokeIcon {...props}>
      {active ? (
        <>
          <path d="M9 4v5H4" />
          <path d="M15 20v-5h5" />
          <path d="M20 9h-5V4" />
          <path d="M4 15h5v5" />
        </>
      ) : (
        <>
          <path d="M14.5 4.5h5v5" />
          <path d="M9.5 19.5h-5v-5" />
          <path d="m19.5 4.5-5.7 5.7" />
          <path d="m4.5 19.5 5.7-5.7" />
        </>
      )}
    </StrokeIcon>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M6 6 18 18M18 6 6 18" />
    </StrokeIcon>
  );
}

export function ArrowUpIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M12 18V6" />
      <path d="m6.5 11.5 5.5-5.5 5.5 5.5" />
    </StrokeIcon>
  );
}

export function ArrowDownIcon(props: IconProps) {
  return (
    <StrokeIcon {...props}>
      <path d="M12 6v12" />
      <path d="m6.5 12.5 5.5 5.5 5.5-5.5" />
    </StrokeIcon>
  );
}

export function ChevronRightIcon(props: IconProps) {
  return <StrokeIcon {...props}><path d="m9 6 6 6-6 6" /></StrokeIcon>;
}
