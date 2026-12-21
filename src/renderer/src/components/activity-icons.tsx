// The activity bar's and the Explorer header's pictures. Drawn in
// `currentColor`, so a button's own colour (lit, quiet, greyed) is the icon's.
// Every one is decoration: the button around it carries the name.
import React from 'react';

function Icon(props: { size: number; children: React.ReactNode }): React.JSX.Element {
  return (
    <svg
      aria-hidden
      width={props.size}
      height={props.size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ display: 'block' }}
    >
      {props.children}
    </svg>
  );
}

const BAR = 20;
const HEAD = 14;

export const SessionsIcon = (): React.JSX.Element => (
  <Icon size={BAR}>
    <path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />
  </Icon>
);
export const ExplorerIcon = (): React.JSX.Element => (
  <Icon size={BAR}>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </Icon>
);
export const SearchIcon = (): React.JSX.Element => (
  <Icon size={BAR}>
    <circle cx="10.5" cy="10.5" r="6" />
    <path d="M15 15l5.5 5.5" />
  </Icon>
);
export const NewFileIcon = (): React.JSX.Element => (
  <Icon size={HEAD}>
    <path d="M13 3H6v18h7M13 3l5 5v3M13 3v5h5M18 15v6M15 18h6" />
  </Icon>
);
export const NewFolderIcon = (): React.JSX.Element => (
  <Icon size={HEAD}>
    <path d="M21 11V9.5a2 2 0 0 0-2-2h-8L9 5H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h7M18 15v6M15 18h6" />
  </Icon>
);
export const RefreshIcon = (): React.JSX.Element => (
  <Icon size={HEAD}>
    <path d="M20 11a8 8 0 1 0-2.3 6.7M20 4v7h-7" />
  </Icon>
);
