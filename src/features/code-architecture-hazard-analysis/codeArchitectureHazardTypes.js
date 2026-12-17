export const CODE_ARCHITECTURE_HAZARD_SOURCE_TYPE = "code_based_architecture";

export const CODE_ARCHITECTURE_HAZARD_REVIEW_STATUSES = {
  DRAFT_AI_GENERATED: "draft_ai_generated",
  HUMAN_REVIEWED: "human_reviewed",
  SUPERSEDED: "superseded",
};

export const SCENARIO_STPA = "STPA-Scenario";

export const CODE_ARCHITECTURE_HAZARD_METHOD_OPTIONS = [
  { value: "STPA-Textbook", label: "STPA" },
  { value: SCENARIO_STPA, label: "STPA – Scenario-first" },
  { value: "HARA", label: "HARA" },
];

export const CODE_ARCHITECTURE_HAZARD_ARTIFACT_TYPE = "code_architecture_hazard_summary_table";
