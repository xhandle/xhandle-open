import {markSafetyNodes,projectSafetyLabels,safetyBorder} from './diagramSafety';
import { arrangeCsciNodes, routeCsciEdges } from './csciLayout';
import { compactArchBoxSize, stableColorForSystemElement } from './architectureNodeStyle';
import ArchitectureGroupBox from './GroupBoxNode';
import { withCsuVisibleHandles } from './csuVisibleHandles';
import { OrthogonalFunctionEdge as OrthogonalFallbackEdge } from './OrthogonalFunctionEdge';
import { applyTableContainerDetails, rowsWithDiagramDetails } from './functionalDiagramTableDetails';
import { preserveGroupMetadata } from './diagramGroupMetadata';
import { expandManualAncestorsForDrag, manualDropTarget, reparentManualElements, resizeManualContainer, rowsWithManualSubsystem } from './manualDiagramEditing';
import { createPresentationCache, clearEdgeSelection, indexNodesByParent } from './diagramPresentationCache';
import useCodeArchitectureQuickSearch from './useCodeArchitectureQuickSearch';
import { classifyAssociatedHazard } from './associatedHazardClassification';
import { initialDiagramLayoutPending, readDiagramViewport } from './functionalDiagramInitialization';
// LiteSummaryDiagramReactFlow.js — xHandle look, NO AUTO LAYOUT + ONE-TIME CLEAN & SPREAD
// - Positions persist across unmounts
// - One-time overlap removal + viewport spread after prompt via `cleanOnceKey` prop or `ref.cleanOnce()`
// - Renaming a node preserves its position; label/desc edits do NOT trigger layout

import React, {
  useMemo,
  useCallback,
  useEffect,
  useState,
  useRef,
  forwardRef,
  useImperativeHandle,
} from 'react';
import ReactFlow, {
  ReactFlowProvider,
  Background,
  Controls,
  Handle,
  NodeResizer,
  MarkerType,
  Position,
  addEdge,
  useNodesState,
  useNodesInitialized,
  useEdgesState,
  ConnectionMode,
  StepEdge,
  useReactFlow,
  useUpdateNodeInternals,
} from 'reactflow';
import 'reactflow/dist/style.css';
import './functionalDiagramCursors.css';
import './functionalViewportNavigation.css';
import { diagramRectsOverlap, GROUP_COLLISION_CLEARANCE } from './functionalDiagramCollision';
import { separateContainedFunctions, tightenSystemSpacing, systemForElement, tightenSystemSubsystemSpacing, separateSystemGroups, rowsWithDiagramSystems, reconcileTableSystems, absoluteElementPosition, applyGroupGeometry, canContainElement, detachDeletedSystemParents, fitSystemAncestors, isSystemGroup, orderParentElements } from './functionalSystemGroups';
import { captureFullDiagram } from './utils/captureFullDiagram';
import { captureReportDiagramImages } from './utils/captureReportDiagramImages';
import { SmartBezierEdge } from '@tisoap/react-flow-smart-edge';
import ELK from 'elkjs/lib/elk.bundled.js';
import {
  buildFunctionSubsystemOwnershipMap,
  DIAGRAM_NODE_PROVENANCE,
  getDiagramNodeProvenance,
  isLegacyGeneratedContainerArtifact,
  reconcileStoredManualNodes,
  resolveGeneratedNodePlacement,
  withDiagramNodeProvenance,
} from './functionalDiagramNodeReconciliation';
import { downloadDrawioXml } from './utils/exportDrawio';
import { buildAIAuthOpts } from './backendConfig';
import { buildFunctionalNodeDetails, getFunctionalNodeDetails } from './functionalNodeDetails';
import {
  commentsForDiagramTarget,
  createDiagramComment,
  loadDiagramComments,
  saveDiagramComments,
} from './diagramComments';

/* ================================
 * Brand & Theme
 * ================================ */
const BRAND = {
  blue: '#2D7DFE',
  purple: '#7A37FF',
  yellow: '#F3B63F',
  light: '#ECEEFF',
  dark: '#0F0F12',
};

const THEME = {
  radius: 14,
  node: {
    w: 240,
    h: 96,
    pad: 12,
    shadow: '0 6px 20px rgba(24, 29, 54, 0.10)',
    borderAlpha: 0.35,
    titleSize: 14,
  },
  edge: {
    width: 2.5,
    hoverWidth: 3.5,
    opacity: 0.92,
    hoverOpacity: 1,
  },
  canvas: {
    padX: 80,
    padY: 60,
    // Keep very large diagrams out of the expensive, all-nodes overview state.
    // The complete model remains navigable by panning, but zoom stops at 15%.
    minZoom: 0.15,
    maxZoom: 1.8,
  },
};

const GROUP = {
  w: 420,
  h: 280,
  minW: 320,
  minH: 180,
  padX: 18,
  padTop: 46,
  padBottom: 18,
  radius: 16,
};

const NODE_LAYOUT = {
  w: THEME.node.w + THEME.node.pad * 2,
  h: THEME.node.h + THEME.node.pad * 2,
};

const AUTO_CATEGORY = {
  minW: NODE_LAYOUT.w + 72,
  minH: NODE_LAYOUT.h + 80,
  padX: 56,
  padTop: 72,
  padBottom: 48,
  nodeGapX: 340,
  nodeGapY: 180,
  gapX: 260,
  gapY: 220,
};

const NOTE = {
  w: 240,
  h: 160,
};

const COLOR_PRESETS = [
  BRAND.blue,
  BRAND.purple,
  BRAND.yellow,
  '#22C55E',
  '#EF4444',
  '#14B8A6',
];
const EDIT_COLOR_PRESETS = [...COLOR_PRESETS, '#000000'];

// Arrow size knob (in px)
const ARROW_SIZE = 18;

const EDGE_ROUTING_STYLES = {
  BEZIER: 'bezier',
  RECTANGULAR: 'rectangular',
};

function normalizeEdgeRoutingStyle(value) {
  return value === EDGE_ROUTING_STYLES.RECTANGULAR
    ? EDGE_ROUTING_STYLES.RECTANGULAR
    : EDGE_ROUTING_STYLES.BEZIER;
}

function edgeTypeForRoutingStyle(value) {
  return normalizeEdgeRoutingStyle(value) === EDGE_ROUTING_STYLES.RECTANGULAR
    ? 'manualOrthogonal'
    : 'smartBezier';
}

export { buildManualOrthogonalRoute, MANUAL_EDGE_ENDPOINT_SPACING, ORTHOGONAL_MIN_BEND_RUN } from './OrthogonalFunctionEdge';

/* ================================
 * Utilities
 * ================================ */
const rgba = (hex, alpha) => {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};

function positionsAbsMapFromRF(rfNodes) {
  const m = new Map();
  const byId = new Map((rfNodes || []).map(node => [node.id, node]));
  (rfNodes || []).forEach((n) => {
    const p = getNodeAbsolutePosition(n, byId);
    m.set(n.id, { x: p.x, y: p.y });
  });
  return m;
}

function downloadJson(payload, filename) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function extractChatText(payload) {
  const candidates = [
    payload?.choices?.[0]?.message?.content,
    payload?.choices?.[0]?.text,
    payload?.result,
    payload?.answer,
    payload?.content,
    payload?.message,
    payload?.text,
    payload?.data?.result,
    payload?.data?.content,
  ];
  return candidates
    .map((value) => (typeof value === 'string' ? value.trim() : ''))
    .find(Boolean) || '';
}

function cleanGeneratedDescription(value) {
  return String(value || '')
    .replace(/^```(?:text|markdown)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .replace(/^description\s*:\s*/i, '')
    .trim();
}

function cleanNodeForExport(node) {
  return {
    id: node.id,
    type: node.type || 'default',
    label: node.data?.label || node.id,
    ...(node.data?.elementType ? { elementType: node.data.elementType } : {}),
    description: node.data?.description || '',
    position: node.position || { x: 0, y: 0 },
    positionAbsolute: node.positionAbsolute || node.position || { x: 0, y: 0 },
    parentNode: node.parentNode || null,
    extent: node.extent || null,
    width: node.width || null,
    height: node.height || null,
    style: node.style || null,
    data: {
      brandColor: node.data?.brandColor || null,
      brandTint: node.data?.brandTint || null,
    },
  };
}

function cleanEdgeForExport(edge) {
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: edge.sourceHandle || null,
    targetHandle: edge.targetHandle || null,
    label: edge.data?.baseLabel || edge.label || edge.data?.label || '',
    type: edge.type || 'default',
    animated: !!edge.animated,
    style: edge.style || null,
    markerStart: edge.markerStart || null,
    markerEnd: edge.markerEnd || null,
    data: edge.data || null,
  };
}

/* ================================
 * Occupied spots from existing edges
 * ================================ */
function getOccupiedSpotsFromEdges(edges) {
  const occ = new Set();
  edges.forEach((e) => {
    const s = parseHandleId(e.sourceHandle);
    const t = parseHandleId(e.targetHandle);
    if (s) occ.add(spotKey(e.source, s.side, s.idx));
    if (t) occ.add(spotKey(e.target, t.side, t.idx));
  });
  return occ;
}

/* ================================
 * Prevent overlapping node placement
 * ================================ */
const GRID = 16;
const GAP = 24;

const snap = (v) => Math.round(v / GRID) * GRID;

function isOverlapping(a, b) {
  const w = THEME.node.w, h = THEME.node.h;
  return (
    Math.abs((a.x + w / 2) - (b.x + w / 2)) < (w + GAP) / 2 &&
    Math.abs((a.y + h / 2) - (b.y + h / 2)) < (h + GAP) / 2
  );
}

function nearestFreePosition({ x, y }, existing) {
  let r = 0, step = GRID;
  const maxRings = 50;
  const base = { x: snap(x), y: snap(y) };
  const taken = existing.map((n) => ({ x: n.position.x, y: n.position.y }));
  if (!taken.some((p) => isOverlapping(p, base))) return base;
  for (let ring = 1; ring <= maxRings; ring++) {
    r += step;
    const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    for (const [dx, dy] of dirs) {
      const candidate = { x: snap(base.x + dx * r), y: snap(base.y + dy * r) };
      if (!taken.some((p) => isOverlapping(p, candidate))) return candidate;
    }
  }
  return base;
}

/* ================================
 * ELK one-time layout helpers
 * ================================ */
const elk = new ELK();
const ELK_DEFAULTS = {
  'elk.algorithm': 'layered',
  'elk.direction': 'RIGHT',
  'elk.spacing.nodeNode': '200',
  'elk.layered.spacing.nodeNodeBetweenLayers': '300',
  'elk.padding': '[top=40,left=60,bottom=40,right=60]',
  'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
  'elk.edgeRouting': 'ORTHOGONAL',
};

function toElkGraph({ nodes, edges, subsystemEndpoints }) {
  const nodeIds = new Set(nodes.map((node) => node.id));
  const layoutEdges = edges.filter((edge) => (
    nodeIds.has(edge.source) && nodeIds.has(edge.target)
  ));
  return {
    id: 'root',
    layoutOptions: ELK_DEFAULTS,
    children: nodes.map((n) => ({
      id: n.id,
      ...(subsystemEndpoints
        ? { ...compactArchBoxSize(n.data.label, 'subsystem'), ...n.data.customSize }
        : { width: THEME.node.w, height: THEME.node.h }),
    })),
    edges: layoutEdges.map((e) => ({
      id: e.id,
      sources: [e.source],
      targets: [e.target],
    })),
  };
}

async function runElkLayoutOnce({ nodes, edges, subsystemEndpoints }) {
  if (!nodes.length) return nodes;
  const graph = toElkGraph({ nodes, edges, subsystemEndpoints });
  try {
    const laidOut = await elk.layout(graph);
    const posById = new Map(
      laidOut.children.map((c) => [c.id, { x: Math.round(c.x ?? 0), y: Math.round(c.y ?? 0) }])
    );
    return nodes.map((n) => ({
      ...n,
      position: posById.get(n.id) ?? n.position,
    }));
  } catch (error) {
    console.warn('[functional-diagram] ELK layout failed; preserving current node positions.', error);
    return nodes;
  }
}

/* ===== Persisted positions helpers (localStorage) ===== */
function loadPositions(storageKey, storage = window.localStorage) {
  try {
    const raw = storage.getItem(storageKey);
    if (!raw) return new Map();
    const arr = JSON.parse(raw);
    return new Map(
      Array.isArray(arr)
        ? arr.map(([id, value]) => {
            if (value && typeof value === 'object' && 'position' in value) return [id, value];
            return [id, { position: value, parentId: null }];
          })
        : []
    );
  } catch {
    return new Map();
  }
}
function savePositions(storageKey, posMap, storage = window.localStorage) {
  try {
    const arr = Array.from(posMap.entries());
    storage.setItem(storageKey, JSON.stringify(arr));
  } catch {}
}

function loadGroupBoxes(storageKey, storage = window.localStorage) {
  try {
    const raw = storage.getItem(`${storageKey}:groups:v1`);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveGroupBoxes(storageKey, boxes, { verify = false } = {}, storage = window.localStorage) {
  try {
    const key = `${storageKey}:groups:v1`;
    const serialized = JSON.stringify(boxes || []);
    storage.setItem(key, serialized);
    // Some application storage wrappers report quota errors without throwing.
    return !verify || storage.getItem(key) === serialized;
  } catch { return false; }
}

function saveAutoCategoryMeta(storageKey, meta, storage = window.localStorage) {
  try {
    storage.setItem(`${storageKey}:auto-categories:v1`, JSON.stringify(meta || {}));
  } catch {}
}

function getActiveAutoGroupIds(autoCategories, rows, deletedAutoGroupIds = new Set()) {
  if (!Array.isArray(autoCategories?.categories)) return null;
  const activeCategories = normalizeCategories(autoCategories, rows)
    .filter((category, index) => !deletedAutoGroupIds.has(stableAutoCategoryId(category, index)));
  return new Set(activeCategories.map((category, index) => stableAutoCategoryId(category, index)));
}

function pruneGroupBoxesForProject(groupBoxes, autoCategories, rows, deletedAutoGroupIds = new Set()) {
  const boxes = Array.isArray(groupBoxes) ? groupBoxes : [];
  const activeAutoGroupIds = getActiveAutoGroupIds(autoCategories, rows, deletedAutoGroupIds);
  if (!activeAutoGroupIds) return boxes;
  return boxes.filter((box) => !box.autoGenerated || box.manualMembership || activeAutoGroupIds.has(box.id));
}

function prunePositionParentsForGroups(posMap, groupBoxes) {
  const validGroupIds = new Set((groupBoxes || []).map((box) => box.id));
  let changed = false;
  posMap.forEach((value, id) => {
    if (!value?.parentId || validGroupIds.has(value.parentId)) return;
    posMap.set(id, { ...value, parentId: null });
    changed = true;
  });
  return changed;
}

function sanitizeNodesForReactFlowParentage(nodes = []) {
  const list = Array.isArray(nodes) ? nodes : [];
  const validGroupIds = new Set(
    list
      .filter((node) => node?.type === 'groupBox')
      .map((node) => node.id)
      .filter(Boolean)
  );
  let changed = false;
  const sanitized = list.map((node) => {
    if (!node?.parentNode || validGroupIds.has(node.parentNode)) return node;
    changed = true;
    const nextNode = { ...node, parentNode: undefined, extent: undefined };
    return nextNode;
  });
  return changed ? sanitized : list;
}

function loadDeletedAutoGroupIds(storageKey, storage = window.localStorage) {
  try {
    const raw = storage.getItem(`${storageKey}:deleted-auto-groups:v1`);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.filter(Boolean) : []);
  } catch {
    return new Set();
  }
}

function saveDeletedAutoGroupIds(storageKey, deletedIds, storage = window.localStorage) {
  try {
    storage.setItem(`${storageKey}:deleted-auto-groups:v1`, JSON.stringify(Array.from(deletedIds || [])));
  } catch {}
}

function loadUngroupedAutoNodeIds(storageKey, storage = window.localStorage) {
  try {
    const raw = storage.getItem(`${storageKey}:ungrouped-auto-nodes:v1`);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.filter(Boolean) : []);
  } catch {
    return new Set();
  }
}

function saveUngroupedAutoNodeIds(storageKey, nodeIds, storage = window.localStorage) {
  try {
    storage.setItem(`${storageKey}:ungrouped-auto-nodes:v1`, JSON.stringify(Array.from(nodeIds || [])));
  } catch {}
}

function loadManualNodes(storageKey, storage = window.localStorage) {
  try {
    const raw = storage.getItem(`${storageKey}:manual:v1`);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveManualNodes(storageKey, manualNodes, storage = window.localStorage) {
  try {
    storage.setItem(`${storageKey}:manual:v1`, JSON.stringify(manualNodes || []));
  } catch {}
}

function loadEdgeAggregationState(storageKey, storage = window.localStorage) {
  try {
    const raw = storage.getItem(`${storageKey}:edge-aggregation:v1`);
    if (!raw) {
      return {
        aggregateAll: false,
        aggregatedPairs: new Set(),
        expandedPairs: new Set(),
        aggregateBidirectionalAll: true,
        aggregatedBidirectionalPairs: new Set(),
        expandedBidirectionalPairs: new Set(),
      };
    }
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      aggregateAll: Boolean(parsed?.aggregateAll),
      aggregatedPairs: new Set(Array.isArray(parsed?.aggregatedPairs) ? parsed.aggregatedPairs.filter(Boolean) : []),
      expandedPairs: new Set(Array.isArray(parsed?.expandedPairs) ? parsed.expandedPairs.filter(Boolean) : []),
      aggregateBidirectionalAll: Boolean(parsed?.aggregateBidirectionalAll),
      aggregatedBidirectionalPairs: new Set(Array.isArray(parsed?.aggregatedBidirectionalPairs) ? parsed.aggregatedBidirectionalPairs.filter(Boolean) : []),
      expandedBidirectionalPairs: new Set(Array.isArray(parsed?.expandedBidirectionalPairs) ? parsed.expandedBidirectionalPairs.filter(Boolean) : []),
    };
  } catch {
    return {
      aggregateAll: false,
      aggregatedPairs: new Set(),
      expandedPairs: new Set(),
      aggregateBidirectionalAll: true,
      aggregatedBidirectionalPairs: new Set(),
      expandedBidirectionalPairs: new Set(),
    };
  }
}

function saveEdgeAggregationState(storageKey, state = {}, storage = window.localStorage) {
  try {
    storage.setItem(`${storageKey}:edge-aggregation:v1`, JSON.stringify({
      aggregateAll: Boolean(state.aggregateAll),
      aggregatedPairs: Array.from(state.aggregatedPairs || []),
      expandedPairs: Array.from(state.expandedPairs || []),
      aggregateBidirectionalAll: Boolean(state.aggregateBidirectionalAll),
      aggregatedBidirectionalPairs: Array.from(state.aggregatedBidirectionalPairs || []),
      expandedBidirectionalPairs: Array.from(state.expandedBidirectionalPairs || []),
    }));
  } catch {}
}

function loadEdgeRoutingState(storageKey, storage = window.localStorage) {
  try {
    const raw = storage.getItem(`${storageKey}:edge-routing:v1`);
    if (!raw) return { defaultStyle: EDGE_ROUTING_STYLES.RECTANGULAR, overrides: {}, manualRoutes: {} };
    const parsed = raw ? JSON.parse(raw) : {};
    const overrides = parsed?.overrides && typeof parsed.overrides === 'object' ? parsed.overrides : {};
    return {
      defaultStyle: normalizeEdgeRoutingStyle(parsed?.defaultStyle),
      overrides: Object.fromEntries(
        Object.entries(overrides)
          .filter(([key]) => Boolean(key))
          .map(([key, value]) => [key, normalizeEdgeRoutingStyle(value)])
      ),
      manualRoutes: parsed?.manualRoutes && typeof parsed.manualRoutes === 'object' ? parsed.manualRoutes : {},
      colors: parsed?.colors && typeof parsed.colors === 'object' ? parsed.colors : {},
    };
  } catch {
    return { defaultStyle: EDGE_ROUTING_STYLES.RECTANGULAR, overrides: {}, manualRoutes: {} };
  }
}

function saveEdgeRoutingState(storageKey, state = {}, storage = window.localStorage) {
  try {
    storage.setItem(`${storageKey}:edge-routing:v1`, JSON.stringify({
      defaultStyle: normalizeEdgeRoutingStyle(state.defaultStyle),
      overrides: state.overrides && typeof state.overrides === 'object' ? state.overrides : {},
      manualRoutes: state.manualRoutes && typeof state.manualRoutes === 'object' ? state.manualRoutes : {},
      colors: state.colors || {},
    }));
  } catch {}
}

function getPromptWizardInitialEdgeAggregationState(current = {}) {
  return {
    aggregateAll: Boolean(current.aggregateAll),
    aggregatedPairs: new Set(current.aggregatedPairs || []),
    expandedPairs: new Set(current.expandedPairs || []),
    aggregateBidirectionalAll: true,
    aggregatedBidirectionalPairs: new Set(),
    expandedBidirectionalPairs: new Set(),
  };
}

function getPromptWizardInitialEdgeRoutingState() {
  return {
    defaultStyle: EDGE_ROUTING_STYLES.RECTANGULAR,
    overrides: {},
    manualRoutes: {},
  };
}

const DIAGRAM_HISTORY_LIMIT = 80;

function clonePlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return { ...value };
}

export function cloneDiagramNodeForHistory(node) {
  const data = clonePlainObject(node.data);
  if (data && typeof data === 'object') {
    delete data.onOpenComments;
    delete data.commentCount;
  }
  return {
    ...node,
    position: node.position ? { ...node.position } : node.position,
    positionAbsolute: node.positionAbsolute ? { ...node.positionAbsolute } : node.positionAbsolute,
    data,
    style: clonePlainObject(node.style),
    selected: false,
  };
}

export function cloneDiagramEdgeForHistory(edge) {
  const data = clonePlainObject(edge.data);
  const label = data?.baseLabel ?? edge.label;
  if (data && typeof data === 'object') {
    delete data.baseLabel;
    delete data.commentCount;
  }
  return {
    ...edge,
    label,
    data,
    style: clonePlainObject(edge.style),
    markerStart: clonePlainObject(edge.markerStart),
    markerEnd: clonePlainObject(edge.markerEnd),
    selected: false,
  };
}

function cloneDiagramRowsForHistory(rows = []) {
  return (Array.isArray(rows) ? rows : []).map((row) => ({ ...(row || {}) }));
}

function cloneGroupBoxesForHistory(groupBoxes = []) {
  return (Array.isArray(groupBoxes) ? groupBoxes : []).map((box) => ({
    ...(box || {}),
    position: box?.position ? { ...box.position } : box?.position,
  }));
}

function cloneManualNodesForHistory(manualNodes = []) {
  return (Array.isArray(manualNodes) ? manualNodes : []).map((node) => ({
    ...(node || {}),
    position: node?.position ? { ...node.position } : node?.position,
    data: clonePlainObject(node?.data),
    style: clonePlainObject(node?.style),
  }));
}

function clonePositionEntriesForHistory(posMap) {
  return Array.from(posMap?.entries?.() || []).map(([id, value]) => [
    id,
    {
      ...(value || {}),
      position: value?.position ? { ...value.position } : value?.position,
      parentId: value?.parentId || null,
    },
  ]);
}

function cloneEdgeAggregationForHistory(state = {}) {
  return {
    aggregateAll: Boolean(state.aggregateAll),
    aggregatedPairs: new Set(state.aggregatedPairs || []),
    expandedPairs: new Set(state.expandedPairs || []),
    aggregateBidirectionalAll: Boolean(state.aggregateBidirectionalAll),
    aggregatedBidirectionalPairs: new Set(state.aggregatedBidirectionalPairs || []),
    expandedBidirectionalPairs: new Set(state.expandedBidirectionalPairs || []),
  };
}

function cloneEdgeRoutingForHistory(state = {}) {
  return {
    colors: { ...(state.colors || {}) },
    defaultStyle: normalizeEdgeRoutingStyle(state.defaultStyle),
    overrides: state.overrides && typeof state.overrides === 'object' ? { ...state.overrides } : {},
    manualRoutes: state.manualRoutes && typeof state.manualRoutes === 'object'
      ? Object.fromEntries(Object.entries(state.manualRoutes).map(([key, route]) => [key, { ...route }]))
      : {},
  };
}

export function diagramHistoryComparable(snapshot = {}) {
  return JSON.stringify({
    elementSizes: snapshot.elementSizes || {},
    rows: cloneDiagramRowsForHistory(snapshot.rows),
    nodes: (snapshot.nodes || []).map((node) => ({
      id: node.id,
      type: node.type || null,
      position: node.position || null,
      parentNode: node.parentNode || null,
      extent: node.extent || null,
      data: {
        label: node.data?.label || '',
        description: node.data?.description || '',
        brandColor: node.data?.brandColor || '',
        brandTint: node.data?.brandTint || '',
      },
      style: node.style || null,
    })),
    edges: (snapshot.edges || []).map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle || null,
      targetHandle: edge.targetHandle || null,
      label: edge.label || '',
      type: edge.type || '',
      data: edge.data || null,
      style: edge.style || null,
    })),
    groupBoxes: snapshot.groupBoxes || [],
    manualNodesStore: snapshot.manualNodesStore || [],
    comments: snapshot.comments || [],
    deletedAutoGroupIds: snapshot.deletedAutoGroupIds || [],
    ungroupedAutoNodeIds: snapshot.ungroupedAutoNodeIds || [],
    edgeAggregation: {
      aggregateAll: Boolean(snapshot.edgeAggregation?.aggregateAll),
      aggregatedPairs: Array.from(snapshot.edgeAggregation?.aggregatedPairs || []),
      expandedPairs: Array.from(snapshot.edgeAggregation?.expandedPairs || []),
      aggregateBidirectionalAll: Boolean(snapshot.edgeAggregation?.aggregateBidirectionalAll),
      aggregatedBidirectionalPairs: Array.from(snapshot.edgeAggregation?.aggregatedBidirectionalPairs || []),
      expandedBidirectionalPairs: Array.from(snapshot.edgeAggregation?.expandedBidirectionalPairs || []),
    },
    edgeRouting: snapshot.edgeRouting || {},
    positions: snapshot.positions || [],
  });
}

/* ================================
 * Unique label helpers
 * ================================ */
function collectExistingLabels(nodes, rows) {
  const s = new Set();
  nodes.forEach((n) => s.add(n?.data?.label ?? ''));
  rows.forEach((r) => {
    if (r.fromFunction) s.add(r.fromFunction);
    if (r.toFunction) s.add(r.toFunction);
  });
  return s;
}

function makeUniqueNewLabel(existingLabels) {
  const prefix = 'new: ';
  let max = 0;
  for (const lab of existingLabels) {
    if (typeof lab === 'string' && lab.startsWith(prefix)) {
      const n = Number(lab.slice(prefix.length).trim());
      if (Number.isFinite(n)) max = Math.max(max, n);
    }
  }
  return `${prefix}${max + 1 || 1}`;
}

function isCanvasCreatedFunctionNodeId(id) {
  return /^n:new:\s*\d+$/i.test(String(id || '').trim());
}

/* ================================
 * Node (clean, branded)
 * ================================ */
const portBase = {
  width: 10,
  height: 10,
  background: 'rgba(128, 128, 128, 0.3)',
  border: '1px solid rgba(128, 128, 128, 0.4)',
  borderRadius: '50%',
  opacity: 0,
  transition: 'opacity 120ms',
};

const TOP_BOTTOM_PCTS = [10, 30, 50, 70, 90]; // 5 handles
const LEFT_RIGHT_PCTS = [20, 50, 80];

const CommentBadge = ({ count = 0, onClick }) => {
  if (!count) return null;
  return (
    <button
      type="button"
      className="nodrag nopan"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClick?.();
      }}
      title={`View ${count} comment${count === 1 ? '' : 's'}`}
      aria-label={`View ${count} comment${count === 1 ? '' : 's'}`}
      style={{
        position: 'absolute',
        right: 7,
        top: 7,
        zIndex: 6,
        minWidth: 24,
        height: 22,
        padding: '0 6px',
        borderRadius: 999,
        border: `1px solid ${rgba(BRAND.purple, 0.35)}`,
        background: "var(--card)",
        color: "var(--link)",
        fontSize: 11,
        fontWeight: 800,
        cursor: 'pointer',
        boxShadow: '0 2px 8px rgba(15,15,18,0.12)',
        pointerEvents: 'auto',
      }}
    >
      💬 {count}
    </button>
  );
};

const BidirectionalNode = React.memo(({ id, data, selected }) => {
  const [portsActive, setPortsActive] = useState(false);
  const updateNodeInternals = useUpdateNodeInternals();
  const idleHandles = data.idleHandleIds;
  const showAllPorts = portsActive || selected || !idleHandles;
  const handleSignature = showAllPorts ? '*' : idleHandles.join('|');
  const previousHandles = useRef(handleSignature);
  useEffect(() => {
    if (previousHandles.current !== handleSignature) updateNodeInternals(id);
    previousHandles.current = handleSignature;
  }, [id, handleSignature, updateNodeInternals]);
  const showPort = name => showAllPorts || idleHandles.includes(name);
  const brandColor = data.brandColor || BRAND.blue;
  const tint = data.brandTint || rgba(brandColor, 0.08);
  const border = `1px solid ${rgba(brandColor, THEME.node.borderAlpha)}`;

  return (
    <div
      style={{
        width: data.customSize?.width || THEME.node.w,
        height: data.customSize?.height,
        minHeight: data.boundaryEndpoint ? 0 : THEME.node.h,
        padding: data.boundaryEndpoint ? 0 : THEME.node.pad,
        border: data.boundaryEndpoint ? 'none' : data.safetyIssue ? safetyBorder(data.safetyLevel) : border,
        borderRadius: THEME.radius,
        backgroundColor: data.boundaryEndpoint ? 'transparent' : "var(--card)",
        backgroundImage: data.boundaryEndpoint ? 'none' : `linear-gradient(${tint}, ${tint})`,
        boxShadow: data.boundaryEndpoint ? 'none' : selected
          ? `0 0 0 5px ${rgba(brandColor, 0.18)}, ${THEME.node.shadow}`
          : THEME.node.shadow,
        position: 'relative',
        transition: 'box-shadow 150ms ease, border-color 150ms ease, transform 120ms ease',
      }}
      title={data.safetyIssue ? 'Linked issue · '+data.safetyLevel : undefined}
      className={data.boundaryEndpoint ? "x-boundary-endpoint" : "x-node"}
      onMouseEnter={() => setPortsActive(true)}
      onMouseLeave={() => setPortsActive(false)}
      onFocusCapture={() => setPortsActive(true)}
      onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setPortsActive(false); }}
    >
      {!data.boundaryEndpoint && data.resizable && <NodeResizer isVisible={selected} minWidth={120} minHeight={60} onResizeStart={() => data.onStartElementResize?.()} onResize={(_, size) => data.onResizeElement?.(size)} />}
      <CommentBadge count={data.commentCount} onClick={data.onOpenComments} />
      {/* TOP (5) */}
      {TOP_BOTTOM_PCTS.map((p, i) => (
        <React.Fragment key={`top-${i}`}>
          {showPort(`top-target-${i}`) && <Handle className="x-port" type="target" position={Position.Top} id={`top-target-${i}`} style={{ ...portBase, opacity: portsActive ? 1 : 0, left: `${p}%` }} />}
          {showPort(`top-source-${i}`) && <Handle className="x-port" type="source" position={Position.Top} id={`top-source-${i}`} style={{ ...portBase, opacity: portsActive ? 1 : 0, left: `${p}%` }} />}
        </React.Fragment>
      ))}

      {/* BOTTOM (5) */}
      {TOP_BOTTOM_PCTS.map((p, i) => (
        <React.Fragment key={`bottom-${i}`}>
          {showPort(`bottom-target-${i}`) && <Handle className="x-port" type="target" position={Position.Bottom} id={`bottom-target-${i}`} style={{ ...portBase, opacity: portsActive ? 1 : 0, left: `${p}%` }} />}
          {showPort(`bottom-source-${i}`) && <Handle className="x-port" type="source" position={Position.Bottom} id={`bottom-source-${i}`} style={{ ...portBase, opacity: portsActive ? 1 : 0, left: `${p}%` }} />}
        </React.Fragment>
      ))}

      {/* LEFT (3) */}
      {LEFT_RIGHT_PCTS.map((p, i) => (
        <React.Fragment key={`left-${i}`}>
          {showPort(`left-target-${i}`) && <Handle className="x-port" type="target" position={Position.Left} id={`left-target-${i}`} style={{ ...portBase, opacity: portsActive ? 1 : 0, top: `${p}%` }} />}
          {showPort(`left-source-${i}`) && <Handle className="x-port" type="source" position={Position.Left} id={`left-source-${i}`} style={{ ...portBase, opacity: portsActive ? 1 : 0, top: `${p}%` }} />}
        </React.Fragment>
      ))}

      {/* RIGHT (3) */}
      {LEFT_RIGHT_PCTS.map((p, i) => (
        <React.Fragment key={`right-${i}`}>
          {showPort(`right-target-${i}`) && <Handle className="x-port" type="target" position={Position.Right} id={`right-target-${i}`} style={{ ...portBase, opacity: portsActive ? 1 : 0, top: `${p}%` }} />}
          {showPort(`right-source-${i}`) && <Handle className="x-port" type="source" position={Position.Right} id={`right-source-${i}`} style={{ ...portBase, opacity: portsActive ? 1 : 0, top: `${p}%` }} />}
        </React.Fragment>
      ))}

      {/* Title */}
      <div
        style={{
          fontWeight: 700,
          fontSize: THEME.node.titleSize,
          color: "var(--text)",
          textAlign: 'center',
          lineHeight: 1.2,
          wordBreak: 'break-word',
          minHeight: data.boundaryEndpoint ? 0 : THEME.node.h - THEME.node.pad * 2,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 4,
        }}
      >
        <span data-diagram-label>{data.label}</span>
      </div>
    </div>
  );
});

// Standalone subsystem boxes terminate interfaces on the same ports used by
// the project canvas router. Nested architecture boxes use centered ports.
const subsystemHandles = [Position.Top, Position.Bottom, Position.Left, Position.Right].flatMap(side => {
  const horizontal = side === Position.Top || side === Position.Bottom;
  return (horizontal ? TOP_BOTTOM_PCTS : LEFT_RIGHT_PCTS).flatMap((percent, index) =>
    ['source', 'target'].map(type => {
      const id = `${side}-${type}-${index}`;
      return <Handle key={id} id={id} type={type} position={side}
        style={{ ...portBase, opacity: 0, [horizontal ? 'left' : 'top']: `${percent}%` }}/>;
    }));
});

const GroupBoxNode = React.memo(({ data, selected }) => {
  if (data.groupKind === 'subsystem') {
    return <>
      <ArchitectureGroupBox data={data} handles={subsystemHandles}/>
      {data.resizable && <NodeResizer isVisible={selected} minWidth={120} minHeight={60}
        onResizeStart={() => data.onStartElementResize?.()} onResize={(_, size) => data.onResizeElement?.(size)} />}
    </>;
  }
  const brandColor = data.brandColor || BRAND.purple;
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        border: `2px dashed ${rgba(brandColor, selected ? 0.85 : 0.5)}`,
        background: rgba(brandColor, 0.06),
        borderRadius: GROUP.radius,
        boxShadow: selected ? `0 0 0 5px ${rgba(brandColor, 0.15)}` : 'none',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        position: 'relative',
        pointerEvents: 'none',
      }}
    >
      <CommentBadge count={data.commentCount} onClick={data.onOpenComments} />
      <NodeResizer
        minWidth={GROUP.minW}
        minHeight={GROUP.minH}
        shouldResize={(_, params) => !data.readOnly && data.shouldResize?.(params) !== false}
        onResizeStart={(_, params) => data.onResizeStart?.(params)}
        onResize={(_, params) => data.onResize?.(params)}
        onResizeEnd={(_, params) => data.onResizeEnd?.(params)}
        lineStyle={{ borderColor: rgba(brandColor, 0.45), borderWidth: 1, pointerEvents: 'auto' }}
        handleStyle={{
          width: 10,
          height: 10,
          borderRadius: 3,
          border: `1px solid ${rgba(brandColor, 0.65)}`,
          background: '#fff',
          pointerEvents: 'auto',
        }}
        isVisible={selected && !data.readOnly}
      />
      <div
        className="project-group-drag-handle"
        style={{
          padding: '12px 14px',
          fontSize: 13,
          fontWeight: 700,
          color: "var(--text)",
          background: rgba(brandColor, 0.08),
	          borderBottom: `1px dashed ${rgba(brandColor, 0.3)}`,
	          textAlign: 'left',
	          pointerEvents: 'auto',
	          cursor: 'default',
	        }}
      >
        <span data-diagram-label>{data.label || 'Group'}</span>
        {data.elementType === 'system' && <span style={{ marginLeft: 8, fontSize: 10, fontWeight: 500 }}>System</span>}
      </div>
    </div>
  );
});

const NoteNode = React.memo(({ data, selected }) => {
  const brandColor = data.brandColor || BRAND.yellow;
  const tint = data.brandTint || rgba(brandColor, 0.2);
  return (
    <div
      style={{
        width: NOTE.w,
        minHeight: NOTE.h,
        padding: 14,
        border: `1px solid ${rgba(brandColor, 0.45)}`,
        borderRadius: 8,
        backgroundColor: "var(--card)",
        backgroundImage: `linear-gradient(${tint}, ${tint})`,
        boxShadow: selected ? `0 0 0 5px ${rgba(brandColor, 0.18)}, ${THEME.node.shadow}` : THEME.node.shadow,
        color: "var(--text)",
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div style={{ fontSize: 14, fontWeight: 700, lineHeight: 1.2, wordBreak: 'break-word' }}>
        <span data-diagram-label>{data.label || 'Note'}</span>
      </div>
      <div style={{ fontSize: 13, lineHeight: 1.45, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
        {data.description || 'Add a note'}
      </div>
    </div>
  );
});

/* ================================
 * Edge fallback (orthogonal)
 * ================================ */
/* ================================
 * Handle assignment (use all 4 sides)
 * ================================ */
function handleAnchorsForNode(kind /* 'source' | 'target' */) {
  const W = THEME.node.w;
  const H = THEME.node.h;
  const anchors = [];
  TOP_BOTTOM_PCTS.forEach((p, i) => {
    const x = (p / 100) * W;
    anchors.push({ id: `top-${kind}-${i}`, side: 'top', x, y: 0, idx: i });
    anchors.push({ id: `bottom-${kind}-${i}`, side: 'bottom', x, y: H, idx: i });
  });
  LEFT_RIGHT_PCTS.forEach((p, i) => {
    const y = (p / 100) * H;
    anchors.push({ id: `left-${kind}-${i}`, side: 'left', x: 0, y, idx: i });
    anchors.push({ id: `right-${kind}-${i}`, side: 'right', x: THEME.node.w, y, idx: i });
  });
  return anchors;
}
const spotKey = (nodeId, side, idx) => `${nodeId}:${side}:${idx}`;
function parseHandleId(handleId) {
  const m = /^(top|bottom|left|right)-(?:source|target)-(\d+)$/.exec(handleId || '');
  if (!m) return null;
  return { side: m[1], idx: Number(m[2]) };
}
function normalizeFunctionName(value) {
  return String(value || '').trim();
}
function nodeIdForFunction(value) {
  const name = normalizeFunctionName(value);
  return name ? `n:${name}` : null;
}
function edgeIdForRow(row, index) {
  const fromId = nodeIdForFunction(row?.fromFunction);
  const toId = nodeIdForFunction(row?.toFunction);
  return fromId && toId ? `e:${fromId}->${toId}-${index}` : null;
}
const sideSlotCount = (side) =>
  (side === 'top' || side === 'bottom') ? TOP_BOTTOM_PCTS.length : LEFT_RIGHT_PCTS.length;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const middleIdxForSide = (side) => Math.floor(sideSlotCount(side) / 2);

// centered order: [mid, mid-1, mid+1, mid-2, mid+2, ...]
function centeredIndexOrder(side) {
  const mid = middleIdxForSide(side);
  const count = sideSlotCount(side);
  const seq = [mid];
  for (let o = 1; o < count; o++) {
    if (mid - o >= 0) seq.push(mid - o);
    if (mid + o < count) seq.push(mid + o);
  }
  return seq;
}

// get anchor x,y in node-local coords for a given side+idx
function anchorXY(side, idx) {
  if (side === 'left')  return { x: 0, y: (LEFT_RIGHT_PCTS[idx] / 100) * THEME.node.h };
  if (side === 'right') return { x: THEME.node.w, y: (LEFT_RIGHT_PCTS[idx] / 100) * THEME.node.h };
  if (side === 'top')   return { x: (TOP_BOTTOM_PCTS[idx] / 100) * THEME.node.w, y: 0 };
  // bottom
  return { x: (TOP_BOTTOM_PCTS[idx] / 100) * THEME.node.w, y: THEME.node.h };
}

function assignHandles(fromId, toId, positions, occupiedSpots, _edgeLabel, edgeIndex = 0, pairIdx = 0) {
  const from = positions.get(fromId);
  const to = positions.get(toId);
  if (!from || !to) return ['right-source-0', 'left-target-0'];

  // 1) Rank side-pairs by middle-to-middle distance
  const sides = ['top', 'right', 'bottom', 'left'];
  const sidePairs = [];
  for (const sSide of sides) {
    const sMid = middleIdxForSide(sSide);
    const sPt = anchorXY(sSide, sMid);
    const sAbs = { x: from.x + sPt.x, y: from.y + sPt.y };

    for (const tSide of sides) {
      const tMid = middleIdxForSide(tSide);
      const tPt = anchorXY(tSide, tMid);
      const tAbs = { x: to.x + tPt.x, y: to.y + tPt.y };
      const dx = tAbs.x - sAbs.x;
      const dy = tAbs.y - sAbs.y;
      sidePairs.push({ sSide, tSide, d2: dx * dx + dy * dy });
    }
  }
  sidePairs.sort((a, b) => a.d2 - b.d2);

  // 2) For each side-pair (closest first), try the middle then expand outward
  for (const { sSide, tSide } of sidePairs) {
    const sOrder = centeredIndexOrder(sSide);
    const tOrder = centeredIndexOrder(tSide);

    // spread parallel edges: skip first N centered options
    const sSeq = sOrder.slice(Math.min(pairIdx, sOrder.length));
    const tSeq = tOrder.slice(Math.min(pairIdx, tOrder.length));

    // If slice made them empty (rare), fall back to full order
    const sTrySeq = sSeq.length ? sSeq : sOrder;
    const tTrySeq = tSeq.length ? tSeq : tOrder;

    for (const si of sTrySeq) {
      const sSpot = spotKey(fromId, sSide, si);
      if (occupiedSpots.has(sSpot)) continue;

      for (const ti of tTrySeq) {
        const tSpot = spotKey(toId, tSide, ti);
        if (occupiedSpots.has(tSpot)) continue;

        // Found closest-to-middle available pair on the closest side-pair
        return [`${sSide}-source-${si}`, `${tSide}-target-${ti}`];
      }
    }
  }

  // 3) Fallback: if everything above is occupied, revert to shortest distance among free handles
  const srcAnchors = handleAnchorsForNode('source');
  const tgtAnchors = handleAnchorsForNode('target');
  let best = null;

  for (let i = 0; i < srcAnchors.length; i++) {
    const sa = srcAnchors[i];
    const sSpot = spotKey(fromId, sa.side, sa.idx);
    if (occupiedSpots.has(sSpot)) continue;
    const sAbsX = from.x + sa.x, sAbsY = from.y + sa.y;

    for (let j = 0; j < tgtAnchors.length; j++) {
      const ta = tgtAnchors[j];
      const tSpot = spotKey(toId, ta.side, ta.idx);
      if (occupiedSpots.has(tSpot)) continue;
      const tAbsX = to.x + ta.x, tAbsY = to.y + ta.y;
      const dx = tAbsX - sAbsX, dy = tAbsY - sAbsY;
      const d2 = dx * dx + dy * dy;

      if (
        best === null ||
        d2 < best.d2 ||
        (d2 === best.d2 && ((i + j + edgeIndex) % 2) === 0)
      ) {
        best = { sSide: sa.side, sIdx: sa.idx, tSide: ta.side, tIdx: ta.idx, d2 };
      }
    }
  }

  if (!best) return ['right-source-0', 'left-target-0'];
  return [`${best.sSide}-source-${best.sIdx}`, `${best.tSide}-target-${best.tIdx}`];
}


/* ================================
 * Edge building (no layout dependency)
 * ================================ */
function edgePairKey(source, target) {
  return `${source || ''}->${target || ''}`;
}

function edgeBidirectionalPairKey(source, target) {
  return [source || '', target || ''].sort().join('<->');
}

function aggregateEdgeIdForPair(pairKey) {
  return `e:aggregate:${pairKey}`;
}

function aggregateEdgeIdForBidirectionalPair(pairKey) {
  return `e:aggregate:bidirectional:${pairKey}`;
}

function shouldAggregatePair(pairKey, count, options = {}) {
  if (count <= 1) return false;
  if (options.aggregateAll) return !options.expandedPairs?.has(pairKey);
  return Boolean(options.aggregatedPairs?.has(pairKey));
}

function shouldAggregateBidirectionalPair(pairKey, count, options = {}) {
  if (count <= 1) return false;
  if (options.aggregateBidirectionalAll) return !options.expandedBidirectionalPairs?.has(pairKey);
  return Boolean(options.aggregatedBidirectionalPairs?.has(pairKey));
}

function summarizeEdgeLabels(edges = []) {
  const labels = Array.from(new Set(edges.map((edge) => String(edge.label || '').trim()).filter(Boolean)));
  if (!labels.length) return '';
  const preview = labels.slice(0, 3).join(', ');
  return labels.length > 3 ? `${preview} +${labels.length - 3}` : preview;
}

function edgeRoutingTargetKey(edge) {
  if (!edge) return '';
  if (edge.data?.bidirectionalAggregated && edge.data?.bidirectionalPairKey) return `bipair:${edge.data.bidirectionalPairKey}`;
  if (edge.data?.aggregated && edge.data?.pairKey) return `pair:${edge.data.pairKey}`;
  return edge.id || '';
}

function resolveEdgeRoutingStyle(edge, routing = {}) {
  const targetKey = edgeRoutingTargetKey(edge);
  const override = targetKey ? routing.overrides?.[targetKey] : null;
  return normalizeEdgeRoutingStyle(override || routing.defaultStyle);
}

function buildEdgesFromRaw(rawEdges, positions, aggregation = {}, routing = {}) {
  const bidirectionalGrouped = new Map();
  rawEdges.forEach((edge, rowIndex) => {
    const pairKey = edgeBidirectionalPairKey(edge.source, edge.target);
    if (!bidirectionalGrouped.has(pairKey)) bidirectionalGrouped.set(pairKey, []);
    bidirectionalGrouped.get(pairKey).push({ ...edge, rowIndex });
  });

  const bidirectionalDisplayEdges = [];
  bidirectionalGrouped.forEach((pairEdges, pairKey) => {
    if (shouldAggregateBidirectionalPair(pairKey, pairEdges.length, aggregation)) {
      const first = pairEdges[0];
      bidirectionalDisplayEdges.push({
        ...first,
        id: aggregateEdgeIdForBidirectionalPair(pairKey),
        label: `${pairEdges.length} bidirectional edges`,
        sourceHandle: null,
        targetHandle: null,
        updatable: false,
        data: {
          ...(first.data || {}),
          aggregated: true,
          bidirectionalAggregated: true,
          bidirectionalPairKey: pairKey,
          count: pairEdges.length,
          summary: summarizeEdgeLabels(pairEdges),
          edgeIds: pairEdges.map((edge) => edge.id),
          rowIndexes: pairEdges.map((edge) => edge.rowIndex),
        },
      });
      return;
    }
    bidirectionalDisplayEdges.push(...pairEdges);
  });

  const grouped = new Map();
  bidirectionalDisplayEdges.forEach((edge) => {
    const pairKey = edgePairKey(edge.source, edge.target);
    if (!grouped.has(pairKey)) grouped.set(pairKey, []);
    grouped.get(pairKey).push(edge);
  });

  const displayEdges = [];
  grouped.forEach((pairEdges, pairKey) => {
    if (shouldAggregatePair(pairKey, pairEdges.length, aggregation)) {
      const first = pairEdges[0];
      displayEdges.push({
        ...first,
        id: aggregateEdgeIdForPair(pairKey),
        label: `${pairEdges.length} edges`,
        sourceHandle: null,
        targetHandle: null,
        updatable: false,
        data: {
          ...(first.data || {}),
          aggregated: true,
          pairKey,
          count: pairEdges.length,
          summary: summarizeEdgeLabels(pairEdges),
          edgeIds: pairEdges.map((edge) => edge.id),
          rowIndexes: pairEdges.map((edge) => edge.rowIndex),
        },
      });
      return;
    }
    displayEdges.push(...pairEdges);
  });

  const occupiedSpots = new Set();
  const pairSeq = new Map();
  return displayEdges.map((e, i) => {
    const key = edgePairKey(e.source, e.target);
    const pairIdx = pairSeq.get(key) || 0;
    pairSeq.set(key, pairIdx + 1);

    const savedSourceHandle = parseHandleId(e.sourceHandle) ? e.sourceHandle : null;
    const savedTargetHandle = parseHandleId(e.targetHandle) ? e.targetHandle : null;
    const [autoSourceHandle, autoTargetHandle] = assignHandles(
      e.source,
      e.target,
      positions,
      occupiedSpots,
      e.label || '',
      i,
      pairIdx
    );
    const sourceHandle = savedSourceHandle || autoSourceHandle;
    const targetHandle = savedTargetHandle || autoTargetHandle;

    const sParsed = parseHandleId(sourceHandle);
    const tParsed = parseHandleId(targetHandle);
    if (sParsed) occupiedSpots.add(spotKey(e.source, sParsed.side, sParsed.idx));
    if (tParsed) occupiedSpots.add(spotKey(e.target, tParsed.side, tParsed.idx));

    const isAggregated = Boolean(e.data?.aggregated);
    const isBidirectionalAggregated = Boolean(e.data?.bidirectionalAggregated);
    const memberColors = (isAggregated ? e.data.edgeIds : [e.id]).map(id => routing.colors?.[id]);
    const customColor = memberColors[0] && memberColors.every(color => color === memberColors[0]) ? memberColors[0] : null;
    const stroke = customColor || (isAggregated ? BRAND.purple : BRAND.blue);
    const routingTargetKey = edgeRoutingTargetKey(e);
    const routingStyle = resolveEdgeRoutingStyle(e, routing);
    return {
      ...e,
      type: edgeTypeForRoutingStyle(routingStyle),
      sourceHandle,
      targetHandle,
      data: {
        ...(e.data || {}),
        routingStyle,
        routingTargetKey,
        manualRoute: routing.manualRoutes?.[routingTargetKey] || null,
      },
      style: {
        stroke,
        strokeWidth: isAggregated ? 5 : 3,
        strokeDasharray: isAggregated ? '8 5' : undefined,
      },
      markerStart: isBidirectionalAggregated
        ? { type: MarkerType.ArrowClosed, color: stroke, width: ARROW_SIZE, height: ARROW_SIZE }
        : undefined,
      markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: ARROW_SIZE, height: ARROW_SIZE },
      label: isAggregated && e.data?.summary ? `${e.label}: ${e.data.summary}` : e.label,
    };
  });
}

function getNodeAbsolutePosition(node, byId) {
  if (!node) return { x: 0, y: 0 };
  if (!node.parentNode) return { x: node.position.x, y: node.position.y };
  const parent = byId.get(node.parentNode);
  if (!parent) return { x: node.position.x, y: node.position.y };
  const parentAbs = getNodeAbsolutePosition(parent, byId);
  return { x: parentAbs.x + node.position.x, y: parentAbs.y + node.position.y };
}

function buildAbsolutePositionMap(nodes) {
  const byId = new Map((nodes || []).map((n) => [n.id, n]));
  const map = new Map();
  (nodes || []).forEach((node) => {
    map.set(node.id, getNodeAbsolutePosition(node, byId));
  });
  return map;
}

function clampToGroup(position, box) {
  const maxX = Math.max(GROUP.padX, (box?.width || GROUP.w) - NODE_LAYOUT.w - GROUP.padX);
  const maxY = Math.max(GROUP.padTop, (box?.height || GROUP.h) - NODE_LAYOUT.h - GROUP.padBottom);
  return {
    x: Math.min(Math.max(GROUP.padX, position.x), maxX),
    y: Math.min(Math.max(GROUP.padTop, position.y), maxY),
  };
}

function sizeGroupToFitChildren(box, children) {
  const widthBase = Math.max(box?.width || GROUP.w, GROUP.minW);
  const heightBase = Math.max(box?.height || GROUP.h, GROUP.minH);
  if (!children?.length) {
    return { width: widthBase, height: heightBase };
  }

  let maxRight = GROUP.padX + NODE_LAYOUT.w;
  let maxBottom = GROUP.padTop + NODE_LAYOUT.h;
  children.forEach((child) => {
    const x = child?.position?.x ?? GROUP.padX;
    const y = child?.position?.y ?? GROUP.padTop;
    maxRight = Math.max(maxRight, x + (child.type === 'groupBox' ? Number(child.style?.width) || GROUP.w : NODE_LAYOUT.w) + GROUP.padX);
    maxBottom = Math.max(maxBottom, y + (child.type === 'groupBox' ? Number(child.style?.height) || GROUP.h : NODE_LAYOUT.h) + GROUP.padBottom);
  });

  return {
    width: maxRight > widthBase ? Math.max(maxRight, snap(maxRight)) : widthBase,
    height: maxBottom > heightBase ? Math.max(maxBottom, snap(maxBottom)) : heightBase,
  };
}

function rowsToRawEdges(rows) {
  const raw = [];
  rows.forEach((row, idx) => {
    const fromId = nodeIdForFunction(row.fromFunction);
    const toId = nodeIdForFunction(row.toFunction);
    if (!fromId || !toId) return;
    raw.push({
      id: edgeIdForRow(row, idx),
      source: fromId,
      target: toId,
      animated: false,
      type: 'smartBezier',
      style: { stroke: BRAND.dark },
      updatable: true,
      markerEnd: { type: MarkerType.ArrowClosed, width: ARROW_SIZE, height: ARROW_SIZE, color: BRAND.blue },
      label: row.controlAction,
      sourceHandle: row.sourceHandle || row.edgeSourceHandle || row.handles?.source || null,
      targetHandle: row.targetHandle || row.edgeTargetHandle || row.handles?.target || null,
      data: { offsetIndex: 0, description: row.controlDetails || '' },
    });
  });
  return raw;
}

/* ================================
 * Seed position for new nodes only (not a layout)
 * ================================ */
function seedPosition(index = 0) {
  const baseX = 120;
  const baseY = 120;
  const stepX = THEME.node.w + 60; // Node width + gap
  const stepY = THEME.node.h + 40; // Node height + gap
  const cols = 4; // Number of columns before wrapping
  
  const col = index % cols;
  const row = Math.floor(index / cols);
  
  return { 
    x: baseX + col * stepX, 
    y: baseY + row * stepY 
  };
}

function positionsOverlap(a = {}, b = {}, padding = 36) {
  const ax = Number(a.x) || 0;
  const ay = Number(a.y) || 0;
  const bx = Number(b.x) || 0;
  const by = Number(b.y) || 0;
  return !(
    ax + NODE_LAYOUT.w + padding < bx ||
    bx + NODE_LAYOUT.w + padding < ax ||
    ay + NODE_LAYOUT.h + padding < by ||
    by + NODE_LAYOUT.h + padding < ay
  );
}

function findNearestOpenDiagramPosition(preferred, occupied = []) {
  const base = preferred || seedPosition(0);
  const steps = [
    { x: 0, y: 0 },
    { x: NODE_LAYOUT.w + 110, y: 0 },
    { x: -(NODE_LAYOUT.w + 110), y: 0 },
    { x: 0, y: NODE_LAYOUT.h + 90 },
    { x: 0, y: -(NODE_LAYOUT.h + 90) },
    { x: NODE_LAYOUT.w + 110, y: NODE_LAYOUT.h + 90 },
    { x: -(NODE_LAYOUT.w + 110), y: NODE_LAYOUT.h + 90 },
    { x: NODE_LAYOUT.w + 110, y: -(NODE_LAYOUT.h + 90) },
    { x: -(NODE_LAYOUT.w + 110), y: -(NODE_LAYOUT.h + 90) },
  ];

  for (let radius = 0; radius < 8; radius += 1) {
    for (const step of steps) {
      const candidate = {
        x: base.x + step.x * (radius + 1),
        y: base.y + step.y * (radius + 1),
      };
      if (occupied.every((position) => !positionsOverlap(candidate, position))) {
        return candidate;
      }
    }
  }
  return {
    x: base.x + (NODE_LAYOUT.w + 110) * occupied.length,
    y: base.y + (NODE_LAYOUT.h + 90) * (occupied.length % 3),
  };
}

function localSeedPositionForNode(nodeId, rows = [], positionById = new Map(), fallbackIndex = 0) {
  const relatedRows = (rows || []).filter((row) => (
    nodeIdForFunction(row.fromFunction) === nodeId ||
    nodeIdForFunction(row.toFunction) === nodeId
  ));
  const occupied = Array.from(positionById.values()).filter(Boolean);

  for (const row of relatedRows) {
    const fromId = nodeIdForFunction(row.fromFunction);
    const toId = nodeIdForFunction(row.toFunction);
    const isSource = fromId === nodeId;
    const peerId = isSource ? toId : fromId;
    const peerPosition = peerId ? positionById.get(peerId) : null;
    if (!peerPosition) continue;
    const preferred = isSource
      ? { x: peerPosition.x - NODE_LAYOUT.w - 140, y: peerPosition.y }
      : { x: peerPosition.x + NODE_LAYOUT.w + 140, y: peerPosition.y };
    return findNearestOpenDiagramPosition(preferred, occupied);
  }

  return findNearestOpenDiagramPosition(seedPosition(fallbackIndex), occupied);
}

function findOpenPositionInGroup(box, occupied = []) {
  const width = Math.max(box?.width || GROUP.w, GROUP.minW);
  const height = Math.max(box?.height || GROUP.h, GROUP.minH);
  const stepX = NODE_LAYOUT.w + AUTO_CATEGORY.nodeGapX;
  const stepY = NODE_LAYOUT.h + AUTO_CATEGORY.nodeGapY;
  const maxX = Math.max(GROUP.padX, width - NODE_LAYOUT.w - GROUP.padX);
  const maxY = Math.max(GROUP.padTop, height - NODE_LAYOUT.h - GROUP.padBottom);

  for (let y = GROUP.padTop; y <= maxY; y += stepY) {
    for (let x = GROUP.padX; x <= maxX; x += stepX) {
      const candidate = { x, y };
      if (occupied.every((position) => !positionsOverlap(candidate, position, 24))) return candidate;
    }
  }

  const nextY = Math.min(maxY, GROUP.padTop + occupied.length * Math.max(24, stepY / 2));
  return clampToGroup({ x: GROUP.padX, y: nextY }, box);
}

function diagramRectForGroupBox(box = {}) {
  return {
    x: Number(box.position?.x) || 0,
    y: Number(box.position?.y) || 0,
    width: Math.max(Number(box.width) || GROUP.w, GROUP.minW),
    height: Math.max(Number(box.height) || GROUP.h, GROUP.minH),
  };
}

function diagramRectForNode(node = {}, nodeById = new Map()) {
  const position = getNodeAbsolutePosition(node, nodeById);
  const width = Number(node.width) || Number(node.style?.width) || NODE_LAYOUT.w;
  const height = Number(node.height) || Number(node.style?.height) || NODE_LAYOUT.h;
  return {
    x: Number(position.x) || 0,
    y: Number(position.y) || 0,
    width: Math.max(width, 1),
    height: Math.max(height, 1),
  };
}


function collectOccupiedDiagramRects(existingBoxes = [], graphNodes = []) {
  const nodeById = new Map((Array.isArray(graphNodes) ? graphNodes : []).map((node) => [node.id, node]));
  const groupIds = new Set((Array.isArray(existingBoxes) ? existingBoxes : []).map((box) => box.id));
  const rects = [];
  (Array.isArray(existingBoxes) ? existingBoxes : []).forEach((box) => {
    rects.push(diagramRectForGroupBox(box));
  });
  (Array.isArray(graphNodes) ? graphNodes : []).forEach((node) => {
    if (!node || node.type === 'groupBox') return;
    if (node.parentNode && groupIds.has(node.parentNode)) return;
    rects.push(diagramRectForNode(node, nodeById));
  });
  return rects;
}

function findOpenGroupBoxPosition(boxSize = {}, existingBoxes = [], graphNodes = []) {
  const width = Math.max(boxSize.width || GROUP.w, GROUP.minW);
  const height = Math.max(boxSize.height || GROUP.h, GROUP.minH);
  const occupiedRects = collectOccupiedDiagramRects(existingBoxes, graphNodes);
  const maxRight = occupiedRects.reduce((max, rect) => Math.max(max, rect.x + rect.width), 80);
  const maxBottom = occupiedRects.reduce((max, rect) => Math.max(max, rect.y + rect.height), 90);
  const starts = [
    { x: maxRight + AUTO_CATEGORY.gapX, y: 90 },
    { x: 80, y: maxBottom + AUTO_CATEGORY.gapY },
    { x: maxRight + AUTO_CATEGORY.gapX, y: maxBottom + AUTO_CATEGORY.gapY },
  ];
  const stepX = width + AUTO_CATEGORY.gapX;
  const stepY = height + AUTO_CATEGORY.gapY;

  for (const start of starts) {
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const candidate = {
          position: { x: snap(start.x + col * stepX), y: snap(start.y + row * stepY) },
          width,
          height,
        };
        const candidateRect = {
          x: candidate.position.x,
          y: candidate.position.y,
          width: candidate.width,
          height: candidate.height,
        };
        if (occupiedRects.every((rect) => !diagramRectsOverlap(candidateRect, rect, GROUP_COLLISION_CLEARANCE))) return candidate.position;
      }
    }
  }

  return { x: snap(maxRight + AUTO_CATEGORY.gapX), y: snap(maxBottom + AUTO_CATEGORY.gapY) };
}

function buildIncrementalAutoGroupBox(category, categoryIndex, existingBoxes = [], graphNodes = [], posMap = new Map(), excludedNodeIds = new Set(), rows = [], options = {}) {
  const label = cleanCategoryTitle(category?.name || `Category ${categoryIndex + 1}`);
  const functions = Array.from(new Set((category?.functions || []).map((fn) => normalizeFunctionName(fn)).filter(Boolean)));
  const id = stableAutoCategoryId(category, categoryIndex);
  const nodeById = new Map((graphNodes || []).filter((node) => node.type !== 'groupBox').map((node) => [node.id, node]));
  const groupById = new Map((existingBoxes || []).map((box) => [box.id, box]));
  const preferOpenSpace = Boolean(options.preferOpenSpace);
  const absolutePositions = [];

  functions.forEach((fn) => {
    const nodeId = nodeIdForFunction(fn);
    if (!nodeId || excludedNodeIds?.has?.(nodeId)) return;
    const node = nodeById.get(nodeId);
    const saved = posMap.get(nodeId);
    if (node) {
      absolutePositions.push({ nodeId, position: getNodeAbsolutePosition(node, nodeById) });
      return;
    }
    if (saved?.position) {
      const parentBox = saved.parentId ? groupById.get(saved.parentId) : null;
      absolutePositions.push({
        nodeId,
        position: parentBox
          ? { x: parentBox.position.x + saved.position.x, y: parentBox.position.y + saved.position.y }
          : saved.position,
      });
    }
  });

  const count = Math.max(1, functions.length);
  const innerCols = count <= 1 ? 1 : count <= 4 ? 2 : 3;
  const innerRows = Math.max(1, Math.ceil(count / innerCols));
  const gridWidth = Math.min(innerCols, count) * NODE_LAYOUT.w + (Math.min(innerCols, count) - 1) * AUTO_CATEGORY.nodeGapX;
  const gridHeight = innerRows * NODE_LAYOUT.h + (innerRows - 1) * AUTO_CATEGORY.nodeGapY;
  let position;
  let width;
  let height;

  if (absolutePositions.length && !preferOpenSpace) {
    const minX = Math.min(...absolutePositions.map((entry) => entry.position.x));
    const minY = Math.min(...absolutePositions.map((entry) => entry.position.y));
    const maxX = Math.max(...absolutePositions.map((entry) => entry.position.x + NODE_LAYOUT.w));
    const maxY = Math.max(...absolutePositions.map((entry) => entry.position.y + NODE_LAYOUT.h));
    position = { x: snap(Math.max(0, minX - GROUP.padX)), y: snap(Math.max(0, minY - GROUP.padTop)) };
    width = snap(Math.max(GROUP.minW, maxX - position.x + GROUP.padX));
    height = snap(Math.max(GROUP.minH, maxY - position.y + GROUP.padBottom));
  } else {
    width = snap(Math.max(AUTO_CATEGORY.minW, AUTO_CATEGORY.padX * 2 + gridWidth));
    height = snap(Math.max(AUTO_CATEGORY.minH, AUTO_CATEGORY.padTop + AUTO_CATEGORY.padBottom + gridHeight));
    position = findOpenGroupBoxPosition({ width, height }, existingBoxes, graphNodes);
  }

  const box = {
    id,
    label,
    position,
    width,
    height,
    brandColor: COLOR_PRESETS[categoryIndex % COLOR_PRESETS.length],
    autoGenerated: true,
    description: String(category?.description || '').trim() || generateGroupDescription(label, functions, rows),
    descriptionSource: category?.description ? (category?.descriptionSource || 'prompt-wizard') : 'diagram-generated',
    descriptionGeneratedAt: category?.descriptionGeneratedAt || null,
  };

  if (!preferOpenSpace) {
    absolutePositions.forEach(({ nodeId, position: absolutePosition }) => {
      posMap.set(nodeId, {
        position: clampToGroup({ x: absolutePosition.x - box.position.x, y: absolutePosition.y - box.position.y }, box),
        parentId: box.id,
      });
    });
  }

  return box;
}

/* ================================
 * Structure signature
 * ================================ */
function structureSignature(rows) {
  const nodes = new Set();
  const edgeCounts = new Map();
  rows.forEach((r) => {
    const fromId = nodeIdForFunction(r.fromFunction);
    if (fromId) nodes.add(fromId);
    const toId = nodeIdForFunction(r.toFunction);
    if (fromId && toId) {
      nodes.add(toId);
      const key = `${fromId}->${toId}`;
      edgeCounts.set(key, (edgeCounts.get(key) || 0) + 1);
    }
  });
  const nodePart = [...nodes].sort().join('|');
  const edgePart = [...edgeCounts.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([k, c]) => `${k}:${c}`)
    .join('|');
  return `${nodePart}::${edgePart}`;
}

function buildWantedNodeIdSet(rows) {
  const wanted = new Set();
  (rows || []).forEach((row) => {
    const fromId = nodeIdForFunction(row.fromFunction);
    const toId = nodeIdForFunction(row.toFunction);
    if (fromId) wanted.add(fromId);
    if (toId) wanted.add(toId);
  });
  return wanted;
}

function rowCategorySignature(rows) {
  return JSON.stringify((rows || []).map((row) => ({
    subsystem: (row.subsystem || '').trim(),
    fromFunction: (row.fromFunction || '').trim(),
    controlAction: (row.controlAction || '').trim(),
    sourceHandle: (row.sourceHandle || '').trim(),
    targetHandle: (row.targetHandle || '').trim(),
    toFunction: (row.toFunction || '').trim(),
  })));
}

function getUniqueFunctionsFromRows(rows) {
  const functions = new Set();
  (rows || []).forEach((row) => {
    if ((row.fromFunction || '').trim()) functions.add(row.fromFunction.trim());
    if ((row.toFunction || '').trim()) functions.add(row.toFunction.trim());
  });
  return Array.from(functions).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }));
}

function normalizeCategories(aiPlan, rows) {
  const allFunctions = getUniqueFunctionsFromRows(rows);
  const exactByLower = new Map(allFunctions.map((fn) => [fn.toLowerCase(), fn]));
  const categories = Array.isArray(aiPlan?.categories) ? aiPlan.categories : [];
  const assignedFunctionNames = new Set();
  const isTableSubsystemPlan = aiPlan?.source === 'table-subsystems';

  const normalized = categories
    .map((category, index) => {
      const rowIndexes = Array.isArray(category?.rowIndexes) ? category.rowIndexes : [];
      const fnSet = new Set();
      const explicitFunctions = (category?.functions || category?.functionNames || [])
        .map((fn) => exactByLower.get(String(fn || '').trim().toLowerCase()))
        .filter(Boolean);

      if (explicitFunctions.length) {
        explicitFunctions.forEach((fn) => fnSet.add(fn));
      } else {
        rowIndexes.forEach((rowIndex) => {
          const row = rows[Number(rowIndex)];
          if (!row) return;
          if (row.fromFunction) fnSet.add(row.fromFunction.trim());
          if (row.toFunction) fnSet.add(row.toFunction.trim());
        });
      }

      const functions = Array.from(fnSet)
        .filter(Boolean)
        .filter((fn) => {
          const key = fn.toLowerCase();
          if (assignedFunctionNames.has(key)) return false;
          assignedFunctionNames.add(key);
          return true;
        });
      return {
        name: cleanCategoryTitle(category?.name || `Category ${index + 1}`),
        sourceIndex: index,
        source: aiPlan?.source || category?.source || '',
        functions,
        description: String(category?.description || '').trim(),
      };
    })
    .filter((category) => category.name && (category.functions.length || isTableSubsystemPlan))
    .filter((category) => !/\b(unallocated|unassigned|uncategorized|other functions?)\b/i.test(category.name));

  if (!isTableSubsystemPlan) {
    normalized.splice(10);
  }

  if (!normalized.length && allFunctions.length && !isTableSubsystemPlan) {
    normalized.push({ name: 'Functional Architecture', functions: allFunctions });
    return normalized;
  }

  const functionToCategory = new Map();
  normalized.forEach((category) => {
    category.functions = Array.from(new Set(category.functions));
    category.functions.forEach((fn) => functionToCategory.set(fn, category));
  });

  const assigned = new Set(functionToCategory.keys());
  const unassigned = allFunctions.filter((fn) => !assigned.has(fn));
  if (!isTableSubsystemPlan) {
    unassigned.forEach((fn) => {
      const relatedRows = (rows || []).filter((row) =>
        String(row?.fromFunction || '').trim() === fn || String(row?.toFunction || '').trim() === fn
      );
      const relatedCategory = relatedRows
        .flatMap((row) => [String(row?.fromFunction || '').trim(), String(row?.toFunction || '').trim()])
        .map((relatedFn) => functionToCategory.get(relatedFn))
        .find(Boolean);
      const targetCategory = relatedCategory || normalized[0];
      targetCategory.functions.push(fn);
      functionToCategory.set(fn, targetCategory);
    });
  }

  normalized.forEach((category) => {
    category.functions = Array.from(new Set(category.functions)).filter(Boolean);
  });

  return normalized;
}

function cleanCategoryTitle(value) {
  const cleaned = String(value || 'Category')
    .replace(/\bcomputer software configuration item\b/gi, '')
    .replace(/\bcsci\b/gi, '')
    .replace(/\s*[-:|/]\s*$/g, '')
    .replace(/^\s*[-:|/]\s*/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return (cleaned || 'Category').slice(0, 60);
}

function generateGroupDescription(label, functions = [], rows = []) {
  const uniqueFunctions = Array.from(new Set(functions.map((fn) => String(fn || '').trim()).filter(Boolean)));
  const functionSet = new Set(uniqueFunctions.map((fn) => fn.toLowerCase()));
  const relatedRows = (rows || []).filter((row) => (
    functionSet.has(String(row?.fromFunction || '').trim().toLowerCase()) ||
    functionSet.has(String(row?.toFunction || '').trim().toLowerCase())
  ));
  const actions = Array.from(
    new Set(
      relatedRows
        .map((row) => String(row?.controlAction || '').trim())
        .filter(Boolean)
    )
  );
  const details = Array.from(
    new Set(
      relatedRows
        .flatMap((row) => [row?.fromDetails, row?.controlDetails, row?.toDetails])
        .map((value) => String(value || '').trim())
        .filter(Boolean)
    )
  );
  const functionPreview = uniqueFunctions.slice(0, 6).join(', ');
  const actionPreview = actions.slice(0, 5).join(', ');
  const detailPreview = details.slice(0, 4).join(' ');
  const functionRemainder = uniqueFunctions.length > 6 ? ` and ${uniqueFunctions.length - 6} more` : '';
  const actionRemainder = actions.length > 5 ? ` and ${actions.length - 5} more` : '';
  const title = cleanCategoryTitle(label || 'Category');

  if (!uniqueFunctions.length) {
    return `${title} groups related functional architecture elements. Add functions to this category to populate its generated description.`;
  }

  if (detailPreview) {
    return `${title} groups ${uniqueFunctions.length} function${uniqueFunctions.length === 1 ? '' : 's'} including ${functionPreview}${functionRemainder}. It covers the responsibilities, exchanged data/control actions, and constraints described by these functions and interfaces: ${detailPreview}`;
  }

  const actionSentence = actions.length
    ? ` It covers ${actions.length} interface/control action${actions.length === 1 ? '' : 's'}: ${actionPreview}${actionRemainder}, and should be reviewed for timing, data/state ownership, and receiver effects.`
    : '';

  return `${title} contains ${uniqueFunctions.length} function${uniqueFunctions.length === 1 ? '' : 's'}: ${functionPreview}${functionRemainder}.${actionSentence}`;
}

function stableAutoCategoryId(category, index) {
  if (category?.id) return String(category.id);
  const label = cleanCategoryTitle(category?.name || `Category ${index + 1}`);
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  if (category?.source === 'table-subsystems') {
    return `g:auto:table:${slug || 'category'}`;
  }
  const stableIndex = Number.isFinite(Number(category?.sourceIndex)) ? Number(category.sourceIndex) : index;
  return `g:auto:${stableIndex}:${slug || 'category'}`;
}

function buildAutoCategoryLayout(categories) {
  const gapX = AUTO_CATEGORY.gapX;
  const gapY = AUTO_CATEGORY.gapY;
  const nodeGapX = AUTO_CATEGORY.nodeGapX;
  const nodeGapY = AUTO_CATEGORY.nodeGapY;
  const innerPadX = AUTO_CATEGORY.padX;
  const innerPadTop = AUTO_CATEGORY.padTop;
  const innerPadBottom = AUTO_CATEGORY.padBottom;
  const startX = 80;
  const startY = 90;
  const boxes = [];
  const positionByFunction = new Map();
  const columns = categories.length > 4 ? 3 : 2;
  const planned = categories.map((category, categoryIndex) => {
    const functions = category.functions || [];
    const count = functions.length || 1;
    const innerCols = count <= 1 ? 1 : count <= 4 ? 2 : 3;
    const innerRows = Math.max(1, Math.ceil((functions.length || 1) / innerCols));
    const maxRowCount = Math.min(innerCols, count);
    const contentWidth = maxRowCount * NODE_LAYOUT.w + (maxRowCount - 1) * nodeGapX;
    const width = Math.max(AUTO_CATEGORY.minW, innerPadX * 2 + contentWidth);
    const height = Math.max(AUTO_CATEGORY.minH, innerPadTop + innerPadBottom + innerRows * NODE_LAYOUT.h + (innerRows - 1) * nodeGapY);
    return {
      category,
      categoryIndex,
      functions,
      innerCols,
      innerRows,
      width: snap(width),
      height: snap(height),
    };
  });

  const colWidths = Array.from({ length: columns }, (_, col) =>
    Math.max(
      AUTO_CATEGORY.minW,
      ...planned.filter((item) => item.categoryIndex % columns === col).map((item) => item.width)
    )
  );
  const rowCount = Math.ceil(planned.length / columns);
  const rowHeights = Array.from({ length: rowCount }, (_, row) =>
    Math.max(
      AUTO_CATEGORY.minH,
      ...planned.filter((item) => Math.floor(item.categoryIndex / columns) === row).map((item) => item.height)
    )
  );
  const colX = colWidths.map((_, col) =>
    startX + colWidths.slice(0, col).reduce((sum, width) => sum + width + gapX, 0)
  );
  const rowY = rowHeights.map((_, row) =>
    startY + rowHeights.slice(0, row).reduce((sum, height) => sum + height + gapY, 0)
  );

  planned.forEach(({ category, categoryIndex, functions, innerCols, innerRows, width, height }) => {
    const col = categoryIndex % columns;
    const row = Math.floor(categoryIndex / columns);
    const position = {
      x: colX[col],
      y: rowY[row],
    };
    const label = cleanCategoryTitle(category.name);
    const box = {
      id: stableAutoCategoryId(category, categoryIndex),
      label,
      position,
      width,
      height,
      brandColor: COLOR_PRESETS[categoryIndex % COLOR_PRESETS.length],
      autoGenerated: true,
    };
    boxes.push(box);

    const gridHeight = innerRows * NODE_LAYOUT.h + (innerRows - 1) * nodeGapY;
    const gridStartY = innerPadTop + Math.max(0, (height - innerPadTop - innerPadBottom - gridHeight) / 2);

    functions.forEach((fn, functionIndex) => {
      const fnRow = Math.floor(functionIndex / innerCols);
      const rowStart = fnRow * innerCols;
      const rowCount = Math.min(innerCols, functions.length - rowStart);
      const fnCol = functionIndex - rowStart;
      const rowWidth = rowCount * NODE_LAYOUT.w + (rowCount - 1) * nodeGapX;
      const rowStartX = innerPadX + Math.max(0, (width - innerPadX * 2 - rowWidth) / 2);
      positionByFunction.set(fn, {
        parentId: box.id,
        boxPosition: position,
        position: {
          x: rowStartX + fnCol * (NODE_LAYOUT.w + nodeGapX),
          y: gridStartY + fnRow * (NODE_LAYOUT.h + nodeGapY),
        },
      });
    });
  });

  return { boxes, positionByFunction };
}

function applyCategoryLayoutToPositionMap({ categories, rows, posMap, excludedNodeIds = new Set(), existingBoxes = [] }) {
  const functions = getUniqueFunctionsFromRows(rows);
  const renderableFunctions = new Set(functions);
  const excludedFunctions = new Set(
    Array.from(excludedNodeIds || [])
      .map((id) => String(id || '').replace(/^n:/, '').trim())
      .map((fn) => fn.toLowerCase())
      .filter(Boolean)
  );
  const keepEmptyCategories = (categories || []).some((category) => category?.source === 'table-subsystems-empty')
    || (categories || []).some((category) => Array.isArray(category?.functions) && category.functions.length === 0);
  const prunedCategories = (categories || [])
    .map((category) => ({
      ...category,
      functions: Array.from(new Set((category.functions || [])
        .map((fn) => String(fn || '').trim())
        .filter((fn) => fn && renderableFunctions.has(fn) && !excludedFunctions.has(fn.toLowerCase())))),
    }))
    .filter((category) => category.functions.length || keepEmptyCategories);
  if (!prunedCategories.length) return [];
  const { boxes, positionByFunction } = buildAutoCategoryLayout(prunedCategories);
  const functionsByGroupId = new Map(prunedCategories.map((category, index) => [
    stableAutoCategoryId(category, index),
    category.functions || [],
  ]));
  const categoryByGroupId = new Map(prunedCategories.map((category, index) => [
    stableAutoCategoryId(category, index),
    category,
  ]));

  boxes.forEach((box) => {
    const category = categoryByGroupId.get(box.id);
    box.description = String(category?.description || '').trim() || generateGroupDescription(box.label, functionsByGroupId.get(box.id) || [], rows);
    box.descriptionSource = category?.description ? (category?.descriptionSource || 'prompt-wizard') : 'diagram-generated';
    box.descriptionGeneratedAt = category?.descriptionGeneratedAt || box.descriptionGeneratedAt || null;
  });

  functions.forEach((fn, index) => {
    const placement = positionByFunction.get(fn);
    const id = nodeIdForFunction(fn);
    if (!id) return;
    if (excludedNodeIds?.has?.(id)) {
      const prev = posMap.get(id);
      posMap.set(id, {
        position: prev?.position || seedPosition(index),
        parentId: null,
      });
      return;
    }
    if (placement) {
      posMap.set(id, {
        position: placement.position,
        parentId: placement.parentId,
      });
    } else {
      const prev = posMap.get(id);
      posMap.set(id, {
        position: prev?.position || seedPosition(index),
        parentId: null,
      });
    }
  });

  return preserveGroupMetadata(boxes, existingBoxes);
}

function serializeManualNode(node) {
  return {
    id: node.id,
    type: node.type || 'bidirectional',
    position: { ...(node.position || { x: 0, y: 0 }) },
    parentNode: node.parentNode || null,
    connectable: node.connectable !== false,
    data: {
      ...(node.data || {}),
    },
  };
}

function getFunctionalNodeEquivalentId(node) {
  if (!node || node.type === 'groupBox' || node.type === 'note') return null;
  const labelId = nodeIdForFunction(node.data?.label);
  return labelId || (String(node.id || '').startsWith('n:') ? node.id : null);
}

function isNodeRepresentedByFunctionalRows(node, wantedNodeIds) {
  if (!node || !wantedNodeIds) return false;
  const equivalentId = getFunctionalNodeEquivalentId(node);
  return wantedNodeIds.has(node.id) || (equivalentId && wantedNodeIds.has(equivalentId));
}

/* ================================
 * One-time CLEAN PACK
 * ================================ */
function resolveOverlaps({ nodes, containerW, containerH, gap = 36, passes = 60 }) {
  const W = THEME.node.w;
  const H = THEME.node.h;
  const out = nodes.map((n) => ({ ...n, position: { ...n.position } }));

  const clampNode = (n) => {
    n.position.x = Math.min(Math.max(0, n.position.x), Math.max(0, (containerW || 1) - W));
    n.position.y = Math.min(Math.max(0, n.position.y), Math.max(0, (containerH || 1) - H));
  };

  for (let pass = 0; pass < passes; pass++) {
    let movedAny = false;
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i], b = out[j];
        const acx = a.position.x + W / 2, acy = a.position.y + H / 2;
        const bcx = b.position.x + W / 2, bcy = b.position.y + H / 2;

        const overlapX = (W + gap) - Math.abs(acx - bcx);
        const overlapY = (H + gap) - Math.abs(acy - bcy);

        if (overlapX > 0 && overlapY > 0) {
          movedAny = true;
          const signX = acx === bcx ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(acx - bcx);
          const signY = acy === bcy ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(acy - bcy);
          const pushX = (overlapX / 2) * signX;
          const pushY = (overlapY / 2) * signY;

          a.position.x += pushX; a.position.y += pushY;
          b.position.x -= pushX; b.position.y -= pushY;

          clampNode(a); clampNode(b);
        }
      }
    }
    if (!movedAny) break;
  }
  return out;
}

/* ================================
 * Spread cleaned nodes
 * ================================ */
function spreadToViewport({ nodes, containerW, containerH, padX = THEME.canvas.padX, padY = THEME.canvas.padY }) {
  if (!nodes.length) return nodes;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  nodes.forEach((n) => {
    const { x, y } = n.position;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  });

  const domainW = Math.max(1, maxX - minX);
  const domainH = Math.max(1, maxY - minY);

  const availW = Math.max(1, containerW - 2 * padX - THEME.node.w);
  const availH = Math.max(1, containerH - 2 * padY - THEME.node.h);

  const scaleX = availW / domainW;
  const scaleY = availH / domainH;

  return nodes.map((n) => {
    const nx = padX + (n.position.x - minX) * scaleX;
    const ny = padY + (n.position.y - minY) * scaleY;
    return { ...n, position: { x: nx, y: ny } };
  });
}

/* ================================
 * Component
 * ================================ */

function diagramPersistence(storage) {
  return {
    loadPositions: key => loadPositions(key, storage),
    loadGroupBoxes: key => loadGroupBoxes(key, storage),
    loadDeletedAutoGroupIds: key => loadDeletedAutoGroupIds(key, storage),
    loadUngroupedAutoNodeIds: key => loadUngroupedAutoNodeIds(key, storage),
    loadManualNodes: key => loadManualNodes(key, storage),
    loadEdgeAggregationState: key => loadEdgeAggregationState(key, storage),
    loadEdgeRoutingState: key => loadEdgeRoutingState(key, storage),
    savePositions: (key, value) => savePositions(key, value, storage),
    saveAutoCategoryMeta: (key, value) => saveAutoCategoryMeta(key, value, storage),
    saveDeletedAutoGroupIds: (key, value) => saveDeletedAutoGroupIds(key, value, storage),
    saveUngroupedAutoNodeIds: (key, value) => saveUngroupedAutoNodeIds(key, value, storage),
    saveManualNodes: (key, value) => saveManualNodes(key, value, storage),
    saveEdgeAggregationState: (key, value) => saveEdgeAggregationState(key, value, storage),
    saveEdgeRoutingState: (key, value) => saveEdgeRoutingState(key, value, storage),
    saveGroupBoxes: (key, value, options = {}) => saveGroupBoxes(key, value, options, storage),
    loadDiagramComments: key => loadDiagramComments(key, storage),
    saveDiagramComments: (key, value) => saveDiagramComments(key, value, storage),
  };
}
const DiagramBody = forwardRef(function DiagramBody(
    { rows = [], nodeLabels = null, safetyNodeIds = null, subsystemEndpoints = false, boundaryNodeIds = null, onUpdateRows: updateRows, storageKey = 'diagram:positions:v1', cleanOnceKey = null, onCleanApplied, fitAfterClean = true, autoCategories = null, hazardSummary = null, hazardRowSourceIndexes = [], riskRegister = [], onOpenHazardRow, onOpenFunctionalRow, onOpenSafetyIssue, onCanvasSelectionChange, storage = window.localStorage, readOnly = false, layoutOnly = false, preserveSnapshotGeometry = false, exclusiveEdgeAggregation = false, onInspectElement },
    ref
) {
  const onUpdateRows = readOnly || layoutOnly ? undefined : updateRows;
  const { loadPositions, loadGroupBoxes, loadDeletedAutoGroupIds, loadUngroupedAutoNodeIds, loadManualNodes, loadEdgeAggregationState, loadEdgeRoutingState, savePositions, saveAutoCategoryMeta, saveDeletedAutoGroupIds, saveUngroupedAutoNodeIds, saveManualNodes, saveEdgeAggregationState, saveEdgeRoutingState, saveGroupBoxes, loadDiagramComments, saveDiagramComments } = useMemo(() => diagramPersistence(storage), [storage]);
  const nodeTypes = useMemo(() => {
    const boundary = new Set(boundaryNodeIds || []);
    const ScopedNode = props => <BidirectionalNode {...props} data={{ ...props.data, boundaryEndpoint: boundary.has(props.id) }} />;
    return { bidirectional: boundary.size ? ScopedNode : BidirectionalNode, groupBox: GroupBoxNode, note: NoteNode };
  }, [boundaryNodeIds]);

  const [elementSizes, setElementSizes] = useState(() => { try { return JSON.parse(storage.getItem(storageKey + ':element-sizes:v1') || '{}'); } catch { return {}; } });
  const elementSizesRef = useRef(elementSizes);
  elementSizesRef.current = elementSizes;
  const resizeCheckpoint = useRef(null);
  const startElementResize = useCallback(() => resizeCheckpoint.current?.(), []);
  const resizeElement = useCallback((id, size) => {
    const next = { ...elementSizesRef.current, [id]: { width: size.width, height: size.height } };
    elementSizesRef.current = next;
    setElementSizes(next);
    storage.setItem(storageKey + ':element-sizes:v1', JSON.stringify(next));
  }, [storage, storageKey]);
  const [nodes, rawSetNodes, reactflowOnNodesChange] = useNodesState([]);
  const setNodes = useCallback((value) => {
    rawSetNodes((currentNodes) => {
      const nextNodes = typeof value === 'function' ? value(currentNodes) : value;
      return sanitizeNodesForReactFlowParentage(nextNodes);
    });
  }, [rawSetNodes]);
  const [edges, setEdges, reactflowOnEdgesChange] = useEdgesState([]);
  const measuredNodesReady = useNodesInitialized();
  const hasGroups = useMemo(
    () => nodes.some((n) => n.type === 'groupBox'),
    [nodes]
  );
  const edgeTypes = useMemo(() => {
    const Smart = !hasGroups && typeof SmartBezierEdge === 'function' && SmartBezierEdge;
    return { smartBezier: Smart, smartStep: StepEdge, manualOrthogonal: OrthogonalFallbackEdge };
  }, [hasGroups]);
  const [highlightedEdgeId, setHighlightedEdgeId] = useState(null);
  const [groupBoxes, setGroupBoxes] = useState(() => loadGroupBoxes(storageKey));
  const [manualNodesStore, setManualNodesStore] = useState(() => loadManualNodes(storageKey));
  const [comments, setComments] = useState(() => loadDiagramComments(storageKey));
  const [deletedAutoGroupIds, setDeletedAutoGroupIds] = useState(() => loadDeletedAutoGroupIds(storageKey));
  const [ungroupedAutoNodeIds, setUngroupedAutoNodeIds] = useState(() => loadUngroupedAutoNodeIds(storageKey));
  const [edgeAggregation, setEdgeAggregation] = useState(() => loadEdgeAggregationState(storageKey));
  const [edgeRouting, setEdgeRouting] = useState(() => loadEdgeRoutingState(storageKey));
  const [hydratedStorageKey, setHydratedStorageKey] = useState(storageKey);
  const [selectedNodeIds, setSelectedNodeIds] = useState([]);
  const [manualDropLabel, setManualDropLabel] = useState(null);
  const [contextMenu, setContextMenu] = useState(null);
  const [commentModal, setCommentModal] = useState(null);
  const [canvasToolbarCollapsed, setCanvasToolbarCollapsed] = useState(false);
  const [activeCanvasToolSection, setActiveCanvasToolSection] = useState('create');
  const lastCanvasSelectionSignatureRef = useRef('');
  const storageReady = hydratedStorageKey === storageKey;

  const buildCanvasSelectionSnapshot = useCallback(() => {
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const groupById = new Map(groupBoxes.map((box) => [box.id, box]));
    const selectedNodes = selectedNodeIds
      .map((id) => nodeById.get(id))
      .filter(Boolean)
      .map((node) => {
        const label = String(node?.data?.label || node?.id?.replace(/^n:/, '') || '').trim();
        const parent = node.parentNode ? groupById.get(node.parentNode) : null;
        const memberFunctions = node.type === 'groupBox'
          ? nodes
            .filter((candidate) => candidate.parentNode === node.id && candidate.type !== 'groupBox')
            .map((candidate) => String(candidate?.data?.label || candidate?.id?.replace(/^n:/, '') || '').trim())
            .filter(Boolean)
          : [];
        return {
          id: node.id,
          type: node.type === 'groupBox' ? 'subsystem-group' : (node.type === 'note' ? 'note' : 'function'),
          label,
          description: String(node?.data?.description || '').trim(),
          subsystem: parent?.label || (node.type === 'groupBox' ? label : ''),
          memberFunctions,
          comments: commentsForDiagramTarget(comments, 'node', node.id).map((comment) => ({
            id: comment.id,
            text: comment.text,
            createdAt: comment.createdAt,
          })),
        };
      });

    const selectedFunctionLabels = new Set(selectedNodes
      .filter((node) => node.type === 'function')
      .flatMap((node) => [node.label.toLowerCase(), node.id.replace(/^n:/, '').toLowerCase()])
      .filter(Boolean));
    const selectedSubsystemLabels = new Set(selectedNodes
      .filter((node) => node.type === 'subsystem-group')
      .map((node) => node.label.toLowerCase())
      .filter(Boolean));

    const highlightedEdge = highlightedEdgeId ? edges.find((edge) => edge.id === highlightedEdgeId) : null;
    const highlightedEdgeRowIndexes = highlightedEdge?.data?.rowIndexes?.length
      ? highlightedEdge.data.rowIndexes
      : rows
        .map((row, index) => (edgeIdForRow(row, index) === highlightedEdgeId ? index : -1))
        .filter((index) => index >= 0);
    const selectedRowIndexes = new Set(highlightedEdgeRowIndexes);
    rows.forEach((row, index) => {
      const subsystem = String(row?.subsystem || '').trim().toLowerCase();
      const from = String(row?.fromFunction || '').trim().toLowerCase();
      const to = String(row?.toFunction || '').trim().toLowerCase();
      if (
        selectedSubsystemLabels.has(subsystem) ||
        selectedFunctionLabels.has(from) ||
        selectedFunctionLabels.has(to)
      ) {
        selectedRowIndexes.add(index);
      }
    });

    const selectedRows = Array.from(selectedRowIndexes)
      .sort((a, b) => a - b)
      .slice(0, 40)
      .map((index) => ({
        rowNumber: index + 1,
        subsystem: rows[index]?.subsystem || '',
        fromFunction: nodeLabels?.[nodeIdForFunction(rows[index]?.fromFunction)] || rows[index]?.fromFunction || '',
        fromDetails: rows[index]?.fromDetails || '',
        controlAction: rows[index]?.controlAction || '',
        controlDetails: rows[index]?.controlDetails || '',
        toFunction: nodeLabels?.[nodeIdForFunction(rows[index]?.toFunction)] || rows[index]?.toFunction || '',
        toDetails: rows[index]?.toDetails || '',
      }));

    const selectedEdge = highlightedEdge ? {
      id: highlightedEdge.id,
      label: String(highlightedEdge.label || highlightedEdge.data?.summary || '').trim(),
      source: String(nodeById.get(highlightedEdge.source)?.data?.label || highlightedEdge.source?.replace(/^n:/, '') || '').trim(),
      target: String(nodeById.get(highlightedEdge.target)?.data?.label || highlightedEdge.target?.replace(/^n:/, '') || '').trim(),
      description: String(highlightedEdge.data?.description || '').trim(),
      aggregated: Boolean(highlightedEdge.data?.aggregated),
      count: highlightedEdge.data?.count || 1,
      rowNumbers: highlightedEdgeRowIndexes.map((index) => index + 1),
      summary: highlightedEdge.data?.summary || '',
      comments: commentsForDiagramTarget(comments, 'edge', highlightedEdge.id).map((comment) => ({
        id: comment.id,
        text: comment.text,
        createdAt: comment.createdAt,
      })),
    } : null;

    return {
      hasSelection: selectedNodes.length > 0 || Boolean(selectedEdge),
      selectedNodes,
      selectedEdge,
      selectedRows,
    };
  }, [comments, edges, groupBoxes, highlightedEdgeId, nodes, nodeLabels, rows, selectedNodeIds]);

  useEffect(() => {
    if (typeof onCanvasSelectionChange !== 'function') return;
    const snapshot = buildCanvasSelectionSnapshot();
    const payload = snapshot.hasSelection ? snapshot : null;
    const signature = payload ? JSON.stringify(payload) : '';
    if (signature === lastCanvasSelectionSignatureRef.current) return;
    lastCanvasSelectionSignatureRef.current = signature;
    onCanvasSelectionChange(payload);
  }, [buildCanvasSelectionSnapshot, onCanvasSelectionChange]);

  const presentNode = useMemo(() => createPresentationCache((n, key) => {
    const highlighted = Boolean(key & 1);
    const selectedGroup = Boolean(key & 2);
    const subsystem = subsystemEndpoints && n.type === 'bidirectional';
      const commentCount = commentsForDiagramTarget(comments, 'node', n.id).length;
      return {
        ...n,
        ...(subsystem ? { type: 'groupBox' } : {}),
        ...(readOnly || layoutOnly ? { draggable: !readOnly, connectable: false, deletable: false } : {}),
        ...(elementSizes[n.id] ? { style: { ...n.style, ...elementSizes[n.id] }, width: elementSizes[n.id].width, height: elementSizes[n.id].height } : {}),
        zIndex: selectedGroup ? 4 : n.zIndex,
        data: {
          ...(n.data || {}),
          ...(subsystem ? {
            groupKind: 'subsystem', groupKey: n.id, elementType: 'subsystem', overviewEndpoint: true,
            systemElementColor: stableColorForSystemElement(n.data.label),
          } : {}),
          readOnly,
          resizable: layoutOnly && !readOnly,
          onResizeElement: size => resizeElement(n.id, size),
          onStartElementResize: startElementResize,
          customSize: elementSizes[n.id],
          commentCount,
          onOpenComments: commentCount && !readOnly ? () => setCommentModal({
            targetType: 'node',
            targetId: n.id,
            targetLabel: String(n.data?.label || n.id),
            draft: '',
          }) : null,
        },
        style: { ...n.style, ...(subsystem ? compactArchBoxSize(n.data.label, 'subsystem') : {}), ...elementSizes[n.id], ...(highlighted ? { filter: 'drop-shadow(0 0 14px rgba(122,55,255,0.8))' } : {}) },
      };
  }), [comments, readOnly, layoutOnly, elementSizes, resizeElement, startElementResize, subsystemEndpoints]);
  const nodesByParent = useMemo(() => indexNodesByParent(nodes), [nodes]);
  const viewNodes = useMemo(() => {
    const active = edges.find(edge => edge.id === highlightedEdgeId);
    const selected = new Set(selectedNodeIds);
    return nodes.map(node => presentNode(node,
      ((active && (node.id === active.source || node.id === active.target)) ? 1 : 0)
      | ((node.type === 'groupBox' && selected.has(node.id)) ? 2 : 0)));
  }, [nodes, edges, highlightedEdgeId, selectedNodeIds, presentNode]);

  const presentEdge = useMemo(() => createPresentationCache((e, isOn) => {
        const stroke = e.style?.stroke || (e.data?.aggregated ? BRAND.purple : BRAND.blue);
        const opacity = isOn ? 1 : THEME.edge.opacity;
        const markerEnd = e.markerEnd ?? { type: MarkerType.ArrowClosed, color: stroke, width: ARROW_SIZE, height: ARROW_SIZE };
        // Built-in marker colors can carry paint alpha without compositing a
        // surface spanning the whole route. Preserve custom URL markers and
        // unfamiliar colors/alpha styles with their original presentation.
        const paintAlpha = e.style?.strokeOpacity == null && [e.markerStart, markerEnd].every(marker =>
          !marker || (typeof marker === 'object' && /^#[\da-f]{6}$/i.test(marker.color || '')));
        const paintedMarker = marker => paintAlpha && marker && typeof marker === 'object'
          ? { ...marker, color: rgba(marker.color, opacity) }
          : marker;
        const commentCount = commentsForDiagramTarget(comments, 'edge', e.id).length;
        return {
          ...e,
          ...(readOnly || layoutOnly ? { updatable: false, deletable: false } : {}),
          label: commentCount ? `${e.label} · 💬 ${commentCount}` : e.label,
          data: { ...(e.data || {}), readOnly, baseLabel: e.label, commentCount },
          animated: isOn,
          style: {
            ...(e.style || {}),
            stroke,
            strokeWidth: isOn ? (e.data?.aggregated ? 6 : 4.5) : (e.data?.aggregated ? 5 : THEME.edge.width),
            ...(paintAlpha ? { strokeOpacity: opacity } : {}),
            opacity: paintAlpha ? 1 : opacity,
            filter: isOn ? `drop-shadow(0 0 6px ${rgba(stroke, 0.45)})` : undefined,
          },
          markerStart: paintedMarker(e.markerStart),
          markerEnd: paintedMarker(markerEnd),
        };
  }), [comments, readOnly, layoutOnly]);
  const [hoveredInterface, setHoveredInterface] = useState(null);
  const denseOverview = subsystemEndpoints && edges.length > 5;
  const activeInterface = denseOverview && edges.find(e => e.id === (hoveredInterface || highlightedEdgeId));
  const overviewRoutes = useMemo(() => subsystemEndpoints ? routeCsciEdges(viewNodes, edges) : edges,
    [subsystemEndpoints, viewNodes, edges]);
  const viewEdges = useMemo(() => overviewRoutes.map(edge => {
    const active = edge.id === (activeInterface?.id || highlightedEdgeId);
    const rendered = presentEdge(edge,active);
    if (!denseOverview) return rendered;
    return {...rendered, label: undefined, ariaLabel: edge.label,
      style:{...rendered.style,...(activeInterface && !active ? {opacity:0.17} : {})}};
  }), [overviewRoutes, highlightedEdgeId, presentEdge, activeInterface, denseOverview]);

  // Preserve every connected endpoint; expose all other ports on hover/focus/selection.
  const largeFunctionalCanvas = viewNodes.length >= 250 || viewEdges.length >= 500;
  const safetyLabels=useMemo(()=>projectSafetyLabels(hazardSummary,hazardRowSourceIndexes,riskRegister),
    [hazardSummary,hazardRowSourceIndexes,riskRegister]);
  const renderNodes = useMemo(() => markSafetyNodes(withCsuVisibleHandles(viewNodes, viewEdges,
    largeFunctionalCanvas),(_,label)=>safetyLabels.get(label),safetyNodeIds), [viewNodes, viewEdges, largeFunctionalCanvas,safetyLabels,safetyNodeIds]);

  const diagramHostRef = useRef(null);
  const viewportIdleTimer = useRef(null);
  const viewportGesture = useRef({ epoch: 0, startedAt: 0, active: false, pointerHeld: false, zoom: null, promoted: false });
  const resetViewportPresentation = useCallback(() => {
    clearTimeout(viewportIdleTimer.current);
    viewportGesture.current = { epoch: viewportGesture.current.epoch + 1, startedAt: 0, active: false, pointerHeld: false, zoom: null, promoted: false };
    diagramHostRef.current?.removeAttribute('data-viewport-moving');
  }, []);
  const armViewportIdleFallback = useCallback((event) => {
    const gesture = viewportGesture.current;
    if (!gesture.active || gesture.pointerHeld
      || (event?.timeStamp != null && event.timeStamp < gesture.startedAt)) return;
    clearTimeout(viewportIdleTimer.current);
    // React Flow omits onMoveEnd when a gesture leaves the transform unchanged
    // (for example another pinch at a zoom bound). Retire on input inactivity.
    viewportIdleTimer.current = setTimeout(() => {
      if (viewportGesture.current.epoch !== gesture.epoch) return;
      gesture.active = false;
      gesture.promoted = false;
      diagramHostRef.current?.removeAttribute('data-viewport-moving');
    }, 300);
  }, []);
  const handleViewportPointerRelease = useCallback((event) => {
    const gesture = viewportGesture.current;
    if (!gesture.pointerHeld || (event.type === 'touchend' && event.touches?.length)) return;
    gesture.pointerHeld = false;
    armViewportIdleFallback(event);
  }, [armViewportIdleFallback]);
  const handleViewportMoveStart = useCallback((event, viewport) => {
    clearTimeout(viewportIdleTimer.current);
    const promoted = largeFunctionalCanvas && (
      (event?.type === 'wheel' && (event.ctrlKey || event.metaKey)) || event?.touches?.length > 1
    );
    viewportGesture.current = {
      epoch: viewportGesture.current.epoch + 1,
      startedAt: event?.timeStamp ?? 0,
      active: largeFunctionalCanvas,
      pointerHeld: ['mousedown', 'touchstart', 'pointerdown'].includes(event?.type),
      zoom: viewport?.zoom ?? null,
      promoted,
    };
    const host = diagramHostRef.current;
    // React Flow starts a separate D3 gesture for each pinch-wheel event.
    // Keep its existing layer between scale starts; a new pan retires it.
    if (promoted) {
      if (!host?.hasAttribute('data-viewport-moving')) host?.setAttribute('data-viewport-moving', '');
    } else {
      host?.removeAttribute('data-viewport-moving');
    }
    if (event?.type === 'wheel') armViewportIdleFallback(event);
  }, [largeFunctionalCanvas, armViewportIdleFallback]);
  const handleViewportMove = useCallback((event, viewport) => {
    if (event?.type === 'wheel') armViewportIdleFallback(event);
    const gesture = viewportGesture.current;
    if (!gesture.active || gesture.promoted || !Number.isFinite(viewport?.zoom)) return;
    if (gesture.zoom == null) gesture.zoom = viewport.zoom;
    // Scaling benefits from promotion; translation alone does not. Inspect the
    // actual transform so wheel, touch and programmatic zoom share this path.
    if (viewport.zoom !== gesture.zoom) {
      gesture.promoted = true;
      diagramHostRef.current?.setAttribute('data-viewport-moving', '');
    }
  }, [armViewportIdleFallback]);
  const handleViewportMoveEnd = useCallback((event) => {
    const gesture = viewportGesture.current;
    // React Flow may deliver the previous end after a newer start.
    if (!gesture.active || (event?.timeStamp != null && event.timeStamp < gesture.startedAt)) return;
    gesture.active = false;
    gesture.pointerHeld = false;
    clearTimeout(viewportIdleTimer.current);
    viewportIdleTimer.current = setTimeout(() => {
      if (viewportGesture.current.epoch === gesture.epoch) diagramHostRef.current?.removeAttribute('data-viewport-moving');
    }, 150);
  }, []);
  useEffect(() => {
    const host = diagramHostRef.current;
    resetViewportPresentation();
    if (largeFunctionalCanvas) {
      window.addEventListener('blur', resetViewportPresentation);
      window.addEventListener('pointercancel', resetViewportPresentation);
      document.addEventListener('visibilitychange', resetViewportPresentation);
      window.addEventListener('mouseup', handleViewportPointerRelease, true);
      window.addEventListener('touchend', handleViewportPointerRelease, true);
    }
    return () => {
      resetViewportPresentation();
      host?.removeAttribute('data-viewport-moving');
      window.removeEventListener('blur', resetViewportPresentation);
      window.removeEventListener('pointercancel', resetViewportPresentation);
      document.removeEventListener('visibilitychange', resetViewportPresentation);
      window.removeEventListener('mouseup', handleViewportPointerRelease, true);
      window.removeEventListener('touchend', handleViewportPointerRelease, true);
    };
  }, [largeFunctionalCanvas, storageKey, resetViewportPresentation, handleViewportPointerRelease]);
  const flowCanvasHostRef = useRef(null);
  const toolbarDragRef = useRef(null);
  const nodeIdCounter = useRef(0);
  const [editModal, setEditModal] = useState(null);

  const regenerateEditDescription = async () => {
    if (!editModal || editModal.regeneratingDescription) return;

    const modalSnapshot = editModal;
    const descriptionRequestId = cryptoId();
    const currentNodes = getNodes();
    const nodeById = new Map(currentNodes.map((node) => [node.id, node]));
    let itemType = 'functional node';
    let context = {};

    if (modalSnapshot.type === 'edge') {
      itemType = modalSnapshot.aggregated ? 'aggregated functional edge' : 'functional edge';
      const currentEdge = edges.find((edge) => edge.id === modalSnapshot.id);
      const rowIndexes = currentEdge?.data?.rowIndexes?.length
        ? currentEdge.data.rowIndexes
        : rows
          .map((row, index) => (edgeIdForRow(row, index) === modalSnapshot.id ? index : -1))
          .filter((index) => index >= 0);
      context = {
        source: nodeById.get(currentEdge?.source)?.data?.label || currentEdge?.source || '',
        target: nodeById.get(currentEdge?.target)?.data?.label || currentEdge?.target || '',
        currentLabel: modalSnapshot.label,
        currentDescription: modalSnapshot.description,
        functionalRows: rowIndexes.slice(0, 30).map((index) => rows[index]).filter(Boolean),
      };
    } else if (isSystemGroup(groupBoxes.find(box => box.id === modalSnapshot.id)) ||
      nodeById.get(modalSnapshot.id)?.data?.elementType === 'system') {
      itemType = 'functional system node';
      const descendantIds = new Set([modalSnapshot.id]);
      const pending = [modalSnapshot.id];
      for (let index = 0; index < pending.length; index++) {
        currentNodes.forEach(node => {
          if (node.parentNode !== pending[index] || descendantIds.has(node.id)) return;
          descendantIds.add(node.id);
          pending.push(node.id);
        });
      }
      const descendants = currentNodes.filter(node => node.id !== modalSnapshot.id && descendantIds.has(node.id));
      const memberLabels = descendants.filter(node => node.type !== 'groupBox' && node.type !== 'note')
        .map(node => String(node.data?.label || '').trim()).filter(Boolean);
      const memberKeys = new Set(memberLabels.map(label => label.toLowerCase()));
      context = {
        system: modalSnapshot.label,
        currentDescription: modalSnapshot.description,
        memberSubsystems: descendants.filter(node => node.type === 'groupBox').map(node => node.data?.label).filter(Boolean),
        memberFunctions: memberLabels,
        functionalRows: rows.filter(row => (
          String(row?.system || '').trim().toLowerCase() === String(modalSnapshot.label || '').trim().toLowerCase() ||
          memberKeys.has(String(row?.fromFunction || '').trim().toLowerCase()) ||
          memberKeys.has(String(row?.toFunction || '').trim().toLowerCase())
        )).slice(0, 30),
      };
    } else if (modalSnapshot.id.startsWith('g:') || modalSnapshot.nodeType === 'groupBox') {
      itemType = 'functional subsystem group node';
      const memberNodes = currentNodes.filter((node) => node.parentNode === modalSnapshot.id && node.type !== 'groupBox');
      const memberLabels = memberNodes
        .map((node) => String(node?.data?.label || '').trim())
        .filter(Boolean);
      const memberKeys = new Set(memberLabels.map((label) => label.toLowerCase()));
      context = {
        subsystem: modalSnapshot.label,
        currentDescription: modalSnapshot.description,
        memberFunctions: memberLabels,
        functionalRows: rows.filter((row) => (
          String(row?.subsystem || '').trim().toLowerCase() === String(modalSnapshot.label || '').trim().toLowerCase() ||
          memberKeys.has(String(row?.fromFunction || '').trim().toLowerCase()) ||
          memberKeys.has(String(row?.toFunction || '').trim().toLowerCase())
        )).slice(0, 30),
      };
    } else {
      const currentNode = nodeById.get(modalSnapshot.id);
      const functionKey = String(modalSnapshot.label || '').trim().toLowerCase();
      const parentGroup = currentNode?.parentNode
        ? groupBoxes.find((box) => box.id === currentNode.parentNode)
        : null;
      context = {
        function: modalSnapshot.label,
        subsystem: parentGroup?.label || '',
        currentDescription: modalSnapshot.description,
        functionalRows: rows.filter((row) => (
          String(row?.fromFunction || '').trim().toLowerCase() === functionKey ||
          String(row?.toFunction || '').trim().toLowerCase() === functionKey
        )).slice(0, 30),
      };
    }

    setEditModal((current) => current?.id === modalSnapshot.id
      ? { ...current, descriptionRequestId, regeneratingDescription: true, descriptionError: '' }
      : current);

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        ...buildAIAuthOpts({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          model: 'gpt-4o',
          temperature: 0.15,
          max_tokens: 450,
          messages: [
            {
              role: 'system',
              content: 'Write one concise, technically specific description for a functional architecture diagram item. Use only the supplied context. Explain responsibilities and relevant inputs, outputs, interfaces, state, timing, or safety constraints when supported. Return only the description as plain text, with no heading, quotes, or markdown.' +
                (itemType === 'functional system node'
                  ? ' Describe this item at the system level, including its overall purpose, boundary, external interfaces, and the roles of its contained subsystems and functions when supported. The item is a system, not a subsystem; correct any contradictory terminology in the current description. Do not invent internal components or capabilities.'
                  : ''),
            },
            {
              role: 'user',
              content: `Regenerate the description for this ${itemType}:\n${JSON.stringify(context, null, 2)}`,
            },
          ],
        }),
      });

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(response.status === 401
          ? 'Add an AI provider key in Settings before regenerating descriptions.'
          : `Description regeneration failed (${response.status}). ${detail}`.trim());
      }

      const description = cleanGeneratedDescription(extractChatText(await response.json()));
      if (!description) throw new Error('The AI provider returned an empty description.');
      setEditModal((current) => current?.descriptionRequestId === descriptionRequestId
        ? { ...current, description, regeneratingDescription: false, descriptionError: '' }
        : current);
    } catch (error) {
      setEditModal((current) => current?.descriptionRequestId === descriptionRequestId
        ? {
            ...current,
            regeneratingDescription: false,
            descriptionError: error?.message || 'Unable to regenerate the description.',
          }
        : current);
    }
  };

  const hazardHeaders = useMemo(() => (
    Array.isArray(hazardSummary?.[0]) ? hazardSummary[0].map((header) => String(header || '')) : []
  ), [hazardSummary]);

  const hazardDataRows = useMemo(() => (
    Array.isArray(hazardSummary) ? hazardSummary.slice(1) : []
  ), [hazardSummary]);

  const hazardTitleIndex = useMemo(() => {
    const exactHazardIdx = hazardHeaders.findIndex((header) => /^hazards?$/i.test(header.trim()));
    if (exactHazardIdx >= 0) return exactHazardIdx;
    const fallbackIdx = hazardHeaders.findIndex((header) =>
      /\bhazard\b|\bfailure mode\b|\brisk\b|\bscenario\b|\bevent\b/i.test(header)
    );
    return fallbackIdx >= 0 ? fallbackIdx : 0;
  }, [hazardHeaders]);

  const getHazardCardTitle = useCallback((cells, sourceIndex) => {
    const value = String(cells?.[hazardTitleIndex] ?? '').trim();
    return value || `Hazard ${sourceIndex + 1}`;
  }, [hazardTitleIndex]);

  const getProposedSafetyAssessment = useCallback(
    (cells = []) => classifyAssociatedHazard(hazardHeaders, cells),
    [hazardHeaders]
  );

  const getRiskSourceIndexes = useCallback((risk) => {
    const indexes = Array.isArray(risk?.sourceIndexes) ? risk.sourceIndexes : [];
    const sourceIndex = Number(risk?.sourceIndex);
    return Array.from(new Set([
      ...indexes.map((item) => Number(item)).filter((item) => Number.isFinite(item) && item > 0),
      ...(Number.isFinite(sourceIndex) && sourceIndex > 0 ? [sourceIndex] : []),
    ])).sort((a, b) => a - b);
  }, []);

  const getRiskScore = useCallback((risk) => {
    const likelihood = Number(risk?.likelihood) || 0;
    const severity = Number(risk?.severity) || 0;
    const computedScore = likelihood * severity;
    return computedScore || Number(risk?.score) || 0;
  }, []);

  const getRiskPriority = useCallback((risk, score) => {
    const explicitPriority = String(risk?.priority || '').trim().toUpperCase();
    if (['P0', 'P1', 'P2', 'P3+'].includes(explicitPriority)) return explicitPriority;
    const numeric = Number(score) || getRiskScore(risk);
    if (numeric >= 20) return 'P0';
    if (numeric >= 15) return 'P1';
    if (numeric >= 9) return 'P2';
    return 'P3+';
  }, [getRiskScore]);

  const normalizeAssociationText = useCallback((value) => (
    String(value || '').trim().toLowerCase().replace(/\s+/g, ' ')
  ), []);

  const hazardInterfaceIndexes = useMemo(() => ({
    from: hazardHeaders.findIndex((header) => /^(function\s*\(from\)|from function|source function|controller)$/i.test(String(header || '').trim())),
    action: hazardHeaders.findIndex((header) => /^(control action|unsafe control action|uca|action)$/i.test(String(header || '').trim())),
    to: hazardHeaders.findIndex((header) => /^(function\s*\(to\)|to function|target function|controlled process)$/i.test(String(header || '').trim())),
  }), [hazardHeaders]);

  const getHazardInterface = useCallback((cells = []) => ({
    from: hazardInterfaceIndexes.from >= 0 ? normalizeAssociationText(cells?.[hazardInterfaceIndexes.from]) : '',
    action: hazardInterfaceIndexes.action >= 0 ? normalizeAssociationText(cells?.[hazardInterfaceIndexes.action]) : '',
    to: hazardInterfaceIndexes.to >= 0 ? normalizeAssociationText(cells?.[hazardInterfaceIndexes.to]) : '',
  }), [hazardInterfaceIndexes, normalizeAssociationText]);

  const functionalRowInterfaceMatches = useCallback((row = {}, hazardInterface = {}) => {
    const from = normalizeAssociationText(row?.fromFunction);
    const action = normalizeAssociationText(row?.controlAction);
    const to = normalizeAssociationText(row?.toFunction);
    return from === hazardInterface.from && action === hazardInterface.action && to === hazardInterface.to;
  }, [normalizeAssociationText]);

  const getAssociatedHazardRows = useCallback((target) => {
    if (!hazardDataRows.length || !target) return [];

    const isGroupTarget = target.type === 'node' && (target.nodeType === 'groupBox' || String(target.id || '').startsWith('g:'));
    const childLabels = new Set();
    if (isGroupTarget) {
      // Systems can contain subsystems as well as functions. Traverse every level
      // once per lookup, rather than repeating the traversal for every hazard row.
      const descendants = new Set([target.id]);
      let grew = true;
      while (grew) {
        grew = false;
        nodes.forEach((node) => {
          if (descendants.has(node.parentNode) && !descendants.has(node.id)) {
            descendants.add(node.id);
            grew = true;
          }
        });
      }
      nodes.forEach((node) => {
        if (node.id !== target.id && descendants.has(node.id) && node.type !== 'groupBox') {
          const label = normalizeAssociationText(node?.data?.label || String(node.id || '').replace(/^n:/, ''));
          if (label) childLabels.add(label);
        }
      });
    }

    const matchesHazardInterface = (cells) => {
      const hazardInterface = getHazardInterface(cells);
      if (!hazardInterface.from && !hazardInterface.to) return false;
      if (isGroupTarget) {
        return childLabels.has(hazardInterface.from) || childLabels.has(hazardInterface.to);
      }

      if (target.type === 'node') {
        const label = normalizeAssociationText(target.label);
        return Boolean(label && (hazardInterface.from === label || hazardInterface.to === label));
      }

      if (target.type === 'edge') {
        const aggregatedIndexes = Array.isArray(target.data?.rowIndexes)
          ? target.data.rowIndexes.map((idx) => Number(idx)).filter((idx) => Number.isFinite(idx))
          : [];
        return rows.some((row, idx) => {
          if (edgeIdForRow(row, idx) !== target.id && !aggregatedIndexes.includes(idx)) return false;
          return functionalRowInterfaceMatches(row, hazardInterface);
        });
      }

      return false;
    };

    const matchedIndexes = new Set();
    hazardDataRows.forEach((cells, idx) => {
      if (matchesHazardInterface(cells)) matchedIndexes.add(idx);
    });
    const associated = Array.from(matchedIndexes)
      .sort((a, b) => a - b)
      .map((idx) => {
        const mappedSourceIndex = Number(hazardRowSourceIndexes[idx]);
        return {
          summaryIndex: idx,
          sourceIndex: Number.isFinite(mappedSourceIndex) ? mappedSourceIndex : idx,
          cells: hazardDataRows[idx],
        };
      })
      .filter((entry) => Array.isArray(entry.cells));

    return associated;
  }, [functionalRowInterfaceMatches, getHazardInterface, hazardDataRows, hazardRowSourceIndexes, nodes, normalizeAssociationText, rows]);

  const editFunctionalRows = useMemo(() => {
    if (!editModal) return [];
    const ids = new Set([editModal.id]);
    // Include descendants of system/subsystem containers.
    let grew = true;
    while (grew) {
      grew = false;
      nodes.forEach(node => {
        if (ids.has(node.parentNode) && !ids.has(node.id)) { ids.add(node.id); grew = true; }
      });
    }
    return rows.map((row, index) => ({ row, index })).filter(({ row, index }) =>
      editModal.type === 'edge'
        ? edgeIdForRow(row, index) === editModal.id || editModal.data?.rowIndexes?.includes(index)
        : ids.has(nodeIdForFunction(row.fromFunction)) || ids.has(nodeIdForFunction(row.toFunction))
    );
  }, [editModal, nodes, rows]);

  const editHazardRows = useMemo(
    () => getAssociatedHazardRows(editModal).filter(
      ({ cells }) => getProposedSafetyAssessment(cells) !== 'Not Applicable'
    ),
    [editModal, getAssociatedHazardRows, getProposedSafetyAssessment]
  );

  const editSafetyHazardRows = useMemo(
    () => editHazardRows.filter(({ cells }) => getProposedSafetyAssessment(cells) === 'Safety'),
    [editHazardRows, getProposedSafetyAssessment]
  );

  const editMissionReliabilityRows = useMemo(
    () => editHazardRows.filter(({ cells }) => getProposedSafetyAssessment(cells) === 'Mission/Reliability'),
    [editHazardRows, getProposedSafetyAssessment]
  );

  const editSafetyIssues = useMemo(() => {
    if (!Array.isArray(riskRegister) || !riskRegister.length || !editSafetyHazardRows.length) return [];
    const hazardSourceIndexes = new Set(editSafetyHazardRows.map(({ sourceIndex }) => sourceIndex + 1));
    return riskRegister
      .map((risk) => {
        const score = getRiskScore(risk);
        return {
          ...risk,
          sourceIndexes: getRiskSourceIndexes(risk),
          score,
          priority: getRiskPriority(risk, score),
        };
      })
      .filter((risk) => risk.sourceIndexes.some((sourceIndex) => hazardSourceIndexes.has(sourceIndex)))
      .sort((a, b) => b.score - a.score);
  }, [editSafetyHazardRows, getRiskPriority, getRiskScore, getRiskSourceIndexes, riskRegister]);

  const renderAssociatedHazardRows = useCallback((associatedRows, { accentColor, accentTint, emptyText }) => {
    if (!associatedRows.length) {
      return (
        <div style={{ fontSize: 13, color: "var(--muted)" }}>
          {emptyText}
        </div>
      );
    }
    return (
      <div style={{ display: 'grid', gap: 10 }}>
        {associatedRows.map(({ sourceIndex, cells }) => (
          <details
            key={`${sourceIndex}-${cells.join('|')}`}
            style={{
              border: `1px solid ${rgba(accentColor, 0.18)}`,
              borderRadius: 8,
              background: "var(--panel)",
              overflow: 'hidden',
            }}
          >
            <summary
              style={{
                cursor: 'pointer',
                listStyle: 'none',
                padding: '8px 10px',
                background: accentTint,
                color: accentColor,
                fontSize: 12,
                fontWeight: 700,
              }}
            >
              <span>Source Row {sourceIndex + 1}: {getHazardCardTitle(cells, sourceIndex)}</span>
              {typeof onOpenHazardRow === 'function' && (
                <button
                  type="button"
                  onClick={() => onOpenHazardRow(sourceIndex)}
                  style={{
                    float: 'right',
                    border: 'none',
                    background: 'transparent',
                    color: accentColor,
                    fontSize: 12,
                    fontWeight: 700,
                    textDecoration: 'underline',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  Open in table
                </button>
              )}
            </summary>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(120px, 180px) minmax(0, 1fr)',
                gap: 0,
              }}
            >
              {cells.map((cell, idx) => (
                <React.Fragment key={`${sourceIndex}-${idx}`}>
                  <div
                    style={{
                      padding: '8px 10px',
                      borderTop: "1px solid rgb(var(--x-text) / 0.08)",
                      fontSize: 12,
                      fontWeight: 700,
                      color: "var(--muted)",
                      background: "var(--card)",
                    }}
                  >
                    {hazardHeaders[idx] || `Column ${idx + 1}`}
                  </div>
                  <div
                    style={{
                      padding: '8px 10px',
                      borderTop: "1px solid rgb(var(--x-text) / 0.08)",
                      fontSize: 12,
                      color: "var(--text)",
                      background: "var(--card)",
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {String(cell ?? '') || '—'}
                  </div>
                </React.Fragment>
              ))}
            </div>
          </details>
        ))}
      </div>
    );
  }, [getHazardCardTitle, hazardHeaders, onOpenHazardRow]);

  const clearBrowserTextSelection = useCallback(() => {
    try {
      window.getSelection?.()?.removeAllRanges?.();
    } catch {}
  }, []);

  // positions map persisted across unmounts
  const posRef = useRef(null);
  if (posRef.current === null) posRef.current = loadPositions(storageKey);
  const groupSaveTimer = useRef(null);
  const manualSaveTimer = useRef(null);
  const latestManualNodesRef = useRef(manualNodesStore);
  const saveTimer = useRef(null);
  const resizeFrameRef = useRef(null);
  const pendingGroupResizeRef = useRef(new Map());
  const groupResizeSessionRef = useRef(new Map());
  const groupBoxesRef = useRef(groupBoxes);
  const deletedAutoGroupIdsRef = useRef(deletedAutoGroupIds);
  const ungroupedAutoNodeIdsRef = useRef(ungroupedAutoNodeIds);
  const edgeAggregationRef = useRef(edgeAggregation);
  const edgeRoutingRef = useRef(edgeRouting);
  const storageKeyRef = useRef(storageKey);
  const appliedAutoCategoriesRef = useRef(null);
  const canvasCreatedFunctionNodeIdsRef = useRef(new Set());
  const groupDragRef = useRef(null);
  const childDragRef = useRef(null);
  const manualDragRef = useRef(null);
  const groupMembershipSignatureRef = useRef('');
  const persistSoon = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => savePositions(storageKey, posRef.current), 120);
  }, [savePositions, storageKey]);
  const persistGroupsSoon = useCallback((nextBoxes) => {
    groupBoxesRef.current = nextBoxes;
    if (groupSaveTimer.current) clearTimeout(groupSaveTimer.current);
    groupSaveTimer.current = setTimeout(() => saveGroupBoxes(storageKey, nextBoxes), 120);
  }, [saveGroupBoxes, storageKey]);
  const persistManualSoon = useCallback((nextManualNodes) => {
    latestManualNodesRef.current = nextManualNodes;
    if (manualSaveTimer.current) clearTimeout(manualSaveTimer.current);
    manualSaveTimer.current = setTimeout(() => saveManualNodes(storageKey, nextManualNodes), 120);
  }, [saveManualNodes, storageKey]);

  const builtCountRef = useRef(0);
  const builtOnceRef = useRef(false);
  const initialArrangementPendingRef = useRef(false);
  const [initialLayoutReady, setInitialLayoutReady] = useState(false);
  const overviewFittedRef = useRef(false);
  const savedViewport = useMemo(() => subsystemEndpoints ? null : readDiagramViewport(storage, storageKey),
    [subsystemEndpoints, storage, storageKey]);
  const structureRef = useRef('');

  const flushGroupResizeAndPersistence = useCallback(({ updateState = true } = {}) => {
    if (resizeFrameRef.current) {
      cancelAnimationFrame(resizeFrameRef.current);
      resizeFrameRef.current = null;
    }
    const pending = pendingGroupResizeRef.current;
    if (pending.size) {
      pendingGroupResizeRef.current = new Map();
      const baseBoxes = groupBoxesRef.current || [];
      const nextBoxes = baseBoxes.map((box) => {
        const nextSize = pending.get(box.id);
        if (!nextSize) return box;
        const width = nextSize.width;
        const height = nextSize.height;
        const position = nextSize.position || box.position;
        if (
          width === (box.width || GROUP.w) &&
          height === (box.height || GROUP.h) &&
          position?.x === box.position?.x &&
          position?.y === box.position?.y
        ) return box;
        return { ...box, position, width, height, userResized: true };
      });
      groupBoxesRef.current = nextBoxes;
      if (updateState) setGroupBoxes(nextBoxes);
    }
    if (saveTimer.current) clearTimeout(saveTimer.current);
    if (groupSaveTimer.current) clearTimeout(groupSaveTimer.current);
    savePositions(storageKey, posRef.current);
    saveGroupBoxes(storageKey, groupBoxesRef.current);
  }, [saveGroupBoxes, savePositions, storageKey]);

  // track which clean keys have been applied
  const cleanedKeysRef = useRef(new Set());

  // Track the connect drag start
  const connectStartRef = useRef(null);
  const edgeUpdateGestureRef = useRef({ active: false, oldEdgeId: null });
  const suppressedEdgeRemovalIdsRef = useRef(new Set());
  const pendingEdgeUpdateRowsRef = useRef(null);

  const { fitView, project, getNodes, getEdges, getViewport, screenToFlowPosition, setCenter } = useReactFlow();
  useCodeArchitectureQuickSearch({ hostRef: diagramHostRef, storageKey, getNodes, getEdges,
    fitView, screenToFlowPosition, setCenter, setNodes, setEdges, setSelectedNodeIds, setHighlightedEdgeId, minZoom: THEME.canvas.minZoom });

  const undoStackRef = useRef([]);
  const redoStackRef = useRef([]);
  const historyLastKeyRef = useRef('');
  const historyRestoringRef = useRef(false);
  const [diagramHistoryCounts, setDiagramHistoryCounts] = useState({ undo: 0, redo: 0 });

  const syncDiagramHistoryCounts = useCallback(() => {
    setDiagramHistoryCounts({
      undo: undoStackRef.current.length,
      redo: redoStackRef.current.length,
    });
  }, []);

  const createDiagramHistorySnapshot = useCallback(() => {
    const baseEdgesById = new Map(edges.map(edge => [edge.id, edge]));
    return {
    elementSizes: elementSizesRef.current,
    rows: cloneDiagramRowsForHistory(rows),
    nodes: (getNodes().length ? getNodes() : nodes).map(cloneDiagramNodeForHistory),
    edges: (getEdges().length ? getEdges() : edges).map(edge => {
      // React Flow exposes the derived presentation. Keep its current topology
      // and handles, but snapshot base paint so undo cannot attenuate it twice.
      const base = baseEdgesById.get(edge.id) || edge;
      return cloneDiagramEdgeForHistory({
        ...edge, style: base.style, markerStart: base.markerStart,
        markerEnd: base.markerEnd, animated: base.animated,
      });
    }),
    groupBoxes: cloneGroupBoxesForHistory(groupBoxesRef.current.length ? groupBoxesRef.current : groupBoxes),
    manualNodesStore: cloneManualNodesForHistory(manualNodesStore),
    comments: comments.map((comment) => ({ ...comment })),
    deletedAutoGroupIds: Array.from(deletedAutoGroupIdsRef.current || []),
    ungroupedAutoNodeIds: Array.from(ungroupedAutoNodeIdsRef.current || []),
    edgeAggregation: cloneEdgeAggregationForHistory(edgeAggregationRef.current),
    edgeRouting: cloneEdgeRoutingForHistory(edgeRoutingRef.current),
    positions: clonePositionEntriesForHistory(posRef.current),
    };
  }, [comments, edges, getEdges, getNodes, groupBoxes, manualNodesStore, nodes, rows]);

  const captureDiagramHistoryCheckpoint = useCallback(() => {
    if (historyRestoringRef.current) return;
    const snapshot = createDiagramHistorySnapshot();
    const key = diagramHistoryComparable(snapshot);
    if (key === historyLastKeyRef.current) return;
    undoStackRef.current = [...undoStackRef.current, snapshot].slice(-DIAGRAM_HISTORY_LIMIT);
    redoStackRef.current = [];
    historyLastKeyRef.current = key;
    syncDiagramHistoryCounts();
  }, [createDiagramHistorySnapshot, syncDiagramHistoryCounts]);

  resizeCheckpoint.current = captureDiagramHistoryCheckpoint;

  const restoreDiagramHistorySnapshot = useCallback((snapshot) => {
    if (!snapshot) return;
    historyRestoringRef.current = true;

    elementSizesRef.current = snapshot.elementSizes || {};
    setElementSizes(elementSizesRef.current);
    storage.setItem(storageKey + ':element-sizes:v1', JSON.stringify(elementSizesRef.current));
    const restoredGroupBoxes = cloneGroupBoxesForHistory(snapshot.groupBoxes);
    const restoredManualNodes = cloneManualNodesForHistory(snapshot.manualNodesStore);
    const restoredComments = (snapshot.comments || []).map((comment) => ({ ...comment }));
    const restoredDeletedAutoGroupIds = new Set(snapshot.deletedAutoGroupIds || []);
    const restoredUngroupedAutoNodeIds = new Set(snapshot.ungroupedAutoNodeIds || []);
    const restoredEdgeAggregation = cloneEdgeAggregationForHistory(snapshot.edgeAggregation);
    const restoredEdgeRouting = cloneEdgeRoutingForHistory(snapshot.edgeRouting);
    const restoredPositions = new Map(clonePositionEntriesForHistory(new Map(snapshot.positions || [])));

    posRef.current = restoredPositions;
    groupBoxesRef.current = restoredGroupBoxes;
    deletedAutoGroupIdsRef.current = restoredDeletedAutoGroupIds;
    ungroupedAutoNodeIdsRef.current = restoredUngroupedAutoNodeIds;
    edgeAggregationRef.current = restoredEdgeAggregation;
    edgeRoutingRef.current = restoredEdgeRouting;

    if (saveTimer.current) clearTimeout(saveTimer.current);
    if (groupSaveTimer.current) clearTimeout(groupSaveTimer.current);
    if (manualSaveTimer.current) clearTimeout(manualSaveTimer.current);
    savePositions(storageKey, restoredPositions);
    saveGroupBoxes(storageKey, restoredGroupBoxes);
    saveManualNodes(storageKey, restoredManualNodes);
    saveDiagramComments(storageKey, restoredComments);
    saveDeletedAutoGroupIds(storageKey, restoredDeletedAutoGroupIds);
    saveUngroupedAutoNodeIds(storageKey, restoredUngroupedAutoNodeIds);
    saveEdgeAggregationState(storageKey, restoredEdgeAggregation);
    saveEdgeRoutingState(storageKey, restoredEdgeRouting);

    setSelectedNodeIds([]);
    setHighlightedEdgeId(null);
    setContextMenu(null);
    setEditModal(null);
    setGroupBoxes(restoredGroupBoxes);
    latestManualNodesRef.current = restoredManualNodes;
    setManualNodesStore(restoredManualNodes);
    setComments(restoredComments);
    setDeletedAutoGroupIds(restoredDeletedAutoGroupIds);
    setUngroupedAutoNodeIds(restoredUngroupedAutoNodeIds);
    setEdgeAggregation(restoredEdgeAggregation);
    setEdgeRouting(restoredEdgeRouting);
    setNodes((snapshot.nodes || []).map(cloneDiagramNodeForHistory));
    setEdges((snapshot.edges || []).map(cloneDiagramEdgeForHistory));
    structureRef.current = '';
    onUpdateRows?.(cloneDiagramRowsForHistory(snapshot.rows));
    historyLastKeyRef.current = diagramHistoryComparable(snapshot);
    window.setTimeout(() => {
      historyRestoringRef.current = false;
    }, 0);
  }, [onUpdateRows, saveDeletedAutoGroupIds, saveDiagramComments, saveEdgeAggregationState, saveEdgeRoutingState, saveGroupBoxes, saveManualNodes, savePositions, saveUngroupedAutoNodeIds, setEdges, setNodes, storageKey, storage]);

  const undoDiagramChange = useCallback(() => {
    const previous = undoStackRef.current.pop();
    if (!previous) return;
    redoStackRef.current = [
      ...redoStackRef.current,
      createDiagramHistorySnapshot(),
    ].slice(-DIAGRAM_HISTORY_LIMIT);
    restoreDiagramHistorySnapshot(previous);
    syncDiagramHistoryCounts();
  }, [createDiagramHistorySnapshot, restoreDiagramHistorySnapshot, syncDiagramHistoryCounts]);

  const redoDiagramChange = useCallback(() => {
    const next = redoStackRef.current.pop();
    if (!next) return;
    undoStackRef.current = [
      ...undoStackRef.current,
      createDiagramHistorySnapshot(),
    ].slice(-DIAGRAM_HISTORY_LIMIT);
    restoreDiagramHistorySnapshot(next);
    syncDiagramHistoryCounts();
  }, [createDiagramHistorySnapshot, restoreDiagramHistorySnapshot, syncDiagramHistoryCounts]);

  useEffect(() => {
    groupBoxesRef.current = groupBoxes;
  }, [groupBoxes]);

  useEffect(() => {
    deletedAutoGroupIdsRef.current = deletedAutoGroupIds;
  }, [deletedAutoGroupIds]);

  useEffect(() => {
    ungroupedAutoNodeIdsRef.current = ungroupedAutoNodeIds;
  }, [ungroupedAutoNodeIds]);

  useEffect(() => {
    edgeAggregationRef.current = edgeAggregation;
    if (storageKeyRef.current !== storageKey) return;
    saveEdgeAggregationState(storageKey, edgeAggregation);
  }, [edgeAggregation, saveEdgeAggregationState, storageKey]);

  useEffect(() => {
    edgeRoutingRef.current = edgeRouting;
    if (storageKeyRef.current !== storageKey) return;
    saveEdgeRoutingState(storageKey, edgeRouting);
  }, [edgeRouting, saveEdgeRoutingState, storageKey]);

  useEffect(() => {
    if (!storageReady || storageKeyRef.current !== storageKey) return;
    saveDiagramComments(storageKey, comments);
  }, [comments, saveDiagramComments, storageKey, storageReady]);

  const getConnectableFunctionName = useCallback((nodeId) => {
    const node = getNodes().find((entry) => entry.id === nodeId) || nodes.find((entry) => entry.id === nodeId);
    if (!node || node.type === 'groupBox' || node.type === 'note') return '';
    if (!String(node.id || '').startsWith('n:')) return '';
    return normalizeFunctionName(node.data?.label || String(node.id).replace(/^n:/, ''));
  }, [getNodes, nodes]);

  const getGroupLabelForNode = useCallback((nodeId, sourceNodes = null) => {
    const graphNodes = sourceNodes || getNodes();
    const node = graphNodes.find((entry) => entry.id === nodeId) || nodes.find((entry) => entry.id === nodeId);
    if (!node?.parentNode) return '';
    const group = groupBoxesRef.current.find((box) => box.id === node.parentNode) || groupBoxes.find((box) => box.id === node.parentNode);
    return isSystemGroup(group) ? '' : String(group?.label || '').trim();
  }, [getNodes, groupBoxes, nodes]);

  const preserveConnectedFunctionPlacements = useCallback((nodeIds, sourceNodes = getNodes(), sourceRows = rows) => {
    const moved = new Set(nodeIds);
    const peers = new Set();
    sourceRows.forEach(row => {
      const from = nodeIdForFunction(row.fromFunction);
      const to = nodeIdForFunction(row.toFunction);
      if (moved.has(from) && !moved.has(to)) peers.add(to);
      if (moved.has(to) && !moved.has(from)) peers.add(from);
    });
    // Table allocation can infer a receiver's subsystem from its source row.
    // A manual move changes only the selected functions, so preserve the other
    // endpoints before publishing the row update that triggers reconciliation.
    sourceNodes.forEach(node => {
      if (!peers.has(node.id)) return;
      posRef.current.set(node.id, { ...posRef.current.get(node.id),
        position: { ...node.position }, parentId: node.parentNode || null, groupingIntent: 'explicit',
      });
    });
    if (peers.size) persistSoon();
  }, [getNodes, persistSoon, rows]);

  const updateSubsystemForFunctionNodeIds = useCallback((nodeIds, subsystemName, sourceRows = rows) => {
    if (!onUpdateRows || !nodeIds?.length) return;
    const updatedRows = rowsWithManualSubsystem(sourceRows, nodeIds, String(subsystemName || '').trim());
    if (updatedRows !== sourceRows) {
      preserveConnectedFunctionPlacements(nodeIds, getNodes(), sourceRows);
      onUpdateRows(updatedRows);
    }
  }, [getNodes, onUpdateRows, preserveConnectedFunctionPlacements, rows]);

  const rebuildRenderedEdgesFromRows = useCallback((nextRows, sourceNodes = null) => {
    const graphNodes = sourceNodes || getNodes();
    const rawEdges = rowsToRawEdges(nextRows);
    setEdges(buildEdgesFromRaw(rawEdges, buildAbsolutePositionMap(graphNodes), edgeAggregationRef.current, edgeRoutingRef.current));
  }, [getNodes, setEdges]);

  useEffect(() => {
    storageKeyRef.current = storageKey;
    setHydratedStorageKey(null);
    posRef.current = loadPositions(storageKey);
    let importing = false;
    try { importing = storage.getItem(storageKey + ':csv-import-pending:v1') === 'true'; } catch {}
    overviewFittedRef.current = false;
    // Overview pages can share a storage key even when their membership changes.
    const incompleteOverview = subsystemEndpoints && rows.some(row =>
      [row.fromFunction, row.toFunction].some(name => name && !posRef.current.has(nodeIdForFunction(name))));
    initialArrangementPendingRef.current = importing || incompleteOverview || initialDiagramLayoutPending(storage, storageKey, posRef.current.size > 0);
    setInitialLayoutReady(!initialArrangementPendingRef.current);
    const loadedDeletedAutoGroupIds = loadDeletedAutoGroupIds(storageKey);
    // Imported allocations supersede old canvas grouping overrides. Keep saved
    // positions and presentation metadata; only reset the imported membership.
    if (importing) {
      loadedDeletedAutoGroupIds.clear();
      saveDeletedAutoGroupIds(storageKey, loadedDeletedAutoGroupIds);
      buildWantedNodeIdSet(rows).forEach(id => {
        const saved = posRef.current.get(id);
        if (saved) posRef.current.set(id, { ...saved, groupingIntent: 'automatic' });
      });
    }
    deletedAutoGroupIdsRef.current = loadedDeletedAutoGroupIds;
    setDeletedAutoGroupIds(loadedDeletedAutoGroupIds);
    const loadedUngroupedAutoNodeIds = loadUngroupedAutoNodeIds(storageKey);
    if (importing) {
      buildWantedNodeIdSet(rows).forEach(id => loadedUngroupedAutoNodeIds.delete(id));
      saveUngroupedAutoNodeIds(storageKey, loadedUngroupedAutoNodeIds);
    }
    ungroupedAutoNodeIdsRef.current = loadedUngroupedAutoNodeIds;
    setUngroupedAutoNodeIds(loadedUngroupedAutoNodeIds);
    const loadedGroupBoxes = pruneGroupBoxesForProject(
      loadGroupBoxes(storageKey).map(box => importing && box.autoGenerated ? { ...box, manualMembership: false } : box),
      importing && !autoCategories ? { source: 'table-subsystems', categories: [] } : autoCategories,
      rows,
      loadedDeletedAutoGroupIds
    );
    const positionsChanged = prunePositionParentsForGroups(posRef.current, loadedGroupBoxes);
    groupBoxesRef.current = loadedGroupBoxes;
    setGroupBoxes(loadedGroupBoxes);
    saveGroupBoxes(storageKey, loadedGroupBoxes);
    if (positionsChanged || importing) savePositions(storageKey, posRef.current);
    if (importing) {
      try { storage.removeItem(storageKey + ':csv-import-pending:v1'); } catch {}
    }
    latestManualNodesRef.current = loadManualNodes(storageKey);
    setManualNodesStore(latestManualNodesRef.current);
    setComments(loadDiagramComments(storageKey));
    const loadedEdgeAggregation = loadEdgeAggregationState(storageKey);
    edgeAggregationRef.current = loadedEdgeAggregation;
    setEdgeAggregation(loadedEdgeAggregation);
    const loadedEdgeRouting = loadEdgeRoutingState(storageKey);
    edgeRoutingRef.current = loadedEdgeRouting;
    setEdgeRouting(loadedEdgeRouting);
    setNodes([]);
    setEdges([]);
    setSelectedNodeIds([]);
    setContextMenu(null);
    setCommentModal(null);
    setEditModal(null);
    undoStackRef.current = [];
    redoStackRef.current = [];
    historyLastKeyRef.current = '';
    historyRestoringRef.current = false;
    syncDiagramHistoryCounts();
    builtOnceRef.current = false;
    structureRef.current = '';
    builtCountRef.current = 0;
    appliedAutoCategoriesRef.current = null;
    canvasCreatedFunctionNodeIdsRef.current = new Set();
    groupMembershipSignatureRef.current = '';
    setHydratedStorageKey(storageKey);
  // Hydrate only when switching storage; row/category changes reconcile below.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey, storage, setEdges, setNodes, syncDiagramHistoryCounts, loadPositions, loadDeletedAutoGroupIds, loadUngroupedAutoNodeIds, loadGroupBoxes, loadManualNodes, loadDiagramComments, loadEdgeAggregationState, loadEdgeRoutingState, saveDeletedAutoGroupIds, saveUngroupedAutoNodeIds, saveGroupBoxes, savePositions]);

useEffect(() => {
  const swallowResizeObserverNoise = (event) => {
    const message = event?.message || event?.reason?.message || '';
    if (
      message.includes('ResizeObserver loop completed with undelivered notifications') ||
      message.includes('ResizeObserver loop limit exceeded')
    ) {
      event.preventDefault?.();
      event.stopImmediatePropagation?.();
    }
  };

  window.addEventListener('error', swallowResizeObserverNoise);
  window.addEventListener('unhandledrejection', swallowResizeObserverNoise);
  return () => {
    window.removeEventListener('error', swallowResizeObserverNoise);
    window.removeEventListener('unhandledrejection', swallowResizeObserverNoise);
  };
}, []);

  function findNodeUnderPointer(evt) {
    const bounds = flowCanvasHostRef.current?.getBoundingClientRect();
    if (!bounds) return null;
    const local = { x: evt.clientX - bounds.left, y: evt.clientY - bounds.top };
    const p = project(local);
    const w = THEME.node.w;
    const h = THEME.node.h;
    const currentNodes = getNodes();
    const byId = new Map(currentNodes.map((node) => [node.id, node]));
    const hit = currentNodes.find((n) => {
      if (n.type === 'groupBox') return false;
      const abs = getNodeAbsolutePosition(n, byId);
      const nx = abs.x;
      const ny = abs.y;
      return p.x >= nx && p.x <= nx + w && p.y >= ny && p.y <= ny + h;
    });
    return hit || null;
  }

  /* Node-hover connect (loose) */
  const onConnectStartLoose = useCallback((_, params) => {
    connectStartRef.current = params || null;
  }, []);

  const onConnectEndLoose = useCallback(
    (evt) => {
      const start = connectStartRef.current;
      connectStartRef.current = null;

      const endedOnHandle = evt.target?.closest?.('.react-flow__handle');
      if (endedOnHandle) return;

      const targetNode = findNodeUnderPointer(evt);
      if (!targetNode || !start?.nodeId) return;
      if (edgeUpdateGestureRef.current.active) return;

      const fromId = start.nodeId;
      const toId = targetNode.id;
      if (fromId === toId) return;
      const fromFunction = getConnectableFunctionName(fromId);
      const toFunction = getConnectableFunctionName(toId);
      if (!fromFunction || !toFunction) return;
      captureDiagramHistoryCheckpoint();

      const srcNode = nodes.find((n) => n.id === fromId);
      const tgtNode = nodes.find((n) => n.id === toId);
      if (srcNode?.position) posRef.current.set(fromId, { ...posRef.current.get(srcNode.id), position: { ...srcNode.position }, parentId: srcNode.parentNode || null, groupingIntent: 'explicit' });
      if (tgtNode?.position) posRef.current.set(toId, { ...posRef.current.get(tgtNode.id), position: { ...tgtNode.position }, parentId: tgtNode.parentNode || null, groupingIntent: 'explicit' });
      persistSoon();

      const occupied = getOccupiedSpotsFromEdges(edges);
      const currentNodes = getNodes();
      const absolutePositions = positionsAbsMapFromRF(currentNodes);
      const pairIdxForThisPair =
        edges.filter(
          (e) =>
            (e.source === fromId && e.target === toId) ||
            (e.source === toId && e.target === fromId)
        ).length;

      const [autoSourceHandle, autoTargetHandle] = assignHandles(
        fromId,
        toId,
        absolutePositions,
        occupied,
        '',
        edges.length,
        pairIdxForThisPair
      );

      const sourceHandle = autoSourceHandle;
      const targetHandle = autoTargetHandle;

      const newEdge = {
        id: `e:${cryptoId()}`,
        source: fromId,
        target: toId,
        sourceHandle,
        targetHandle,
        animated: false,
        type: edgeTypeForRoutingStyle(edgeRoutingRef.current.defaultStyle),
        style: { strokeWidth: 3, stroke: BRAND.blue },
        markerEnd: { type: MarkerType.ArrowClosed, width: ARROW_SIZE, height: ARROW_SIZE, color: BRAND.blue },
      };

      setEdges((eds) => addEdge(newEdge, eds));

      onUpdateRows?.([
        {
          subsystem: getGroupLabelForNode(fromId) || '',
          fromFunction,
          fromDetails: srcNode?.data?.description || '',
          controlAction: '',
          controlDetails: '',
          toFunction,
          toDetails: tgtNode?.data?.description || '',
          sourceHandle: null,
          targetHandle: null,
        },
        ...rows,
      ]);
    },
    [captureDiagramHistoryCheckpoint, getConnectableFunctionName, getGroupLabelForNode, getNodes, nodes, edges, rows, onUpdateRows, persistSoon]
  );

  useEffect(() => {
    return () => {
      flushGroupResizeAndPersistence({ updateState: false });
      if (manualSaveTimer.current) clearTimeout(manualSaveTimer.current);
      saveManualNodes(storageKey, latestManualNodesRef.current);
    };
  }, [flushGroupResizeAndPersistence, saveManualNodes, storageKey]);

  const applySystemGeometry = useCallback((result) => {
    result.nodes.forEach(node => {
      posRef.current.set(node.id, { ...posRef.current.get(node.id), position: node.position, parentId: node.parentNode || null });
    });
    groupBoxesRef.current = result.boxes;
    setGroupBoxes(result.boxes);
    persistGroupsSoon(result.boxes);
    setNodes(result.nodes);
    persistSoon();
  }, [persistGroupsSoon, persistSoon, setNodes]);

  const settleSystemOverlaps = useCallback(() => {
    const boxes = groupBoxesRef.current;
    const separated = separateSystemGroups(boxes);
    if (separated === boxes) return false;
    const nextNodes = applyGroupGeometry(getNodes(), separated);
    applySystemGeometry({ nodes: nextNodes, boxes: separated });
    const rawEdges = rowsToRawEdges(rows);
    setEdges(buildEdgesFromRaw(rawEdges, buildAbsolutePositionMap(nextNodes), edgeAggregationRef.current, edgeRoutingRef.current));
    return true;
  }, [applySystemGeometry, getNodes, rows, setEdges]);

  const manualGroupResizeResult = useCallback((id, dimensions) => {
    const session = groupResizeSessionRef.current.get(id);
    const boxes = groupBoxesRef.current.map(box => box.id === id ? (session?.startBox || box)
      : session?.childPositions?.has(box.id) ? { ...box, position: session.childPositions.get(box.id) } : box);
    const currentNodes = getNodes().map(node => session?.childPositions?.has(node.id)
      ? { ...node, position: session.childPositions.get(node.id) } : node);
    return resizeManualContainer(currentNodes, boxes, id, dimensions,
      { ...GROUP, nodeWidth: NODE_LAYOUT.w, nodeHeight: NODE_LAYOUT.h });
  }, [getNodes]);

  const shouldResizeGroup = useCallback((id, dimensions) => {
    const box = groupBoxesRef.current.find(item => item.id === id);
    return !(isSystemGroup(box) || box?.parentNode) || Boolean(manualGroupResizeResult(id, dimensions));
  }, [manualGroupResizeResult]);

  const queueGroupResizeUpdate = useCallback((id, dimensions) => {
    if (!id || !dimensions) return;
    const nestedBox = groupBoxesRef.current.find(box => box.id === id);
    if (isSystemGroup(nestedBox) || nestedBox?.parentNode) {
      if (Number(dimensions.width) === nestedBox.width && Number(dimensions.height) === nestedBox.height
        && (!Number.isFinite(dimensions.x) || dimensions.x === nestedBox.position.x)
        && (!Number.isFinite(dimensions.y) || dimensions.y === nestedBox.position.y)) return;
      const result = manualGroupResizeResult(id, dimensions);
      if (result) applySystemGeometry(result);
      return;
    }
    const rawWidth = Number(dimensions.width);
    const rawHeight = Number(dimensions.height);
    if (!Number.isFinite(rawWidth) || !Number.isFinite(rawHeight)) return;
    const width = Math.max(GROUP.minW, Math.round(rawWidth));
    const height = Math.max(GROUP.minH, Math.round(rawHeight));
    const currentBox = groupBoxesRef.current.find((box) => box.id === id);
    const resizeSession = groupResizeSessionRef.current.get(id);
    const baselineBox = resizeSession?.startBox || currentBox;
    const rawX = Number(dimensions.x);
    const rawY = Number(dimensions.y);
    const position = {
      x: Number.isFinite(rawX) ? Math.round(rawX) : (baselineBox?.position?.x ?? 0),
      y: Number.isFinite(rawY) ? Math.round(rawY) : (baselineBox?.position?.y ?? 0),
    };
    const resizedBox = {
      ...(baselineBox || {}),
      id,
      position,
      width,
      height,
    };

    if (!childDragRef.current) {
      pendingGroupResizeRef.current.set(id, {
        width,
        height,
        position,
      });
    }
    setNodes((nds) => nds.map((node) => {
      if (node.id === id) {
        return {
          ...node,
          position,
          style: {
            ...(node.style || {}),
            width,
            height,
          },
        };
      }
      if (node.parentNode !== id || node.type === 'groupBox') return node;
      const absolutePosition = resizeSession?.childAbsolutePositions?.get(node.id) || {
        x: (baselineBox?.position?.x ?? 0) + (node.position?.x ?? GROUP.padX),
        y: (baselineBox?.position?.y ?? 0) + (node.position?.y ?? GROUP.padTop),
      };
      const nextPosition = clampToGroup(
        {
          x: absolutePosition.x - position.x,
          y: absolutePosition.y - position.y,
        },
        resizedBox
      );
      posRef.current.set(node.id, { ...posRef.current.get(node.id), position: nextPosition, parentId: id });
      return {
        ...node,
        position: nextPosition,
      };
    }));

    if (childDragRef.current || resizeFrameRef.current) return;

    resizeFrameRef.current = requestAnimationFrame(() => {
      flushGroupResizeAndPersistence();
    });
  }, [applySystemGeometry, manualGroupResizeResult, flushGroupResizeAndPersistence, setNodes]);

  const startGroupResize = useCallback((id, dimensions = {}) => {
    if (!id) return;
    const currentBox = groupBoxesRef.current.find((box) => box.id === id);
    captureDiagramHistoryCheckpoint();
    const rawX = Number(dimensions.x);
    const rawY = Number(dimensions.y);
    const rawWidth = Number(dimensions.width);
    const rawHeight = Number(dimensions.height);
    const startBox = {
      ...(currentBox || {}),
      id,
      position: {
        x: Number.isFinite(rawX) ? Math.round(rawX) : (currentBox?.position?.x ?? 0),
        y: Number.isFinite(rawY) ? Math.round(rawY) : (currentBox?.position?.y ?? 0),
      },
      width: Number.isFinite(rawWidth) ? Math.max(GROUP.minW, Math.round(rawWidth)) : (currentBox?.width || GROUP.w),
      height: Number.isFinite(rawHeight) ? Math.max(GROUP.minH, Math.round(rawHeight)) : (currentBox?.height || GROUP.h),
    };
    const childAbsolutePositions = new Map();
    const childPositions = new Map();
    getNodes().forEach((node) => {
      if (node.parentNode !== id) return;
      childPositions.set(node.id, { ...node.position });
      if (node.type === 'groupBox') return;
      childAbsolutePositions.set(node.id, {
        x: startBox.position.x + (node.position?.x ?? GROUP.padX),
        y: startBox.position.y + (node.position?.y ?? GROUP.padTop),
      });
    });
    groupResizeSessionRef.current.set(id, {
      startBox: isSystemGroup(currentBox) || currentBox?.parentNode ? { ...currentBox, position: { ...currentBox.position } } : startBox,
      childPositions,
      childAbsolutePositions,
    });
  }, [captureDiagramHistoryCheckpoint, getNodes]);

  const endGroupResize = useCallback((id, dimensions) => {
    queueGroupResizeUpdate(id, dimensions);
    groupResizeSessionRef.current.delete(id);
    flushGroupResizeAndPersistence();
    settleSystemOverlaps();
  }, [flushGroupResizeAndPersistence, queueGroupResizeUpdate, settleSystemOverlaps]);

  const exportDiagramJson = useCallback(() => {
    const exportedAt = new Date().toISOString();
    const payload = {
      schema: 'xhandle.functional-diagram.v1',
      exportedAt,
      storageKey,
      viewport: typeof getViewport === 'function' ? getViewport() : null,
      functionalDecomposition: rows,
      nodes: getNodes().map(cleanNodeForExport),
      edges: getEdges().map(cleanEdgeForExport),
      groups: groupBoxes,
      manualNodes: manualNodesStore,
      comments,
      autoCategories,
    };
    downloadJson(payload, `xHandle-diagram-${exportedAt.slice(0, 10)}.json`);
  }, [autoCategories, comments, getEdges, getNodes, getViewport, groupBoxes, manualNodesStore, rows, storageKey]);

  const refreshEdgesFromNodes = useCallback((nextNodes) => {
    const raw = rowsToRawEdges(rows);
    setEdges(buildEdgesFromRaw(raw, positionsAbsMapFromRF(nextNodes), edgeAggregationRef.current, edgeRoutingRef.current));
  }, [rows, setEdges]);

  const expandGroupWhileDraggingChild = useCallback((event, draggedNode) => {
    if (!draggedNode?.parentNode) return;
    const groupId = draggedNode.parentNode;
    const currentBox = groupBoxesRef.current.find((box) => box.id === groupId);
    if (!currentBox) return;

    const session = childDragRef.current?.nodeId === draggedNode.id
      ? childDragRef.current
      : null;
    const bounds = flowCanvasHostRef.current?.getBoundingClientRect();
    const clientX = Number(event?.clientX ?? event?.nativeEvent?.clientX);
    const clientY = Number(event?.clientY ?? event?.nativeEvent?.clientY);
    let pointerPosition = null;
    if (bounds && Number.isFinite(clientX) && Number.isFinite(clientY)) {
      pointerPosition = project({
        x: clientX - bounds.left,
        y: clientY - bounds.top,
      });
    }

    const currentNodes = getNodes();
    const byId = new Map(currentNodes.map((node) => [node.id, node]));
    const currentAbsolute = draggedNode.positionAbsolute || getNodeAbsolutePosition(draggedNode, byId);
    const desiredAbsolute = pointerPosition && session?.pointerOffset
      ? {
          x: pointerPosition.x - session.pointerOffset.x,
          y: pointerPosition.y - session.pointerOffset.y,
        }
      : currentAbsolute;
    const width = Math.max(currentBox.width || GROUP.w, GROUP.minW);
    const height = Math.max(currentBox.height || GROUP.h, GROUP.minH);
    const draggedBox = groupBoxesRef.current.find(box => box.id === draggedNode.id);
    const nodeWidth = draggedBox?.width || Number(draggedNode.width) || NODE_LAYOUT.w;
    const nodeHeight = draggedBox?.height || Number(draggedNode.height) || NODE_LAYOUT.h;
    const parentAbsolute = absoluteElementPosition(byId.get(groupId), currentNodes);
    const innerLeft = parentAbsolute.x + GROUP.padX;
    const innerTop = parentAbsolute.y + GROUP.padTop;
    const innerRight = parentAbsolute.x + width - GROUP.padX;
    const innerBottom = parentAbsolute.y + height - GROUP.padBottom;

    // Each side grows by the exact pointer overshoot. This gives left, right,
    // and top the same continuous behavior as bottom expansion.
    const growLeft = Math.max(0, innerLeft - desiredAbsolute.x);
    const growRight = Math.max(0, desiredAbsolute.x + nodeWidth - innerRight);
    const growTop = Math.max(0, innerTop - desiredAbsolute.y);
    const growBottom = Math.max(0, desiredAbsolute.y + nodeHeight - innerBottom);
    if (!growLeft && !growRight && !growTop && !growBottom) {
      if (session) childDragRef.current = { ...session, position: draggedNode.position };
      return;
    }

    if (isSystemGroup(currentBox) || currentBox.parentNode) {
      const snapshot = expandManualAncestorsForDrag(currentNodes, groupBoxesRef.current, draggedNode.id,
        desiredAbsolute, { ...GROUP, nodeWidth: NODE_LAYOUT.w, nodeHeight: NODE_LAYOUT.h });
      childDragRef.current = { ...(session || {}), nodeId: draggedNode.id, parentId: groupId,
        position: snapshot.nodes.find(node => node.id === draggedNode.id).position };
      applySystemGeometry(snapshot);
      return;
    }

    const nextBox = {
      ...currentBox,
      position: {
        x: currentBox.position.x - growLeft,
        y: currentBox.position.y - growTop,
      },
      width: width + growLeft + growRight,
      height: height + growTop + growBottom,
      userResized: true,
    };
    const nextBoxes = groupBoxesRef.current.map((box) => (
      box.id === groupId ? nextBox : box
    ));
    setGroupBoxes(nextBoxes);
    persistGroupsSoon(nextBoxes);

    setNodes((nodesBeforeExpansion) => nodesBeforeExpansion.map((node) => {
      if (node.id === groupId) {
        return {
          ...node,
          position: { ...nextBox.position },
          style: {
            ...(node.style || {}),
            width: nextBox.width,
            height: nextBox.height,
          },
        };
      }
      if (node.parentNode !== groupId || node.type === 'groupBox') return node;

      const currentPosition = node.position || { x: GROUP.padX, y: GROUP.padTop };
      // When the left or top edge grows, offset stationary siblings by the same
      // amount so their absolute canvas positions do not change.
      const nextPosition = node.id === draggedNode.id
        ? {
            x: desiredAbsolute.x - (parentAbsolute.x - growLeft),
            y: desiredAbsolute.y - (parentAbsolute.y - growTop),
          }
        : {
            x: currentPosition.x + growLeft,
            y: currentPosition.y + growTop,
          };
      posRef.current.set(node.id, { ...posRef.current.get(node.id), position: nextPosition, parentId: groupId });
      return nextPosition === currentPosition ? node : { ...node, position: nextPosition };
    }));
    childDragRef.current = {
      ...(session || {}),
      nodeId: draggedNode.id,
      parentId: groupId,
      position: {
        x: desiredAbsolute.x - (parentAbsolute.x - growLeft),
        y: desiredAbsolute.y - (parentAbsolute.y - growTop),
      },
    };
    persistSoon();
  }, [applySystemGeometry, getNodes, persistGroupsSoon, persistSoon, project, setNodes]);

  const systemRowsSignature = useCallback(sourceRows => JSON.stringify([storageKey, sourceRows.map(row => [row.fromFunction, row.subsystem, row.system ?? null])]), [storageKey]);
  const publishDiagramSystems = useCallback((sourceNodes, sourceBoxes, sourceRows = rows) => {
    if (!onUpdateRows) return;
    const nextRows = rowsWithDiagramSystems(sourceRows, sourceNodes, sourceBoxes);
    if (nextRows === rows) return;
    onUpdateRows(nextRows);
  }, [onUpdateRows, rows, storageKey]);

  const applySystemMembership = useCallback((nodeIds, groupId, sourceNodes = getNodes(), sourceBoxes = groupBoxesRef.current) => {
    const result = reparentManualElements(sourceNodes, sourceBoxes, nodeIds, groupId,
      { ...GROUP, nodeWidth: NODE_LAYOUT.w, nodeHeight: NODE_LAYOUT.h });
    preserveConnectedFunctionPlacements(result.movedIds, sourceNodes);
    result.movedIds.forEach(id => {
      const node = result.nodes.find(item => item.id === id);
      posRef.current.set(id, { position: node.position, parentId: node.parentNode || null, groupingIntent: 'explicit' });
    });
    const nextUngrouped = new Set(ungroupedAutoNodeIdsRef.current);
    result.movedIds.forEach(id => groupId ? nextUngrouped.delete(id) : nextUngrouped.add(id));
    ungroupedAutoNodeIdsRef.current = nextUngrouped;
    setUngroupedAutoNodeIds(nextUngrouped);
    saveUngroupedAutoNodeIds(storageKey, nextUngrouped);
    groupBoxesRef.current = result.boxes;
    setGroupBoxes(result.boxes);
    persistGroupsSoon(result.boxes);
    setNodes(applyGroupGeometry(result.nodes, result.boxes));
    persistSoon();
    setContextMenu(null);
    refreshEdgesFromNodes(result.nodes);
    const target = result.boxes.find(box => box.id === groupId);
    const movedFunctions = new Set(result.nodes.filter(node => result.movedIds.includes(node.id) && node.type !== 'groupBox').map(node => node.id));
    const allocatedRows = movedFunctions.size ? rows.map(row => movedFunctions.has(nodeIdForFunction(row.fromFunction))
      ? { ...row, subsystem: target && !isSystemGroup(target) ? target.label : '' } : row) : rows;
    publishDiagramSystems(result.nodes, result.boxes, allocatedRows);
  }, [getNodes, persistGroupsSoon, persistSoon, preserveConnectedFunctionPlacements, publishDiagramSystems, refreshEdgesFromNodes, rows, saveUngroupedAutoNodeIds, setNodes, storageKey]);


  const assignNodesToGroup = useCallback((nodeIds, groupId) => {
    if (!nodeIds?.length || !groupBoxesRef.current.some(box => box.id === groupId)) return;
    captureDiagramHistoryCheckpoint();
    applySystemMembership(nodeIds, groupId);
  }, [applySystemMembership, captureDiagramHistoryCheckpoint]);

  const ungroupNodes = useCallback((nodeIds) => {
    if (!nodeIds?.length) return;
    captureDiagramHistoryCheckpoint();
    applySystemMembership(nodeIds, null);
  }, [applySystemMembership, captureDiagramHistoryCheckpoint]);

  useEffect(() => {
    if (!storageReady) return;
    const signature = autoCategories?.signature || rowCategorySignature(rows);
    if (!Array.isArray(autoCategories?.categories)) return;
    const categories = autoCategories.categories;
    const isTableSubsystemPlan = autoCategories?.source === 'table-subsystems';
    const activeCategories = normalizeCategories(autoCategories, rows)
      .filter((category, index) => !deletedAutoGroupIds.has(stableAutoCategoryId(category, index)));
    const activeAutoGroupIds = new Set(activeCategories.map((category, index) => stableAutoCategoryId(category, index)));
    const activeAutoGroupLabels = new Set(activeCategories.map((category) => cleanCategoryTitle(category.name || '').toLowerCase()).filter(Boolean));
    if (groupDragRef.current) return;
    if (childDragRef.current) return;
    if (resizeFrameRef.current) return;
    const isStillActiveAutoGroupBox = (box) => {
      if (!box?.autoGenerated || box.manualMembership) return true;
      if (activeAutoGroupIds.has(box.id)) return true;
      if (isTableSubsystemPlan) {
        const labelKey = cleanCategoryTitle(box.label || '').toLowerCase();
        return labelKey && activeAutoGroupLabels.has(labelKey);
      }
      return false;
    };
    if (groupBoxes.some((box) => box.autoGenerated && !isStillActiveAutoGroupBox(box))) {
      setGroupBoxes((currentBoxes) => {
        const nextBoxes = currentBoxes.filter(isStillActiveAutoGroupBox);
        if (nextBoxes.length !== currentBoxes.length) {
          groupBoxesRef.current = nextBoxes;
          persistGroupsSoon(nextBoxes);
          return nextBoxes;
        }
        return currentBoxes;
      });
      return;
    }
    const activeCategoryByGroupId = new Map(activeCategories.map((category, index) => [
      stableAutoCategoryId(category, index),
      category,
    ]));
    const activeCategoryByLabel = new Map(activeCategories.map((category) => [
      cleanCategoryTitle(category.name || '').toLowerCase(),
      category,
    ]));
    if (groupBoxes.some((box) => {
      if (!box.autoGenerated || box.descriptionUserEdited) return false;
      const category = activeCategoryByGroupId.get(box.id) || activeCategoryByLabel.get(cleanCategoryTitle(box.label || '').toLowerCase());
      const nextDescription = String(category?.description || '').trim();
      if (!nextDescription) return false;
      const nextSource = category?.descriptionSource || 'prompt-wizard';
      return (
        box.description !== nextDescription ||
        box.descriptionSource !== nextSource ||
        (category?.descriptionGeneratedAt || null) !== (box.descriptionGeneratedAt || null)
      );
    })) {
      setGroupBoxes((currentBoxes) => {
        const nextBoxes = currentBoxes.map((box) => {
          if (!box.autoGenerated || box.descriptionUserEdited) return box;
          const category = activeCategoryByGroupId.get(box.id) || activeCategoryByLabel.get(cleanCategoryTitle(box.label || '').toLowerCase());
          const nextDescription = String(category?.description || '').trim();
          if (!nextDescription) return box;
          return {
            ...box,
            description: nextDescription,
            descriptionSource: category?.descriptionSource || 'prompt-wizard',
            descriptionGeneratedAt: category?.descriptionGeneratedAt || null,
          };
        });
        groupBoxesRef.current = nextBoxes;
        persistGroupsSoon(nextBoxes);
        return nextBoxes;
      });
      return;
    }
    const wantedNodeIds = buildWantedNodeIdSet(rows);
    const functionalNodes = nodes.filter((node) => wantedNodeIds.has(node.id) && node.type !== 'groupBox');
    const needsAutoCategoryRepair = Boolean(
      categories.length &&
      groupBoxes.length &&
      groupBoxes.every((box) => box.autoGenerated && !box.manualMembership) &&
      functionalNodes.some((node) => (
        !ungroupedAutoNodeIds.has(node.id) &&
        !canvasCreatedFunctionNodeIdsRef.current.has(node.id) &&
        !isCanvasCreatedFunctionNodeId(node.id) &&
        (
          !node.parentNode ||
          !groupBoxes.some((box) => box.id === node.parentNode)
        )
      ))
    );
    const savedAutoGroupIds = new Set(groupBoxes.filter((box) => !isSystemGroup(box)).map((box) => box.id));
    const savedAutoGroupLabels = new Set(groupBoxes
      .filter((box) => !isSystemGroup(box))
      .map((box) => cleanCategoryTitle(box.label || '').toLowerCase())
      .filter(Boolean));
    const missingActiveCategories = activeCategories
      .map((category, index) => ({
        category,
        index,
        id: stableAutoCategoryId(category, index),
        labelKey: cleanCategoryTitle(category.name || '').toLowerCase(),
      }))
      .filter((entry) => !savedAutoGroupIds.has(entry.id) && !savedAutoGroupLabels.has(entry.labelKey));
    if (missingActiveCategories.length && groupBoxes.length) {
      const nextBoxes = [...groupBoxes];
      missingActiveCategories.forEach(({ category, index }) => {
        const box = buildIncrementalAutoGroupBox(
          category,
          index,
          nextBoxes,
          nodes,
          posRef.current,
          ungroupedAutoNodeIds,
          rows,
          { preferOpenSpace: true }
        );
        if (box) nextBoxes.push(box);
      });
      groupBoxesRef.current = nextBoxes;
      setGroupBoxes(nextBoxes);
      saveGroupBoxes(storageKey, nextBoxes);
      savePositions(storageKey, posRef.current);
      saveAutoCategoryMeta(storageKey, {
        signature,
        categoryCount: nextBoxes.filter((box) => box.autoGenerated).length,
        source: autoCategories?.source || 'wizard',
        generatedAt: autoCategories?.generatedAt || new Date().toISOString(),
      });
      structureRef.current = '';
      return;
    }
    const hasCompleteSavedAutoLayout = Boolean(
      activeAutoGroupIds.size &&
      groupBoxes.filter((box) => box.autoGenerated).length === activeAutoGroupIds.size &&
      activeCategories.every((category, index) => (
        savedAutoGroupIds.has(stableAutoCategoryId(category, index)) ||
        (isTableSubsystemPlan && savedAutoGroupLabels.has(cleanCategoryTitle(category.name || '').toLowerCase()))
      ))
    );
    if (hasCompleteSavedAutoLayout && !needsAutoCategoryRepair) {
      const alreadyApplied = appliedAutoCategoriesRef.current === signature;
      appliedAutoCategoriesRef.current = signature;
      if (!alreadyApplied) {
        saveAutoCategoryMeta(storageKey, {
          signature,
          categoryCount: groupBoxes.filter((box) => box.autoGenerated).length,
          source: autoCategories?.source || 'wizard',
          generatedAt: autoCategories?.generatedAt || new Date().toISOString(),
        });
      }
      return;
    }
    if (!activeCategories.length || (appliedAutoCategoriesRef.current === signature && !needsAutoCategoryRepair)) return;
    if (groupBoxes.some((box) => !box.autoGenerated || box.manualMembership)) return;

    const boxes = applyCategoryLayoutToPositionMap({
      categories: activeCategories,
      existingBoxes: groupBoxesRef.current,
      rows,
      posMap: posRef.current,
      excludedNodeIds: ungroupedAutoNodeIds,
    });
    if (!boxes.length) return;

    appliedAutoCategoriesRef.current = signature;
    groupBoxesRef.current = boxes;
    setGroupBoxes(boxes);
    saveGroupBoxes(storageKey, boxes);
    savePositions(storageKey, posRef.current);
    saveAutoCategoryMeta(storageKey, {
      signature,
      categoryCount: boxes.length,
      source: autoCategories?.source || 'wizard',
      generatedAt: autoCategories?.generatedAt || new Date().toISOString(),
    });
    structureRef.current = '';
  }, [autoCategories, rows, groupBoxes, nodes, storageKey, deletedAutoGroupIds, ungroupedAutoNodeIds, persistGroupsSoon, setGroupBoxes, storageReady, saveGroupBoxes, savePositions, saveAutoCategoryMeta]);

  const runCleanAndSpread = useCallback(async ({ applyInitialEdgeDefaults = false, recordHistory = true, initialRender = false } = {}) => {
    const layoutNodes = (initialRender ? nodes : getNodes()).map(node => {
      const size = elementSizesRef.current[node.id];
      return size ? { ...node, width: size.width, height: size.height } : node;
    });
    if (recordHistory) captureDiagramHistoryCheckpoint();
    if (applyInitialEdgeDefaults) {
      const initialAggregation = getPromptWizardInitialEdgeAggregationState(edgeAggregationRef.current);
      const initialRouting = { ...getPromptWizardInitialEdgeRoutingState(), colors: edgeRoutingRef.current.colors || {} };
      edgeAggregationRef.current = initialAggregation;
      edgeRoutingRef.current = initialRouting;
      setEdgeAggregation(initialAggregation);
      setEdgeRouting(initialRouting);
      saveEdgeAggregationState(storageKey, initialAggregation);
      saveEdgeRoutingState(storageKey, initialRouting);
    }

    const separated = separateContainedFunctions(layoutNodes, groupBoxes,
      { ...GROUP, nodeWidth: NODE_LAYOUT.w, nodeHeight: NODE_LAYOUT.h, nodeGapY: AUTO_CATEGORY.nodeGapY });
    const nestedLayout = tightenSystemSubsystemSpacing(separated.nodes, separated.boxes,
      { ...GROUP, nodeWidth: NODE_LAYOUT.w, nodeHeight: NODE_LAYOUT.h });
    const tightened = tightenSystemSpacing(nestedLayout.nodes, nestedLayout.boxes,
      { ...GROUP, nodeWidth: NODE_LAYOUT.w, nodeHeight: NODE_LAYOUT.h });
    if (tightened.boxes !== groupBoxes) {
      groupBoxesRef.current = tightened.boxes;
      setGroupBoxes(tightened.boxes);
      setNodes(tightened.nodes);
      tightened.nodes.forEach(node => posRef.current.set(node.id, {
        ...posRef.current.get(node.id), position: node.position, parentId: node.parentNode || null,
      }));
      saveGroupBoxes(storageKey, tightened.boxes);
      savePositions(storageKey, posRef.current);
      setEdges(buildEdgesFromRaw(rowsToRawEdges(rows), buildAbsolutePositionMap(tightened.nodes),
        edgeAggregationRef.current, edgeRoutingRef.current));
      if (fitAfterClean) setTimeout(() => fitView({ padding: 0.2, duration: initialRender ? 0 : 600, includeHiddenNodes: true }), 0);
      return;
    }

    const categories = Array.isArray(autoCategories?.categories) ? autoCategories.categories : [];
    if (categories.length && groupBoxes.every((box) => box.autoGenerated)) {
      const boxes = applyCategoryLayoutToPositionMap({
        categories: normalizeCategories(autoCategories, rows),
        existingBoxes: groupBoxesRef.current,
        rows,
        posMap: posRef.current,
        excludedNodeIds: ungroupedAutoNodeIdsRef.current,
      });
      if (boxes.length) {
        groupBoxesRef.current = boxes;
        setGroupBoxes(boxes);
        saveGroupBoxes(storageKey, boxes);
        savePositions(storageKey, posRef.current);
        structureRef.current = '';
        persistSoon();
        const currentNodes = layoutNodes;
        if (currentNodes.length) {
          const nextNodes = currentNodes.map((node) => {
            const saved = posRef.current.get(node.id);
            if (!saved || node.type === 'groupBox') return node;
            return {
              ...node,
              position: saved.parentId ? clampToGroup(saved.position, boxes.find((box) => box.id === saved.parentId)) : saved.position,
              parentNode: saved.parentId || undefined,
              extent: saved.parentId ? 'parent' : undefined,
            };
          });
          const rawEdges = rowsToRawEdges(rows);
          setEdges(buildEdgesFromRaw(rawEdges, buildAbsolutePositionMap(nextNodes), edgeAggregationRef.current, edgeRoutingRef.current));
        }
        setTimeout(() => fitView({ padding: 0.2, duration: initialRender ? 0 : 600, includeHiddenNodes: true }), 0);
        return;
      }
    }

    // The overview's subsystem boxes are standalone endpoints, not layout containers.
    const movableNodes = layoutNodes.filter(n => (subsystemEndpoints || n.type !== 'groupBox') && !n.parentNode);
    const elkNodes = subsystemEndpoints
      ? arrangeCsciNodes(movableNodes, edges, flowCanvasHostRef.current?.getBoundingClientRect())
      : await runElkLayoutOnce({ nodes: movableNodes, edges, subsystemEndpoints });
    setNodes((nds) => {
      const laidById = new Map(elkNodes.map((n) => [n.id, n.position]));
      return nds.map((n) => {
        if (!laidById.has(n.id)) return n;
        return { ...n, position: laidById.get(n.id) };
      });
    });
    elkNodes.forEach((n) => posRef.current.set(n.id, { position: { ...n.position }, parentId: null }));
    persistSoon();
    savePositions(storageKey, posRef.current);
    const rawEdges = rowsToRawEdges(rows);
    const absolutePositions = buildAbsolutePositionMap(
      layoutNodes.map((node) => {
        const match = elkNodes.find((laid) => laid.id === node.id);
        return match ? { ...node, position: match.position } : node;
      })
    );
    setEdges(buildEdgesFromRaw(rawEdges, absolutePositions, edgeAggregationRef.current, edgeRoutingRef.current));
    if (fitAfterClean && !(initialRender && subsystemEndpoints)) setTimeout(() => fitView({ padding: 0.2, duration: initialRender ? 0 : 600, includeHiddenNodes: true }), 0);
  }, [subsystemEndpoints, nodes, getNodes, captureDiagramHistoryCheckpoint, groupBoxes, autoCategories, edges, setNodes, persistSoon, savePositions, storageKey, rows, setEdges, fitAfterClean, saveEdgeAggregationState, saveEdgeRoutingState, saveGroupBoxes, fitView]);

  const canvasSpawnPosition = useCallback((offset = { x: 96, y: 108 }) => {
    const local = { x: offset.x, y: offset.y };
    try {
      return project(local);
    } catch {
      return { x: local.x, y: local.y };
    }
  }, [project]);

  const addManualDiagramNode = useCallback((dropPosition = null) => {
    captureDiagramHistoryCheckpoint();
    const existing = collectExistingLabels(getNodes(), rows);
    const label = makeUniqueNewLabel(existing);
    const id = nodeIdForFunction(label);
    const currentNodes = getNodes();
    const selectedContainer = dropPosition
      ? manualDropTarget(dropPosition, [{ id, type: 'bidirectional' }], groupBoxesRef.current)
      : selectedNodeIds.length === 1 ? groupBoxesRef.current.find(box => box.id === selectedNodeIds[0]) : null;
    const origin = selectedContainer ? absoluteElementPosition(selectedContainer, groupBoxesRef.current) : null;
    const local = selectedContainer ? findOpenPositionInGroup(selectedContainer,
      currentNodes.filter(node => node.parentNode === selectedContainer.id).map(node => node.position)) : null;
    const position = dropPosition || (origin ? { x: origin.x + local.x, y: origin.y + local.y }
      : nearestFreePosition(canvasSpawnPosition(), currentNodes));
    const newNode = withDiagramNodeProvenance({
      id,
      type: 'bidirectional',
      position,
      data: { label, description: '', brandColor: BRAND.purple, brandTint: rgba(BRAND.purple, 0.08) },
    }, DIAGRAM_NODE_PROVENANCE.MANUAL);
    canvasCreatedFunctionNodeIdsRef.current.add(id);
    posRef.current.set(id, { position, parentId: null, groupingIntent: 'explicit' });
    if (selectedContainer) applySystemMembership([id], selectedContainer.id, [...currentNodes, newNode]);
    else setNodes(nds => [...nds, newNode]);
    persistSoon();
  }, [applySystemMembership, canvasSpawnPosition, captureDiagramHistoryCheckpoint, getNodes, persistSoon, rows, selectedNodeIds, setNodes]);

  const addNoteNode = useCallback((dropPosition = null) => {
    captureDiagramHistoryCheckpoint();
    const existingNotes = getNodes().filter((node) => node.type === 'note').length;
    const id = `note:${cryptoId()}`;
    const position = dropPosition || nearestFreePosition(canvasSpawnPosition({ x: 128, y: 128 }), getNodes());
    const noteNode = withDiagramNodeProvenance({
      id,
      type: 'note',
      position,
      data: {
        label: `Note ${existingNotes + 1}`,
        description: '',
        brandColor: BRAND.yellow,
        brandTint: rgba(BRAND.yellow, 0.2),
      },
    }, DIAGRAM_NODE_PROVENANCE.NOTE);
    setNodes((nds) => [...nds, noteNode]);
    posRef.current.set(id, { position, parentId: null });
    persistSoon();
  }, [canvasSpawnPosition, captureDiagramHistoryCheckpoint, getNodes, persistSoon, setNodes]);

  const openCommentComposer = useCallback((target = {}) => {
    if (!target.targetId) return;
    setContextMenu(null);
    setCommentModal({
      targetType: target.targetType === 'edge' ? 'edge' : 'node',
      targetId: String(target.targetId),
      targetLabel: String(target.targetLabel || target.targetId),
      draft: '',
    });
  }, []);

  const selectedCommentTarget = useMemo(() => {
    if (highlightedEdgeId) {
      const edge = edges.find((candidate) => candidate.id === highlightedEdgeId);
      if (edge) {
        return {
          targetType: 'edge',
          targetId: edge.id,
          targetLabel: String(edge.data?.baseLabel || edge.label || edge.data?.summary || 'Selected edge'),
        };
      }
    }
    if (selectedNodeIds.length !== 1) return null;
    const node = nodes.find((candidate) => candidate.id === selectedNodeIds[0]);
    if (!node || node.type === 'note') return null;
    return {
      targetType: 'node',
      targetId: node.id,
      targetLabel: String(node.data?.label || node.id),
    };
  }, [edges, highlightedEdgeId, nodes, selectedNodeIds]);

  const saveCommentDraft = useCallback(() => {
    if (!commentModal) return;
    const comment = createDiagramComment({
      targetType: commentModal.targetType,
      targetId: commentModal.targetId,
      targetLabel: commentModal.targetLabel,
      text: commentModal.draft,
    });
    if (!comment) return;
    captureDiagramHistoryCheckpoint();
    setComments((current) => [...current, comment]);
    setCommentModal((current) => current ? { ...current, draft: '' } : null);
  }, [captureDiagramHistoryCheckpoint, commentModal]);

  const deleteDiagramComment = useCallback((commentId) => {
    if (!commentId) return;
    captureDiagramHistoryCheckpoint();
    setComments((current) => current.filter((comment) => comment.id !== commentId));
  }, [captureDiagramHistoryCheckpoint]);

  const createSystemBox = useCallback((dropPosition = null) => {
    captureDiagramHistoryCheckpoint();
    const currentNodes = getNodes();
    const selected = dropPosition ? [] : currentNodes.filter(node => selectedNodeIds.includes(node.id) && !isSystemGroup(groupBoxes.find(box => box.id === node.id)) && node.type !== 'note');
    const positions = selected.map(node => getNodeAbsolutePosition(node, new Map(currentNodes.map(item => [item.id, item]))));
    const position = dropPosition || (positions.length ? {
      x: Math.min(...positions.map(pos => pos.x)) - GROUP.padX,
      y: Math.min(...positions.map(pos => pos.y)) - GROUP.padTop,
    } : canvasSpawnPosition({ x: 96, y: 96 }));
    let number = 1;
    const groupLabels = new Set(groupBoxes.map(box => box.label));
    while (groupLabels.has(`System ${number}`)) number++;
    const box = { id: `g:${cryptoId()}`, elementType: 'system', label: `System ${number}`,
      description: '', position, width: GROUP.w, height: GROUP.h, brandColor: BRAND.purple,
      userResized: false, autoGenerated: false };
    const node = { id: box.id, type: 'groupBox', position, data: { label: box.label, elementType: 'system' }, style: { width: box.width, height: box.height } };
    applySystemMembership(selected.map(item => item.id), box.id, [...currentNodes, node], [...groupBoxes, box]);
  }, [applySystemMembership, canvasSpawnPosition, captureDiagramHistoryCheckpoint, getNodes, groupBoxes, selectedNodeIds]);

  const createGroupBox = useCallback((dropPosition = null) => {
    captureDiagramHistoryCheckpoint();
    const currentNodes = getNodes();
    const selectedNodes = dropPosition ? [] : currentNodes.filter((node) => (
      selectedNodeIds.includes(node.id) &&
      node.type !== 'groupBox' &&
      !node.id.startsWith('g:')
    ));
    const groupId = `g:${cryptoId()}`;
    let groupCount = groupBoxes.length + 1;
    const existingGroupLabels = new Set(groupBoxesRef.current.map(box => box.label));
    while (existingGroupLabels.has(`Group ${groupCount}`)) groupCount++;
    let position = dropPosition || canvasSpawnPosition({ x: 96, y: 96 });
    let width = GROUP.w;
    let height = GROUP.h;

    if (selectedNodes.length) {
      const byId = new Map(currentNodes.map((node) => [node.id, node]));
      const bounds = selectedNodes.reduce((acc, node) => {
        const abs = getNodeAbsolutePosition(node, byId);
        return {
          minX: Math.min(acc.minX, abs.x),
          minY: Math.min(acc.minY, abs.y),
          maxX: Math.max(acc.maxX, abs.x + THEME.node.w),
          maxY: Math.max(acc.maxY, abs.y + THEME.node.h),
        };
      }, { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
      position = {
        x: Math.max(0, bounds.minX - GROUP.padX),
        y: Math.max(0, bounds.minY - GROUP.padTop),
      };
      width = Math.max(GROUP.minW, bounds.maxX - bounds.minX + GROUP.padX * 2);
      height = Math.max(GROUP.minH, bounds.maxY - bounds.minY + GROUP.padTop + GROUP.padBottom);
    }

    const newBox = {
      id: groupId,
      label: `Group ${groupCount}`,
      description: '',
      position,
      width,
      height,
      brandColor: BRAND.purple,
      userResized: false,
      autoGenerated: false,
    };

    const groupNode = { id: groupId, type: 'groupBox', position,
      data: { label: newBox.label }, style: { width, height } };
    const dropContainer = dropPosition && manualDropTarget(dropPosition, [groupNode], [...groupBoxesRef.current, newBox]);
    if (dropContainer) {
      applySystemMembership([groupId], dropContainer.id,
        [...currentNodes, groupNode], [...groupBoxesRef.current, newBox]);
    } else if (selectedNodes.length) {
      applySystemMembership(selectedNodes.map(node => node.id), groupId,
        [...currentNodes, groupNode], [...groupBoxesRef.current, newBox]);
    } else {
      const nextBoxes = [...groupBoxesRef.current, newBox];
      persistGroupsSoon(nextBoxes);
      setGroupBoxes(nextBoxes);
    }
  }, [applySystemMembership, canvasSpawnPosition, captureDiagramHistoryCheckpoint, getNodes, groupBoxes.length, persistGroupsSoon, selectedNodeIds]);

  const toolbarDragProps = (kind) => ({
    draggable: true,
    onDragStart: event => {
      toolbarDragRef.current = { kind, storageKey };
      event.dataTransfer.setData('application/x-xhandle-diagram-node', kind);
      event.dataTransfer.effectAllowed = 'copy';
    },
    onDragEnd: () => { toolbarDragRef.current = null; },
  });
  const onToolbarDragOver = event => {
    if (toolbarDragRef.current?.storageKey !== storageKey) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };
  const onToolbarDrop = event => {
    const drag = toolbarDragRef.current;
    if (!drag || drag.storageKey !== storageKey) return;
    event.preventDefault();
    event.stopPropagation();
    toolbarDragRef.current = null;
    const canvas = flowCanvasHostRef.current?.querySelector('.react-flow');
    const bounds = canvas?.getBoundingClientRect();
    if (!bounds || !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
    const position = project({ x: event.clientX - bounds.left, y: event.clientY - bounds.top });
    // A blank manual canvas has no imported/generated graph to arrange. Its
    // first explicit drop establishes the layout, including on later reloads.
    if (!getNodes().length && !rows.some(row => row.fromFunction || row.toFunction)) {
      initialArrangementPendingRef.current = false;
      try { storage.setItem(storageKey + ':initial-layout:v1', 'complete'); } catch {}
      setInitialLayoutReady(true);
    }
    if (drag.kind === 'function') addManualDiagramNode(position);
    else if (drag.kind === 'subsystem') createGroupBox(position);
    else if (drag.kind === 'system') createSystemBox(position);
    else if (drag.kind === 'note') addNoteNode(position);
  };

  const ungroupSelectedNodes = useCallback(() => {
    const selected = selectedNodeIds.length ? selectedNodeIds : getNodes().filter((node) => node.parentNode).map((node) => node.id);
    ungroupNodes(selected);
  }, [getNodes, selectedNodeIds, ungroupNodes]);

  const getManualDragTarget = useCallback((event, node) => {
    const bounds = flowCanvasHostRef.current?.getBoundingClientRect();
    if (!bounds || !Number.isFinite(event?.clientX) || !Number.isFinite(event?.clientY)) return null;
    const current = getNodes().map(item => item.id === node.id ? node : item);
    const ids = new Set(manualDragRef.current?.ids || [node.id]);
    const moving = current.filter(item => ids.has(item.id) && !ids.has(item.parentNode));
    return manualDropTarget(project({x:event.clientX - bounds.left,y:event.clientY - bounds.top}), moving, groupBoxesRef.current);
  }, [getNodes, project]);

  const exportDiagramXml = useCallback(() => {
    const n = getNodes();
    const e = getEdges();
    downloadDrawioXml(n, e, 'xHandle-diagram.drawio.xml', {
      pageWidth: 1920,
      pageHeight: 1080,
      nodeSize: { width: 240, height: 96 },
      nodeStyle:
        'rounded=1;whiteSpace=wrap;html=1;strokeColor=#334155;fillColor=#EEF2FF;fontColor=#0F0F12;shadow=0;arcSize=12;spacing=8;',
      edgeStyle:
        'edgeStyle=orthogonalEdgeStyle;rounded=1;html=1;endArrow=block;strokeColor=#94A3B8;strokeWidth=2;',
    });
  }, [getEdges, getNodes]);

  // expose imperative actions to parent
  useImperativeHandle(ref, () => ({
    flushPresentation() {
      if (!layoutOnly) return;
      clearTimeout(saveTimer.current);
      savePositions(storageKey, posRef.current);
    },
    async exportReportImages() {
      return captureReportDiagramImages(diagramHostRef.current?.querySelector('.react-flow'), getViewport().zoom);
    },
    async exportAsImage() {
      const flowCanvas = diagramHostRef.current?.querySelector('.react-flow');
      if (!flowCanvas) return null;
      return captureFullDiagram(flowCanvas, getViewport().zoom);
    },
    async getPNG() { return this.exportAsImage(); },
    isReady() { return initialLayoutReady && measuredNodesReady && !!diagramHostRef.current?.querySelector('.react-flow'); },
    cleanOnce() { runCleanAndSpread(); },
    fitViewToDiagram({ duration = 400 } = {}) {
      try { fitView({ padding: 0.2, duration, includeHiddenNodes: true }); } catch {}
    },
    clearSelection() {
      setSelectedNodeIds([]);
      setHighlightedEdgeId(null);
      setContextMenu(null);
      setNodes((allNodes) => allNodes.map((node) => ({ ...node, selected: false })));
      setEdges((allEdges) => allEdges.map((edge) => ({ ...edge, selected: false })));
    },
    focusSavedElements(ids = []) {
      const selected = new Set(ids);
      const targets = getNodes().filter(node => selected.has(node.id));
      if (!targets.length) return false;
      setSelectedNodeIds(targets.map(node => node.id));
      setHighlightedEdgeId(null);
      setNodes(all => all.map(node => ({ ...node, selected: selected.has(node.id) })));
      setEdges(all => all.map(edge => ({ ...edge, selected: false })));
      fitView({ nodes: targets, padding: 0.45, duration: 550, maxZoom: 1.15 });
      return true;
    },
    focusArchitectureTarget(target = {}) {
      const normalizeLookup = (value) => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
      const normalizeSubsystemLookup = (value) => normalizeLookup(cleanCategoryTitle(value))
        .replace(/\s*\(external\)\s*$/i, '');
      const currentNodes = getNodes();
      const currentEdges = getEdges();
      const targetKind = String(target?.kind || '').trim().toLowerCase();
      const targetLabel = normalizeLookup(target?.label);
      if (!targetKind || !targetLabel) return false;

      const focusNodes = (targetNodes, selectedId = null) => {
        if (!targetNodes.length) return false;
        setHighlightedEdgeId(null);
        setSelectedNodeIds(selectedId ? [selectedId] : []);
        setNodes((allNodes) => allNodes.map((node) => ({ ...node, selected: selectedId === node.id })));
        setEdges((allEdges) => allEdges.map((edge) => ({ ...edge, selected: false })));
        try {
          fitView({ nodes: targetNodes, padding: 0.45, duration: 550, maxZoom: 1.15, includeHiddenNodes: true });
        } catch {}
        return true;
      };

      if (targetKind === 'function') {
        const functionNode = currentNodes.find((node) => (
          node.type !== 'groupBox' &&
          normalizeLookup(node?.data?.label || String(node?.id || '').replace(/^n:/, '')) === targetLabel
        ));
        return functionNode ? focusNodes([functionNode], functionNode.id) : false;
      }

      if (targetKind === 'subsystem') {
        const subsystemLabel = normalizeSubsystemLookup(target?.label);
        const groupNode = currentNodes.find((node) => (
          node.type === 'groupBox' && normalizeSubsystemLookup(node?.data?.label) === subsystemLabel
        ));
        return groupNode ? focusNodes([groupNode], groupNode.id) : false;
      }

      if (targetKind === 'edge') {
        const fromLabel = normalizeLookup(target?.fromFunction);
        const toLabel = normalizeLookup(target?.toFunction);
        const actionLabel = normalizeLookup(target?.controlAction || target?.label);
        const rowIndex = rows.findIndex((row) => (
          normalizeLookup(row?.fromFunction) === fromLabel &&
          normalizeLookup(row?.toFunction) === toLabel &&
          normalizeLookup(row?.controlAction) === actionLabel
        ));
        const rawEdgeId = rowIndex >= 0 ? edgeIdForRow(rows[rowIndex], rowIndex) : null;
        const edge = currentEdges.find((candidate) => (
          candidate.id === rawEdgeId ||
          candidate.data?.edgeIds?.includes?.(rawEdgeId) ||
          (
            normalizeLookup(currentNodes.find((node) => node.id === candidate.source)?.data?.label) === fromLabel &&
            normalizeLookup(currentNodes.find((node) => node.id === candidate.target)?.data?.label) === toLabel &&
            normalizeLookup(candidate.label).includes(actionLabel)
          )
        ));
        if (!edge) return false;
        const connectedNodes = currentNodes.filter((node) => node.id === edge.source || node.id === edge.target);
        setSelectedNodeIds([]);
        setNodes((allNodes) => allNodes.map((node) => ({ ...node, selected: false })));
        setEdges((allEdges) => allEdges.map((candidate) => ({ ...candidate, selected: candidate.id === edge.id })));
        setHighlightedEdgeId(edge.id);
        try {
          fitView({ nodes: connectedNodes, padding: 0.55, duration: 550, maxZoom: 1.1, includeHiddenNodes: true });
        } catch {}
        return true;
      }

      return false;
    },
    exportJson() {
      exportDiagramJson();
    },
        exportDrawio() {
      exportDiagramXml();
    },
  }));

  const onNodesChange = useCallback(
    (changes) => {
      if (readOnly || layoutOnly) changes = changes.filter(change => change.type === 'select' || change.type === 'dimensions' || (layoutOnly && !readOnly && change.type === 'position'));
      if (changes.some((c) => c.type === 'remove')) {
        captureDiagramHistoryCheckpoint();
      }
      changes.forEach((c) => {
        if (c.type === 'position' && c.id && c.position) {
          const prev = posRef.current.get(c.id) || { position: c.position, parentId: null };
          posRef.current.set(c.id, { ...prev, position: { ...c.position } });
          persistSoon();
        }
        if (c.type === 'dimensions' && c.id && c.dimensions) {
          const targetBox = groupBoxes.find((box) => box.id === c.id);
          if (targetBox && c.resizing === true && !groupResizeSessionRef.current.has(c.id)) {
            queueGroupResizeUpdate(c.id, c.dimensions);
          }
        }
        if (c.type === 'remove' && c.id) {
          posRef.current.delete(c.id);
          persistSoon();
        }
      });

      const deletions = changes.filter((cc) => cc.type === 'remove');
      if (deletions.length > 0) {
        const deletedIds = new Set(deletions.map((cc) => cc.id));
        const deletedGroups = groupBoxes.filter((box) => deletedIds.has(box.id));
        if (deletedGroups.length) {
          const deletedAutoIds = deletedGroups
            .filter((box) => box.autoGenerated)
            .map((box) => box.id);
          if (deletedAutoIds.length) {
            setDeletedAutoGroupIds((currentIds) => {
              const nextIds = new Set(currentIds);
              deletedAutoIds.forEach((id) => nextIds.add(id));
              deletedAutoGroupIdsRef.current = nextIds;
              saveDeletedAutoGroupIds(storageKey, nextIds);
              return nextIds;
            });
          }
          const detached = detachDeletedSystemParents(getNodes(), groupBoxesRef.current, deletedIds);
          setGroupBoxes((currentBoxes) => {
            const nextBoxes = detached.boxes;
            persistGroupsSoon(nextBoxes);
            return nextBoxes;
          });
          setNodes((nds) => {
            const byId = new Map(nds.map((n) => [n.id, n]));
            return nds.map((n) => {
              if (!n.parentNode || !deletedIds.has(n.parentNode)) return n;
              const abs = getNodeAbsolutePosition(n, byId);
              posRef.current.set(n.id, { position: abs, parentId: null });
              if (deletedGroups.some(box => isSystemGroup(box) && box.id === n.parentNode)) {
                const nextUngrouped = new Set(ungroupedAutoNodeIdsRef.current);
                nextUngrouped.add(n.id);
                ungroupedAutoNodeIdsRef.current = nextUngrouped;
                setUngroupedAutoNodeIds(nextUngrouped);
                saveUngroupedAutoNodeIds(storageKey, nextUngrouped);
              }
              return { ...n, parentNode: undefined, extent: undefined, position: abs };
            });
          });
        }
        let updatedRows = rows.filter((r) => {
          const fromId = nodeIdForFunction(r.fromFunction);
          const toId = nodeIdForFunction(r.toFunction);
          return !deletedIds.has(fromId) && !deletedIds.has(toId);
        });
        if (deletedGroups.some(isSystemGroup)) {
          const detached = detachDeletedSystemParents(getNodes(), groupBoxes, deletedIds);
          updatedRows = rowsWithDiagramSystems(updatedRows, detached.nodes, detached.boxes);
        }
        onUpdateRows?.(updatedRows);
      }
      reactflowOnNodesChange(changes);
    },
    [readOnly, layoutOnly, reactflowOnNodesChange, captureDiagramHistoryCheckpoint, persistSoon, groupBoxes, queueGroupResizeUpdate, rows, onUpdateRows, getNodes, setNodes, saveDeletedAutoGroupIds, storageKey, persistGroupsSoon, saveUngroupedAutoNodeIds]);

  const onEdgesChange = useCallback(
    (changes) => {
      if (readOnly || layoutOnly) changes = changes.filter(change => change.type === 'select' || change.type === 'dimensions' || (layoutOnly && !readOnly && change.type === 'position'));
      const removals = changes
        .filter((c) => c.type === 'remove')
        .map((c) => c.id)
        .filter((id) => !suppressedEdgeRemovalIdsRef.current.has(id));
      if (removals.length) {
        captureDiagramHistoryCheckpoint();
        const removalSet = new Set(removals);
        const updatedRows = rows.filter((r, i) => !removalSet.has(edgeIdForRow(r, i)));
        onUpdateRows?.(updatedRows);
      }
      reactflowOnEdgesChange(changes.filter((change) => (
        change.type !== 'remove' || !suppressedEdgeRemovalIdsRef.current.has(change.id)
      )));
    },
    [readOnly, layoutOnly, reactflowOnEdgesChange, captureDiagramHistoryCheckpoint, rows, onUpdateRows]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') setHighlightedEdgeId(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* Build when structure changes */
		  useEffect(() => {
		    if (!storageReady) return;
            // The category effect may have queued subsystem boxes in this commit.
            if (groupBoxesRef.current !== groupBoxes) return;
		    if (groupDragRef.current) return;
		    if (childDragRef.current) return;
		    if (resizeFrameRef.current) return;
		    let cancelled = false;

    const wantedNodeIds = new Set();
    rows.forEach((row) => {
      const fromId = nodeIdForFunction(row.fromFunction);
      const toId = nodeIdForFunction(row.toFunction);
      if (fromId) wantedNodeIds.add(fromId);
      if (toId) wantedNodeIds.add(toId);
    });
    const functionIds = new Set(nodes.filter(node => node.type !== 'groupBox').map(node => node.id));
    const groupIds = new Set(nodes.filter(node => node.type === 'groupBox').map(node => node.id));
    const missingWantedNodes = Array.from(wantedNodeIds).filter(id => !functionIds.has(id));
    const missingGroupNodes = groupBoxes.filter(box => !groupIds.has(box.id));

    const sig = structureSignature(rows) + systemRowsSignature(rows);
    const groupSig = JSON.stringify(groupBoxes.map((box) => [box.id, box.label, box.description, box.brandColor, box.autoGenerated, box.elementType, box.parentNode]));
    const fullSig = `${sig}::${groupSig}`;
    const structureUnchanged = builtOnceRef.current && fullSig === structureRef.current;
    if (structureUnchanged && !missingWantedNodes.length && !missingGroupNodes.length) return;

// Convert to array and sort for consistent indexing
const sortedNodeIds = Array.from(wantedNodeIds).sort();
const functionalNodeDetails = buildFunctionalNodeDetails(rows);
const plannedTopLevelPositions = new Map();
const plannedGroupPositions = new Map();
const groupByLabel = new Map(groupBoxes.filter(box => !isSystemGroup(box)).map((box) => [cleanCategoryTitle(box.label || '').toLowerCase(), box]));
const groupById = new Map(groupBoxes.map((box) => [box.id, box]));
const functionSubsystemMap = buildFunctionSubsystemOwnershipMap(rows, cleanCategoryTitle);
const automaticGroupByFunction = new Map();
normalizeCategories(autoCategories, rows).forEach((category) => {
  const group = groupByLabel.get(cleanCategoryTitle(category.name || '').toLowerCase());
  if (!group) return;
  (category.functions || []).forEach((functionName) => {
    automaticGroupByFunction.set(normalizeFunctionName(functionName).toLowerCase(), group);
  });
});
nodes.forEach((node) => {
  if (node.type === 'groupBox') return;
  if (node.parentNode) {
    if (!plannedGroupPositions.has(node.parentNode)) plannedGroupPositions.set(node.parentNode, []);
    plannedGroupPositions.get(node.parentNode).push({ ...(node.position || { x: GROUP.padX, y: GROUP.padTop }) });
    return;
  }
  plannedTopLevelPositions.set(node.id, { ...(node.position || { x: 0, y: 0 }) });
});
posRef.current.forEach((saved, nodeId) => {
  if (saved?.parentId && saved?.position && groupBoxes.some((box) => box.id === saved.parentId)) {
    if (!plannedGroupPositions.has(saved.parentId)) plannedGroupPositions.set(saved.parentId, []);
    plannedGroupPositions.get(saved.parentId).push({ ...saved.position });
    return;
  }
  if (!saved?.position) return;
  if (!plannedTopLevelPositions.has(nodeId)) {
    plannedTopLevelPositions.set(nodeId, { ...saved.position });
  }
});

// A hierarchy rebuild must not make already measured containers uninitialized.
// React Flow hides nodes without dimensions until ResizeObserver delivers again;
// that delivery may lag behind a drag/drop or context-menu membership change.
const measuredGroupSizes = new Map(nodes.filter(node => node.type === 'groupBox')
  .map(({ id, width, height }) => [id, { width, height }]));
const renderGroupNode = (box) => ({
  id: box.id,
  type: 'groupBox',
  width: measuredGroupSizes.get(box.id)?.width,
  height: measuredGroupSizes.get(box.id)?.height,
  parentNode: box.parentNode || undefined,
  position: box.position,
  data: {
    label: box.label,
    elementType: box.elementType,
    description: box.description || '',
    brandColor: box.brandColor || BRAND.purple,
    onResizeStart: (dimensions) => startGroupResize(box.id, dimensions),
    shouldResize: (dimensions) => shouldResizeGroup(box.id, dimensions),
    onResize: (dimensions) => queueGroupResizeUpdate(box.id, dimensions),
    onResizeEnd: (dimensions) => endGroupResize(box.id, dimensions),
  },
  zIndex: 0,
  style: {
    width: box.width || GROUP.w,
    height: box.height || GROUP.h,
    zIndex: 0,
    padding: 0,
    border: 'none',
    background: 'transparent',
    boxShadow: 'none',
    pointerEvents: 'none',
  },
  draggable: true,
  selectable: true,
  dragHandle: '.project-group-drag-handle',
  connectable: false,
  focusable: false,
});
const groupNodes = orderParentElements(groupBoxes).map(renderGroupNode);

const nodeShellStyle = {
  zIndex: 2,
  padding: 0,
  border: 'none',
  background: 'transparent',
  boxShadow: 'none',
};

const nextFunctionalNodes = sortedNodeIds.map((id, index) => {
  const saved = posRef.current.get(id);
  const existing = nodes.find((n) => n.id === id && n.type !== 'groupBox');
  const functionName = normalizeFunctionName(id.replace(/^n:/, ''));
  const allocatedSubsystem = functionSubsystemMap.get(functionName.toLowerCase());
  const expectedGroup = automaticGroupByFunction.get(functionName.toLowerCase()) || (
    allocatedSubsystem
      ? groupByLabel.get(cleanCategoryTitle(allocatedSubsystem).toLowerCase())
      : null
  );
  const resolved = resolveGeneratedNodePlacement({
    saved,
    existing,
    expectedGroup,
    groupById,
    explicitlyUngrouped: ungroupedAutoNodeIds.has(id),
  });
  let pos = resolved.position;
  let parentId = resolved.parentId;
  
  // If no saved position, place only the new node without refactoring the existing canvas.
  if (!pos) {
    if (expectedGroup && !ungroupedAutoNodeIds.has(id)) {
      parentId = expectedGroup.id;
      const occupied = plannedGroupPositions.get(parentId) || [];
      pos = findOpenPositionInGroup(expectedGroup, occupied);
      occupied.push({ ...pos });
      plannedGroupPositions.set(parentId, occupied);
    } else {
      pos = localSeedPositionForNode(id, rows, plannedTopLevelPositions, index);
      plannedTopLevelPositions.set(id, { ...pos });
    }
  }
  // A captured diagram already has a complete layout. Generic Projects padding
  // and default node sizes must not clamp its compact source coordinates.
  const boundedPosition = parentId && !preserveSnapshotGeometry ? clampToGroup(pos, groupById.get(parentId)) : pos;
  if (!saved || saved.parentId !== parentId || saved.position?.x !== boundedPosition?.x || saved.position?.y !== boundedPosition?.y) {
    posRef.current.set(id, { position: boundedPosition, parentId, groupingIntent: resolved.groupingIntent });
    persistSoon();
  }
  
  const rowDetails = getFunctionalNodeDetails(functionalNodeDetails, functionName);
  if (existing) {
    return withDiagramNodeProvenance({
      ...existing,
      zIndex: 2,
      position: boundedPosition,
      parentNode: parentId || undefined,
      extent: parentId ? 'parent' : undefined,
      style: {
        ...(existing.style || {}),
        ...nodeShellStyle,
      },
      data: rowDetails
        ? {
          ...(existing.data || {}),
          label: nodeLabels?.[id] || rowDetails.label || functionName,
          description: rowDetails.description,
        }
        : existing.data,
    }, DIAGRAM_NODE_PROVENANCE.GENERATED);
  }
  
  const name = functionName;
  return withDiagramNodeProvenance({
    id,
    type: 'bidirectional',
    zIndex: 2,
    position: boundedPosition,
    parentNode: parentId || undefined,
    extent: parentId ? 'parent' : undefined,
    style: nodeShellStyle,
    data: {
      label: nodeLabels?.[id] || rowDetails?.label || name,
      description: rowDetails?.description || '',
      brandColor: BRAND.blue,
      brandTint: rgba(BRAND.blue, 0.08),
    },
  }, DIAGRAM_NODE_PROVENANCE.GENERATED);
});

    const reconciledManual = reconcileStoredManualNodes({
      manualNodes: manualNodesStore,
      wantedNodeIds,
      autoGroupBoxes: groupBoxes,
    });
    const scopedManualNodes = reconciledManual.manualNodes.filter((node) => !isNodeRepresentedByFunctionalRows(node, wantedNodeIds));
    if (scopedManualNodes.length !== manualNodesStore.length) {
      reconciledManual.prunedIds.forEach((nodeId) => posRef.current.delete(nodeId));
      if (reconciledManual.prunedIds.size) persistSoon();
      setManualNodesStore(scopedManualNodes);
      persistManualSoon(scopedManualNodes);
    }

    const manualNodes = scopedManualNodes.map((node) => {
      const saved = posRef.current.get(node.id);
      const fallbackPosition = node.position || { x: 0, y: 0 };
      const position = saved?.position || fallbackPosition;
      const parentId =
        saved?.parentId && groupBoxes.some((box) => box.id === saved.parentId)
          ? saved.parentId
          : node.parentNode && groupBoxes.some((box) => box.id === node.parentNode)
            ? node.parentNode
            : null;

      if (!saved) {
        posRef.current.set(node.id, { position, parentId });
        persistSoon();
      }

      return {
        ...node,
        zIndex: parentId ? 2 : node.zIndex,
        position: parentId && !preserveSnapshotGeometry ? clampToGroup(position, groupBoxes.find((box) => box.id === parentId)) : position,
        parentNode: parentId || undefined,
        extent: parentId ? 'parent' : undefined,
        style: parentId
          ? {
              ...(node.style || {}),
              zIndex: 2,
            }
          : node.style,
      };
    });

    // Resolve the complete hierarchy before publishing any nodes to React Flow.
    // A separate effect could otherwise replace a newer graph with a partial one.
    const baseNodes = [...groupNodes, ...nextFunctionalNodes, ...manualNodes];
    const hydrated = rowsWithDiagramSystems(rows, baseNodes, groupBoxes, { missingOnly: true });
    // Imported architecture snapshots already have a complete layout. Projects
    // defaults must not resize or reposition them merely because they opened.
    // Explicit arrange/drag/resize commands still use the shared handlers.
    const result = preserveSnapshotGeometry ? { boxes: groupBoxes, nodes: baseNodes } : reconcileTableSystems(hydrated, baseNodes, groupBoxes,
      { ...GROUP, nodeWidth: NODE_LAYOUT.w, nodeHeight: NODE_LAYOUT.h });
    const nextNodes = [
      ...orderParentElements(result.boxes).map(renderGroupNode),
      ...result.nodes.filter(node => node.type !== 'groupBox'),
    ];
    if (result.boxes !== groupBoxes) {
      result.nodes.forEach(node => {
        const previous = posRef.current.get(node.id);
        posRef.current.set(node.id, { ...previous, position: node.position, parentId: node.parentNode || null });
      });
      groupBoxesRef.current = result.boxes;
      setGroupBoxes(result.boxes);
      persistGroupsSoon(result.boxes);
      persistSoon();
    }
    if (hydrated !== rows && onUpdateRows) onUpdateRows(hydrated);
    const rawEdges = rowsToRawEdges(rows);
    const nextEdges = buildEdgesFromRaw(rawEdges, buildAbsolutePositionMap(nextNodes), edgeAggregationRef.current, edgeRoutingRef.current);

    if (!cancelled) {
      setNodes(nextNodes);
      setEdges(nextEdges);
      builtOnceRef.current = true;
      structureRef.current = fullSig;
      
    }
    return () => { cancelled = true; };
  // autoCategories changes are applied by the category-layout effect, which
  // updates groupBoxes and deliberately invalidates this structure build.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, persistSoon, persistManualSoon, manualNodesStore, nodes, setNodes, setEdges, runCleanAndSpread, groupBoxes, startGroupResize, shouldResizeGroup, queueGroupResizeUpdate, endGroupResize, storageReady, ungroupedAutoNodeIds, preserveSnapshotGeometry]);

  const systemGeometryReady = useMemo(() => {
    const renderedIds = new Set(nodes.map(node => node.id));
    return groupBoxes.filter(isSystemGroup).every(box => renderedIds.has(box.id));
  }, [nodes, groupBoxes]);

  useEffect(() => {
    if (preserveSnapshotGeometry || !storageReady || !systemGeometryReady || groupDragRef.current || childDragRef.current || groupResizeSessionRef.current.size) return;
    const systems = groupBoxes.filter(isSystemGroup);
    if (systems.length < 2) return;
    settleSystemOverlaps();
  }, [groupBoxes, storageReady, systemGeometryReady, settleSystemOverlaps, preserveSnapshotGeometry]);

  const previousDescriptionRowsRef = useRef(null);
  useEffect(() => { previousDescriptionRowsRef.current = null; }, [storageKey]);
  useEffect(() => {
    if (!storageReady || !builtOnceRef.current || manualDragRef.current || groupDragRef.current || childDragRef.current || groupResizeSessionRef.current.size) return;
    const nextBoxes = applyTableContainerDetails(groupBoxesRef.current, rows, previousDescriptionRowsRef.current);
    previousDescriptionRowsRef.current = rows;
    if (nextBoxes !== groupBoxesRef.current) {
      groupBoxesRef.current = nextBoxes;
      setGroupBoxes(nextBoxes);
      persistGroupsSoon(nextBoxes);
      return;
    }
    if (!onUpdateRows) return;
    const nextRows = rowsWithDiagramDetails(rows, nodes, nextBoxes);
    if (nextRows !== rows) onUpdateRows(nextRows);
  }, [rows, nodes, groupBoxes, storageKey, storageReady, onUpdateRows, persistGroupsSoon]);

	  useEffect(() => {
	    if (!storageReady) return;
	    if (!groupBoxes.length) return;
	    if (groupDragRef.current) return;
	    if (childDragRef.current) return;

    setGroupBoxes((currentBoxes) => {
      const nextBoxes = currentBoxes.map((box) => {
        if (box.descriptionUserEdited) return box;
        if (box.description && /^(prompt-wizard|llm-table-subsystems)$/i.test(String(box.descriptionSource || ''))) return box;
        const childFunctions = (nodesByParent.get(box.id) || [])
          .filter((node) => isSystemGroup(box) || node.type !== 'groupBox')
          .map((node) => String(node?.data?.label || '').trim())
          .filter(Boolean);
        const generatedDescription = generateGroupDescription(box.label, childFunctions, rows);
        if (box.description === generatedDescription) return box;
        return { ...box, description: generatedDescription };
      });

      const changed = nextBoxes.some((box, index) => box.description !== currentBoxes[index]?.description);
      if (changed) {
        persistGroupsSoon(nextBoxes);
        return nextBoxes;
      }
      return currentBoxes;
    });
  }, [groupBoxes, nodesByParent, rows, persistGroupsSoon, storageReady]);

	  useEffect(() => {
	    if (!storageReady) return;
	    if (preserveSnapshotGeometry || !groupBoxes.length || !nodes.length) return;
	    if (groupDragRef.current || childDragRef.current) return;

    // Resize an unmanaged group only when its membership changes. Node movement
    // is presentation-only and must never resize a group or displace siblings.
    const membershipSignature = JSON.stringify(groupBoxes.map((box) => [
      box.id,
      (nodesByParent.get(box.id) || [])
        .filter((node) => isSystemGroup(box) || node.type !== 'groupBox')
        .map((node) => node.id)
        .sort(),
    ]));
    if (membershipSignature === groupMembershipSignatureRef.current) return;
    groupMembershipSignatureRef.current = membershipSignature;

    setGroupBoxes((currentBoxes) => {
      const nextBoxes = currentBoxes.map((box) => {
        if (box.autoGenerated || box.userResized) return box;
        const childNodes = nodes.filter((node) => node.parentNode === box.id && (isSystemGroup(box) || node.type !== 'groupBox'));
        const nextSize = sizeGroupToFitChildren(box, childNodes);
        if (nextSize.width === (box.width || GROUP.w) && nextSize.height === (box.height || GROUP.h)) {
          return box;
        }
        return { ...box, ...nextSize };
      });

      const changed = nextBoxes.some((box, index) => (
        box.width !== currentBoxes[index]?.width ||
        box.height !== currentBoxes[index]?.height
      ));
      if (!changed) return currentBoxes;
      persistGroupsSoon(nextBoxes);
      return nextBoxes;
    });
  }, [groupBoxes, nodes, nodesByParent, persistGroupsSoon, storageReady, preserveSnapshotGeometry]);

	  useEffect(() => {
	    if (!storageReady) return;
	    if (!builtOnceRef.current) return;
	    if (groupDragRef.current) return;
	    if (childDragRef.current) return;
	    if (resizeFrameRef.current) return;
	    const wantedNodeIds = buildWantedNodeIdSet(rows);
    const obsoleteGeneratedIds = nodes
      .filter((node) => (
        node.type !== 'groupBox' &&
        getDiagramNodeProvenance(node) === DIAGRAM_NODE_PROVENANCE.GENERATED &&
        !isNodeRepresentedByFunctionalRows(node, wantedNodeIds)
      ))
      .map((node) => node.id);
    if (obsoleteGeneratedIds.length) {
      obsoleteGeneratedIds.forEach((id) => posRef.current.delete(id));
      persistSoon();
    }
    const nextManualNodes = nodes
      .filter((node) => {
        if (node.type === 'groupBox' || isNodeRepresentedByFunctionalRows(node, wantedNodeIds)) return false;
        const provenance = getDiagramNodeProvenance(node);
        if (provenance === DIAGRAM_NODE_PROVENANCE.GENERATED) return false;
        return !isLegacyGeneratedContainerArtifact(node, groupBoxes);
      })
      .map((node) => serializeManualNode(node));

    const prevSig = JSON.stringify(manualNodesStore);
    const nextSig = JSON.stringify(nextManualNodes);
    if (prevSig === nextSig) return;

    setManualNodesStore(nextManualNodes);
    persistManualSoon(nextManualNodes);
  }, [nodes, rows, groupBoxes, manualNodesStore, persistManualSoon, persistSoon, storageReady]);

  // Sync labels/details without moving nodes
  useEffect(() => {
    if (!storageReady) return;
    if (!builtOnceRef.current) return;

    const nodeDetails = buildFunctionalNodeDetails(rows);
    const edgeDetails = new Map();

    rows.forEach((r, idx) => {
      const toLabel = normalizeFunctionName(r.toFunction);
      const toId = nodeIdForFunction(toLabel);
      if (toId) {
        const edgeId = edgeIdForRow(r, idx);
        if (edgeId) edgeDetails.set(edgeId, { label: r.controlAction || '', description: r.controlDetails || '' });
      }
    });

    setNodes((nds) =>
      nds.map((n) => {
        if (n.type === 'groupBox' || n.type === 'note') return n;
        const details = getFunctionalNodeDetails(nodeDetails, nodeLabels?.[n.id] ? n.id.replace(/^n:/, '') : n.data?.label || n.id.replace(/^n:/, ''));
        return details ? { ...n, data: { ...n.data, label: nodeLabels?.[n.id] || details.label, description: details.description } } : n;
      })
    );
    setEdges((eds) =>
      eds.map((e) =>
        edgeDetails.has(e.id)
          ? { ...e, label: edgeDetails.get(e.id).label, data: { ...e.data, description: edgeDetails.get(e.id).description } }
          : e
      )
    );
  }, [rows, nodeLabels, setNodes, setEdges, storageReady]);

  // Fit the overview after React Flow has committed the arranged positions.
  // Later safety lookups and selection changes must leave pan and zoom alone.
  useEffect(() => {
    if (!subsystemEndpoints || !fitAfterClean || !storageReady || !initialLayoutReady ||
        !measuredNodesReady || !nodes.length || overviewFittedRef.current) return;
    const frame = requestAnimationFrame(() => {
      if (fitView({ padding: 0.2, includeHiddenNodes: true })) overviewFittedRef.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, [subsystemEndpoints, fitAfterClean, storageReady, initialLayoutReady, measuredNodesReady, nodes, fitView]);

  /* Arrange a new diagram only after its complete hierarchy has been built. */
  useEffect(() => {
    if (!storageReady || !builtOnceRef.current || !nodes.length || !measuredNodesReady) return;
    const requested = cleanOnceKey && !cleanedKeysRef.current.has(cleanOnceKey);
    if (requested && !initialArrangementPendingRef.current) {
      try {
        if (storage.getItem(storageKey + ':initial-layout:v1') === 'pending') {
          initialArrangementPendingRef.current = true;
          setInitialLayoutReady(false);
        }
      } catch {}
    }
    // Parent import/generation notifications must never rearrange a saved diagram.
    if (!initialArrangementPendingRef.current) {
      if (requested) {
        cleanedKeysRef.current.add(cleanOnceKey);
        onCleanApplied?.(cleanOnceKey);
      }
      return;
    }
    if (groupBoxesRef.current !== groupBoxes) return;
    if (groupBoxes.some(box => {
      const node = nodes.find(item => item.id === box.id);
      return !node || node.parentNode !== (box.parentNode || undefined)
        || node.style?.width !== (box.width || GROUP.w)
        || node.style?.height !== (box.height || GROUP.h);
    })) return;
    if (rows.some(row => {
      const from = nodes.find(node => node.id === nodeIdForFunction(row.fromFunction));
      const to = nodes.find(node => node.id === nodeIdForFunction(row.toFunction));
      if ((row.fromFunction && !from) || (row.toFunction && !to)) return true;
      return from && Object.prototype.hasOwnProperty.call(row, 'system')
        && systemForElement(from, nodes, groupBoxes).trim().toLowerCase() !== String(row.system || '').trim().toLowerCase();
    })) return;

    // Wait for the current graph/measurement commit to settle, canceling if
    // category or membership effects publish a newer graph in the meantime.
    const frame = requestAnimationFrame(() => {
      initialArrangementPendingRef.current = false;
      if (requested) cleanedKeysRef.current.add(cleanOnceKey);
      const arrangementStorageKey = storageKey;
      runCleanAndSpread({ recordHistory: false, initialRender: true }).then(() => {
        if (storageKeyRef.current !== arrangementStorageKey) return;
        try { storage.setItem(arrangementStorageKey + ':initial-layout:v1', 'complete'); } catch {}
        setInitialLayoutReady(true);
      }).catch(error => {
        console.error('[functional-diagram] Initial arrangement failed', error);
        setInitialLayoutReady(true);
      });
      if (requested) onCleanApplied?.(cleanOnceKey);
    });
    return () => cancelAnimationFrame(frame);

  }, [cleanOnceKey, nodes, groupBoxes, rows, runCleanAndSpread, onCleanApplied, storageReady, storageKey, measuredNodesReady, storage]);

  /* Connect / Update */
  const onConnect = useCallback(
    (connection) => {
      if (edgeUpdateGestureRef.current.active) return;
      const fromFunction = getConnectableFunctionName(connection.source);
      const toFunction = getConnectableFunctionName(connection.target);
      if (!fromFunction || !toFunction || fromFunction === toFunction) return;
      captureDiagramHistoryCheckpoint();
      setEdges((eds) => {
        const currentNodes = getNodes();
        const absolutePositions = positionsAbsMapFromRF(currentNodes);
        const count = eds.filter(
          (e) =>
            (e.source === connection.source && e.target === connection.target) ||
            (e.source === connection.target && e.target === connection.source)
        ).length;
        const [sourceHandle, targetHandle] = assignHandles(
          connection.source,
          connection.target,
          absolutePositions,
          getOccupiedSpotsFromEdges(eds),
          '',
          eds.length,
          count
        );

        const newEdge = {
          ...connection,
          sourceHandle,
          targetHandle,
          animated: false,
          type: edgeTypeForRoutingStyle(edgeRoutingRef.current.defaultStyle),
          style: { strokeWidth: 3 },
          markerEnd: { type: MarkerType.ArrowClosed, width: ARROW_SIZE, height: ARROW_SIZE, color: BRAND.blue },
        };

        const srcNode = nodes.find((n) => n.id === connection.source);
        const tgtNode = nodes.find((n) => n.id === connection.target);
        const srcBuiltId = nodeIdForFunction(fromFunction);
        const tgtBuiltId = nodeIdForFunction(toFunction);
        if (srcNode?.position && srcBuiltId) posRef.current.set(srcBuiltId, { ...posRef.current.get(srcNode.id), position: { ...srcNode.position }, parentId: srcNode.parentNode || null, groupingIntent: 'explicit' });
        if (tgtNode?.position && tgtBuiltId) posRef.current.set(tgtBuiltId, { ...posRef.current.get(tgtNode.id), position: { ...tgtNode.position }, parentId: tgtNode.parentNode || null, groupingIntent: 'explicit' });
        persistSoon();

        onUpdateRows?.([
          {
            subsystem: getGroupLabelForNode(connection.source) || '',
            fromFunction,
            fromDetails: srcNode?.data?.description || '',
            controlAction: '',
            controlDetails: '',
            toFunction,
            toDetails: tgtNode?.data?.description || '',
            sourceHandle: null,
            targetHandle: null,
          },
          ...rows,
        ]);

        return addEdge(newEdge, eds);
      });
    },
    [captureDiagramHistoryCheckpoint, getConnectableFunctionName, getGroupLabelForNode, getNodes, setEdges, rows, onUpdateRows, nodes, persistSoon]
  );

  const onEdgeUpdateStart = useCallback((_, edge) => {
    captureDiagramHistoryCheckpoint();
    edgeUpdateGestureRef.current = { active: true, oldEdgeId: edge?.id || null };
    if (edge?.id) suppressedEdgeRemovalIdsRef.current.add(edge.id);
  }, [captureDiagramHistoryCheckpoint]);

  const onEdgeUpdate = useCallback(
    (oldEdge, newConn) => {
      const oldRowIndex = rows.findIndex((row, index) => edgeIdForRow(row, index) === oldEdge.id);
      const fromFunction = getConnectableFunctionName(newConn.source);
      const toFunction = getConnectableFunctionName(newConn.target);
      if (oldEdge?.id) suppressedEdgeRemovalIdsRef.current.add(oldEdge.id);
      if (oldRowIndex < 0 || !fromFunction || !toFunction || fromFunction === toFunction) return;
      if (oldRowIndex >= 0) {
        const nextRows = rows.map((row, index) => (
          index === oldRowIndex
            ? {
                ...row,
                fromFunction,
                toFunction,
                sourceHandle: parseHandleId(newConn.sourceHandle) ? newConn.sourceHandle : (row.sourceHandle || null),
                targetHandle: parseHandleId(newConn.targetHandle) ? newConn.targetHandle : (row.targetHandle || null),
              }
            : row
        ));
        pendingEdgeUpdateRowsRef.current = nextRows;
        onUpdateRows?.(nextRows);
      }
    },
    [getConnectableFunctionName, onUpdateRows, rows]
  );

  const onEdgeUpdateEnd = useCallback(() => {
    const oldEdgeId = edgeUpdateGestureRef.current.oldEdgeId;
    window.setTimeout(() => {
      const nextRows = pendingEdgeUpdateRowsRef.current;
      pendingEdgeUpdateRowsRef.current = null;
      if (nextRows) rebuildRenderedEdgesFromRows(nextRows);
      if (oldEdgeId) suppressedEdgeRemovalIdsRef.current.delete(oldEdgeId);
      edgeUpdateGestureRef.current = { active: false, oldEdgeId: null };
    }, 0);
  }, [rebuildRenderedEdgesFromRows]);

  const canUngroupSelected = selectedNodeIds.some((id) => (
    nodes.some((node) => node.id === id && node.parentNode)
  ));
  const edgePairs = useMemo(() => {
    const pairs = new Map();
    rowsToRawEdges(rows).forEach((edge) => {
      const pairKey = edgePairKey(edge.source, edge.target);
      if (!pairs.has(pairKey)) pairs.set(pairKey, []);
      pairs.get(pairKey).push(edge);
    });
    return pairs;
  }, [rows]);
  const bidirectionalEdgePairs = useMemo(() => {
    const pairs = new Map();
    rowsToRawEdges(rows).forEach((edge) => {
      const pairKey = edgeBidirectionalPairKey(edge.source, edge.target);
      if (!pairs.has(pairKey)) pairs.set(pairKey, []);
      pairs.get(pairKey).push(edge);
    });
    return pairs;
  }, [rows]);
  const multiEdgePairCount = useMemo(
    () => Array.from(edgePairs.values()).filter((pairEdges) => pairEdges.length > 1).length,
    [edgePairs]
  );
  const multiBidirectionalEdgePairCount = useMemo(
    () => Array.from(bidirectionalEdgePairs.values()).filter((pairEdges) => pairEdges.length > 1).length,
    [bidirectionalEdgePairs]
  );
  const highlightedEdge = useMemo(
    () => edges.find((edge) => edge.id === highlightedEdgeId),
    [edges, highlightedEdgeId]
  );
  const highlightedPairKey = highlightedEdge
    ? highlightedEdge.data?.pairKey || edgePairKey(highlightedEdge.source, highlightedEdge.target)
    : '';
  const highlightedBidirectionalPairKey = highlightedEdge
    ? highlightedEdge.data?.bidirectionalPairKey || edgeBidirectionalPairKey(highlightedEdge.source, highlightedEdge.target)
    : '';
  const highlightedPairEdges = highlightedPairKey ? edgePairs.get(highlightedPairKey) || [] : [];
  const highlightedBidirectionalPairEdges = highlightedBidirectionalPairKey ? bidirectionalEdgePairs.get(highlightedBidirectionalPairKey) || [] : [];
  const canToggleHighlightedPair = highlightedPairEdges.length > 1;
  const canToggleHighlightedBidirectionalPair = highlightedBidirectionalPairEdges.length > 1;
  const highlightedPairAggregated = canToggleHighlightedPair
    ? shouldAggregatePair(highlightedPairKey, highlightedPairEdges.length, edgeAggregation)
    : false;
  const highlightedBidirectionalPairAggregated = canToggleHighlightedBidirectionalPair
    ? shouldAggregateBidirectionalPair(highlightedBidirectionalPairKey, highlightedBidirectionalPairEdges.length, edgeAggregation)
    : false;
  const highlightedRoutingTargetKey = highlightedEdge ? edgeRoutingTargetKey(highlightedEdge) : '';
  const highlightedRoutingStyle = highlightedEdge
    ? resolveEdgeRoutingStyle(highlightedEdge, edgeRouting)
    : normalizeEdgeRoutingStyle(edgeRouting.defaultStyle);
  const rebuildEdgesWithRouting = useCallback((nextRouting) => {
    const rawEdges = rowsToRawEdges(rows);
    setEdges(buildEdgesFromRaw(rawEdges, buildAbsolutePositionMap(getNodes()), edgeAggregationRef.current, nextRouting)
      .map((edge) => ({ ...edge, selected: edge.id === highlightedEdgeId })));
  }, [getNodes, highlightedEdgeId, rows, setEdges]);
  useEffect(() => {
    const startManualRoute = (event) => {
      if (readOnly) return;
      if (!event.detail?.routingTargetKey) return;
      captureDiagramHistoryCheckpoint();
    };
    const changeManualRoute = (event) => {
      if (readOnly) return;
      const { routingTargetKey, routePatch } = event.detail || {};
      if (!routingTargetKey || !routePatch || typeof routePatch !== 'object') return;
      setEdgeRouting((current) => {
        const next = {
          ...current,
          manualRoutes: {
            ...(current.manualRoutes || {}),
            [routingTargetKey]: {
              ...(current.manualRoutes?.[routingTargetKey] || {}),
              ...routePatch,
            },
          },
        };
        edgeRoutingRef.current = next;
        rebuildEdgesWithRouting(next);
        return next;
      });
    };
    window.addEventListener('xhandle:manual-edge-route-start', startManualRoute);
    window.addEventListener('xhandle:manual-edge-route-change', changeManualRoute);
    return () => {
      window.removeEventListener('xhandle:manual-edge-route-start', startManualRoute);
      window.removeEventListener('xhandle:manual-edge-route-change', changeManualRoute);
    };
  }, [captureDiagramHistoryCheckpoint, rebuildEdgesWithRouting, readOnly]);
  const applyEdgeAggregation = useCallback((updater) => {
    setEdgeAggregation((current) => {
      const next = updater({
        aggregateAll: Boolean(current.aggregateAll),
        aggregatedPairs: new Set(current.aggregatedPairs || []),
        expandedPairs: new Set(current.expandedPairs || []),
        aggregateBidirectionalAll: Boolean(current.aggregateBidirectionalAll),
        aggregatedBidirectionalPairs: new Set(current.aggregatedBidirectionalPairs || []),
        expandedBidirectionalPairs: new Set(current.expandedBidirectionalPairs || []),
      });
      edgeAggregationRef.current = next;
      const rawEdges = rowsToRawEdges(rows);
      setEdges(buildEdgesFromRaw(rawEdges, buildAbsolutePositionMap(getNodes()), next, edgeRoutingRef.current));
      return next;
    });
  }, [getNodes, rows, setEdges]);
  // Artifact diagrams offer one bundling mode at a time. Retain the Projects
  // canvas's existing independent controls unless explicitly requested.
  const toggleAggregateAllEdges = useCallback(() => {
    captureDiagramHistoryCheckpoint();
    applyEdgeAggregation((current) => ({
      ...current,
      aggregateAll: !current.aggregateAll,
      aggregatedPairs: new Set(),
      expandedPairs: new Set(),
      ...(exclusiveEdgeAggregation ? { aggregateBidirectionalAll: false, aggregatedBidirectionalPairs: new Set(), expandedBidirectionalPairs: new Set() } : {}),
    }));
    setHighlightedEdgeId(null);
  }, [applyEdgeAggregation, captureDiagramHistoryCheckpoint, exclusiveEdgeAggregation]);
  const toggleAggregateAllBidirectionalEdges = useCallback(() => {
    captureDiagramHistoryCheckpoint();
    applyEdgeAggregation((current) => ({
      ...current,
      aggregateBidirectionalAll: !current.aggregateBidirectionalAll,
      aggregatedBidirectionalPairs: new Set(),
      expandedBidirectionalPairs: new Set(),
      ...(exclusiveEdgeAggregation ? { aggregateAll: false, aggregatedPairs: new Set(), expandedPairs: new Set() } : {}),
    }));
    setHighlightedEdgeId(null);
  }, [applyEdgeAggregation, captureDiagramHistoryCheckpoint, exclusiveEdgeAggregation]);
  const toggleHighlightedEdgePairAggregation = useCallback(() => {
    if (!canToggleHighlightedPair || !highlightedPairKey) return;
    captureDiagramHistoryCheckpoint();
    applyEdgeAggregation((current) => {
      if (exclusiveEdgeAggregation) {
        current.aggregateBidirectionalAll = false;
        current.aggregatedBidirectionalPairs.clear();
        current.expandedBidirectionalPairs.clear();
      }
      if (current.aggregateAll) {
        if (current.expandedPairs.has(highlightedPairKey)) {
          current.expandedPairs.delete(highlightedPairKey);
        } else {
          current.expandedPairs.add(highlightedPairKey);
        }
      } else if (current.aggregatedPairs.has(highlightedPairKey)) {
        current.aggregatedPairs.delete(highlightedPairKey);
      } else {
        current.aggregatedPairs.add(highlightedPairKey);
      }
      return current;
    });
    setHighlightedEdgeId(null);
  }, [applyEdgeAggregation, canToggleHighlightedPair, captureDiagramHistoryCheckpoint, highlightedPairKey, exclusiveEdgeAggregation]);
  const toggleHighlightedBidirectionalEdgePairAggregation = useCallback(() => {
    if (!canToggleHighlightedBidirectionalPair || !highlightedBidirectionalPairKey) return;
    captureDiagramHistoryCheckpoint();
    applyEdgeAggregation((current) => {
      if (exclusiveEdgeAggregation) {
        current.aggregateAll = false;
        current.aggregatedPairs.clear();
        current.expandedPairs.clear();
      }
      if (current.aggregateBidirectionalAll) {
        if (current.expandedBidirectionalPairs.has(highlightedBidirectionalPairKey)) {
          current.expandedBidirectionalPairs.delete(highlightedBidirectionalPairKey);
        } else {
          current.expandedBidirectionalPairs.add(highlightedBidirectionalPairKey);
        }
      } else if (current.aggregatedBidirectionalPairs.has(highlightedBidirectionalPairKey)) {
        current.aggregatedBidirectionalPairs.delete(highlightedBidirectionalPairKey);
      } else {
        current.aggregatedBidirectionalPairs.add(highlightedBidirectionalPairKey);
      }
      return current;
    });
    setHighlightedEdgeId(null);
  }, [applyEdgeAggregation, canToggleHighlightedBidirectionalPair, captureDiagramHistoryCheckpoint, highlightedBidirectionalPairKey, exclusiveEdgeAggregation]);
  const setAllEdgeRoutingStyle = useCallback((style) => {
    const next = {
      defaultStyle: normalizeEdgeRoutingStyle(style),
      overrides: {},
      manualRoutes: edgeRoutingRef.current.manualRoutes || {},
      colors: edgeRoutingRef.current.colors || {},
    };
    if (
      edgeRoutingRef.current.defaultStyle === next.defaultStyle &&
      !Object.keys(edgeRoutingRef.current.overrides || {}).length
    ) return;
    captureDiagramHistoryCheckpoint();
    edgeRoutingRef.current = next;
    setEdgeRouting(next);
    rebuildEdgesWithRouting(next);
  }, [captureDiagramHistoryCheckpoint, rebuildEdgesWithRouting]);
  const toggleHighlightedEdgeRoutingStyle = useCallback(() => {
    if (!highlightedRoutingTargetKey) return;
    captureDiagramHistoryCheckpoint();
    const nextStyle = highlightedRoutingStyle === EDGE_ROUTING_STYLES.RECTANGULAR
      ? EDGE_ROUTING_STYLES.BEZIER
      : EDGE_ROUTING_STYLES.RECTANGULAR;
    setEdgeRouting((current) => {
      const next = {
        defaultStyle: normalizeEdgeRoutingStyle(current.defaultStyle),
        overrides: {
          ...(current.overrides || {}),
          [highlightedRoutingTargetKey]: nextStyle,
        },
        manualRoutes: current.manualRoutes || {},
      };
      edgeRoutingRef.current = next;
      rebuildEdgesWithRouting(next);
      return next;
    });
  }, [captureDiagramHistoryCheckpoint, highlightedRoutingStyle, highlightedRoutingTargetKey, rebuildEdgesWithRouting]);
  const resetHighlightedManualRoute = useCallback(() => {
    if (!highlightedRoutingTargetKey || !edgeRoutingRef.current.manualRoutes?.[highlightedRoutingTargetKey]) return;
    captureDiagramHistoryCheckpoint();
    const manualRoutes = { ...(edgeRoutingRef.current.manualRoutes || {}) };
    delete manualRoutes[highlightedRoutingTargetKey];
    const next = { ...edgeRoutingRef.current, manualRoutes };
    edgeRoutingRef.current = next;
    setEdgeRouting(next);
    rebuildEdgesWithRouting(next);
  }, [captureDiagramHistoryCheckpoint, highlightedRoutingTargetKey, rebuildEdgesWithRouting]);

  const fitDiagramToView = useCallback(() => {
    try {
      fitView({ padding: 0.2, duration: 400, includeHiddenNodes: true });
    } catch {}
  }, [fitView]);

  const refreshDiagramRoutes = useCallback(() => {
    refreshEdgesFromNodes(getNodes());
  }, [getNodes, refreshEdgesFromNodes]);

  const clearDiagramSelection = useCallback(() => {
    setSelectedNodeIds([]);
    setHighlightedEdgeId(null);
    setContextMenu(null);
    setNodes((currentNodes) => currentNodes.map((node) => (
      node.selected ? { ...node, selected: false } : node
    )));
    setEdges((currentEdges) => currentEdges.map((edge) => (
      edge.selected ? { ...edge, selected: false } : edge
    )));
  }, [setEdges, setNodes]);

  const selectAllFunctionNodes = useCallback(() => {
    const functionNodeIds = getNodes()
      .filter((node) => node.type !== 'groupBox' && node.type !== 'note')
      .map((node) => node.id);
    setSelectedNodeIds(functionNodeIds);
    setHighlightedEdgeId(null);
    setNodes((currentNodes) => currentNodes.map((node) => ({
      ...node,
      selected: functionNodeIds.includes(node.id),
    })));
    setEdges((currentEdges) => currentEdges.map((edge) => (
      edge.selected ? { ...edge, selected: false } : edge
    )));
  }, [getNodes, setEdges, setNodes]);

  const toolSectionLabelStyle = {
    margin: '6px 2px 2px',
    color: "var(--muted)",
    fontSize: 10,
    fontWeight: 800,
    letterSpacing: 0,
    textTransform: 'uppercase',
  };
  const toolGridStyle = {
    display: 'grid',
    gridTemplateColumns: 'repeat(3, 32px)',
    gap: 6,
  };
  const toolButtonStyle = ({ active = false, disabled = false, tone = BRAND.blue } = {}) => ({
    width: 32,
    height: 32,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
    border: `1px solid ${disabled ? "rgb(var(--x-text) / 0.12)" : rgba(tone, active ? 0.8 : 0.32)}`,
    background: disabled ? "var(--panel)" : active ? (tone === BRAND.purple ? "var(--action-purple)" : tone === BRAND.yellow ? "var(--action-yellow)" : "var(--action)") : "var(--card)",
    color: disabled ? "rgb(var(--x-text) / 0.34)" : active ? 'white' : (tone === BRAND.yellow ? 'var(--warning-text)' : 'var(--link)'),
    fontWeight: 800,
    fontSize: 13,
    lineHeight: 1,
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.62 : 1,
  });
  const toolCategoryButtonStyle = ({ active = false } = {}) => ({
    width: 30,
    height: 30,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
    border: `1px solid ${active ? rgba(BRAND.blue, 0.6) : "rgb(var(--x-text) / 0.12)"}`,
    background: active ? "var(--info-bg)" : "var(--card)",
    color: active ? "var(--link)" : "rgb(var(--x-text) / 0.68)",
    fontWeight: 900,
    fontSize: 13,
    cursor: 'pointer',
  });
  const toolCategories = [
    { id: 'history', label: 'History', icon: '↶' },
    { id: 'create', label: 'Create', icon: '+' },
    { id: 'view', label: 'View', icon: '⌕' },
    { id: 'select', label: 'Select', icon: '◎' },
    { id: 'layout', label: 'Layout', icon: '↱' },
    { id: 'aggregate', label: 'Aggregate', icon: '↔' },
    { id: 'route', label: 'Route', icon: 'R' },
    { id: 'export', label: 'Export', icon: '⇩' },
  ].filter(category => !layoutOnly || !['create', 'export'].includes(category.id));
  const openCanvasToolSection = (sectionId) => {
    if (canvasToolbarCollapsed) {
      setActiveCanvasToolSection(sectionId);
      setCanvasToolbarCollapsed(false);
    }
  };
  const renderCanvasToolSection = (sectionId = activeCanvasToolSection) => {
    if (sectionId === 'history') {
      const canUndo = diagramHistoryCounts.undo > 0;
      const canRedo = diagramHistoryCounts.redo > 0;
      return (
        <>
          <div style={toolSectionLabelStyle}>History</div>
          <div style={toolGridStyle}>
            <button type="button" onClick={undoDiagramChange} title="Undo last diagram change" disabled={!canUndo} style={toolButtonStyle({ active: canUndo, disabled: !canUndo })}>↶</button>
            <button type="button" onClick={redoDiagramChange} title="Redo diagram change" disabled={!canRedo} style={toolButtonStyle({ active: canRedo, disabled: !canRedo, tone: BRAND.purple })}>↷</button>
          </div>
        </>
      );
    }
    if (sectionId === 'view') {
      return (
        <>
          <div style={toolSectionLabelStyle}>View</div>
          <div style={toolGridStyle}>
            <button type="button" onClick={fitDiagramToView} title="Fit entire diagram to view" style={toolButtonStyle({ active: true })}>□</button>
            <button type="button" onClick={refreshDiagramRoutes} title="Refresh edge routes from current node positions" style={toolButtonStyle({ tone: BRAND.purple })}>⟳</button>
          </div>
        </>
      );
    }
    if (sectionId === 'select') {
      const hasSelection = selectedNodeIds.length > 0 || Boolean(highlightedEdgeId);
      return (
        <>
          <div style={toolSectionLabelStyle}>Select</div>
          <div style={toolGridStyle}>
            <button type="button" onClick={selectAllFunctionNodes} title="Select all function nodes" disabled={!nodes.some((node) => node.type !== 'groupBox' && node.type !== 'note')} style={toolButtonStyle({ disabled: !nodes.some((node) => node.type !== 'groupBox' && node.type !== 'note') })}>◎</button>
            <button type="button" onClick={clearDiagramSelection} title="Clear node selection and edge highlight" disabled={!hasSelection} style={toolButtonStyle({ disabled: !hasSelection, tone: BRAND.purple })}>×</button>
          </div>
        </>
      );
    }
    if (sectionId === 'layout') {
      return (
        <>
          <div style={toolSectionLabelStyle}>Layout</div>
          <div style={toolGridStyle}>
            <button type="button" onClick={ungroupSelectedNodes} disabled={!canUngroupSelected} title="Ungroup selected nodes" style={toolButtonStyle({ disabled: !canUngroupSelected, tone: BRAND.purple })}>↱</button>
            <button type="button" onClick={runCleanAndSpread} title="Auto arrange" style={toolButtonStyle({ active: true })}>⚡</button>
            <button type="button" onClick={() => runCleanAndSpread({ applyInitialEdgeDefaults: true })} title="Clean layout and restore default rectangular bidirectional routing" style={toolButtonStyle({ tone: BRAND.purple })}>↔</button>
          </div>
        </>
      );
    }
    if (sectionId === 'aggregate') {
      return (
        <>
          <div style={toolSectionLabelStyle}>Aggregate</div>
          <div style={toolGridStyle}>
            <button type="button" onClick={toggleAggregateAllEdges} title={edgeAggregation.aggregateAll ? 'Expand directional edge bundles' : 'Aggregate repeated directional edges'} disabled={!multiEdgePairCount} style={toolButtonStyle({ active: edgeAggregation.aggregateAll, disabled: !multiEdgePairCount, tone: BRAND.purple })}>→</button>
            <button type="button" onClick={toggleHighlightedEdgePairAggregation} title="Aggregate or expand the selected directional pair" disabled={!canToggleHighlightedPair} style={toolButtonStyle({ active: highlightedPairAggregated, disabled: !canToggleHighlightedPair })}>⇄</button>
            <button type="button" onClick={toggleAggregateAllBidirectionalEdges} title={edgeAggregation.aggregateBidirectionalAll ? 'Expand all bidirectional bundles' : 'Aggregate all traffic between node pairs regardless of direction'} disabled={!multiBidirectionalEdgePairCount} style={toolButtonStyle({ active: edgeAggregation.aggregateBidirectionalAll, disabled: !multiBidirectionalEdgePairCount, tone: BRAND.purple })}>↔</button>
            <button type="button" onClick={toggleHighlightedBidirectionalEdgePairAggregation} title="Aggregate or expand selected bidirectional node pair" disabled={!canToggleHighlightedBidirectionalPair} style={toolButtonStyle({ active: highlightedBidirectionalPairAggregated, disabled: !canToggleHighlightedBidirectionalPair })}>⟷</button>
          </div>
        </>
      );
    }
    if (sectionId === 'route') {
      return (
        <>
          <div style={toolSectionLabelStyle}>Route</div>
          <div style={toolGridStyle}>
            <button type="button" onClick={() => setAllEdgeRoutingStyle(EDGE_ROUTING_STYLES.BEZIER)} title="Set all edges to Bezier routing" style={toolButtonStyle({ active: edgeRouting.defaultStyle === EDGE_ROUTING_STYLES.BEZIER && !Object.keys(edgeRouting.overrides || {}).length })}>B</button>
            <button type="button" onClick={() => setAllEdgeRoutingStyle(EDGE_ROUTING_STYLES.RECTANGULAR)} title="Set all edges to rectangular routing" style={toolButtonStyle({ active: edgeRouting.defaultStyle === EDGE_ROUTING_STYLES.RECTANGULAR && !Object.keys(edgeRouting.overrides || {}).length })}>R</button>
            <button type="button" onClick={toggleHighlightedEdgeRoutingStyle} title="Toggle routing for selected edge or bundle" disabled={!highlightedRoutingTargetKey} style={toolButtonStyle({ active: Boolean(highlightedRoutingTargetKey), disabled: !highlightedRoutingTargetKey, tone: BRAND.purple })}>{highlightedRoutingStyle === EDGE_ROUTING_STYLES.RECTANGULAR ? 'B' : 'R'}</button>
            <button type="button" onClick={resetHighlightedManualRoute} title="Reset selected edge to automatic routing" disabled={!highlightedRoutingTargetKey || !edgeRouting.manualRoutes?.[highlightedRoutingTargetKey]} style={toolButtonStyle({ disabled: !highlightedRoutingTargetKey || !edgeRouting.manualRoutes?.[highlightedRoutingTargetKey], tone: BRAND.purple })}>↺</button>
          </div>
        </>
      );
    }
    if (sectionId === 'export') {
      return (
        <>
          <div style={toolSectionLabelStyle}>Export</div>
          <div style={toolGridStyle}>
            <button type="button" onClick={exportDiagramXml} title="Export XML" style={toolButtonStyle({ active: true })}>X</button>
            <button type="button" onClick={exportDiagramJson} title="Export JSON" style={toolButtonStyle({ active: true })}>J</button>
          </div>
        </>
      );
    }
    return (
      <>
        <div style={toolSectionLabelStyle}>Create</div>
        <div style={toolGridStyle}>
          <button type="button" {...toolbarDragProps('function')} onClick={() => addManualDiagramNode()} title="Add node" style={toolButtonStyle({ active: true })}>+</button>
          <button type="button" {...toolbarDragProps('subsystem')} onClick={() => createGroupBox()} title="Group selected nodes" style={toolButtonStyle({ active: true, tone: BRAND.purple })}>□</button>
          <button type="button" {...toolbarDragProps('system')} onClick={() => createSystemBox()} title="Add system (group selected functions or subsystems)" aria-label="Add system" style={toolButtonStyle({ active: true, tone: BRAND.purple })}>▣</button>
          <button type="button" {...toolbarDragProps('note')} onClick={() => addNoteNode()} title="Add note" style={toolButtonStyle({ tone: BRAND.yellow })}>📝</button>
          <button
            type="button"
            onClick={() => openCommentComposer(selectedCommentTarget)}
            disabled={!selectedCommentTarget}
            title={selectedCommentTarget ? `Add comment to ${selectedCommentTarget.targetLabel}` : 'Select one node or edge to add a comment'}
            style={toolButtonStyle({ active: Boolean(selectedCommentTarget), disabled: !selectedCommentTarget, tone: BRAND.purple })}
          >
            💬
          </button>
        </div>
      </>
    );
  };
  const renderAllCanvasToolSections = () => (
    <>
      {toolCategories.map((category, index) => (
        <React.Fragment key={category.id}>
          {index > 0 && <div style={{ height: 1, background: "rgb(var(--x-text) / 0.08)", margin: '2px 0' }} />}
          {renderCanvasToolSection(category.id)}
        </React.Fragment>
      ))}
    </>
  );

  /* Render */
  return (
    <div ref={diagramHostRef} className="project-functional-diagram" style={{ width: '100%', height: '100%', minHeight: 0, position: 'relative' }}>
      {/* 🧠 Canvas */}
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          minWidth: 0,
          gap: 8,
        }}
      >
        {!readOnly && <div
          style={{
            position: 'relative',
            flex: `0 0 ${canvasToolbarCollapsed ? 36 : 128}px`,
            zIndex: 5,
            width: canvasToolbarCollapsed ? 36 : 128,
            minWidth: canvasToolbarCollapsed ? 36 : 128,
            height: '100%',
            pointerEvents: 'auto',
            transition: 'width 160ms ease, min-width 160ms ease, flex-basis 160ms ease',
            border: "1px solid rgb(var(--x-text) / 0.12)",
            borderRadius: 8,
            background: "var(--card)",
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              height: '100%',
              background: "var(--card)",
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <button
              type="button"
              onClick={() => setCanvasToolbarCollapsed((value) => !value)}
              title={canvasToolbarCollapsed ? 'Show canvas tools' : 'Hide canvas tools'}
              aria-label={canvasToolbarCollapsed ? 'Show canvas tools' : 'Hide canvas tools'}
              style={{
                height: 34,
                border: 0,
                borderBottom: canvasToolbarCollapsed ? 0 : "1px solid rgb(var(--x-text) / 0.08)",
                background: canvasToolbarCollapsed ? "var(--action)" : "var(--panel)",
                color: canvasToolbarCollapsed ? 'white' : "var(--text)",
                fontWeight: 900,
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              {canvasToolbarCollapsed ? '›' : '‹ Tools'}
            </button>
            <div
              style={{
                flex: '1 1 auto',
                minHeight: 0,
                overflowY: 'auto',
                padding: canvasToolbarCollapsed ? '8px 3px' : 8,
                display: 'grid',
                gap: 6,
                alignContent: 'start',
              }}
            >
              {canvasToolbarCollapsed ? (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr',
                    gap: 5,
                    justifyContent: 'center',
                  }}
                >
                  {toolCategories.map((category) => (
                    <button
                      key={category.id}
                      type="button"
                      title={category.label}
                      aria-label={category.label}
                      onClick={() => openCanvasToolSection(category.id)}
                      style={toolCategoryButtonStyle({ active: false })}
                    >
                      {category.icon}
                    </button>
                  ))}
                </div>
              ) : renderAllCanvasToolSections()}
            </div>
          </div>
        </div>}
        <div
          ref={flowCanvasHostRef}
          onDragOver={(readOnly || layoutOnly) ? undefined : onToolbarDragOver}
          onDrop={(readOnly || layoutOnly) ? undefined : onToolbarDrop}
          style={{
            position: 'relative',
            flex: '1 1 auto',
            minWidth: 0,
            height: '100%',
            border: `2px solid ${BRAND.blue}`,
            borderRadius: 8,
            overflow: 'hidden',
          }}
        >
        {activeInterface && <div role="status" style={{position:'absolute', top:8, left:'50%', transform:'translateX(-50%)',
          zIndex:10, maxWidth:'92%', padding:'6px 12px', background:'var(--card)', color:'var(--text)',
          border:'1px solid var(--link)', borderRadius:8, fontSize:13, pointerEvents:'none'}}>
          <strong>{nodeLabels?.[activeInterface.source]} {activeInterface.data?.bidirectionalAggregated ? '↔' : '→'} {nodeLabels?.[activeInterface.target]}</strong>
          <div>{activeInterface.label}</div>
        </div>}
        <ReactFlow
          onEdgeMouseEnter={denseOverview ? (_,edge) => setHoveredInterface(edge.id) : undefined}
          onEdgeMouseLeave={denseOverview ? () => setHoveredInterface(null) : undefined}
          onDragOver={(readOnly || layoutOnly) ? undefined : onToolbarDragOver}
          onDrop={(readOnly || layoutOnly) ? undefined : onToolbarDrop}
          style={{ visibility: initialLayoutReady ? 'visible' : 'hidden' }}
          defaultViewport={savedViewport || { x: 0, y: 0, zoom: 1 }}
          onMoveStart={handleViewportMoveStart}
          onMove={handleViewportMove}
          onMoveEnd={(_event, viewport) => {
            handleViewportMoveEnd(_event);
            try { storage.setItem(storageKey + ':viewport:v1', JSON.stringify(viewport)); } catch {}
          }}
          nodes={renderNodes}
          edges={viewEdges}
          elevateEdgesOnSelect={false}
          onInit={(instance) => {
            if (subsystemEndpoints || savedViewport) return;
            setTimeout(() => {
              try {
                instance.fitView({ padding: 0.2, includeHiddenNodes: true });
              } catch {}
            }, 0);
          }}
          
          defaultEdgeOptions={{
            type: edgeTypeForRoutingStyle(edgeRouting.defaultStyle),
            markerEnd: { type: MarkerType.ArrowClosed, width: ARROW_SIZE, height: ARROW_SIZE, color: BRAND.blue },
          }}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={readOnly || layoutOnly ? undefined : onConnect}
          onEdgeUpdateStart={readOnly || layoutOnly ? undefined : onEdgeUpdateStart}
          onEdgeUpdate={readOnly || layoutOnly ? undefined : onEdgeUpdate}
          onEdgeUpdateEnd={readOnly || layoutOnly ? undefined : onEdgeUpdateEnd}
          onEdgeClick={(evt, edge) => {
            onInspectElement?.({ type: 'edge', id: edge.id, data: edge.data });
            setHighlightedEdgeId(edge.id);
            setEdges((allEdges) => allEdges.map((candidate) => ({ ...candidate, selected: candidate.id === edge.id })));
          }}
          onPaneClick={() => {
            setHighlightedEdgeId(null);
            setEdges(clearEdgeSelection);
            setContextMenu(null);
          }}
          onPaneContextMenu={(event) => {
            event.preventDefault();
            setContextMenu(null);
          }}
          onNodeClick={(_event, node) => {
            onInspectElement?.({ type: 'node', id: node.id });
            setHighlightedEdgeId(null);
            setEdges(clearEdgeSelection);
            setContextMenu(null);
          }}
          onNodeContextMenu={(event, node) => {
            if (readOnly || layoutOnly) { event.preventDefault(); return; }
            event.preventDefault();
            event.stopPropagation();
            const selected = selectedNodeIds.length ? selectedNodeIds : [node.id];
            const eligible = selected.filter((id) => !isSystemGroup(groupBoxes.find(box => box.id === id)));
            const bounds = diagramHostRef.current?.getBoundingClientRect();
            setContextMenu({
              x: event.clientX - (bounds?.left || 0),
              y: event.clientY - (bounds?.top || 0),
              targetType: 'node',
              targetId: node.id,
              targetLabel: String(node.data?.label || node.id),
              nodeIds: eligible,
            });
          }}
          onEdgeContextMenu={(event, edge) => {
            if (readOnly || layoutOnly) { event.preventDefault(); return; }
            event.preventDefault();
            event.stopPropagation();
            setHighlightedEdgeId(edge.id);
            const bounds = diagramHostRef.current?.getBoundingClientRect();
            setContextMenu({
              x: event.clientX - (bounds?.left || 0),
              y: event.clientY - (bounds?.top || 0),
              targetType: 'edge',
              targetId: edge.id,
              targetLabel: String(edge.data?.baseLabel || edge.data?.summary || 'Selected edge'),
              nodeIds: [],
            });
          }}
          onSelectionChange={({ nodes: selectedNodes }) => {
            const ids = (selectedNodes || []).map(node => node.id);
            setSelectedNodeIds(previous => previous.length === ids.length && previous.every((id, index) => id === ids[index]) ? previous : ids);
          }}
          selectionOnDrag
          multiSelectionKeyCode={['Meta', 'Control', 'Shift']}
          nodesDraggable={!readOnly}
          nodesConnectable={!readOnly && !layoutOnly}
          edgesUpdatable={!readOnly && !layoutOnly}
          deleteKeyCode={readOnly || layoutOnly ? null : 'Backspace'}
          connectionMode={ConnectionMode.Loose}
          onConnectStart={readOnly || layoutOnly ? undefined : onConnectStartLoose}
          onConnectEnd={readOnly || layoutOnly ? undefined : onConnectEndLoose}
          minZoom={THEME.canvas.minZoom}
          maxZoom={THEME.canvas.maxZoom}
          panOnScroll
          panOnScrollMode="free"
          zoomOnScroll={false}
          preventScrolling
          proOptions={{ hideAttribution: true }}
          onNodeDoubleClick={(event, node) => {
            if (readOnly || layoutOnly) { event.preventDefault(); return; }
            event.preventDefault();
            event.stopPropagation();
            clearBrowserTextSelection();
            const rowDetails = node.type === 'groupBox' || node.type === 'note'
              ? null
              : getFunctionalNodeDetails(
                buildFunctionalNodeDetails(rows),
                node.data?.label || node.id.replace(/^n:/, '')
              );
            setEditModal({
              type: 'node',
              id: node.id,
              nodeType: node.type || 'bidirectional',
              label: node.data.label || '',
              description: node.data.description || rowDetails?.description || '',
              color: node.data.brandColor || (node.type === 'groupBox' ? BRAND.purple : node.type === 'note' ? BRAND.yellow : BRAND.blue),
            });
            requestAnimationFrame(clearBrowserTextSelection);
          }}
          onEdgeDoubleClick={(event, edge) => {
            if (readOnly || layoutOnly) { event.preventDefault(); return; }
            event.preventDefault();
            event.stopPropagation();
            clearBrowserTextSelection();
            setEditModal({
              type: 'edge',
              id: edge.id,
              label: edge.data?.baseLabel || edge.label || '',
              description: edge.data?.description || edge.data?.summary || '',
              color: edge.style?.stroke || (edge.data?.aggregated ? BRAND.purple : BRAND.blue),
              originalColor: edge.style?.stroke || (edge.data?.aggregated ? BRAND.purple : BRAND.blue),
              data: edge.data || {},
              aggregated: Boolean(edge.data?.aggregated),
            });
            requestAnimationFrame(clearBrowserTextSelection);
          }}
          onDoubleClick={(event) => {
            if (readOnly || layoutOnly) return;
            const isInside = event.target.closest('.react-flow__node, .react-flow__edge, .react-flow__edge-label');
            if (isInside) return;
          
            const bounds = flowCanvasHostRef.current?.getBoundingClientRect();
            const position = nearestFreePosition(
              { x: event.clientX - (bounds?.left || 0), y: event.clientY - (bounds?.top || 0) },
              getNodes()
            );
          
            const existing = collectExistingLabels(getNodes(), rows);
            const label = makeUniqueNewLabel(existing);   // guarantees unique "new: N"
            const rfId = nodeIdForFunction(label);
          
            const newNode = {
              id: rfId,
              type: 'bidirectional',
              position,
              data: { label, brandColor: BRAND.purple, brandTint: rgba(BRAND.purple, 0.08) },
            };
          
            setNodes((nds) => [...nds, newNode]);
            canvasCreatedFunctionNodeIdsRef.current.add(rfId);
            posRef.current.set(rfId, { position: newNode.position, parentId: null });
            persistSoon();
          }}
	          onNodeDragStart={(event, node) => {
	            if (node?.id) captureDiagramHistoryCheckpoint();
              const current = getNodes();
              const ids = node.selected ? current.filter(item => item.selected).map(item => item.id) : [node.id];
              if (!ids.includes(node.id)) ids.push(node.id);
              manualDragRef.current = { ids, transfer: Boolean(event?.altKey), canDrop: !node.parentNode || Boolean(event?.altKey) };
              if (event?.altKey) {
                setNodes(all => all.map(item => ids.includes(item.id) ? { ...item, extent: undefined } : item));
              }
	            if (node?.type === 'groupBox') {
	              const startBox = groupBoxesRef.current.find((box) => box.id === node.id);
	              if (!startBox) return;
	              groupDragRef.current = {
	                groupId: node.id,
	                startPosition: { ...startBox.position },
	              };
	            }
	            if (node?.parentNode) {
	              const bounds = flowCanvasHostRef.current?.getBoundingClientRect();
	              const clientX = Number(event?.clientX ?? event?.nativeEvent?.clientX);
	              const clientY = Number(event?.clientY ?? event?.nativeEvent?.clientY);
	              const pointerPosition = bounds && Number.isFinite(clientX) && Number.isFinite(clientY)
	                ? project({ x: clientX - bounds.left, y: clientY - bounds.top })
	                : null;
	              const currentNodes = getNodes();
	              const byId = new Map(currentNodes.map((entry) => [entry.id, entry]));
	              const absolutePosition = node.positionAbsolute || getNodeAbsolutePosition(node, byId);
	              childDragRef.current = {
	                nodeId: node.id,
	                parentId: node.parentNode,
	                position: { ...(node.position || { x: GROUP.padX, y: GROUP.padTop }) },
	                pointerOffset: pointerPosition
	                  ? {
	                      x: pointerPosition.x - absolutePosition.x,
	                      y: pointerPosition.y - absolutePosition.y,
	                    }
	                  : null,
	              };
	            }
	          }}
	          onNodeDrag={(event, node) => {
              if (manualDragRef.current?.canDrop) {
                const target = getManualDragTarget(event, node);
                setManualDropLabel(target ? `Drop into ${target.label}` : manualDragRef.current.transfer ? 'Drop outside containers' : null);
              }
              if (manualDragRef.current?.transfer) return;
	            if (node?.parentNode || node?.type !== 'groupBox') expandGroupWhileDraggingChild(event, node);
	          }}
	          onNodeDragStop={(event, node) => {
              const drag = manualDragRef.current;
              const target = drag?.canDrop ? getManualDragTarget(event, node) : null;
              manualDragRef.current = null;
              setManualDropLabel(null);
              if (drag?.canDrop && (target?.id !== node.parentNode) && (target || (drag.transfer && node.parentNode))) {
                groupDragRef.current = null;
                childDragRef.current = null;
                const current = getNodes().map(item => item.id === node.id ? node : item);
                applySystemMembership(drag.ids, target?.id || null, current);
                setTimeout(() => settleSystemOverlaps(), 0);
                return;
              }
              if (drag?.transfer) setNodes(all => all.map(item => drag.ids.includes(item.id)
                ? { ...item, extent: item.parentNode ? 'parent' : undefined } : item));
	            if (node?.id && node?.position) {
              if (node.type === 'groupBox') {
                const activeGroupDrag = groupDragRef.current?.groupId === node.id
                  ? groupDragRef.current
                  : null;

                const finalPosition = childDragRef.current?.nodeId === node.id ? childDragRef.current.position : node.position;
                setGroupBoxes((currentBoxes) => {
                  const baseBoxes = groupBoxesRef.current.length ? groupBoxesRef.current : currentBoxes;
                  let nextBoxes = baseBoxes.map((box) => (
                    box.id === node.id ? { ...box, position: { ...finalPosition } } : box
                  ));
                  if (node.parentNode) {
                    nextBoxes = fitSystemAncestors(getNodes(), nextBoxes, node.parentNode, { ...GROUP, nodeWidth: NODE_LAYOUT.w, nodeHeight: NODE_LAYOUT.h });
                    setNodes(nds => applyGroupGeometry(nds, nextBoxes));
                  }
                  persistGroupsSoon(nextBoxes);
                  return nextBoxes;
                });

                if (activeGroupDrag) groupDragRef.current = null;
                setTimeout(() => refreshEdgesFromNodes(getNodes()), 0);
              } else {
	              // A position drag is presentation-only. Keep ownership, grouping,
	              // group bounds, and every other node exactly as they were.
	              posRef.current.set(node.id, {
                  ...posRef.current.get(node.id),
	                position: { ...node.position },
	                parentId: node.parentNode || null,
	              });
	              }
	              persistSoon();
	              savePositions(storageKey, posRef.current);
	              childDragRef.current = null;
              setTimeout(() => {
                if (!settleSystemOverlaps()) refreshEdgesFromNodes(getNodes());
              }, 0);
            }
          }}
        >
          <Background variant="dots" gap={18} size={1} color="var(--canvas-grid)" />
          <Controls showInteractive={false} position="bottom-right" />
        </ReactFlow>
        {manualDropLabel && <div role="status" style={{ position:'absolute',top:12,left:12,padding:'8px 12px',background:"var(--selected)",color:'#4338ca',borderRadius:8,pointerEvents:'none',zIndex:20 }}>{manualDropLabel}</div>}
        </div>
      </div>

      {contextMenu && (
        <div
          style={{
            position: 'absolute',
            left: contextMenu.x,
            top: contextMenu.y,
            zIndex: 30,
            background: "var(--card)",
            border: "1px solid rgb(var(--x-text) / 0.12)",
            borderRadius: 10,
            boxShadow: '0 10px 28px rgba(15,15,18,0.18)',
            minWidth: 220,
            overflow: 'hidden',
          }}
          onMouseLeave={() => setContextMenu(null)}
        >
          <button
            onClick={() => openCommentComposer(contextMenu)}
            style={{ display: 'block', width: '100%', textAlign: 'left', padding: '10px 12px', fontSize: 13, fontWeight: 700, color: "var(--link)", background: "var(--card)", border: 'none', cursor: 'pointer' }}
          >
            💬 Add comment
          </button>
          {contextMenu.targetType === 'node' && contextMenu.nodeIds?.length > 0 && groupBoxes.length > 0 && (
            <>
              <div style={{ padding: '8px 10px', fontSize: 12, fontWeight: 700, borderTop: "1px solid rgb(var(--x-text) / 0.08)", borderBottom: "1px solid rgb(var(--x-text) / 0.08)" }}>
                Add Selected Nodes To Group
              </div>
              {groupBoxes.filter(box => contextMenu.nodeIds.some(id => canContainElement(box, getNodes().find(node => node.id === id), groupBoxes))).map((box) => (
                <button
                  key={box.id}
                  onClick={() => assignNodesToGroup(contextMenu.nodeIds, box.id)}
                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', fontSize: 13, background: "var(--card)", border: 'none', cursor: 'pointer' }}
                >
                  {box.label}{isSystemGroup(box) ? ' (System)' : ''}
                </button>
              ))}
              <button
                onClick={() => ungroupNodes(contextMenu.nodeIds)}
                style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', fontSize: 13, background: "var(--card)", border: 'none', borderTop: "1px solid rgb(var(--x-text) / 0.08)", cursor: 'pointer' }}
              >
                Remove From Group
              </button>
            </>
          )}
        </div>
      )}

      {commentModal && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 45,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
            background: "var(--overlay)",
          }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setCommentModal(null);
          }}
        >
          <div style={{ width: 'min(560px, 94%)', maxHeight: '82%', display: 'flex', flexDirection: 'column', overflow: 'hidden', borderRadius: 14, border: "1px solid rgb(var(--x-text) / 0.12)", background: "var(--card)", boxShadow: '0 22px 60px rgba(15,15,18,0.24)' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, padding: '16px 18px', borderBottom: "1px solid rgb(var(--x-text) / 0.1)" }}>
              <div>
                <div style={{ fontSize: 16, fontWeight: 800, color: "var(--text)" }}>Comments</div>
                <div style={{ marginTop: 3, fontSize: 12, color: "var(--muted)" }}>
                  {commentModal.targetType === 'edge' ? 'Edge' : 'Node'} · {commentModal.targetLabel}
                </div>
              </div>
              <button type="button" onClick={() => setCommentModal(null)} aria-label="Close comments" style={{ border: 'none', background: 'transparent', fontSize: 22, lineHeight: 1, color: "var(--muted)", cursor: 'pointer' }}>×</button>
            </div>

            <div style={{ minHeight: 0, overflowY: 'auto', padding: '14px 18px' }}>
              {commentsForDiagramTarget(comments, commentModal.targetType, commentModal.targetId).length > 0 ? (
                <div style={{ display: 'grid', gap: 8, marginBottom: 14 }}>
                  {commentsForDiagramTarget(comments, commentModal.targetType, commentModal.targetId).map((comment) => (
                    <div key={comment.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: 10, borderRadius: 9, border: "1px solid var(--border)", background: "var(--panel)" }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 13, lineHeight: 1.45, color: "var(--text)" }}>{comment.text}</div>
                        <div style={{ marginTop: 5, fontSize: 10, color: "var(--muted-2)" }}>{new Date(comment.createdAt).toLocaleString()}</div>
                      </div>
                      <button type="button" onClick={() => deleteDiagramComment(comment.id)} title="Delete comment" aria-label="Delete comment" style={{ border: 'none', background: 'transparent', color: "var(--danger-text)", cursor: 'pointer', fontSize: 16 }}>×</button>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ marginBottom: 12, fontSize: 13, color: "var(--muted)" }}>No comments yet.</div>
              )}

              <label htmlFor="diagram-comment-draft" style={{ display: 'block', marginBottom: 6, fontSize: 12, fontWeight: 700, color: "var(--text)" }}>Add a comment</label>
              <textarea
                id="diagram-comment-draft"
                autoFocus
                value={commentModal.draft}
                onChange={(event) => setCommentModal((current) => current ? { ...current, draft: event.target.value } : current)}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') saveCommentDraft();
                }}
                placeholder="Enter review feedback, a question, or an engineering note…"
                style={{ width: '100%', minHeight: 110, resize: 'vertical', borderRadius: 9, border: "1px solid var(--border-strong)", padding: 10, fontSize: 13, lineHeight: 1.45, outline: 'none' }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 18px', borderTop: "1px solid rgb(var(--x-text) / 0.1)" }}>
              <button type="button" onClick={() => setCommentModal(null)} style={{ padding: '8px 12px', borderRadius: 8, border: "1px solid var(--border-strong)", background: "var(--card)", color: "var(--text)", cursor: 'pointer' }}>Close</button>
              <button
                type="button"
                onClick={saveCommentDraft}
                disabled={!String(commentModal.draft || '').trim()}
                style={{ padding: '8px 13px', borderRadius: 8, border: 'none', background: "var(--brand-purple-action)", color: '#fff', fontWeight: 700, cursor: String(commentModal.draft || '').trim() ? 'pointer' : 'not-allowed', opacity: String(commentModal.draft || '').trim() ? 1 : 0.5 }}
              >
                Add comment
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ✏️ Edit Modal */}
      {editModal && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 100,
            background: "var(--overlay)",
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setEditModal(null);
          }}
        >
          <div
            style={{
              background: "var(--card)",
              border: '1px solid rgba(0,0,0,0.1)',
              borderRadius: 12,
              width: 'min(860px, calc(100% - 32px))',
              maxHeight: 'calc(100% - 48px)',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 12px 28px rgba(0,0,0,0.18)',
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onMouseUp={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                padding: 20,
                overflowY: 'auto',
                flex: '1 1 auto',
                minHeight: 0,
              }}
            >
            <h3 style={{ marginBottom: 10 }}>
              Edit {editModal.type === 'node' ? 'Node' : editModal.aggregated ? 'Aggregated Edge' : 'Edge'}
            </h3>
            <label style={{ display: 'block', marginBottom: 8 }}>
              Label:
              <input
                type="text"
                value={editModal.label}
                onChange={(e) => setEditModal((m) => ({ ...m, label: e.target.value }))}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onMouseUp={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                style={{ width: '100%', marginTop: 4, padding: 8, borderRadius: 8, border: '1px solid #ddd' }}
              />
            </label>
            <label style={{ display: 'block' }}>
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span>Description:</span>
                {!(editModal.type === 'node' && (editModal.id.startsWith('note:') || editModal.nodeType === 'note')) && (
                  <button
                    type="button"
                    onClick={regenerateEditDescription}
                    disabled={Boolean(editModal.regeneratingDescription)}
                    title="Regenerate description with AI"
                    aria-label="Regenerate description with AI"
                    style={{
                      width: 28,
                      height: 28,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: 8,
                      border: '1px solid rgba(122,55,255,0.28)',
                      background: editModal.regeneratingDescription ? "var(--inset)" : "var(--selected)",
                      color: "var(--link)",
                      cursor: editModal.regeneratingDescription ? 'wait' : 'pointer',
                      fontSize: 16,
                      lineHeight: 1,
                      boxShadow: '0 2px 8px rgba(122,55,255,0.12)',
                    }}
                  >
                    {editModal.regeneratingDescription ? '…' : '✦'}
                  </button>
                )}
              </span>
              <textarea
                value={editModal.description}
                onChange={(e) => setEditModal((m) => ({ ...m, description: e.target.value }))}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onMouseUp={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                style={{ width: '100%', marginTop: 4, padding: 8, borderRadius: 8, border: '1px solid #ddd' }}
                rows={4}
              />
            </label>
            {editModal.saveError && <div role="alert" style={{ marginTop: 6, color: "var(--danger-text)" }}>{editModal.saveError}</div>}
            {editModal.descriptionError && (
              <div role="alert" style={{ marginTop: 6, fontSize: 12, color: "var(--danger-text)" }}>
                {editModal.descriptionError}
              </div>
            )}
            {(
              <div style={{ marginTop: 12 }}>
                <div style={{ fontSize: 14, marginBottom: 6 }}>Color:</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                  {EDIT_COLOR_PRESETS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setEditModal((m) => ({ ...m, color }))}
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 999,
                        border: editModal.color === color ? `2px solid ${BRAND.dark}` : "1px solid rgb(var(--x-text) / 0.15)",
                        background: color,
                        cursor: 'pointer',
                        boxShadow: editModal.color === color ? '0 0 0 2px rgba(15,15,18,0.08)' : 'none',
                      }}
                      aria-label={`Choose color ${color}`}
                    />
                  ))}
                </div>
                <input
                  type="color"
                  aria-label="Custom color"
                  value={editModal.color || BRAND.blue}
                  onChange={(e) => setEditModal((m) => ({ ...m, color: e.target.value }))}
                  style={{ display: 'block', width: 56, height: 36, padding: 0, border: '1px solid #ddd', borderRadius: 8, background: "var(--card)" }}
                />
              </div>
            )}
            <details key={`${editModal.id}-decomposition`} style={{ marginTop: 16, borderTop: '1px solid #ddd', paddingTop: 14 }}>
              <summary style={{ cursor: 'pointer', fontWeight: 700 }}>
                Associated Functional Decomposition · {editFunctionalRows.length} rows
              </summary>
              {editFunctionalRows.map(({ row, index }) => (
                <div key={index} style={{ padding: '8px 0', fontSize: 13 }}>
                  <span>Row {index + 1}: {nodeLabels?.[nodeIdForFunction(row.fromFunction)] || row.fromFunction} → {row.controlAction} → {nodeLabels?.[nodeIdForFunction(row.toFunction)] || row.toFunction}</span>
                  {typeof onOpenFunctionalRow === 'function' && (
                    <button type="button" style={{ marginLeft: 10, textDecoration: 'underline' }} onClick={() => {
                      setEditModal(null);
                      onOpenFunctionalRow(index, row);
                    }}>Open in functional decomposition table</button>
                  )}
                </div>
              ))}
              {!editFunctionalRows.length && <p>No linked functional decomposition rows.</p>}
            </details>
            {[
              { key: 'hazards', label: 'Safety Hazards', rows: editSafetyHazardRows,
                accentColor: BRAND.blue, accentTint: '#EEF4FF',
                emptyText: 'No linked safety hazards for this item.' },
              { key: 'mission', label: 'Mission/Reliability Issues', rows: editMissionReliabilityRows,
                accentColor: '#92400E', accentTint: '#FFF7ED',
                emptyText: 'No linked Mission/Reliability issues for this item.' },
            ].map((group) => (
              <details key={`${editModal.id}-${group.key}`}
                style={{ marginTop: 16, borderTop: "1px solid rgb(var(--x-text) / 0.1)", paddingTop: 14 }}
              >
                <summary style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 10 }}>
                  <span style={{ fontSize: 14, fontWeight: 700, color: "var(--text)" }}>{group.label}</span>
                  <span style={{ fontSize: 12, color: "var(--muted)" }}>
                    {group.rows.length} result{group.rows.length === 1 ? '' : 's'}
                  </span>
                </summary>
                {!hazardDataRows.length ? (
                  <div style={{ fontSize: 13, color: "var(--muted)" }}>
                    Run hazard analysis to see linked results here.
                  </div>
                ) : renderAssociatedHazardRows(group.rows, group)}
              </details>
            ))}
            <details key={`${editModal.id}-issues`}
              style={{
                marginTop: 16,
                borderTop: "1px solid rgb(var(--x-text) / 0.1)",
                paddingTop: 14,
              }}
            >
              <summary style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 10 }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text)" }}>
                  Associated Safety Issues
                </div>
                <div style={{ fontSize: 12, color: "var(--muted)" }}>
                  {editSafetyIssues.length} issue{editSafetyIssues.length === 1 ? '' : 's'}
                </div>
              </summary>
              {!Array.isArray(riskRegister) || !riskRegister.length ? (
                <div style={{ fontSize: 13, color: "var(--muted)" }}>
                  Generate the risk assessment to see consolidated safety issues here.
                </div>
              ) : editSafetyIssues.length === 0 ? (
                <div style={{ fontSize: 13, color: "var(--muted)" }}>
                  No consolidated safety issues are linked to this {editModal.aggregated ? 'aggregated edge' : editModal.type}.
                </div>
              ) : (
                <div style={{ display: 'grid', gap: 10 }}>
                  {editSafetyIssues.map((issue, index) => (
                    <details
                      key={issue.id || `${issue.title}-${index}`}
                      style={{
                        border: '1px solid rgba(122,55,255,0.18)',
                        borderRadius: 8,
                        background: "var(--panel)",
                        overflow: 'hidden',
                      }}
                    >
                      <summary
                        style={{
                          cursor: 'pointer',
                          listStyle: 'none',
                          padding: '8px 10px',
                          background: "var(--selected)",
                          color: "var(--selected-text)",
                          fontSize: 12,
                          fontWeight: 700,
                        }}
                      >
                        <span>{issue.priority || 'P3+'} · {issue.title || `Safety Issue ${index + 1}`}</span>
                        <span style={{ float: 'right', display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                          {typeof onOpenSafetyIssue === 'function' && (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                onOpenSafetyIssue(issue);
                                setEditModal(null);
                              }}
                              style={{
                                border: 'none',
                                background: 'transparent',
                                color: "var(--link)",
                                fontSize: 12,
                                fontWeight: 700,
                                textDecoration: 'underline',
                                cursor: 'pointer',
                                padding: 0,
                              }}
                            >
                              Open issue
                            </button>
                          )}
                          <span style={{ color: 'rgba(76,29,149,0.72)', fontWeight: 600 }}>
                            Score {issue.score || 0}
                          </span>
                        </span>
                      </summary>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'minmax(140px, 190px) minmax(0, 1fr)',
                          gap: 0,
                        }}
                      >
                        {[
                          ['Description', issue.description],
                          ['Status', issue.status || 'Open'],
                          ['Owner', issue.owner || 'Unassigned'],
                          ['Due Date', issue.dueDate || 'Not set'],
                          ['Likelihood', issue.likelihood],
                          ['Severity', issue.severity],
                          ['Source Rows', issue.sourceIndexes?.length ? issue.sourceIndexes.map((sourceIndex) => `Source Row ${sourceIndex}`).join(', ') : 'Not linked'],
                        ].map(([label, value]) => (
                          <React.Fragment key={`${issue.id || index}-${label}`}>
                            <div
                              style={{
                                padding: '8px 10px',
                                borderTop: "1px solid rgb(var(--x-text) / 0.08)",
                                fontSize: 12,
                                fontWeight: 700,
                                color: "var(--muted)",
                                background: "var(--card)",
                              }}
                            >
                              {label}
                            </div>
                            <div
                              style={{
                                padding: '8px 10px',
                                borderTop: "1px solid rgb(var(--x-text) / 0.08)",
                                fontSize: 12,
                                color: "var(--text)",
                                background: "var(--card)",
                                whiteSpace: 'pre-wrap',
                                wordBreak: 'break-word',
                              }}
                            >
                              {String(value ?? '') || '—'}
                            </div>
                          </React.Fragment>
                        ))}
                      </div>
                    </details>
                  ))}
                </div>
              )}
            </details>
            </div>
            <div
              style={{
                flexShrink: 0,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                padding: '14px 20px',
                borderTop: "1px solid rgb(var(--x-text) / 0.1)",
                background: "var(--card)",
                boxShadow: '0 -8px 18px rgba(15,15,18,0.04)',
              }}
            >
              <button onClick={() => setEditModal(null)} style={{ padding: '6px 12px', borderRadius: 8 }}>
                Cancel
              </button>
	              <button
                    disabled={Boolean(editModal.regeneratingDescription)}
		                onClick={() => {
                    if (editModal.regeneratingDescription) return;
	                  const nextLabel = String(editModal.label || '').trim();
	                  if (editModal.type === 'node') {
	                    if (!nextLabel) {
	                      window.alert('Please enter a label before saving this node.');
	                      return;
	                    }
	                    const currentNodes = getNodes();
	                    if (editModal.id.startsWith('g:')) {
	                      const nextGroupKey = cleanCategoryTitle(nextLabel).toLowerCase();
	                      const duplicateGroup = [
	                        ...(Array.isArray(groupBoxesRef.current) ? groupBoxesRef.current : []),
	                        ...(Array.isArray(groupBoxes) ? groupBoxes : []),
	                      ].some((box) => (
	                        box?.id !== editModal.id &&
	                        cleanCategoryTitle(box?.label || '').toLowerCase() === nextGroupKey
	                      )) || currentNodes.some((node) => (
	                        node?.id !== editModal.id &&
	                        node?.type === 'groupBox' &&
	                        cleanCategoryTitle(node?.data?.label || '').toLowerCase() === nextGroupKey
	                      ));
	                      if (duplicateGroup) {
	                        window.alert(`A group/subsystem named “${nextLabel}” already exists. Please choose a different group label.`);
	                        return;
	                      }
	                    } else if (!editModal.id.startsWith('note:') && editModal.nodeType !== 'note') {
	                      const nextFunctionId = nodeIdForFunction(nextLabel);
	                      const duplicateFunction = Boolean(nextFunctionId && nextFunctionId !== editModal.id && (
	                        currentNodes.some((node) => (
	                          node?.id === nextFunctionId &&
	                          node?.type !== 'groupBox' &&
	                          node?.type !== 'note'
	                        )) ||
	                        rows.some((row) => (
	                          nodeIdForFunction(row?.fromFunction) === nextFunctionId ||
	                          nodeIdForFunction(row?.toFunction) === nextFunctionId
	                        ))
	                      ));
	                      if (duplicateFunction) {
	                        window.alert(`A function named “${nextLabel}” already exists. Please choose a different function label.`);
	                        return;
	                      }
	                    }
	                  }
                    if (!(editModal.type === 'node' && editModal.id.startsWith('g:'))) captureDiagramHistoryCheckpoint();
		                if (editModal.type === 'node') {
                    const nodeColor = editModal.color || BRAND.blue;
                    const nodeTint =
                      editModal.nodeType === 'note' ? rgba(nodeColor, 0.2) : rgba(nodeColor, 0.08);
		                  if (editModal.id.startsWith('g:')) {
                    const childNodeIds = getNodes()
                      .filter((node) => node.parentNode === editModal.id && node.type !== 'groupBox')
                      .map((node) => node.id);
                    const baseBoxes = groupBoxesRef.current;
                    const nextBoxes = baseBoxes.map(box => box.id === editModal.id ? {
                      ...box, label: editModal.label, manualMembership: true,
                      description: editModal.description, descriptionUserEdited: true, brandColor: nodeColor,
                    } : box);
                    if (!baseBoxes.some(box => box.id === editModal.id) || !saveGroupBoxes(storageKey, nextBoxes, { verify: true })) {
                      setEditModal(current => ({ ...current, saveError: 'Unable to save this description to browser storage. Your draft is still here. Free space in Settings → Storage, then click Save to retry.' }));
                      return;
                    }
                    // Cancel an older debounced write before it can overwrite the explicit Save.
                    if (groupSaveTimer.current) clearTimeout(groupSaveTimer.current);
                    captureDiagramHistoryCheckpoint();
                    groupBoxesRef.current = nextBoxes;
                    setGroupBoxes(nextBoxes);
	                    setNodes((nds) =>
	                      nds.map((n) =>
	                        n.id === editModal.id
	                          ? { ...n, data: { ...n.data, label: editModal.label, description: editModal.description, brandColor: nodeColor } }
	                          : n
	                      )
	                    );
                    if (isSystemGroup(groupBoxesRef.current.find(box => box.id === editModal.id))) {
                      publishDiagramSystems(getNodes(), groupBoxesRef.current.map(box => box.id === editModal.id ? { ...box, label: editModal.label } : box));
                    } else updateSubsystemForFunctionNodeIds(childNodeIds, editModal.label);
	                    setEditModal(null);
	                    return;
	                  }
                    if (editModal.id.startsWith('note:') || editModal.nodeType === 'note') {
                      setNodes((nds) =>
                        nds.map((n) =>
                          n.id === editModal.id
                            ? {
                                ...n,
                                data: {
                                  ...n.data,
                                  label: editModal.label,
                                  description: editModal.description,
                                  brandColor: nodeColor,
                                  brandTint: nodeTint,
                                },
                              }
                            : n
                        )
                      );
                      setEditModal(null);
                      return;
                    }
	                  setNodes((nds) =>
	                    nds.map((n) =>
	                      n.id === editModal.id
	                        ? {
                              ...n,
                              data: {
                                ...n.data,
                                label: editModal.label,
                                description: editModal.description,
                                brandColor: nodeColor,
                                brandTint: nodeTint,
                              },
                            }
	                        : n
	                    )
                  );

                  const updatedRows = rows.map(r => ({...r,
                    ...(nodeIdForFunction(r.fromFunction) === editModal.id ? {fromFunction:normalizeFunctionName(editModal.label),fromDetails:editModal.description} : {}),
                    ...(nodeIdForFunction(r.toFunction) === editModal.id ? {toFunction:normalizeFunctionName(editModal.label),toDetails:editModal.description} : {}),
                  }));

                  const oldId = editModal.id;
                  const newId = nodeIdForFunction(editModal.label);
                  if (newId && newId !== oldId) {
                    setComments((current) => current.map((comment) => {
                      if (comment.targetType === 'node' && comment.targetId === oldId) {
                        return { ...comment, targetId: newId, targetLabel: editModal.label, updatedAt: new Date().toISOString() };
                      }
                      if (comment.targetType === 'edge' && String(comment.targetId).includes(oldId)) {
                        return { ...comment, targetId: String(comment.targetId).replaceAll(oldId, newId), updatedAt: new Date().toISOString() };
                      }
                      return comment;
                    }));
                  }
                  if (newId && newId !== oldId) {
                    setNodes(current => current.map(node => node.id === oldId ? { ...node, id: newId } : node));
                    setEdges(current => current.map(edge => ({ ...edge,
                      source: edge.source === oldId ? newId : edge.source,
                      target: edge.target === oldId ? newId : edge.target,
                    })));
                    const ungrouped = new Set(ungroupedAutoNodeIdsRef.current);
                    if (ungrouped.delete(oldId)) ungrouped.add(newId);
                    ungroupedAutoNodeIdsRef.current = ungrouped;
                    setUngroupedAutoNodeIds(ungrouped);
                    saveUngroupedAutoNodeIds(storageKey, ungrouped);
                  }
                  const oldPos = posRef.current.get(oldId);
                  if (oldPos && newId) {
                    posRef.current.set(newId, { ...oldPos });
                    if (oldId !== newId) posRef.current.delete(oldId);
                    persistSoon();
                  }

                  onUpdateRows?.(updatedRows);
                } else {
                  const nextRouting = { ...edgeRoutingRef.current, colors: { ...(edgeRoutingRef.current.colors || {}) } };
                  if (editModal.color !== editModal.originalColor) {
                    const edgeIds = editModal.aggregated ? editModal.data.edgeIds : [editModal.id];
                    edgeIds.forEach(id => { nextRouting.colors[id] = editModal.color; });
                    edgeRoutingRef.current = nextRouting;
                    setEdgeRouting(nextRouting);
                    saveEdgeRoutingState(storageKey, nextRouting);
                  }
                  const updatedRows = rows.map((r, i) => {
                    if (edgeIdForRow(r, i) !== editModal.id) return r;
                    return { ...r, controlAction: editModal.label, controlDetails: editModal.description };
                  });
                  setEdges(buildEdgesFromRaw(rowsToRawEdges(updatedRows), buildAbsolutePositionMap(getNodes()), edgeAggregationRef.current, nextRouting));
                  onUpdateRows?.(updatedRows);
                }
                  setEditModal(null);
                }}
                style={{
                  background: "var(--brand-purple-action)",
                  color: 'white',
                  padding: '8px 14px',
                  borderRadius: 8,
                  fontWeight: 700,
                  boxShadow: '0 6px 16px rgba(122,55,255,0.18)',
                  opacity: editModal.regeneratingDescription ? 0.5 : 1,
                  cursor: editModal.regeneratingDescription ? 'wait' : 'pointer',
                }}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

export default forwardRef(function LiteSummaryDiagramReactFlow(props, ref) {
  return (
    <ReactFlowProvider>
      <DiagramBody ref={ref} {...props} />
    </ReactFlowProvider>
  );
});

/* ================================
 * Small helper
 * ================================ */
function cryptoId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `id_${Math.random().toString(36).slice(2, 10)}`;
}
