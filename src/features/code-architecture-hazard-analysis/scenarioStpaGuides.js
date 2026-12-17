// The keys are stable wire identifiers. Labels and order are shared with STPA.
export const scenarioGuides = Object.freeze({
  NP: "Not providing the control action causes a hazard",
  P: "Providing the control action causes a hazard",
  EARLY: "The control action is provided too early",
  LATE: "The control action is provided too late",
  ORDER: "The control action is provided in the wrong order",
  SHORT: "The control action is stopped too soon",
  LONG: "The control action is applied too long",
});

export const legacyGuides = Object.freeze({
  NP: 'Not provided when required',
  P: 'Provided when unsafe / incorrect',
  T: 'Too early, too late, or out of order',
  D: 'Stopped too soon / applied too long',
});

export const currentScenarioVersion = 6;
export const scenarioVersion = recovery => recovery ? recovery.version ?? 5 : currentScenarioVersion;
export const guidesFor = version => version === 6 ? scenarioGuides : legacyGuides;
