import type { ReactNode } from "react";

/** Line icons on a 24-unit grid; colour comes from CSS. */
function Icon(props: { children: ReactNode }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {props.children}
    </svg>
  );
}

export const TAB_ICONS: Record<string, ReactNode> = {
  Command: (
    <Icon>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" />
    </Icon>
  ),
  Incidents: (
    <Icon>
      <path d="M8 3h9a2 2 0 0 1 2 2v12" />
      <path d="M5 7a2 2 0 0 1 2-2h1v14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-2H10" />
      <path d="M11 9h5M11 13h5" />
    </Icon>
  ),
  Fleet: (
    <Icon>
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="18" cy="6" r="2.5" />
      <circle cx="6" cy="18" r="2.5" />
      <circle cx="18" cy="18" r="2.5" />
      <path d="M8 8l2.5 2.5M16 8l-2.5 2.5M8 16l2.5-2.5M16 16l-2.5-2.5" />
      <rect x="10" y="10" width="4" height="4" rx="1" />
    </Icon>
  ),
  Security: (
    <Icon>
      <path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z" />
      <path d="M9 12l2 2 4-4" />
    </Icon>
  ),
  Analytics: (
    <Icon>
      <path d="M4 4v16h16" />
      <path d="M8 16v-4M12 16V8M16 16v-6M20 16v-9" />
    </Icon>
  ),
  System: (
    <Icon>
      <rect x="6" y="6" width="12" height="12" rx="2" />
      <rect x="9.5" y="9.5" width="5" height="5" rx="0.5" />
      <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
    </Icon>
  ),
};

export const UserIcon = () => (
  <Icon>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21a8 8 0 0 1 16 0" />
  </Icon>
);

export const PlayIcon = () => (
  <Icon>
    <path d="M7 4.5v15l12-7.5z" fill="currentColor" />
  </Icon>
);

export const ClapperIcon = () => (
  <Icon>
    <path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    <path d="M3 11 2.3 8.6a2 2 0 0 1 1.4-2.5l13-3.6a2 2 0 0 1 2.4 1.4L20 6 3 11z" />
    <path d="M7 5.2l3 4M12.5 3.7l3 4" />
  </Icon>
);

export const SoundIcon = (props: { on: boolean }) => (
  <Icon>
    <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
    {props.on ? (
      <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" />
    ) : (
      <path d="M16 9.5l5 5M21 9.5l-5 5" />
    )}
  </Icon>
);
