const SYSTEM_ELEMENT_COLORS = [
  '#2D7DFE',
  '#14B8A6',
  '#A855F7',
  '#F59E0B',
  '#64748B',
  '#22C55E',
  '#06B6D4',
  '#EC4899',
  '#6366F1',
  '#84CC16',
  '#F97316',
  '#0EA5E9',
];

export function stableColorForSystemElement(value) {
  const text = String(value || '').trim();
  if (!text) return SYSTEM_ELEMENT_COLORS[0];
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  }
  return SYSTEM_ELEMENT_COLORS[Math.abs(hash) % SYSTEM_ELEMENT_COLORS.length];
}

export function compactArchBoxSize(label, kind) {
  const textWidth = String(label || '').length * 7.5 + 72;
  if (kind === 'subsystem') {
    return { width: Math.min(520, Math.max(320, textWidth)), height: 128 };
  }
  if (kind === 'csci') {
    return { width: Math.min(460, Math.max(280, textWidth)), height: 120 };
  }
  return { width: Math.min(360, Math.max(240, textWidth)), height: 104 };
}
