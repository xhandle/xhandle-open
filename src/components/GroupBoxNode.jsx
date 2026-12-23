// src/components/GroupBoxNode.jsx
import {safetyBorder} from './diagramSafety';
import { Handle, Position } from 'reactflow';

const hiddenHandleStyle = {
  width: 8,
  height: 8,
  opacity: 0,
  border: 'none',
  background: 'transparent',
};

export default function GroupBoxNode({ data, handles }) {
  const { label, groupKind, traceActive, systemElementColor, detailCanvas, commentCount = 0, onOpenComments } = data || {};
  const isFunctionGroup = groupKind === 'function';
  const palette = {
    csci: {
      border: '1px solid #2563EB',
      background: 'rgba(37, 99, 235, 0.05)',
      color: 'var(--info-text)',
      size: 13,
      weight: 700,
      radius: 18,
    },
    csc: {
      border: '1px solid #14B8A6',
      background: 'rgba(20, 184, 166, 0.055)',
      color: 'var(--success-text)',
      size: 12,
      weight: 700,
      radius: 16,
    },
    csu: {
      border: '1px solid #A855F7',
      background: 'rgba(168, 85, 247, 0.045)',
      color: 'var(--link)',
      size: 12,
      weight: 650,
      radius: 14,
    },
  };
  const arch = palette[groupKind];
  const systemElementStyle = groupKind === 'subsystem' && systemElementColor
    ? {
        border: `2px solid ${systemElementColor}`,
        background: `${systemElementColor}14`,
        color: systemElementColor,
      }
    : null;
  // Give each hierarchy level a visible tint, with restrained outer fills
  // because four nested containers overlap in CSU view.
  const detailBackground = groupKind === 'csc' ? 'rgba(20,184,166,0.08)'
    : groupKind === 'csu' ? 'rgba(168,85,247,0.06)'
    : groupKind === 'csci' ? 'rgba(37,99,235,0.025)'
    : systemElementColor ? `${systemElementColor}0A` : 'rgba(122,55,255,0.035)';
  const detailHeaderBackground = groupKind === 'csc' ? 'rgba(20,184,166,0.12)'
    : groupKind === 'csu' ? 'rgba(168,85,247,0.12)'
    : groupKind === 'csci' ? 'rgba(37,99,235,0.10)'
    : systemElementStyle?.background || 'rgba(122,55,255,0.10)';
  return (
    <div
      title={data?.safetyIssue ? 'Contains linked issue · '+data.safetyLevel : undefined}
      style={{
        width: '100%',
        height: '100%',
        border: data?.safetyIssue ? safetyBorder(data.safetyLevel) : systemElementStyle?.border || arch?.border || (isFunctionGroup ? '1px solid #BFD6FF' : '1px solid #D5D9E0'),
        borderRadius: arch?.radius || (isFunctionGroup ? 20 : 16),
        background: detailCanvas ? detailBackground : systemElementStyle?.background || arch?.background || (isFunctionGroup ? 'rgba(45, 125, 254, 0.05)' : 'rgba(122, 55, 255, 0.04)'),
        boxShadow: traceActive
          ? 'inset 0 0 0 2px rgba(20,184,166,0.75), 0 0 0 3px rgba(20,184,166,0.18)'
          : 'inset 0 0 0 1px rgba(0,0,0,0.02)',
        position: 'relative',
        pointerEvents: 'none',
      }}
    >
      {handles ?? <>
        <Handle type="target" position={Position.Left} id="left-target-0" style={hiddenHandleStyle} />
        <Handle type="source" position={Position.Left} id="left-source-0" style={hiddenHandleStyle} />
        <Handle type="target" position={Position.Right} id="right-target-0" style={hiddenHandleStyle} />
        <Handle type="source" position={Position.Right} id="right-source-0" style={hiddenHandleStyle} />
        <Handle type="target" position={Position.Top} id="top-target-0" style={hiddenHandleStyle} />
        <Handle type="source" position={Position.Top} id="top-source-0" style={hiddenHandleStyle} />
        <Handle type="target" position={Position.Bottom} id="bottom-target-0" style={hiddenHandleStyle} />
        <Handle type="source" position={Position.Bottom} id="bottom-source-0" style={hiddenHandleStyle} />
      </>}
      {commentCount > 0 && (
        <button
          type="button"
          className="nodrag nopan"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onOpenComments?.();
          }}
          title={`View ${commentCount} comment${commentCount === 1 ? '' : 's'}`}
          aria-label={`View ${commentCount} comment${commentCount === 1 ? '' : 's'}`}
          style={{
            position: 'absolute',
            top: 6,
            right: 8,
            zIndex: 6,
            minWidth: 24,
            height: 22,
            padding: '0 6px',
            borderRadius: 999,
            border: '1px solid rgba(122,55,255,0.35)',
            background: "var(--card)",
            color: 'var(--link)',
            fontSize: 11,
            fontWeight: 800,
            cursor: 'pointer',
            pointerEvents: 'auto',
          }}
        >
          💬 {commentCount}
        </button>
      )}
      <div
        className={data?.resizable ? 'x-artifact-group-drag-handle' : undefined}
        style={{
          position: 'absolute',
          top: 6,
          left: 8,
          padding: '2px 8px',
          fontSize: arch?.size || (isFunctionGroup ? 13 : 12),
          fontWeight: arch?.weight || 600,
          color: systemElementStyle?.color || arch?.color || 'var(--link)',
          background: "var(--card)",
          border: systemElementStyle?.color ? `1px solid ${systemElementStyle.color}` : '1px solid #E6E8EF',
          borderRadius: 8,
          lineHeight: 1.2,
          whiteSpace: 'nowrap',
          boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
          pointerEvents: data?.resizable ? 'auto' : 'none',
          cursor: data?.resizable ? 'grab' : undefined,
          ...(data?.overviewEndpoint ? {
            inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center',
            padding: '8px 16px', fontSize: 22, fontWeight: 650, whiteSpace: 'normal',
            overflowWrap: 'anywhere', overflow: 'hidden', color: 'var(--text)',
            background: 'transparent', border: 'none', boxShadow: 'none',
          } : {}),
          ...(detailCanvas ? {
            top: 0, left: 0, right: 0, padding: '5px 8px',
            border: 'none', borderRadius: '8px 8px 0 0', boxShadow: 'none',
            background: detailHeaderBackground,
            color: "var(--text)", overflow: 'hidden', textOverflow: 'ellipsis',
          } : {}),
        }}
      >
        <span data-diagram-label>{label}</span>
      </div>
    </div>
  );
}
