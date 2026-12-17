import ActiveProjectsModal, { activeProjectEntries } from "./ActiveProjectsModal";
import React, { createContext, useContext, useMemo, useState, useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Loader2 } from "lucide-react";

const ActivityContext = createContext(null);
export const visibleActivityEntries = (activities) => Array.from(activities?.entries?.() || []).filter(([, activity]) => activity.status !== "paused" || activity.showWhenPaused);

export function ActivityProvider({ children }) {
  const [activities, setActivities] = useState(new Map()); // id -> {title, status, step, total, message, createdAt}
  const reportedActivities = useRef(new Map());

  useEffect(() => {
    const report = window.xhandleDesktop?.diagnosticsEnabled === false ? null : window.xhandleDesktop?.reportActivity;
    if (typeof report !== 'function') return;
    let timer;
    const flush = () => {
    const now = Date.now();
    let remaining = Infinity;
    for (const [id, activity] of activities) {
      const previous = reportedActivities.current.get(id);
      const transition = !previous || previous.status !== activity.status;
      if (!transition && previous.activity === activity) continue;
      if (!transition && now - previous.at < 1000) {remaining = Math.min(remaining, 1000 - (now - previous.at));continue;}
      reportedActivities.current.set(id, {status: activity.status, at: now, activity});
      try {
        report({phase: activity.title, status: activity.status, completed: activity.step, total: activity.total,
          transition, ...(activity.status === 'error' ? {message: activity.message} : {})});
      } catch {} // Diagnostic failures must never interrupt an analysis.
    }
    for (const id of reportedActivities.current.keys()) if (!activities.has(id)) reportedActivities.current.delete(id);
    if (Number.isFinite(remaining)) timer = setTimeout(flush, remaining);
    };
    flush();
    return () => clearTimeout(timer);
  }, [activities]);

  const startActivity = useCallback((id, payload) => {
    setActivities(prev => {
      const next = new Map(prev);
      next.set(id, {
        title: payload.title || "Working…",
        status: "running", // running | success | error | canceled
        step: payload.step ?? 0,
        total: payload.total ?? 0,
        message: payload.message || "",
        project: payload.project || null,
        createdAt: Date.now()
      });
      return next;
    });
  }, []);

  const updateActivity = useCallback((id, patch) => {
    setActivities(prev => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      const current = next.get(id);
      next.set(id, { ...current, ...patch });
      return next;
    });
  }, []);

  const finishActivity = useCallback((id, status = "success", message = "") => {
    setActivities(prev => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      const current = next.get(id);
      next.set(id, { ...current, status, message });
      // linger a bit longer so users can see the result
      setTimeout(() => {
        setActivities(later => {
          const n2 = new Map(later);
          n2.delete(id);
          return n2;
        });
      }, 4000); // was 2500
      return next;
    });
  }, []);

  const cancelActivity = useCallback((id) => finishActivity(id, "canceled"), [finishActivity]);

  const value = useMemo(() => ({
    activities,
    startActivity,
    updateActivity,
    finishActivity,
    cancelActivity
  }), [activities, startActivity, updateActivity, finishActivity, cancelActivity]);

  return <ActivityContext.Provider value={value}>{children}</ActivityContext.Provider>;
}

export function useActivityCenter({ optional = false } = {}) {
  const ctx = useContext(ActivityContext);
  if (!ctx && !optional) throw new Error("useActivityCenter must be used within <ActivityProvider />");
  return ctx;
}

function ProgressBar({ step, total, indeterminate, label }) {
  const pct = total > 0 ? Math.min(100, Math.round((step / total) * 100)) : 0;
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={indeterminate ? undefined : pct} aria-valuemin={0} aria-valuemax={100} className="w-full h-1.5 bg-neutral-200 rounded overflow-hidden">
      <div className={`h-1.5 bg-blue-600 rounded${indeterminate ? ' animate-pulse' : ''}`} style={{ width: indeterminate ? '30%' : `${pct}%` }} />
    </div>
  );
}

export function ActivitiesButton({ onOpenProject, dropdownId = "activities-dropdown" } = {}) {
  const { activities } = useActivityCenter();
  const visibleActivities = visibleActivityEntries(activities);
  const running = visibleActivities.some(([, activity]) => activity.status === "running");
  const [open, setOpen] = useState(false);
  const [showProjects, setShowProjects] = useState(false);
  const closeProjects = useCallback(() => setShowProjects(false), []);
  const projects = activeProjectEntries(activities);
  const openProject = project => { if (!onOpenProject) return; setOpen(false); setShowProjects(false); onOpenProject(project); };
  const [dropdownPosition, setDropdownPosition] = useState({ top: 0, right: 8 });
  const buttonRef = useRef(null);
  const dropdownRef = useRef(null);

  const positionDropdown = useCallback(() => {
    const rect = buttonRef.current?.getBoundingClientRect?.();
    if (!rect || typeof window === "undefined") return;
    setDropdownPosition({
      top: Math.round(rect.bottom + 8),
      right: Math.max(8, Math.round(window.innerWidth - rect.right)),
    });
  }, []);

  useEffect(() => {
    if (!open || typeof window === "undefined") return undefined;
    positionDropdown();
    const handlePointerDown = (event) => {
      if (buttonRef.current?.contains(event.target) || dropdownRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus?.();
      }
    };
    window.addEventListener("resize", positionDropdown);
    window.addEventListener("scroll", positionDropdown, true);
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("resize", positionDropdown);
      window.removeEventListener("scroll", positionDropdown, true);
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, positionDropdown]);

  const dropdown = open && typeof document !== "undefined" ? createPortal(
    <div
      ref={dropdownRef}
      id={dropdownId}
      className="fixed z-[2147483000] w-96 max-w-[90vw] rounded-xl border bg-white p-2 shadow-xl"
      style={{ ...dropdownPosition, maxHeight: "min(70vh, 560px)", overflowY: "auto" }}
      role="status"
      aria-live="polite"
    >
      <div className="flex justify-end border-b pb-1 mb-1"><button type="button" className="text-xs rounded px-2 py-1 hover:bg-neutral-100" onClick={() => { setOpen(false); setShowProjects(true); }}>Active projects · {projects.length}</button></div>
      {visibleActivities.length === 0 ? (
        <div className="p-3 text-sm text-neutral-500">No active activities.</div>
      ) : (
        visibleActivities
          .sort((a, b) => b[1].createdAt - a[1].createdAt)
          .map(([id, a]) => {
            const pct = a.status === "running" && !a.indeterminate && a.total > 0
              ? Math.min(100, Math.round((a.step / a.total) * 100))
              : null;
            return (
              <div key={id} className="p-3 rounded-lg hover:bg-neutral-50">
                <div className="flex items-center gap-2">
                  {a.status === "running" && <Loader2 className="w-4 h-4 animate-spin text-neutral-500" />}
                  <div className="font-medium text-sm min-w-0 break-words [overflow-wrap:anywhere]">{a.project && onOpenProject ? <button type="button" className="text-left hover:underline" onClick={() => openProject(a.project)}>{a.project.name} · {a.title}</button> : a.title}</div>
                  <div className="ml-auto text-xs text-neutral-500 capitalize">
                    {a.statusLabel || a.status}{pct != null ? ` · ${pct}%` : ""}
                  </div>
                </div>
                {a.message && (
                  <div className="mt-1 whitespace-normal break-words text-xs text-neutral-600 [overflow-wrap:anywhere]">
                    {a.message}
                  </div>
                )}
                {a.progressLabel && <p className="mt-1 text-xs text-neutral-500">{a.progressLabel}</p>}
                {a.status === "running" && (
                  <div className="mt-2"><ProgressBar step={a.step} total={a.total} indeterminate={a.indeterminate || !a.total} label={a.statusLabel || a.title} /></div>
                )}
              </div>
            );
          })
      )}
    </div>,
    document.body,
  ) : null;

  return (
    <div className="relative">
      <button
        type="button"
        ref={buttonRef}
        onClick={() => setOpen(o => !o)}
        className="relative inline-flex items-center gap-2 px-3 py-1.5 text-sm rounded-lg border bg-white hover:bg-neutral-50"
        title="Activities"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={dropdownId}
      >
        <span className="relative flex h-2.5 w-2.5">
          {running ? (
            <>
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-600 opacity-60"></span>
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-blue-600"></span>
            </>
          ) : (
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-neutral-300"></span>
          )}
        </span>
        <span className="font-medium">Activities</span>
        <ChevronDown className={`w-4 h-4 transition ${open ? "rotate-180" : ""}`} />
      </button>

      {dropdown}
      {showProjects && <ActiveProjectsModal projects={projects} onClose={closeProjects} onOpen={openProject} />}
    </div>
  );
}
