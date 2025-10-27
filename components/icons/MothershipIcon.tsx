import React from 'react';

const MothershipIcon: React.FC<{ className?: string, style?: React.CSSProperties }> = ({ className, style }) => (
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
    <path d="M12 2L12 8" />
    <path d="M12 16L12 22" />
    <path d="M17 7L12 12L7 7" />
    <path d="M7 17L12 12L17 17" />
  </svg>
);

export default MothershipIcon;