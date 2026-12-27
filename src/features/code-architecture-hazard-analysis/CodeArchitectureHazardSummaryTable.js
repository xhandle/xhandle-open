import {displayStatement} from './stpaResultStyle';
import {SCENARIO_STPA} from './codeArchitectureHazardTypes';
import HazardDiagramCell, {traceColumnType} from './HazardDiagramCell';
import {createColumnDragAutoScroll} from '../../components/columnDragAutoScroll';
import TablePreparationProgress from '../code-architecture-assurance/TablePreparationProgress';
import {registerTableSearchProvider,modelTableSearchEntries} from '../../components/quickSearchUtils';
import { SHOW_TABLE_REVIEW_COLUMNS } from "../../components/tablePresentation";
import { isResultReviewColumn } from "../../lib/generatedResultPresentation";
import { hazardResultCell } from "./hazardCsvStream";
import useHazardRowWindow from './useHazardRowWindow';
import useContinuousHazardRowWindow from './useContinuousHazardRowWindow';
import CopyTableButton from '../../components/CopyTableButton';
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { FilterableHeaderCell, useColumnFilters } from "../../components/FilterableTableHeader";
import { REVIEW_STATUSES } from "../results-review/reviewTypes";
import ReviewStatusBadge from "../results-review/ReviewStatusBadge";
import ColumnVisibilityMenu from "../code-architecture-assurance/ColumnVisibilityMenu";
import { CODE_HARA_COLUMNS, codeHaraColumnLabel, expandCodeHaraSheet } from './codeArchitectureHara';
import { STPA_DEFAULT_COLUMNS, stpaColumnOptions } from './stpaTableColumns';
import {
  buildCodeArchitectureHazardGroups,
  filterCodeArchitectureHazardRowsByContext,
} from "./codeArchitectureHazardGrouping";
export { STPA_DEFAULT_COLUMNS } from './stpaTableColumns';

const SCENARIO_COLUMNS = [
  'Scenario ID', 'UCA / SD ID', 'Safety Significance',
  'Function (From)', 'Control Action', 'Function (To)', 'Guide Phrase',
  'Unsafe Control Action', 'Hazard', 'Causal Scenario', 'Software Safety Requirement',
];
const SCENARIO_LABELS = new Map([
  ['UCA / SD ID', 'Finding ID'],
  ['Software Safety Requirement', 'Derived Safety Constraint'],
]);
const SCENARIO_DETAILS = new Map([
  ['Scenario ID', ['Operational Scenario', 'Operational Mode', 'Operating Conditions', 'Context Assumptions']],
  ['Safety Significance', ['Safety Significance Rationale']],
  ['Control Action', ['Action Basis', 'Source Records (Header = 1)', 'Related Source File(s)', 'Source Line Ranges', 'Source Evidence']],
  ['Guide Phrase', ['Guide Phrase Applicability Rationale']],
  ['Unsafe Control Action', ['Context', 'Evidence Status']],
  ['Hazard', ['Loss', 'Safety Constraint']],
  ['Software Safety Requirement', ['Proposed Allocation', 'Verification Type', 'Verification', 'Verification Status']],
]);
const EMPTY_GROUPS = [];
const EMPTY_LOADED_ROWS = new Map();

const HIDDEN_SUMMARY_COLUMNS = new Set([
  "from node id",
  "control edge id",
  "to node id",
  "architecture row ref",
  "source symbols",
  "source line ranges",
  "operational context id",
  "operational scenario",
  "operational mode",
  "operating conditions",
  "context assumptions",
]);

const STPA_DEFAULT_COLUMN_SET = new Set(STPA_DEFAULT_COLUMNS.map(name => name.toLowerCase()));

export const HARA_DEFAULT_COLUMNS = CODE_HARA_COLUMNS;
export const FHA_DEFAULT_COLUMNS = [
  "Function (From)", "Control Action", "Function (To)", "Operational Context",
  "Guide Phrase", "Guide Phrase Applicable", "Effect", "Severity Category",
  "Severity Rationale", "Software Control Category", "Software Control Category Rationale",
  "Software Criticality Index", "SWCI Rationale / Derivation", "Safety Classification", "Verification",
];
const FHA_DEFAULT_COLUMN_SET = new Set(FHA_DEFAULT_COLUMNS.map(name => name.toLowerCase()));

const HARA_DEFAULT_COLUMN_SET = new Set(HARA_DEFAULT_COLUMNS.map(name => name.toLowerCase()));

const haraColumnLabel = codeHaraColumnLabel;

const MIN_COLUMN_WIDTH = 120;
const MAX_COLUMN_WIDTH = 720;

function clampColumnWidth(value, fallback = 180) {
  const numeric = Number(value);
  const safeFallback = Number.isFinite(Number(fallback)) ? Number(fallback) : 180;
  if (!Number.isFinite(numeric)) return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, safeFallback));
  return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.round(numeric)));
}

function normalizeColumnWidths(defaultWidths = {}, savedWidths = {}) {
  return Object.fromEntries(Object.entries(defaultWidths).map(([key, fallback]) => [
    key,
    clampColumnWidth(savedWidths?.[key], fallback),
  ]));
}

export default function CodeArchitectureHazardSummaryTable({
  summarySheet,
  remotePage,
  suppressLoadingIndicator = false,
  hazardMethod = "",
  className = "",
  reviewItems = [],
  reviewByRow,
  reviewDrawerOptions = {},
  showReview: requestedShowReview = true,
  highlightedRowIndex = null,
  onOpenHazardGroups,
  focusRequestKey,
  onRowFocusResolved,
  onSelectedOperationalContextChange,
  storageKey = "code-architecture-hazard-summary:latest",
  onOpenArchitectureTarget,
  functionalTraceIds,
  onDeleteRow,
  onCollaboratorSelectionChange,
  collaboratorSelection,
  selectedOperationalContextId = "all",
  collapseAllRequest = null,
  onGroupStateChange,
  onVisibleSummaryChange,
  readOnly = false,
}) {
  const continuous = Boolean(remotePage?.continuous);
  const isRemote = Boolean(remotePage);
  const isStpa = /^STPA(?:[-_]TEXTBOOK(?:_APPROACH)?)?$/i.test(String(hazardMethod));
  const isScenario = hazardMethod === SCENARIO_STPA;
  const [expandedFindings,setExpandedFindings] = useState(()=>new Set());
  const isHara = String(hazardMethod).toUpperCase() === "HARA";
  const isFha = String(hazardMethod).toUpperCase() === "FHA";
  const showCombinedContext = !isScenario && !isStpa && !isHara && !isFha;
  // New defaults apply once to existing tables; subsequent picker choices persist.
  const visibilityStorageKey = `${storageKey}:hidden-columns${isScenario ? ":scenario-focused-v1" : isStpa ? ":stpa-focused-v6" : isHara ? ":hara-focused-v3" : isFha ? ":fha-focused-v2" : ""}`;
  const searchTableRef = useRef(null);
  const scrollViewportRef = useRef(null);
  const columnAutoScroll = useMemo(() => createColumnDragAutoScroll(() => scrollViewportRef.current), []);
  useEffect(() => () => columnAutoScroll.stop(), [columnAutoScroll, storageKey]);
  const [selectedCellKey, setSelectedCellKey] = useState("");
  React.useEffect(() => {
    // Undefined allows standalone tables to retain their local selection behavior.
    // Parent-owned context removal must also remove the visual selection.
    if (collaboratorSelection === null) setSelectedCellKey("");
  }, [collaboratorSelection]);
  const [collapsedInterfaceKeys, setCollapsedInterfaceKeys] = useState(() => new Set());

  const displaySheet = React.useMemo(() => {
    if (isHara) return expandCodeHaraSheet(summarySheet);
    if (isStpa && !isRemote && Array.isArray(summarySheet?.[0]) && !summarySheet[0].includes('Operational Context')) {
      const originalHeaders = summarySheet[0];
      const contextColumns = ['Operational Scenario', 'Operational Mode', 'Operating Conditions'].map(name => originalHeaders.indexOf(name));
      return [[...originalHeaders, 'Operational Context'], ...summarySheet.slice(1).map(row => [
        ...row, contextColumns.map(index => index < 0 ? '' : String(row[index] ?? '').trim()).filter(Boolean).join(' · '),
      ])];
    }
    if (!isFha || !Array.isArray(summarySheet?.[0])) return summarySheet;
    const originalHeaders = summarySheet[0];
    const missing = FHA_DEFAULT_COLUMNS.filter(name => !originalHeaders.includes(name) && !(name === 'Effect' && originalHeaders.includes('Mishap')));
    const cell = (row, name) => String(row[originalHeaders.indexOf(name)] ?? '').trim();
    return [[...originalHeaders, ...missing], ...summarySheet.slice(1).map(row => [
      ...row, ...missing.map(name => name === 'Operational Context'
        ? `${cell(row, 'Operational Scenario') || 'Unspecified scenario'} · ${cell(row, 'Operational Mode') || 'Unspecified mode'}`
        : ''),
    ])];
  }, [summarySheet, isFha, isHara, isStpa, isRemote]);
  const headers = React.useMemo(
    () => (Array.isArray(displaySheet?.[0]) ? displaySheet[0] : []),
    [displaySheet]
  );
  const rows = React.useMemo(
    () => (Array.isArray(displaySheet) ? displaySheet.slice(1) : []),
    [displaySheet]
  );
  const rowItems = React.useMemo(
    () => rows.map((row, rowIndex) => ({ row, rowIndex:remotePage?.rowIndices?.[rowIndex] ?? rowIndex })),
    [rows, remotePage?.rowIndices]
  );
  const headerIndexByName = React.useMemo(() => {
    const map = new Map();
    headers.forEach((header, index) => {
      const key = String(header || "").trim().toLowerCase();
      if (key && !map.has(key)) map.set(key, index);
    });
    return map;
  }, [headers]);
  const getCellByHeader = React.useCallback((row, headerName) => {
    const index = headerIndexByName.get(String(headerName || "").trim().toLowerCase());
    return index >= 0 ? String(row?.[index] ?? "").trim() : "";
  }, [headerIndexByName]);
  const displayColumnLabel = React.useCallback(header => {
    if (isScenario) return SCENARIO_LABELS.get(header) || header;
    if (isHara) return haraColumnLabel(header);
    if (isFha && header === "Mishap" && !headers.includes("Effect")) return "Effect";
    if (isStpa) {
      const alias = {"Function (From)":"Function", "Causal Factors":"Causal Factor", "Unsafe Control Actions":"Unsafe Control Action", "Malfunctioning Behavior":"Unsafe Control Action"}[header];
      if (alias && !headers.includes(alias)) return alias;
    }
    return header;
  }, [headers,isHara,isStpa,isFha,isScenario]);
  const columnRows = isRemote ? EMPTY_GROUPS : rows;
  const columnOptions = React.useMemo(
    () => {
      const columns = headers.map((header, index) => ({
      key: String(index),
      header: displayColumnLabel(header),
      label: displayColumnLabel(header) || `Column ${index + 1}`,
      index,
      })).filter(column => !isResultReviewColumn(headers[column.index]));
      return isStpa ? stpaColumnOptions(columns, columnRows, {remote: isRemote}) : columns;
    },
    [headers, displayColumnLabel, isStpa, columnRows, isRemote]
  );
  const defaultHiddenColumnKeys = React.useMemo(
    () => columnOptions
      .filter(({ header, index }) => isScenario ? !SCENARIO_COLUMNS.includes(headers[index])
        : isStpa
        ? !(STPA_DEFAULT_COLUMN_SET.has(String(header || "").trim().toLowerCase()) || (!headers.includes('Operational Context') && ['Operational Scenario', 'Operational Mode', 'Operating Conditions'].includes(header)))
        : isHara ? !HARA_DEFAULT_COLUMN_SET.has(String(header || "").trim().toLowerCase())
        : isFha ? !FHA_DEFAULT_COLUMN_SET.has(String(header || "").trim().toLowerCase())
        : HIDDEN_SUMMARY_COLUMNS.has(String(header || "").trim().toLowerCase()))
      .map((column) => column.key),
    [columnOptions, isStpa, isHara, isFha, isScenario, headers]
  );
  const [hiddenColumnKeys, setHiddenColumnKeys] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(visibilityStorageKey) || "null");
      return Array.isArray(saved) ? saved : defaultHiddenColumnKeys;
    } catch {
      return defaultHiddenColumnKeys;
    }
  });
  React.useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(visibilityStorageKey) || "null");
      setHiddenColumnKeys(Array.isArray(saved) ? saved : defaultHiddenColumnKeys);
    } catch {
      setHiddenColumnKeys(defaultHiddenColumnKeys);
    }
  }, [defaultHiddenColumnKeys, visibilityStorageKey]);
  React.useEffect(() => {
    if (readOnly) return;
    try {
      localStorage.setItem(visibilityStorageKey, JSON.stringify(hiddenColumnKeys));
    } catch {}
  }, [hiddenColumnKeys, visibilityStorageKey, readOnly]);
  const orderStorageKey = `${storageKey}:column-order`;
  const [columnOrder, setColumnOrder] = useState({key:null, values:[]});
  const draggedColumn = useRef(null);
  useEffect(() => {
    let values=[];
    try {const saved=JSON.parse(localStorage.getItem(orderStorageKey));if(Array.isArray(saved))values=saved.filter(value=>typeof value==='string');} catch {}
    setColumnOrder({key:orderStorageKey,values});
  }, [orderStorageKey]);
  const hiddenColumnSet = React.useMemo(() => new Set(hiddenColumnKeys), [hiddenColumnKeys]);
  const visibleColumns = React.useMemo(() => {
    const visible = columnOptions.filter((column) => !hiddenColumnSet.has(column.key));
    if (isHara || isFha || isStpa || isScenario) visible.sort((a, b) => {
      const defaults = isScenario ? SCENARIO_COLUMNS : isFha ? FHA_DEFAULT_COLUMNS : isStpa ? STPA_DEFAULT_COLUMNS : HARA_DEFAULT_COLUMNS;
      const rank = column => { const index = defaults.indexOf(isScenario ? headers[column.index] : column.header); return index < 0 ? defaults.length : index; };
      return rank(a) - rank(b);
    });
    if(columnOrder.key===orderStorageKey && columnOrder.values.length) {
      const rank=new Map(columnOrder.values.map((name,index)=>[name,index]));
      visible.sort((a,b)=>(rank.get(headers[a.index]) ?? rank.size)-(rank.get(headers[b.index]) ?? rank.size));
    }
    return visible.length ? visible : columnOptions.slice(0, 1);
  }, [columnOptions, hiddenColumnSet, isHara, isFha, isStpa, isScenario, columnOrder, orderStorageKey, headers]);
  // Filter identities are source-column indices, independent of visual ordering.
  const getFilterCell = React.useCallback((item, columnIndex) => item?.row?.[columnIndex] ?? "", []);
  const localFilterState = useColumnFilters(rowItems, getFilterCell);
  const optionColumn=localFilterState.openIndex;
  const optionSearch=localFilterState.searches[localFilterState.openIndex] || '';
  const getPreparedOptions=remotePage?.getPreparedOptions;
  const preparedOptions=React.useMemo(()=>getPreparedOptions?.(optionColumn,optionSearch),[getPreparedOptions,optionColumn,optionSearch]);
  const optionsMatch=remotePage?.optionsRequest===undefined || (remotePage.optionsRequest?.column===optionColumn && remotePage.optionsRequest?.search===optionSearch && remotePage.optionsRequest?.sourceKey===remotePage.optionsSourceKey);
  const filterState = remotePage ? {
    ...localFilterState, filteredRows:rowItems,
    filters:remotePage.filters,
    activeFilterCount:Object.keys(remotePage.filters).length,
    getOptions:()=>preparedOptions?.options ?? (optionsMatch?(remotePage.options || []):[]),
    optionsLoading:!preparedOptions && optionColumn!=null && (!optionsMatch || remotePage.optionsLoading),optionsError:!preparedOptions && optionsMatch?remotePage.optionsError:null,optionsTruncated:preparedOptions?.truncated ?? (optionsMatch && remotePage.optionsTruncated),
    retryOptions:()=>remotePage.requestOptions(optionColumn,optionSearch),
    setFilterValues:(i,values)=>remotePage.setFilter(i,values),
    toggleFilterValue:(i,value)=>{const key=i,old=remotePage.filters[key] || [];remotePage.setFilter(key,old.includes(value)?old.filter(v=>v!==value):[...old,value]);},
    clearAllFilters:remotePage.clearFilters,
  } : localFilterState;
  const columnDrag = index => ({
    onDragStart:event=>{
      draggedColumn.current=index;
      event.dataTransfer.effectAllowed='move';
      event.dataTransfer.setData('text/plain',headers[index]);
      localFilterState.setOpenIndex(null);
    },
    onDragEnd:()=>{draggedColumn.current=null;columnAutoScroll.stop();},
    onDragOver:event=>{if(draggedColumn.current!=null){event.preventDefault();event.dataTransfer.dropEffect='move';}},
    onDrop:event=>{
      const from=draggedColumn.current;draggedColumn.current=null;columnAutoScroll.stop();
      if(from==null || from===index)return;
      event.preventDefault();
      const values=visibleColumns.map(column=>headers[column.index]);
      const source=values.indexOf(headers[from]),target=values.indexOf(headers[index]);
      if(source<0 || target<0)return;
      values.splice(target,0,...values.splice(source,1));
      // Keep hidden columns in the saved order when a visible column moves.
      values.push(...(columnOrder.key===orderStorageKey?columnOrder.values:[]).filter(name=>!values.includes(name)));
      setColumnOrder({key:orderStorageKey,values});
      if(!readOnly)try{localStorage.setItem(orderStorageKey,JSON.stringify(values));}catch{}
    },
  });
  const requestFilterOptions=remotePage?.requestOptions,cancelFilterOptions=remotePage?.cancelOptions;
  useEffect(()=>{
    if(!preparedOptions && requestFilterOptions && optionColumn!=null){requestFilterOptions(optionColumn,optionSearch);return()=>cancelFilterOptions?.();}
  },[preparedOptions,requestFilterOptions,cancelFilterOptions,optionColumn,optionSearch]);
  const defaultColumnWidths = useMemo(() => {
    const widthFor = (header) => {
      const text = String(header || "").toLowerCase();
      if (isScenario && /^(scenario id|uca \/ sd id)$/.test(text)) return 135;
      if (isScenario && ['unsafe control action','causal scenario','software safety requirement'].includes(text)) return 350;
      if (/details|rationale|cause|mitigation|requirement|hazardous event|description|effect|scenario/.test(text)) return 420;
      if (/related source|source symbols|source line|file/.test(text)) return 300;
      if (/function \(from\)|function \(to\)|control action|hazard|failure mode|risk/.test(text)) return 240;
      if (/subsystem|csci|csc|csu|architecture/.test(text)) return 220;
      return 180;
    };
    return Object.fromEntries(headers.map((header, index) => [String(index), widthFor(header)]));
  }, [headers,isScenario]);
  const [columnWidths, setColumnWidths] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(`${storageKey}:column-widths`) || "{}");
      return normalizeColumnWidths(defaultColumnWidths, saved && typeof saved === "object" ? saved : {});
    } catch {
      return normalizeColumnWidths(defaultColumnWidths);
    }
  });
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(`${storageKey}:column-widths`) || "{}");
      setColumnWidths(normalizeColumnWidths(defaultColumnWidths, saved && typeof saved === "object" ? saved : {}));
    } catch {
      setColumnWidths(normalizeColumnWidths(defaultColumnWidths));
    }
  }, [defaultColumnWidths, storageKey]);
  useEffect(() => {
    if (readOnly) return;
    try {
      localStorage.setItem(`${storageKey}:column-widths`, JSON.stringify(columnWidths));
    } catch {}
  }, [columnWidths, storageKey, readOnly]);
  const handleColumnResizeStart = React.useCallback((event, columnIndex) => {
    event.preventDefault();
    event.stopPropagation();
    const column = visibleColumns[columnIndex];
    const key = column?.key || String(columnIndex);
    const startX = event.clientX;
    const startWidth = columnWidths[key] || defaultColumnWidths[key] || 180;
    const onMouseMove = (moveEvent) => {
      setColumnWidths((prev) => ({
        ...prev,
        [key]: clampColumnWidth(startWidth + moveEvent.clientX - startX, startWidth),
      }));
    };
    const onMouseUp = () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
  }, [columnWidths, defaultColumnWidths, visibleColumns]);
  const actionsColumnWidth = onDeleteRow && !readOnly ? 110 : 0;
  const showReview = !isScenario && !isStpa && SHOW_TABLE_REVIEW_COLUMNS && requestedShowReview;
  const reviewColumnWidth = showReview && reviewItems.length > 0 ? 110 : 0;
  const operationalContextColumnWidth = showCombinedContext ? 220 : 0;
  const tablePixelWidth = visibleColumns.reduce(
    (sum, { key, index }) => sum + (columnWidths[key] || defaultColumnWidths[String(index)] || 180),
    actionsColumnWidth + reviewColumnWidth + operationalContextColumnWidth
  );
  // Only pin the leading identity fields. Respect manual column reordering
  // and leave space for scrolling when the user widens an identity field.
  const pinnedOffsets = new Map();
  if (isScenario) {
    let left = 0;
    for (const {key, index} of visibleColumns) {
      const width = columnWidths[key] || defaultColumnWidths[key];
      if (!SCENARIO_COLUMNS.slice(0, 3).includes(headers[index]) || left + width > 540) break;
      pinnedOffsets.set(index, left);
      left += width;
    }
  }
  const copySourceColumns = useMemo(() => {
    if (!isStpa) return visibleColumns;
    // The interface lives in a group heading on screen. Include that identity
    // when copying flattened rows, including copies fetched from paged storage.
    const identity = [['Function (From)', 'Function'], ['Control Action'], ['Function (To)']].flatMap(names => {
      if (visibleColumns.some(column => names.includes(headers[column.index]))) return [];
      const index = names.map(name => headerIndexByName.get(name.toLowerCase())).find(value => value !== undefined);
      const column = columnOptions.find(value => value.index === index);
      return column ? [column] : [];
    });
    return [...identity, ...visibleColumns];
  }, [isStpa, visibleColumns, headers, headerIndexByName, columnOptions]);
  const copyColumns = useMemo(() => [
    ...(showCombinedContext ? [{
      key: 'operationalContext', label: 'Operational context',
      getValue: ({ row }) => `${getCellByHeader(row, 'Operational Scenario') || 'Unspecified scenario'} · ${getCellByHeader(row, 'Operational Mode') || 'Unspecified mode'}`,
    }] : []),
    ...copySourceColumns.map(column => ({
      key: column.key, label: column.label, getValue: ({ row }) => hazardResultCell(row[column.index]),
    })),
  ], [getCellByHeader, copySourceColumns, showCombinedContext]);
  const scenarioColumn = isScenario ? headers.indexOf('Scenario ID') : -1;
  const scenarioCounts = useMemo(()=>{
    if (scenarioColumn<0) return [];
    if (remotePage) return remotePage.scenarioCounts || [];
    const counts=new Map();
    for (const {row} of filterCodeArchitectureHazardRowsByContext(headers,rowItems,selectedOperationalContextId)) {
      const id=String(row[scenarioColumn] ?? '').trim();
      if (id) counts.set(id,(counts.get(id) || 0)+1);
    }
    return [...counts];
  },[scenarioColumn,remotePage,headers,rowItems,selectedOperationalContextId]);
  const activeScenarios = filterState.filters[scenarioColumn] || [];
  const filterScenario = id=>{
    filterState.setFilterValues(scenarioColumn,id ? [id] : []);
    if (scrollViewportRef.current) scrollViewportRef.current.scrollTop=0;
  };
  const filteredRowItems = filterState.filteredRows;
  const contextFilteredRowItems = useMemo(
    () => filterCodeArchitectureHazardRowsByContext(headers, filteredRowItems, selectedOperationalContextId),
    [filteredRowItems, headers, selectedOperationalContextId],
  );
  useEffect(() => {
    if (remotePage) return;
    onVisibleSummaryChange?.([summarySheet?.[0] || [], ...contextFilteredRowItems.map(({ rowIndex }) => summarySheet[rowIndex + 1])]);
  }, [summarySheet, contextFilteredRowItems, onVisibleSummaryChange, remotePage]);
  const remoteGroups = useMemo(
    () => (remotePage?.layout?.groups || EMPTY_GROUPS).map(group=>({...group,items:group.rowIndices.map(rowIndex=>({rowIndex}))})),
    [remotePage?.layout],
  );
  const localGroups = useMemo(
    () => continuous ? EMPTY_GROUPS : buildCodeArchitectureHazardGroups(headers, contextFilteredRowItems),
    [continuous,contextFilteredRowItems,headers],
  );
  const hazardGroups=continuous?remoteGroups:localGroups;
  const remoteGroupByRow = useMemo(()=>new Map(remoteGroups.flatMap(group=>group.items.map(item=>[item.rowIndex,group.key]))),[remoteGroups]);
  const rowIdentity = useCallback(item => {
    const index = headers.indexOf('Raw Analysis Row ID');
    return index >= 0 && item.row?.[index] ? item.row[index] : item.rowIndex;
  }, [headers]);
  const localWindow=useHazardRowWindow(continuous?EMPTY_GROUPS:hazardGroups,collapsedInterfaceKeys,visibleColumns,columnWidths,searchTableRef,storageKey,rowIdentity,!continuous);
  const continuousWindow=useContinuousHazardRowWindow(continuous?hazardGroups:EMPTY_GROUPS,collapsedInterfaceKeys,visibleColumns,columnWidths,searchTableRef,remotePage?.queryKey || storageKey,{enabled:continuous,rowsByIndex:remotePage?.rowsByIndex || EMPTY_LOADED_ROWS});
  const rowWindow=continuous?continuousWindow:localWindow;
  const requestRemoteRows=remotePage?.requestRows;
  useEffect(()=>{
    if(continuous)requestRemoteRows(continuousWindow.requestedRowIndices,continuousWindow.viewportRowIndices);
  },[continuous,requestRemoteRows,continuousWindow.requestedRowIndices,continuousWindow.viewportRowIndices]);
  const {reveal:revealHazardRow}=rowWindow;
  const revealedRequest=useRef(null);
  const resolvedCallback=useRef(onRowFocusResolved);
  resolvedCallback.current=onRowFocusResolved;
  useEffect(()=>{
    if(highlightedRowIndex==null){revealedRequest.current=null;return;}
    const key=`${storageKey}:${focusRequestKey}:${highlightedRowIndex}`;
    if(revealedRequest.current?.key===key)return;
    const request={key,completed:false};
    revealedRequest.current=request;
    const scheduled=revealHazardRow(highlightedRowIndex, element=>{
      if(revealedRequest.current!==request || request.completed)return;
      element.scrollIntoView?.({behavior:'instant',block:'nearest'});
      request.completed=true;
      resolvedCallback.current?.(focusRequestKey);
    });
    if(!scheduled)revealedRequest.current=null;
    // StrictMode and dependency changes cancel setup before positioning can
    // finish. Only completed requests may suppress a subsequent setup.
    return ()=>{
      if(revealedRequest.current===request && !request.completed)revealedRequest.current=null;
    };
  },[highlightedRowIndex,focusRequestKey,storageKey,revealHazardRow,hazardGroups,collapsedInterfaceKeys,rowWindow.preparing]);
  useEffect(() => {
    const table=searchTableRef.current;
    if(!table)return;
    return registerTableSearchProvider(table,()=>modelTableSearchEntries({
      table,label:'Code architecture hazard analysis',indexes:visibleColumns.map(column=>column.index),
      getRowId:index=>`cba-hazard-row-${index}`, revealRow:revealHazardRow,
      items:continuous
        ? [...remotePage.rowsByIndex].filter(([index])=>remoteGroupByRow.has(index)&&!collapsedInterfaceKeys.has(remoteGroupByRow.get(index))).map(([originalIndex,row])=>({row,originalIndex}))
        : hazardGroups.filter(group=>!collapsedInterfaceKeys.has(group.key)).flatMap(group=>group.items.map(item=>({row:item.row,originalIndex:item.rowIndex}))),
    }));
  },[hazardGroups,collapsedInterfaceKeys,visibleColumns,revealHazardRow,rowWindow.preparing,continuous,remotePage?.rowsByIndex,remoteGroupByRow]);
  const visibleInterfaceKeys = useMemo(() => hazardGroups.map((group) => group.key), [hazardGroups]);

  useEffect(() => {
    setCollapsedInterfaceKeys(new Set());
  }, [hazardGroups, storageKey, summarySheet]);

  useEffect(() => {
    if (!collapseAllRequest?.version) return;
    if (collapseAllRequest.collapsed) {
      setCollapsedInterfaceKeys(new Set(visibleInterfaceKeys));
    } else {
      setCollapsedInterfaceKeys(new Set());
    }
  }, [collapseAllRequest, visibleInterfaceKeys]);

  useEffect(() => {
    const allCollapsed = visibleInterfaceKeys.length > 0
      && visibleInterfaceKeys.every((key) => collapsedInterfaceKeys.has(key));
    onGroupStateChange?.({ allCollapsed, groupCount: visibleInterfaceKeys.length });
  }, [collapsedInterfaceKeys, onGroupStateChange, visibleInterfaceKeys]);

  useEffect(() => {
    if (highlightedRowIndex == null) return;
    if (continuous) {
      const group=hazardGroups.find(item=>item.items.some(row=>row.rowIndex===highlightedRowIndex));
      if(group && collapsedInterfaceKeys.has(group.key))setCollapsedInterfaceKeys(current=>{const next=new Set(current);next.delete(group.key);return next;});
      return;
    }
    if (!rowItems.some(item => item.rowIndex === highlightedRowIndex)) return;
    if (!filteredRowItems.some(item => item.rowIndex === highlightedRowIndex)) filterState.clearAllFilters();
    if (!contextFilteredRowItems.some(item => item.rowIndex === highlightedRowIndex) && selectedOperationalContextId !== "all") {
      onSelectedOperationalContextChange?.("all");
    }
    const group = hazardGroups.find(item => item.items.some(row => row.rowIndex === highlightedRowIndex));
    if (group && collapsedInterfaceKeys.has(group.key)) {
      setCollapsedInterfaceKeys(current => { const next = new Set(current); next.delete(group.key); return next; });
    }
  }, [highlightedRowIndex, focusRequestKey, rowItems, filteredRowItems, contextFilteredRowItems,
    filterState, selectedOperationalContextId, onSelectedOperationalContextChange, hazardGroups, collapsedInterfaceKeys, continuous]);
  const tableColumnCount = visibleColumns.length
    + (showCombinedContext ? 1 : 0)
    + (onDeleteRow && !readOnly ? 1 : 0)
    + (showReview && reviewItems.length > 0 ? 1 : 0);
  const renderHazardRow = ({ row, rowIndex, windowKey, entryIndex }) => {
    const reviewItem = reviewByRow?.get?.(rowIndex) || null;
    const rejected = reviewItem?.status === REVIEW_STATUSES.REJECTED;
    const highlighted = highlightedRowIndex === rowIndex;
    const rowId = getCellByHeader(row, "Raw Analysis Row ID") || getCellByHeader(row, "Trace ID") || `cba-hazard-row-${rowIndex + 1}`;
    const findingId = getCellByHeader(row,'UCA / SD ID') || String(rowIndex+1);
    const findingKey = JSON.stringify([storageKey,rowIndex,findingId]);
    const compact = isScenario && !expandedFindings.has(findingKey);
    const operationalScenario = getCellByHeader(row, "Operational Scenario") || "Unspecified scenario";
    const operationalMode = getCellByHeader(row, "Operational Mode") || "Unspecified mode";
    const operatingConditions = getCellByHeader(row, "Operating Conditions");
    const contextAssumptions = getCellByHeader(row, "Context Assumptions");
    const operationalContextLabel = `${operationalScenario} · ${operationalMode}`;
    const operationalContextTitle = [
      operationalContextLabel,
      operatingConditions ? `Conditions: ${operatingConditions}` : "",
      contextAssumptions ? `Assumptions: ${contextAssumptions}` : "",
    ].filter(Boolean).join("\n");
    const selectForCollaborator = (column = null) => {
      const cellKey = column ? `${rowId}:${column.index}` : rowId;
      setSelectedCellKey((current) => current === cellKey ? "" : cellKey);
      onCollaboratorSelectionChange?.(selectedCellKey === cellKey ? null : {
        kind: column ? "table-cell" : "table-row",
        source: "code-architecture-hazard-analysis",
        tableId: "code-architecture-hazard-analysis",
        id: rowId,
        title: `Code architecture hazard row ${rowIndex + 1}`,
        primary: {
          rowId,
          rowIndex,
          rowNumber: rowIndex + 1,
          ...(column ? {
            columnIndex: column.index,
            columnLabel: column.label,
            value: hazardResultCell(row?.[column.index]),
          } : {}),
        },
        selectedRows: [{
          rowId,
          rowIndex,
          rowNumber: rowIndex + 1,
          values: Object.fromEntries(headers.flatMap((header, index) =>
            isResultReviewColumn(header) ? [] : [[header, hazardResultCell(row?.[index])]])),
        }],
      });
    };
    return (
      <tr
        key={windowKey}
        data-window-key={windowKey}
        data-hazard-row-index={rowIndex}
        aria-rowindex={entryIndex == null ? undefined : entryIndex + 2}
        id={`cba-hazard-row-${rowIndex}`}
        onClick={() => selectForCollaborator()}
        className={`cursor-pointer align-top transition-colors ${
          highlighted
            ? "bg-amber-50 ring-2 ring-[#F3B63F] ring-inset"
            : selectedCellKey === rowId || selectedCellKey.startsWith(`${rowId}:`)
              ? "bg-blue-50 ring-1 ring-inset ring-blue-300"
            : rejected
              ? "bg-rose-50/60"
              : ""
        }`}
      >
        {onDeleteRow && !readOnly && (
          <td className="px-3 py-2">
            <button
              type="button"
              className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
              onClick={(event) => {
                event.stopPropagation();
                onDeleteRow(rowIndex);
              }}
            >
              Delete
            </button>
          </td>
        )}
        {showReview && reviewItems.length > 0 && (
          <td className="px-3 py-2">
            <ReviewStatusBadge
              reviewItem={reviewItem}
              openOptions={{
                ...reviewDrawerOptions,
                reviewItemIds: reviewItems.map((item) => item.id),
              }}
            />
          </td>
        )}
        {showCombinedContext && <td className="px-3 py-2 align-top">
          <span
            className="inline-flex max-w-full rounded-full bg-slate-100 px-2 py-1 text-[11px] font-medium leading-4 text-slate-700"
            title={operationalContextTitle}
          >
            {operationalContextLabel}
          </span>
        </td>}
        {visibleColumns.map(({ header, index: colIndex }, visibleIndex) => {
          const field = headers[colIndex];
          const pinned = pinnedOffsets.has(colIndex);
          const details = isScenario && !compact ? SCENARIO_DETAILS.get(field) : null;
          const traceType = traceColumnType(header);
          const rawValue = String(hazardResultCell(row?.[colIndex]));
          const value = isScenario ? displayStatement(field, rawValue) : rawValue;
          return (
            <td
              data-column-index={colIndex}
              style={pinned ? {'--identity-left': pinnedOffsets.get(colIndex) + 'px'} : undefined}
              title={isScenario && field === 'Scenario ID' ? operationalContextTitle : undefined}
              key={`${rowIndex}-${colIndex}`}
              className={`${pinned ? "scenario-identity" : ""} whitespace-pre-wrap break-words px-3 py-2 text-slate-700 ${selectedCellKey === `${rowId}:${colIndex}` ? "bg-blue-100 ring-1 ring-inset ring-blue-400" : ""} ${rejected ? "text-rose-900 line-through decoration-rose-400" : ""}`}
              onClick={(event) => {
                event.stopPropagation();
                selectForCollaborator({ index: colIndex, label: header || `Column ${colIndex + 1}` });
              }}
            >
              {traceType && value ? (
                <HazardDiagramCell header={header} value={value} read={name=>getCellByHeader(row,name)}
                  functionalTraceIds={functionalTraceIds} onOpenArchitectureTarget={onOpenArchitectureTarget} compact={compact}/>
              ) : compact ? <span className="line-clamp-3">{value}</span> : value}
              {isScenario && visibleIndex === 0 && <button type="button" className="mt-1 block text-xs font-medium underline"
                aria-expanded={!compact} aria-label={(compact?'Expand':'Collapse')+' finding '+findingId}
                onClick={event=>{
                  event.stopPropagation();
                  setExpandedFindings(current=>{
                    const next=new Set(current);
                    if (next.has(findingKey)) next.delete(findingKey);
                    else next.add(findingKey);
                    return next;
                  });
                }}>{compact?'Show more':'Show less'}</button>}
              {isScenario && visibleIndex===0 && onOpenHazardGroups && <button type="button"
                className="mt-1 block text-xs underline" aria-label={'Hazard groups for '+findingId}
                onClick={event=>{event.stopPropagation();onOpenHazardGroups(rowIndex);}}>View groups</button>}
              {details?.map(name => {
                const detail = hazardResultCell(getCellByHeader(row, name));
                if (!detail || !hiddenColumnSet.has(String(headers.indexOf(name)))) return null;
                return <div key={name} className="mt-2 text-xs">
                  <strong className="block">{name}</strong>{detail}
                </div>;
              })}
            </td>
          );
        })}
      </tr>
    );
  };

  if (rowWindow.error) return <div role="alert">Unable to prepare hazard table: {rowWindow.error.message}</div>;
  if (continuous && !remotePage.layout) return remotePage.loadState?.status === 'failed' || suppressLoadingIndicator
    ? null : <TablePreparationProgress label="Preparing hazard analysis" progress={remotePage.loadState?.progress} />;
  if (rowWindow.preparing) return suppressLoadingIndicator ? null
    : <TablePreparationProgress label="Preparing hazard table" progress={rowWindow.progress} />;

  if (!isRemote && (!Array.isArray(summarySheet) || summarySheet.length < 2)) {
    return (
      <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-5 text-sm text-slate-500">
        No code architecture hazard summary has been generated yet.
      </div>
    );
  }

  const viewportLoading=continuous
    ? !remotePage.rowError && continuousWindow.viewportRowIndices.some(index=>!remotePage.rowsByIndex.has(index))
    : Boolean(remotePage?.loading);
  return (
    <div className={`${className || "max-h-80"} flex min-h-0 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white`}>
      {scenarioCounts.length>0 && <div role="group" aria-label="Filter findings by scenario"
        className="flex shrink-0 items-center gap-2 overflow-x-auto whitespace-nowrap border-b px-3 py-2 text-xs">
        <span className="font-medium">Scenarios</span>
        {[[null,0],...scenarioCounts].map(([id,count])=>{
          const selected=id ? activeScenarios.includes(id) : !activeScenarios.length;
          return <button key={id || ''} type="button" aria-pressed={selected}
            title="Counts in the selected context and search before column filters"
            className={'rounded border px-2 py-1 '+(selected?'bg-blue-700 text-white':'hover:bg-blue-50')}
            onClick={()=>filterScenario(id)}>{id ? id+' · '+count : 'All'}</button>;
        })}
      </div>}
      <div className="flex shrink-0 items-center justify-end gap-2 border-b border-slate-100 bg-white px-3 py-2">
        <div className="mr-auto flex h-6 min-w-0 items-center whitespace-nowrap text-sm text-slate-600">
          <span role="status">{remotePage
            ? `${remotePage.total.toLocaleString()} of ${(remotePage.unfilteredTotal ?? remotePage.total).toLocaleString()} rows match filters`
            : `${contextFilteredRowItems.length.toLocaleString()} of ${rows.length.toLocaleString()} rows match filters`}</span>
          {viewportLoading && !suppressLoadingIndicator && <TablePreparationProgress label="Loading hazard rows" progress={null} className="!py-0 !pl-3" />}
        </div>
        {filterState.activeFilterCount > 0 && <button type="button" className="text-sm font-medium text-blue-700" onClick={filterState.clearAllFilters}>Clear filters</button>}
        <ColumnVisibilityMenu
          columns={columnOptions.map((column) => ({ key: column.key, label: column.label }))}
          hiddenKeys={hiddenColumnKeys}
          onChange={setHiddenColumnKeys}
        />
        {remotePage ? <button type="button" onClick={()=>remotePage.copy(copySourceColumns.map(c=>c.index))}>Copy matching rows</button> : <CopyTableButton label="Copy code architecture hazard analysis table" columns={copyColumns} rows={contextFilteredRowItems} />}
      </div>
      <div ref={scrollViewportRef}
        onDragOver={event=>{if(draggedColumn.current!=null){event.preventDefault();columnAutoScroll.update(event.clientX,event.clientY);}}}
        onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget))columnAutoScroll.stop();}}
        onDrop={()=>columnAutoScroll.stop()}
        className={`min-h-0 flex-1 overflow-auto ${isScenario ? "scenario-findings-scroll" : ""}`} data-hazard-scroll={continuous ? "true" : undefined} style={continuous ? {overflowAnchor:"none"} : undefined}>
      <table data-hazard-total={remotePage?.total} data-hazard-cache-rows={remotePage?.cacheStats?.rows} data-hazard-cache-bytes={remotePage?.cacheStats?.bytes} aria-busy={viewportLoading || undefined} aria-rowcount={continuous ? rowWindow.totalEntries + 1 : undefined} ref={searchTableRef} aria-label="Code architecture hazard analysis" className="table-fixed text-left text-sm" style={{ width: tablePixelWidth, minWidth: tablePixelWidth }}>
        <colgroup>
          {onDeleteRow && !readOnly && <col style={{ width: actionsColumnWidth, minWidth: actionsColumnWidth }} />}
          {showReview && reviewItems.length > 0 && <col style={{ width: reviewColumnWidth, minWidth: reviewColumnWidth }} />}
          {showCombinedContext && <col style={{ width: operationalContextColumnWidth, minWidth: operationalContextColumnWidth }} />}
          {visibleColumns.map(({ key, index }) => (
            <col
              key={key}
              style={{
                width: columnWidths[key] || defaultColumnWidths[String(index)] || 180,
                minWidth: 120,
              }}
            />
          ))}
        </colgroup>
        <thead className="sticky top-0 z-10 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            {onDeleteRow && !readOnly && (
              <th className="border-b border-slate-200 px-3 py-2" style={{ width: actionsColumnWidth, minWidth: actionsColumnWidth }}>
                Actions
              </th>
            )}
            {showReview && reviewItems.length > 0 && (
              <th className="border-b border-slate-200 px-3 py-2" style={{ width: reviewColumnWidth, minWidth: reviewColumnWidth }}>
                Review
              </th>
            )}
            {showCombinedContext && <th
              className="border-b border-slate-200 bg-slate-50 px-3 py-2"
              style={{ width: operationalContextColumnWidth, minWidth: operationalContextColumnWidth }}
            >
              Operational context
            </th>}
            {visibleColumns.map(({ header, key, index }, visibleIndex) => (
              <FilterableHeaderCell
                key={`${header}-${index}`}
                label={header || `Column ${index + 1}`}
                index={index}
                formatOption={hazardResultCell}
                className={`border-b border-slate-200 bg-slate-50 px-3 py-2 ${pinnedOffsets.has(index) ? 'scenario-identity' : ''}`}
                style={{
                  '--identity-left': pinnedOffsets.has(index) ? pinnedOffsets.get(index) + 'px' : undefined,
                  zIndex: isScenario && filterState.openIndex === index ? 3 : undefined,
                  width: columnWidths[key] || defaultColumnWidths[String(index)] || 180,
                  minWidth: 120,
                }}
                filterState={filterState}
                onResizeStart={(event)=>handleColumnResizeStart(event,visibleIndex)}
                columnDrag={columnDrag(index)}
              />
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rowWindow.top>0 && <tr aria-hidden="true"><td colSpan={tableColumnCount} style={{height:rowWindow.top,padding:0,border:0}} /></tr>}
          {rowWindow.visible.map(entry=>{
            if(entry.item){
              let row=continuous?remotePage.rowsByIndex.get(entry.item.rowIndex):entry.item.row;
              if(!row)return <tr key={entry.key} data-window-key={entry.key} data-hazard-loading-row="true" aria-rowindex={entry.index+2} aria-busy="true"><td colSpan={tableColumnCount} style={{height:entry.height,padding:0}} /></tr>;
              if(continuous && isFha){
                const originalHeaders=summarySheet[0];
                const cell=name=>String(row[originalHeaders.indexOf(name)]??'').trim();
                row=[...row,...headers.slice(originalHeaders.length).map(name=>name==='Operational Context'?`${cell('Operational Scenario') || 'Unspecified scenario'} · ${cell('Operational Mode') || 'Unspecified mode'}`:'')];
              }
              return renderHazardRow({...entry.item,row,windowKey:entry.key,entryIndex:entry.index});
            }
            const group=entry.group,interfaceCollapsed=collapsedInterfaceKeys.has(group.key);
            return <tr key={entry.key} data-window-key={entry.key} aria-rowindex={entry.index == null ? undefined : entry.index+2} className="bg-blue-50 text-blue-900">
              <td colSpan={tableColumnCount} className="border-y border-blue-100 px-3 py-2">
                <button type="button" className="flex w-full items-center gap-2 text-left text-sm font-semibold"
                  onClick={()=>setCollapsedInterfaceKeys(current=>{const next=new Set(current);if(next.has(group.key))next.delete(group.key);else next.add(group.key);return next;})}
                  aria-expanded={!interfaceCollapsed}>
                  {interfaceCollapsed?<ChevronRight size={16}/>:<ChevronDown size={16}/>}
                  <span className="min-w-0 flex-1">{group.label}</span>
                  <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-blue-700">{group.rowCount} analysis variant{group.rowCount===1?'':'s'}</span>
                </button>
              </td>
            </tr>;
          })}
          {rowWindow.bottom>0 && <tr aria-hidden="true"><td colSpan={tableColumnCount} style={{height:rowWindow.bottom,padding:0,border:0}} /></tr>}
        </tbody>
      </table>
      {!viewportLoading && (continuous ? remotePage.total === 0 : contextFilteredRowItems.length === 0) && (
        <div className="border-t border-slate-100 px-3 py-6 text-center text-sm text-slate-500">
          No hazard rows match the active column or operational-context filters.
        </div>
      )}

      </div>
    </div>
  );
}
