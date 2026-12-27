import VirtualTableBody from '../../components/VirtualTableBody';
import TablePreparationProgress from './TablePreparationProgress';
import usePreparedArtifactRows from './usePreparedArtifactRows';
import { SHOW_TABLE_REVIEW_COLUMNS } from "../../components/tablePresentation";
import { resultEvidenceText } from "../../lib/generatedResultPresentation";
import CopyTableButton from '../../components/CopyTableButton';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FilterableHeaderCell, useColumnFilters } from "../../components/FilterableTableHeader";
import ReviewStatusBadge from "../results-review/ReviewStatusBadge";
import { REVIEW_STATUSES } from "../results-review/reviewTypes";
import ColumnVisibilityMenu from "./ColumnVisibilityMenu";
import {
  architectureRefsLabel,
  cellText,
  parentIdsFromRow,
  rowIdentity,
  splitIds,
} from "./artifactUtils";

const EMPTY_PREPARED_ROWS = [];
const EMPTY_CONTEXT = {};
const RESULT_TEXT_COLUMNS = new Set(['rationale', 'verificationMethod', 'requirementText', 'linkedVerification']);
const MIN_COLUMN_WIDTH = 120;
const MAX_COLUMN_WIDTH = 720;

const PARENT_LINK_FIELDS = {
  parentSwRequirement: "software-requirement",
  parentSystemRequirement: "system-requirement",
  parentRequirement: "subsystem-requirement",
};

export function artifactResultValue(row, key) {
  const value = row?.[key];
  return RESULT_TEXT_COLUMNS.has(key) && row?.source !== 'manual' ? resultEvidenceText(value) : value;
}

function valueForColumn(row, column, context) {
  if (typeof column.getValue === "function") return column.getValue(row, context);
  if (column.key === "architectureSource") return architectureRefsLabel(row.sourceArchitectureRefs);
  if (PARENT_LINK_FIELDS[column.key]) {
    return cellText(row?.[column.key]) || parentIdsFromRow(row, column.key, PARENT_LINK_FIELDS[column.key]).join(", ");
  }
  return artifactResultValue(row, column.key);
}

function AutoResizeTextarea({
  value,
  onChange,
  onBlur,
  autoFocus = false,
  disabled = false,
  minRows = 1,
  className = "",
}) {
  const ref = useRef(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${node.scrollHeight}px`;
  }, [value]);

  useEffect(() => {
    if (!autoFocus) return;
    const node = ref.current;
    if (!node) return;
    node.focus();
    node.setSelectionRange?.(node.value.length, node.value.length);
  }, [autoFocus]);

  return (
    <textarea
      ref={ref}
      rows={minRows}
      value={value}
      onChange={onChange}
      onBlur={onBlur}
      className={`w-full resize-none overflow-hidden whitespace-pre-wrap break-words rounded-md border border-transparent bg-transparent px-2 py-1 outline-none hover:border-slate-200 focus:border-blue-500 focus:bg-white ${className}`}
      disabled={disabled}
    />
  );
}

function rowFocusAliases(row = {}, rowIndex = 0) {
  return [
    row.id,
    row.internalId,
    rowIdentity(row, rowIndex),
    row.sourceTraceId,
    row.hazardSummaryRef,
  ].map((value) => String(value || "").trim()).filter(Boolean);
}

function rowMatchesFocus(row = {}, rowIndex = 0, highlightedSet = new Set()) {
  return rowFocusAliases(row, rowIndex).some((id) => highlightedSet.has(id));
}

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

export default function EngineeringArtifactTable({
  rows = [],
  columns = [],
  copyLabel = "Copy table",
  preparationLabel = "Preparing table",
  loading = false,
  compact = false,
  loadingLabel = "Loading table",
  loadingProgress = null,
  loadingError = null,
  onUpdateRow,
  onDeleteRow,
  storageKey = "engineering-artifact-table:latest",
  reviewItems = [],
  reviewByRow,
  reviewDrawerOptions = {},
  onOpenTrace,
  highlightedRowIds = EMPTY_PREPARED_ROWS,
  onFocusResolved,
  focusRequestKey,
  emptyMessage = "No rows yet.",
  noMatchMessage = "No rows match the active column filters.",
  showActions = true,
  showReview: requestedShowReview = true,
  readOnly = false,
  tableContext = EMPTY_CONTEXT,
  onCollaboratorSelectionChange,
  collaboratorSelection,
  remotePage,
  toolbarControls,
}) {
  const highlightedSet = useMemo(
    () => new Set((Array.isArray(highlightedRowIds) ? highlightedRowIds : []).map((id) => String(id))),
    [highlightedRowIds]
  );
  const rowEstimate = compact ? 64 : 120;
  const preparation = usePreparedArtifactRows(rows, storageKey, rowEstimate);
  const lastDisplayed = useRef(null);
  // An empty cache is not a confirmed empty saved table. Keep a previously
  // displayed source available during refresh, but never show superseded rows.
  const canDisplay = preparation.prepared && (preparation.prepared.length > 0 || (!loading && !loadingError)
    || (lastDisplayed.current?.scope === storageKey && lastDisplayed.current.rows === rows));
  useLayoutEffect(() => {
    if (canDisplay) lastDisplayed.current = {scope: storageKey, rows};
    else if (lastDisplayed.current?.scope !== storageKey) lastDisplayed.current = null;
  }, [canDisplay, rows, storageKey]);
  const displayRows = preparation.prepared || EMPTY_PREPARED_ROWS;
  const columnOptions = useMemo(
    () => columns.map((column, index) => ({
      ...column,
      width: compact ? Math.max(MIN_COLUMN_WIDTH, Math.round((column.width || 180) * (column.longText ? 0.9 : 0.8))) : column.width,
      originalIndex: index,
      visibilityKey: column.key || String(index),
    })),
    [columns, compact]
  );
  const defaultHiddenColumns = useMemo(() => [], []);
  const [hiddenColumnKeys, setHiddenColumnKeys] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(`${storageKey}:hidden-columns`) || "[]");
      return Array.isArray(saved) ? saved : defaultHiddenColumns;
    } catch {
      return defaultHiddenColumns;
    }
  });
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(`${storageKey}:hidden-columns`) || "[]");
      setHiddenColumnKeys(Array.isArray(saved) ? saved : defaultHiddenColumns);
    } catch {
      setHiddenColumnKeys(defaultHiddenColumns);
    }
  }, [defaultHiddenColumns, storageKey]);
  useEffect(() => {
    if (readOnly) return;
    try {
      localStorage.setItem(`${storageKey}:hidden-columns`, JSON.stringify(hiddenColumnKeys));
    } catch {}
  }, [hiddenColumnKeys, storageKey, readOnly]);
  const hiddenColumnSet = useMemo(() => new Set(hiddenColumnKeys), [hiddenColumnKeys]);
  const visibleColumns = useMemo(() => {
    const visible = columnOptions.filter((column) => !hiddenColumnSet.has(column.visibilityKey));
    return visible.length ? visible : columnOptions.slice(0, 1);
  }, [columnOptions, hiddenColumnSet]);
  const getFilterCell = React.useCallback((item, columnIndex) => {
    const column = visibleColumns[columnIndex];
    return column ? valueForColumn(item?.row, column, tableContext) ?? "" : "";
  }, [visibleColumns, tableContext]);
  const localFilterState = useColumnFilters(displayRows, getFilterCell, {scalable: true});
  const optionColumn = visibleColumns[localFilterState.openIndex]?.key;
  const optionSearch = localFilterState.searches[localFilterState.openIndex] || '';
  const requestOptions = remotePage?.requestOptions, cancelOptions = remotePage?.cancelOptions;
  useEffect(() => {
    if (requestOptions && optionColumn != null) {
      requestOptions(optionColumn, optionSearch);
      return () => cancelOptions?.();
    }
  }, [requestOptions, cancelOptions, optionColumn, optionSearch]);
  const optionsMatch = remotePage?.optionsRequest?.column === optionColumn && remotePage?.optionsRequest?.search === optionSearch;
  const filterState = remotePage ? {
    ...localFilterState, filteredRows: displayRows,
    filters: Object.fromEntries(visibleColumns.map((column,index) => [index,remotePage.filters[column.key] || []])),
    activeFilterCount: Object.keys(remotePage.filters).length,
    getOptions: () => optionsMatch ? remotePage.options : [],
    optionsLoading: !optionsMatch || remotePage.optionsLoading,
    optionsTruncated: optionsMatch && remotePage.optionsTruncated,
    setFilterValues: (index,values) => remotePage.setFilter(visibleColumns[index].key,values),
    toggleFilterValue: (index,value) => {
      const key=visibleColumns[index].key, values=remotePage.filters[key] || [];
      remotePage.setFilter(key,values.includes(value)?values.filter(item=>item!==value):[...values,value]);
    },
    clearAllFilters: remotePage.clearFilters,
  } : localFilterState;

  const defaultColumnWidths = useMemo(() => (
    Object.fromEntries(columnOptions.map((column) => [column.visibilityKey, column.width || 180]))
  ), [columnOptions]);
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
    const key = column?.visibilityKey || String(columnIndex);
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

  const showReview = SHOW_TABLE_REVIEW_COLUMNS && requestedShowReview;
  const reviewColumnWidth = showReview && reviewItems.length > 0 ? 110 : 0;
  const actionsColumnWidth = showActions ? (compact ? 72 : 110) : 0;
  const tablePixelWidth = visibleColumns.reduce(
    (sum, column) => sum + (columnWidths[column.visibilityKey] || column.width || 180),
    reviewColumnWidth + actionsColumnWidth
  );
  const visibleRows = filterState.filteredRows;
  const copyColumns = useMemo(() => visibleColumns.map(column => ({
    key: column.key,
    label: column.label,
    getValue: ({ row }) => cellText(valueForColumn(row, column, tableContext)),
  })), [visibleColumns, tableContext]);
  const [editingCellKey, setEditingCellKey] = useState("");
  const [selectedCellKey, setSelectedCellKey] = useState("");
  React.useEffect(() => {
    // Undefined allows standalone tables to retain their local selection behavior.
    // Parent-owned context removal must also remove the visual selection.
    if (collaboratorSelection === null) setSelectedCellKey("");
  }, [collaboratorSelection]);
  useEffect(() => {
    if (!highlightedSet.size || !filterState.activeFilterCount || filterState.filtering) return;
    const visibleMatch = visibleRows.some(({ row, rowIndex }) => rowMatchesFocus(row, rowIndex, highlightedSet));
    if (visibleMatch) return;
    const hiddenMatch = displayRows.some(({ row, rowIndex }) => rowMatchesFocus(row, rowIndex, highlightedSet));
    if (hiddenMatch) filterState.clearAllFilters();
  }, [displayRows, filterState, highlightedSet, visibleRows]);
  const revealRow = useMemo(() => highlightedSet.size ? visibleRows.find(({ row, rowIndex }) => rowMatchesFocus(row, rowIndex, highlightedSet)) : undefined, [visibleRows, highlightedSet]);
  const virtualModel = preparation.virtualModel;
  const virtualKey = React.useCallback(item => virtualModel?.keyByItem.get(item), [virtualModel]);
  const searchText = React.useCallback(({row}) => visibleColumns.map(column => cellText(valueForColumn(row, column, tableContext))).join(' '), [visibleColumns, tableContext]);
  const reviewItemIds = useMemo(() => reviewItems.map((item) => item.id), [reviewItems]);
  const cellPadding = compact ? "px-2 py-0.5" : "px-3 py-2";
  const thBase = `border-b border-slate-200 bg-slate-50 ${cellPadding}`;
  const tdBase = `border-b border-slate-100 align-top text-[13px] text-slate-800 ${cellPadding}`;

  const updateCell = React.useCallback((row, key, value) => {
    if (!row || !key || readOnly) return;
    onUpdateRow?.(row.id, { [key]: value });
  }, [onUpdateRow, readOnly]);

  const editableCellButtonClass = `block w-full whitespace-pre-wrap break-words rounded-md border border-transparent text-left text-xs text-slate-700 hover:border-slate-200 hover:bg-slate-50 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 ${compact ? "min-h-6 px-1 py-0.5 leading-4" : "min-h-[34px] px-2 py-1"}`;

  // One owner for both storage loading and row preparation. Keep a prepared
  // table visible while a background read is in progress.
  const loadingIndicator = !loadingError && (loading || !preparation.prepared)
    ? <TablePreparationProgress label={loading ? loadingLabel : preparationLabel} progress={loading ? loadingProgress : preparation.progress} />
    : null;
  if (!canDisplay && !toolbarControls) return loadingIndicator;

  return (
    <div className="min-h-0 flex flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white">
      {loadingIndicator}
      <div className={`flex shrink-0 flex-wrap items-center justify-end gap-1.5 border-b border-slate-100 bg-white ${cellPadding}`}>
        {toolbarControls}
        <span role="status" className="mr-auto text-xs text-slate-600">{filterState.filterError || (filterState.filtering ? 'Filtering rows…' : (remotePage?.rangeLabel ?? `${(remotePage?.total ?? visibleRows.length).toLocaleString()} of ${(remotePage?.unfilteredTotal ?? displayRows.length).toLocaleString()} rows match filters`))}</span>
        {filterState.activeFilterCount > 0 && <button type="button" className="text-sm font-medium text-blue-700" onClick={filterState.clearAllFilters}>Clear filters</button>}
        <ColumnVisibilityMenu
          columns={columnOptions.map((column) => ({
            key: column.visibilityKey,
            label: column.label,
          }))}
          hiddenKeys={hiddenColumnKeys}
          onChange={setHiddenColumnKeys}
        />
        <CopyTableButton label={remotePage ? "Copy current page" : copyLabel} columns={copyColumns} rows={visibleRows} />
      </div>
      {canDisplay && <div className="min-h-0 flex-1 overflow-auto">
      <table className="table-fixed text-left text-sm" style={{ minWidth: tablePixelWidth }}>
        <colgroup>
          {showActions && <col style={{ width: actionsColumnWidth, minWidth: actionsColumnWidth }} />}
          {showReview && reviewItems.length > 0 && <col style={{ width: reviewColumnWidth, minWidth: reviewColumnWidth }} />}
          {visibleColumns.map((column) => (
            <col
              key={column.visibilityKey}
              style={{
                width: columnWidths[column.visibilityKey] || column.width || 180,
                minWidth: 120,
              }}
            />
          ))}
        </colgroup>
        <thead className="sticky top-0 z-10 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            {showActions && <th className={thBase}>Actions</th>}
            {showReview && reviewItems.length > 0 && (
              <th className={thBase} style={{ width: reviewColumnWidth, minWidth: reviewColumnWidth }}>Review</th>
            )}
            {visibleColumns.map((column, index) => (
              <FilterableHeaderCell
                key={column.visibilityKey}
                label={column.label}
                index={index}
                className={thBase}
                style={{
                  width: columnWidths[column.visibilityKey] || column.width || 180,
                  minWidth: 120,
                }}
                filterState={filterState}
                onResizeStart={handleColumnResizeStart}
              />
            ))}
          </tr>
        </thead>
        <VirtualTableBody items={visibleRows} getKey={virtualKey} preparedModel={virtualModel}
          columns={visibleColumns.length + (showActions ? 1 : 0) + (showReview && reviewItems.length > 0 ? 1 : 0)}
          revealKey={revealRow ? virtualKey(revealRow) : null} requestKey={focusRequestKey}
          onReveal={onFocusResolved} searchText={searchText} label={copyLabel} estimate={rowEstimate}>
          {({ row, rowIndex }) => {
            const rowId = rowIdentity(row, rowIndex);
            const reviewItem = reviewByRow?.get?.(rowId) || reviewByRow?.get?.(rowIndex) || null;
            const rejected = reviewItem?.status === REVIEW_STATUSES.REJECTED;
            const highlighted = rowMatchesFocus(row, rowIndex, highlightedSet);
            const selectForCollaborator = (column = null) => {
              const nextKey = column ? `${rowId}:${column.key}` : rowId;
              setSelectedCellKey((current) => current === nextKey ? "" : nextKey);
              onCollaboratorSelectionChange?.(selectedCellKey === nextKey ? null : {
                kind: column ? "table-cell" : "table-row",
                source: "code-architecture-assurance",
                tableId: `code-architecture-${tableContext.kind || "assurance"}`,
                id: String(row.id || rowId),
                title: row.requirementText || row.designElementName || String(row.id || rowId),
                primary: {
                  rowId: String(row.id || rowId),
                  rowIndex,
                  rowNumber: rowIndex + 1,
                  ...(column ? {
                    columnIndex: column.originalIndex,
                    columnLabel: column.label,
                    value: valueForColumn(row, column, tableContext) ?? "",
                  } : {}),
                },
                selectedRows: [{ rowId: String(row.id || rowId), rowIndex, rowNumber: rowIndex + 1, values: row }],
              });
            };
            return (
              <tr
                key={rowId}
                onClick={() => selectForCollaborator()}
                className={`cursor-pointer align-top transition-colors ${
                  highlighted ? "bg-amber-50 ring-2 ring-[#F3B63F] ring-inset" : selectedCellKey === rowId || selectedCellKey.startsWith(`${rowId}:`) ? "bg-blue-50 ring-1 ring-inset ring-blue-300" : rejected ? "bg-rose-50/60" : ""
                }`}
              >
                {showActions && (
                  <td className={tdBase}>
                    {!readOnly && (
                      <button
                        type="button"
                        className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                        onClick={() => onDeleteRow?.(row.id)}
                      >
                        Delete
                      </button>
                    )}
                  </td>
                )}
                {showReview && reviewItems.length > 0 && (
                  <td className={tdBase}>
                    <ReviewStatusBadge
                      reviewItem={reviewItem}
                      openOptions={{
                        ...reviewDrawerOptions,
                        reviewItemIds,
                      }}
                    />
                  </td>
                )}
                {visibleColumns.map((column) => {
                  const value = cellText(valueForColumn(row, column, tableContext));
                  const tokens = column.getTokens ? column.getTokens(value) : splitIds(value);
                  const canLink = column.linkType && tokens.length > 0;
                  const editable = !readOnly && !column.readOnly && !column.getValue;
                  const cellKey = `${rowId}:${column.key}`;
                  const isEditing = editable && editingCellKey === cellKey;
                  return (
                    <td
                      key={`${rowId}-${column.key}`}
                      className={`${tdBase} ${selectedCellKey === `${rowId}:${column.key}` ? "bg-blue-100 ring-1 ring-inset ring-blue-400" : ""} ${rejected ? "text-rose-900" : ""}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        selectForCollaborator(column);
                      }}
                    >
                      {canLink ? (
                        <div className="flex flex-wrap gap-1">
                          {tokens.map((token, tokenIndex) => (
                            <button
                              key={`${token}-${tokenIndex}`}
                              type="button"
                              className="max-w-full whitespace-normal break-words rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-left text-xs font-semibold text-blue-700 underline-offset-2 hover:bg-blue-100 hover:underline"
                              onClick={() => onOpenTrace?.({ linkType: column.linkType, value: token, row, column })}
                            >
                              {token}
                            </button>
                          ))}
                        </div>
                      ) : column.readOnly || readOnly ? (
                        <span className="block whitespace-pre-wrap break-words text-xs text-slate-600">{value}</span>
                      ) : isEditing && column.longText ? (
                        <AutoResizeTextarea
                          minRows={2}
                          value={value}
                          onChange={(event) => updateCell(row, column.key, event.target.value)}
                          onBlur={() => setEditingCellKey("")}
                          autoFocus
                          className={compact ? "min-h-8" : "min-h-[54px]"}
                          disabled={!editable}
                        />
                      ) : isEditing ? (
                        <AutoResizeTextarea
                          minRows={1}
                          value={value}
                          onChange={(event) => updateCell(row, column.key, event.target.value)}
                          onBlur={() => setEditingCellKey("")}
                          autoFocus
                          disabled={!editable}
                        />
                      ) : (
                        <button
                          type="button"
                          className={`${editableCellButtonClass} ${column.longText && !compact ? "min-h-[54px]" : ""}`}
                          onClick={() => setEditingCellKey(cellKey)}
                          title={value}
                        >
                          {value || <span className="text-slate-400">Click to edit</span>}
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          }}
        </VirtualTableBody>
        {visibleRows.length === 0 && <tbody>
          {visibleRows.length === 0 && (
            <tr>
              <td
                className={`text-center text-sm text-slate-500 ${compact ? "px-2 py-3" : "px-3 py-8"}`}
                colSpan={visibleColumns.length + (showActions ? 1 : 0) + (showReview && reviewItems.length > 0 ? 1 : 0)}
              >
                {filterState.filterError || (filterState.filtering ? 'Filtering rows…' : rows.length ? noMatchMessage : emptyMessage)}
              </td>
            </tr>
          )}
        </tbody>}
      </table>

      </div>}
    </div>
  );
}
