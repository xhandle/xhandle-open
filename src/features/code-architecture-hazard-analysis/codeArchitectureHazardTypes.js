export const CODE_ARCHITECTURE_HAZARD_SOURCE_TYPE = "code_based_architecture";

export const CODE_ARCHITECTURE_HAZARD_REVIEW_STATUSES = {
  DRAFT_AI_GENERATED: "draft_ai_generated",
  HUMAN_REVIEWED: "human_reviewed",
  SUPERSEDED: "superseded",
};

export const SCENARIO_STPA = "STPA-Scenario";

export const CODE_ARCHITECTURE_HAZARD_METHOD_OPTIONS = [
  { value: SCENARIO_STPA, label: "STPA" },
];

export const CODE_ARCHITECTURE_HAZARD_ARTIFACT_TYPE = "code_architecture_hazard_summary_table";

// An interrupted analysis keeps its original method independently of the picker.
export function unfinishedLegacyMethod(run) {
  const attempt = run?.pendingAttempt || run;
  if (attempt?.runState !== "incomplete") return null;
  const method = attempt.hazardMethod || run.hazardMethod || (run.hazardGenerationMode === "bounded" ? "STPA-Textbook" : null);
  return ["STPA-Textbook", "HARA"].includes(method) ? method : null;
}
