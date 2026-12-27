import React from 'react';
import { createPortal } from 'react-dom';
import ActionsMenu from '../../components/ActionsMenu';

export const tabActionClass = 'block w-full px-3 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50';

function closeAfterCommand(event) {
  if (!event.target.closest('button:not(:disabled)')) return;
  const menu = event.currentTarget.closest('details');
  if (!menu?.open) return;
  menu.open = false;
  menu.querySelector('summary')?.focus();
}

export default function EngineeringTabActions({ target, label, children }) {
  if (target === null) return null;
  const content = <div onClick={closeAfterCommand}>{children}</div>;
  if (target) return createPortal(<div className="border-b border-slate-100 pb-1">{content}</div>, target);
  return <ActionsMenu label={label} className="self-end [&>summary]:h-6 [&>summary]:w-6 [&>summary]:text-lg">
    <div className="absolute right-0 top-7 z-50 w-64 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
      {content}
    </div>
  </ActionsMenu>;
}
