import React from 'react';

const CommandshipIcon: React.FC<{ className?: string, style?: React.CSSProperties }> = ({ className, style }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    style={style}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M18 10a4 4 0 0 0-3.87-3.95" />
    <path d="M6.3 19.3a4.01 4.01 0 0 0 5.4-5.4" />
    <path d="M12 20a8 8 0 0 0 8-8" />
    <path d="M12 4a8 8 0 0 0-8 8" />
  </svg>
);

export default CommandshipIcon;