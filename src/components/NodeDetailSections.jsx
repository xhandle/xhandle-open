import React, {useState} from 'react';

const sectionStyle = {marginTop: 14, borderTop: '1px solid rgb(var(--x-text) / 0.1)', paddingTop: 12};
const headingStyle = {
  cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
  gap: 12, marginBottom: 10, listStyle: 'none',
};
const cardStyle = {
  border: '1px solid rgba(45,125,254,0.18)', borderRadius: 8, background: 'var(--panel)', overflow: 'hidden',
};
const cardHeaderStyle = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '8px 10px',
  background: 'var(--info-bg)', color: 'var(--info-text)', fontSize: 12, fontWeight: 700,
};
const cardActionStyle = {
  flex: '0 0 auto', border: 'none', background: 'transparent', color: 'var(--link)', fontSize: 12,
  fontWeight: 700, textDecoration: 'underline', cursor: 'pointer', padding: 0,
};
const truncated = {minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'};

export function NodeDetailSection({label, count, countLabel = 'result', children}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details style={sectionStyle} onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary className="[&::-webkit-details-marker]:hidden" style={headingStyle}>
        <span style={{fontSize: 14, fontWeight: 700, color: 'var(--text)'}}>{label}</span>
        {count != null && <span style={{fontSize: 12, color: 'var(--muted)'}}>{count} {countLabel}{count === 1 ? '' : 's'}</span>}
      </summary>
      {expanded && children()}
    </details>
  );
}

export function NodeDetailList({children}) {
  return (
    <div style={{display: 'grid', gap: 10, maxHeight: 'min(320px, 36vh)', overflowY: 'auto', paddingRight: 4}}>
      {children}
    </div>
  );
}

export function NodeDetailCard({title, onOpenRow, children}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div style={cardStyle}>
      <div style={cardHeaderStyle}>
        <span style={truncated}>{title}</span>
        {onOpenRow && <button type="button" style={cardActionStyle} onClick={onOpenRow}>Open in table</button>}
      </div>
      <details onToggle={event => setExpanded(event.currentTarget.open)} style={{borderTop: '1px solid rgba(45,125,254,0.12)'}}>
        <summary style={{
          cursor: 'pointer', padding: '7px 10px', fontSize: 12, fontWeight: 700,
          color: 'var(--link)', listStylePosition: 'inside',
        }}>
          Details
        </summary>
        {expanded && children()}
      </details>
    </div>
  );
}

export function NodeDetailFields({fields, children}) {
  return (
    <div style={{display: 'grid', gap: 4, padding: '0 10px 10px', fontSize: 12, color: 'var(--muted)'}}>
      {fields.map(([label, value], index) => value !== '' && value != null && (
        <div key={`${label}-${index}`} style={{display: 'grid', gridTemplateColumns: '170px minmax(0, 1fr)', gap: 8}}>
          <span style={{fontWeight: 700, color: 'var(--text)'}}>{label}</span>
          <span style={truncated}>{String(value)}</span>
        </div>
      ))}
      {children}
    </div>
  );
}
