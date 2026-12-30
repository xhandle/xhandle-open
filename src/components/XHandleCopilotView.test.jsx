jest.mock("react-markdown", () => function ReactMarkdownMock({ children, components }) {
  if (global.__testCollaboratorReviewTable && String(children).includes('REVIEW_FIXTURE')) {
    const Table = components.table, Cell = components.td;
    return <Table><tbody><tr><Cell><a href="#review-fixture">Review object</a></Cell></tr></tbody></Table>;
  }
  return <div>{children}</div>;
});
global.TextDecoder = global.TextDecoder || require("node:util").TextDecoder;
global.IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("remark-gfm", () => jest.fn());
jest.mock("rehype-sanitize", () => ({
  __esModule: true,
  default: jest.fn(),
  defaultSchema: {},
}));
jest.mock("html2canvas", () => jest.fn());
jest.mock("lucide-react", () => {
  const Icon = () => <span />;
  return new Proxy({}, { get: () => Icon });
});
jest.mock("./RegionLassoOverlay", () => ({ openRegionSelector: jest.fn() }));
jest.mock("./utils/copilotContextBus", () => ({
  pushRegionContext: jest.fn(),
  popAllRegionContext: jest.fn(() => []),
}));
jest.mock("../features/workspace-graph", () => ({
  buildWorkspaceLLMContext: jest.fn(),
}));
const React = require("react");
const { act } = React;
const { createRoot } = require("react-dom/client");

const {
  captureSelectionAsImage,
  CollaboratorComposerMenu,
  CollaboratorPromptComposer,
  CollaboratorChoicePrompt,
  collaboratorClipboardHtmlToMarkdown,
  FunctionalVibeReviewRecoveryCard,
  FunctionalVibeReviewCard,
  HazardDownstreamImpactCard,
  HazardVibeReviewCard,
  FUNCTIONAL_DECOMPOSITION_GENERATION_INSTRUCTIONS,
  SUBSYSTEM_ARCHITECTURE_REVIEW_SYSTEM_PROMPT,
  buildFunctionalAbstractionChoiceMessage,
  buildCollaboratorChatPayload,
  buildCollaboratorVoiceGreeting,
  canAdvancePastMissingHazardReviewRow,
  getPendingFunctionalProjectCreateName,
  waitForCommittedHazardReviewRow,
  waitForHydratedHazardReviewState,
  buildContextualVibeReviewOptions,
  buildContextualVibeReviewQueuePrompt,
  buildCollaboratorContinuationMessages,
  buildCollaboratorModelOptions,
  buildResolvedAbstractionRequest,
  buildPendingFunctionalDraftRevisionRequest,
  buildPromptContentFromContext,
  buildHistoryUserMessage,
  compactPromptHistory,
  isDiagramFunctionalDecompositionRequest,
  isContextualVibeReviewIntent,
  isFunctionalDecompositionTableResponse,
  isHazardAnalysisQuestion,
  hasGenericControlActionsInFunctionalTable,
  inferFunctionalAbstractionLevel,
  isFunctionalDraftDecisionFollowUp,
  resolvePendingFunctionalAbstractionLevel,
  extractFunctionalRowsFromAssistantText,
  findLatestFunctionalRowsInMessages,
  extractSubsystemFunctionLookupRequest,
  extractMultiLevelLeafInventory,
  formatCollaboratorReasoningList,
  formatCollaboratorSourceCitations,
  insertSupplementalFunctionalRows,
  isCollaboratorLengthFinishReason,
  mergeCollaboratorContinuation,
  functionalAbstractionInstruction,
  isSubsystemGenerationRequest,
  isAuthoritativeFunctionalAllocationRequest,
  authoritativeFunctionalAllocationInstruction,
  extractAuthoritativeFunctionalAllocationInventory,
  needsFunctionalAbstractionClarification,
  materializeMultiLevelReview,
  renderCopilotContext,
  renderSubsystemArchitectureReview,
  sanitizeSubsystemArchitectureReview,
  shouldHandlePendingRowsApply,
  isFunctionalDecompositionRevisionFeedbackRequest,
  isFunctionalDecompositionAuditRequest,
  shouldReviewGeneratedFunctionalDecomposition,
  validateSubsystemArchitectureReview,
  validateMultiLevelHierarchy,
  normalizeMultiLevelHierarchy,
  parseCollaboratorReasoningEnvelope,
  recalculateFunctionalDirectionAudit,
  isFunctionalDecompositionDraftRequest,
  withFunctionalDecompositionDirective,
  FUNCTIONAL_DECOMPOSITION_DIRECTIVE,
  recoverCompletedFunctionalAbstractionLevel,
  resolveCollaboratorProjectBoundary,
  selectCurrentCollaboratorReasoningStep,
  selectLiveCollaboratorReasoning,
  streamChat,
} = require("./XHandleCopilotView");
const { registerActionProvider } = require("../features/app/actionRegistry");
const { isWorkspaceMutationIntent } = require("../features/collaborator-workspace");

describe("hazard vibe review queue consistency", () => {
  it("advances past an isolated deleted row when a later queued row still exists", () => {
    expect(canAdvancePastMissingHazardReviewRow(["RAW-1", "RAW-2", "RAW-3"], 0, new Set(["RAW-2", "RAW-3"]))).toBe(true);
  });

  it("preserves the queue when the active analysis matches none of the remaining row IDs", () => {
    expect(canAdvancePastMissingHazardReviewRow(["RAW-1", "RAW-2", "RAW-3"], 0, new Set(["OTHER-1"]))).toBe(false);
  });

  it("waits for the matching hazard analysis to hydrate before returning resume state", async () => {
    let calls = 0;
    const provider = {
      getHazardVibeReviewState: () => {
        calls += 1;
        return calls < 2
          ? { activeProjectId: "project-1", workspaceType: "functional-project", summary: null }
          : { activeProjectId: "project-1", workspaceType: "functional-project", summary: [["Raw Analysis Row ID"], ["RAW-1"]] };
      },
    };
    const unregister = registerActionProvider("project-functional-diagram", provider);
    const result = await waitForHydratedHazardReviewState({
      provider,
      projectId: "project-1",
      timeoutMs: 100,
      pollMs: 1,
    });
    unregister();
    expect(result.state.summary[1][0]).toBe("RAW-1");
    expect(calls).toBeGreaterThanOrEqual(2);
  });

  it("does not begin a dependent review until the committed governed value is visible", async () => {
    let calls = 0;
    const provider = {
      getHazardVibeReviewState: () => {
        calls += 1;
        return {
          activeProjectId: "project-1",
          workspaceType: "functional-project",
          summary: [
            ["Raw Analysis Row ID", "Safety Significant"],
            ["RAW-1", calls < 3 ? "Needs Review" : "Yes"],
          ],
        };
      },
    };
    const unregister = registerActionProvider("project-functional-diagram", provider);
    const result = await waitForCommittedHazardReviewRow({
      provider,
      projectId: "project-1",
      sourceRowId: "RAW-1",
      expectedField: "Safety Significant",
      expectedValue: "Yes",
      timeoutMs: 100,
      pollMs: 1,
    });
    unregister();
    expect(result.confirmed).toBe(true);
    expect(result.row[1]).toBe("Yes");
    expect(calls).toBeGreaterThanOrEqual(3);
  });

  it("refuses a dependent review while the provider still exposes the stale prerequisite", async () => {
    const provider = {
      getHazardVibeReviewState: () => ({
        activeProjectId: "project-1",
        workspaceType: "functional-project",
        summary: [["Raw Analysis Row ID", "Safety Significant"], ["RAW-1", "Needs Review"]],
      }),
    };
    const unregister = registerActionProvider("project-functional-diagram", provider);
    const result = await waitForCommittedHazardReviewRow({
      provider,
      projectId: "project-1",
      sourceRowId: "RAW-1",
      expectedField: "Safety Significant",
      expectedValue: "Yes",
      timeoutMs: 5,
      pollMs: 1,
    });
    unregister();
    expect(result.confirmed).toBe(false);
  });
});

describe("paused vibe review cards", () => {
  const renderActions = (element) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(element));
    return { host, root };
  };

  it("shows only Resume review on a paused hazard card", () => {
    const { host, root } = renderActions(<HazardVibeReviewCard message={{ vibeReview: { sessionId: "s", sourceRowId: "r", paused: true } }} />);
    expect(host.textContent).toContain("Resume review");
    expect(host.textContent).not.toContain("Pause review");
    act(() => root.unmount()); host.remove();
  });

  it("renders classification-specific labels and actions without Yes or No controls", () => {
    const { host, root } = renderActions(<HazardVibeReviewCard message={{ vibeReview: {
      sessionId: "classification", sourceRowId: "r", reviewTarget: "safetyClassification",
      existingLabel: "Safety Classification", existingValue: "Needs Review", proposedValue: "Mission/Reliability",
      allowNotApplicable: true,
    } }} />);
    expect(host.textContent).toContain("Existing Safety Classification");
    expect(host.textContent).toContain("Mark Safety — Direct");
    expect(host.textContent).toContain("Mark Safety — Related");
    expect(host.textContent).toContain("Mark Mission/Reliability");
    expect(host.textContent).toContain("Mark Not Applicable");
    const labels = [...host.querySelectorAll("button")].map((button) => button.textContent);
    expect(labels).not.toContain("Mark Yes");
    expect(labels).not.toContain("Mark No");
    act(() => root.unmount()); host.remove();
  });

  it("disables unsupported Related and Accept actions when no valid proposal or intermediate evidence exists", () => {
    const { host, root } = renderActions(<HazardVibeReviewCard message={{ vibeReview: {
      sessionId: "resolution", sourceRowId: "RAW-1", reviewTarget: "classificationResolution",
      existingLabel: "Classification Resolution Status", existingValue: "Policy Validation Gap",
      proposedValue: "", relatedClassificationSupported: false,
    } }} />);
    const button = (label) => [...host.querySelectorAll("button")].find((candidate) => candidate.textContent === label);
    expect(button("Accept proposal").disabled).toBe(true);
    expect(button("Mark Safety — Related").disabled).toBe(true);
    expect(button("Mark Safety — Direct").disabled).toBe(false);
    expect(button("Skip for later").disabled).toBe(false);
    expect(host.textContent).not.toContain('Classification Resolution Status');
    expect(host.textContent).not.toContain('Policy Validation Gap');
    act(() => root.unmount()); host.remove();
  });

  it("blocks classification actions behind an explicit Safety Significance prerequisite", () => {
    const onAction = jest.fn();
    const { host, root } = renderActions(<HazardVibeReviewCard onAction={onAction} message={{ vibeReview: {
      sessionId: "classification", sourceRowId: "RAW-1", reviewTarget: "safetyClassification",
      existingLabel: "Safety Classification", existingValue: "Needs Review", prerequisiteRequired: true,
    } }} />);
    expect(host.textContent).toContain("Safety Classification depends on a governed Safety Significance decision");
    expect(host.textContent).toContain("Review Safety Significance first");
    expect(host.textContent).not.toContain("Mark Safety — Direct");
    const button = [...host.querySelectorAll("button")].find((candidate) => candidate.textContent === "Review Safety Significance first");
    act(() => button.click());
    expect(onAction).toHaveBeenCalledWith("reviewSafetySignificance", expect.objectContaining({ sourceRowId: "RAW-1" }));
    act(() => root.unmount()); host.remove();
  });

  it("labels dependent hazard assessments as numbered follow-up parts of the parent item", () => {
    const { host, root } = renderActions(<HazardVibeReviewCard message={{ vibeReview: {
      sessionId: "child", sourceRowId: "RAW-2", reviewTarget: "safetyClassification",
      progress: "Item 1 of 1", existingLabel: "Safety Classification", existingValue: "Needs Review",
      reviewSequence: { parentItem: 2, parentTotal: 4, part: 1, total: 2, label: "Review Safety Classification" },
    } }} />);
    expect(host.textContent).toContain("Parent item 2 of 4");
    expect(host.textContent).toContain("Follow-up part 1 of 2: Review Safety Classification");
    act(() => root.unmount()); host.remove();
  });

  it("shows Pause review while functional review is active", () => {
    const { host, root } = renderActions(<FunctionalVibeReviewCard message={{ functionalVibeReview: { sessionId: "s", rowId: "r", decision: "Keep" } }} />);
    expect(host.textContent).toContain("Pause review");
    expect(host.textContent).not.toContain("Resume review");
    act(() => root.unmount()); host.remove();
  });

  it("keeps downstream regeneration separate from the accepted applicability decision", () => {
    const onAction = jest.fn();
    const { host, root } = renderActions(<HazardDownstreamImpactCard
      message={{ hazardDownstreamImpact: {
        sessionId: "s",
        sourceRowId: "RAW-1",
        decision: "Yes",
        impacts: ["Safety classification must be reassessed."],
      } }}
      onAction={onAction}
    />);
    expect(host.textContent).toContain("Reviewed decision saved");
    expect(host.textContent).toContain("Review selected (1)");
    expect(host.textContent).toContain("Skip downstream reviews");
    const review = [...host.querySelectorAll("button")].find((button) => button.textContent === "Review selected (1)");
    act(() => review.click());
    expect(onAction).toHaveBeenCalledWith("reviewSelected", expect.objectContaining({ sourceRowId: "RAW-1", selectedImpactIds: ["impact-1"] }));
    act(() => root.unmount()); host.remove();
  });

  it("automatically advances an empty downstream-review card", () => {
    const onAction = jest.fn();
    const { host, root } = renderActions(<HazardDownstreamImpactCard
      message={{ hazardDownstreamImpact: {
        sessionId: "empty",
        sourceRowId: "RAW-NONE",
        decision: "Safety — Direct",
        impacts: [],
      } }}
      onAction={onAction}
    />);
    expect(host.textContent).toContain("No downstream column reviews are required");
    expect(host.textContent).not.toContain("Skip downstream reviews");
    expect(onAction).toHaveBeenCalledWith("skipAll", expect.objectContaining({
      sourceRowId: "RAW-NONE",
      selectedImpactIds: [],
      automatic: true,
    }));
    act(() => root.unmount()); host.remove();
  });

  it("passes the reviewed Safety Significant decision through the explicit regeneration action", () => {
    const onAction = jest.fn();
    const { host, root } = renderActions(<HazardDownstreamImpactCard
      message={{ hazardDownstreamImpact: {
        sessionId: "safety-session",
        sourceRowId: "RAW-SAFETY-1",
        reviewTarget: "safetySignificant",
        reviewedField: "Safety Significant",
        decision: "No",
        impacts: ["Safety Classification must be reconciled."],
      } }}
      onAction={onAction}
    />);
    expect(host.textContent).toContain("Safety Significant decision of No");
    const review = [...host.querySelectorAll("button")].find((button) => button.textContent === "Review selected (1)");
    act(() => review.click());
    expect(onAction).toHaveBeenCalledWith("reviewSelected", expect.objectContaining({
      reviewTarget: "safetySignificant",
      decision: "No",
      selectedImpactIds: ["impact-1"],
    }));
    act(() => root.unmount()); host.remove();
  });

  it("allows any subset or an explicit skip of downstream reviews", () => {
    const onAction = jest.fn();
    const { host, root } = renderActions(<HazardDownstreamImpactCard message={{ hazardDownstreamImpact: {
      sessionId: "subset", sourceRowId: "RAW-2", decision: "Yes", impacts: ["First review", "Second review", "Third review"],
    } }} onAction={onAction} />);
    const checks = [...host.querySelectorAll('input[type="checkbox"]')];
    act(() => checks[1].click());
    expect(host.textContent).toContain("Review selected (2)");
    const review = [...host.querySelectorAll("button")].find((button) => button.textContent === "Review selected (2)");
    act(() => review.click());
    expect(onAction).toHaveBeenCalledWith("reviewSelected", expect.objectContaining({ selectedImpactIds: ["impact-1", "impact-3"] }));
    const skip = [...host.querySelectorAll("button")].find((button) => button.textContent === "Skip downstream reviews");
    act(() => skip.click());
    expect(onAction).toHaveBeenCalledWith("skipAll", expect.objectContaining({ selectedImpactIds: [] }));
    act(() => root.unmount()); host.remove();
  });
});

describe("functional vibe review recovery", () => {
  it("offers an explicit resume action when the next proposal could not load", () => {
    const onAction = jest.fn();
    const card = {
      sessionId: "session-1",
      projectId: "project-1",
      rowId: "row-5",
      remaining: 8,
    };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => {
        root.render(<FunctionalVibeReviewRecoveryCard message={{ functionalVibeReviewRecovery: card }} onAction={onAction} />);
      });
      const button = [...host.querySelectorAll("button")].find((candidate) => candidate.textContent === "Continue review");
      expect(button).toBeTruthy();
      act(() => button.click());
      expect(onAction).toHaveBeenCalledWith("resume", card);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});

describe("contextual vibe review", () => {
  it("recognizes a deictic vibe-review request without hijacking explicit scopes", () => {
    expect(isContextualVibeReviewIntent("Let's vibe review this")).toBe(true);
    expect(isContextualVibeReviewIntent("Can we vibe review it?")).toBe(true);
    expect(isContextualVibeReviewIntent("Vibe review the hazard rows marked Needs Review")).toBe(false);
    expect(isContextualVibeReviewIntent("Vibe review the current functional decomposition")).toBe(false);
    expect(isContextualVibeReviewIntent("Let's vibe review the CSU column items")).toBe(false);
  });

  it("offers the selected hazard row, unresolved rows, and all rows in hazard context", () => {
    const headers = ["Raw Analysis Row ID", "Safety Significant", "Function (From)"];
    const options = buildContextualVibeReviewOptions({
      focus: {
        viewedProjectType: "code-based-architecture",
        activeCodeArchitectureWorkspaceTab: "safety",
        activeSelections: [{
          source: "code-architecture-hazard-analysis",
          tableId: "code-architecture-hazard-analysis",
          id: "RAW-2",
          primary: { rowId: "RAW-2", rowNumber: 2 },
        }],
      },
      hazardState: {
        summary: [headers, ["RAW-1", "Needs Review", "A"], ["RAW-2", "Yes", "B"]],
      },
    });

    expect(options.map((option) => option.value)).toEqual([
      "selected-hazard-row",
      "hazard-needs-review",
      "all-hazard-rows",
      "custom-hazard-scope",
    ]);
    expect(options[0]).toMatchObject({ recommended: true });
    expect(options[0].prompt).toContain("RAW-2");
    expect(options[3]).toMatchObject({ label: "Specify another scope", custom: true });
  });

  it("offers the selected interface and decomposition in functional context", () => {
    const options = buildContextualVibeReviewOptions({
      focus: {
        viewedProjectType: "functional-project",
        activeTab: "Functional Diagramming",
        activeSelections: [{
          source: "table",
          tableId: "functional-decomposition",
          primary: { rowNumber: 2 },
        }],
      },
      functionalState: {
        rows: [{ rowId: "F-1", row: {} }, { rowId: "F-2", row: {} }],
      },
    });

    expect(options.map((option) => option.value)).toEqual([
      "selected-functional-row",
      "all-functional-rows",
      "custom-functional-scope",
    ]);
    expect(options[0].prompt).toContain("row 2");
    expect(options[2]).toMatchObject({ label: "Specify another scope", custom: true });
  });

  it("offers functional-decomposition review targets in a Code-Based Architecture architecture view", () => {
    const options = buildContextualVibeReviewOptions({
      focus: {
        viewedProjectType: "code-based-architecture",
        activeCodeArchitectureWorkspaceTab: "architecture",
      },
      functionalState: {
        rows: [{ rowId: "CBA-1", row: { csu: "Configuration" } }],
      },
    });

    expect(options.map((option) => option.value)).toEqual([
      "all-functional-rows",
      "custom-functional-scope",
    ]);
  });

  it("prioritizes a selected Code-Based Architecture functional cell for contextual review", () => {
    const options = buildContextualVibeReviewOptions({
      focus: {
        viewedProjectType: "code-based-architecture",
        activeCodeArchitectureWorkspaceTab: "architecture",
        activeSelections: [{
          source: "table",
          tableId: "code-architecture-functional-decomposition",
          primary: { rowNumber: 1, columnLabel: "CSU", value: "Route Tracker" },
        }],
      },
      functionalState: {
        rows: [{ rowId: "CBA-1", row: { csu: "Route Tracker" } }],
      },
    });

    expect(options[0]).toMatchObject({ value: "selected-functional-row", recommended: true });
    expect(options[0].prompt).toContain("row 1");
  });

  it("turns a custom target into the governed one-row-at-a-time review queue", () => {
    expect(buildContextualVibeReviewQueuePrompt("Guide Phrase Applicability", "hazard"))
      .toBe("Vibe review hazard-analysis rows where Guide Phrase Applicable is Needs Review.");
    expect(buildContextualVibeReviewQueuePrompt("trajectory decoding during startup", "hazard"))
      .toContain("user-specified scope: trajectory decoding during startup");
    expect(buildContextualVibeReviewQueuePrompt("rows 4 through 8", "functional"))
      .toContain("one row at a time");
  });
});

describe("subsystem generation prompting", () => {
  it("preserves rich clipboard lists as Markdown in the Collaborator composer", () => {
    expect(collaboratorClipboardHtmlToMarkdown(
      "<p>Architecture:</p><ul><li><strong>Perception</strong></li><li>Planning<ol><li>Route planning</li></ol></li></ul>",
      "Architecture: Perception Planning Route planning",
    )).toBe("Architecture:\n\n- **Perception**\n- Planning\n  1. Route planning");
  });

  it("personalizes the natural voice greeting when the user has supplied a name", () => {
    const priorProfile = localStorage.getItem("xhandle.userProfile");
    localStorage.setItem("xhandle.userProfile", JSON.stringify({ name: "Nick Peilan" }));
    expect(buildCollaboratorVoiceGreeting()).toBe("Hi Nick. What would you like to think through together?");
    if (priorProfile == null) localStorage.removeItem("xhandle.userProfile");
    else localStorage.setItem("xhandle.userProfile", priorProfile);
  });

  it("keeps the prompt, options, and send action in one unified composer", () => {
    const onSend = jest.fn();
    const textareaRef = React.createRef();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => {
        root.render(
          <CollaboratorPromptComposer
            textareaRef={textareaRef}
            onSend={onSend}
            canSend
            menuProps={{
              provider: "openai",
              model: "gpt-5.5",
              effort: "medium",
            }}
          />,
        );
      });

      const textarea = host.querySelector("textarea");
      const options = host.querySelector('[aria-label="Open Collaborator options"]');
      const send = host.querySelector('[aria-label="Send message"]');
      expect(textarea).not.toBeNull();
      expect(options?.parentElement?.parentElement).toBe(textarea.parentElement);
      expect(send?.parentElement).toBe(textarea.parentElement);

      act(() => textarea.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      })));
      expect(onSend).toHaveBeenCalledTimes(1);

      act(() => textarea.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Enter",
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })));
      expect(onSend).toHaveBeenCalledTimes(1);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("replaces the send control with an enabled stop control while generating", () => {
    const onSend = jest.fn();
    const onStop = jest.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => {
        root.render(
          <CollaboratorPromptComposer
            textareaRef={React.createRef()}
            onSend={onSend}
            onStop={onStop}
            canSend={false}
            isGenerating
            menuProps={{ provider: "openai", model: "gpt-5.5", effort: "medium" }}
          />,
        );
      });

      const stop = host.querySelector('[aria-label="Stop generating"]');
      expect(stop).not.toBeNull();
      expect(stop.disabled).toBe(false);
      expect(host.querySelector('[aria-label="Send message"]')).toBeNull();
      act(() => stop.dispatchEvent(new MouseEvent("click", { bubbles: true })));
      expect(onStop).toHaveBeenCalledTimes(1);
      expect(onSend).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("queues Enter as a follow-up while generation continues", () => {
    const onSend = jest.fn();
    const onQueue = jest.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => {
        root.render(
          <CollaboratorPromptComposer
            textareaRef={React.createRef()}
            onSend={onSend}
            onStop={() => {}}
            onQueue={onQueue}
            isGenerating
            queuedCount={1}
            menuProps={{ provider: "openai", model: "gpt-5.5", effort: "medium" }}
          />,
        );
      });

      const textarea = host.querySelector("textarea");
      act(() => textarea.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      })));
      expect(onQueue).toHaveBeenCalledTimes(1);
      expect(onSend).not.toHaveBeenCalled();
      expect(host.textContent).toContain("1 queued");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("keeps Collaborator accessory controls inside an accessible plus menu", () => {
    const onAttachFiles = jest.fn();
    const onSelectRegion = jest.fn();
    const onStartConversation = jest.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => {
        root.render(
          <CollaboratorComposerMenu
            provider="openai"
            model="gpt-5.5"
            effort="medium"
            onAttachFiles={onAttachFiles}
            onSelectRegion={onSelectRegion}
            onStartConversation={onStartConversation}
          />,
        );
      });

      const trigger = host.querySelector('[aria-label="Open Collaborator options"]');
      expect(trigger?.getAttribute("aria-expanded")).toBe("false");
      expect(host.querySelector('[aria-label="Collaborator options"]')).toBeNull();

      act(() => trigger.dispatchEvent(new MouseEvent("click", { bubbles: true })));
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
      expect(host.querySelector('[aria-label="Collaborator model"]')).not.toBeNull();
      expect(host.querySelector('[aria-label="Collaborator effort"]')).not.toBeNull();

      const conversation = Array.from(host.querySelectorAll("button"))
        .find((button) => button.textContent.includes("Start voice conversation"));
      expect(conversation).not.toBeNull();
      act(() => conversation.dispatchEvent(new MouseEvent("click", { bubbles: true })));
      expect(onStartConversation).toHaveBeenCalledTimes(1);
      expect(host.querySelector('[aria-label="Collaborator options"]')).toBeNull();

      act(() => trigger.dispatchEvent(new MouseEvent("click", { bubbles: true })));

      const attach = Array.from(host.querySelectorAll("button"))
        .find((button) => button.textContent.includes("Add files or images"));
      act(() => attach.dispatchEvent(new MouseEvent("click", { bubbles: true })));
      expect(onAttachFiles).toHaveBeenCalledTimes(1);
      expect(host.querySelector('[aria-label="Collaborator options"]')).toBeNull();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("does not offer voice conversation for non-OpenAI providers", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => {
        root.render(
          <CollaboratorComposerMenu
            provider="anthropic"
            model="claude-sonnet-5"
            effort="medium"
            onStartConversation={() => {}}
          />,
        );
      });
      const trigger = host.querySelector('[aria-label="Open Collaborator options"]');
      act(() => trigger.dispatchEvent(new MouseEvent("click", { bubbles: true })));
      const conversation = Array.from(host.querySelectorAll("button"))
        .find((button) => button.textContent.includes("Start voice conversation"));
      expect(conversation).toBeUndefined();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("separates a streamed reasoning summary from the final answer", () => {
    const partial = parseCollaboratorReasoningEnvelope("<collaborator_reasoning>\n- Inspecting project context");
    expect(partial).toEqual(expect.objectContaining({
      content: "",
      reasoningSummary: "- Inspecting project context",
      reasoningActive: true,
    }));

    const complete = parseCollaboratorReasoningEnvelope([
      "<collaborator_reasoning>",
      "- Used the selected abstraction level",
      "</collaborator_reasoning>",
      "<collaborator_answer>",
      "Final response",
      "</collaborator_answer>",
    ].join("\n"));
    expect(complete).toEqual(expect.objectContaining({
      content: "Final response\n",
      reasoningSummary: "- Used the selected abstraction level",
      reasoningActive: false,
      enveloped: true,
    }));
    expect(parseCollaboratorReasoningEnvelope("A normal short reply").content).toBe("A normal short reply");
  });

  it("shows only the current reasoning milestone while preserving list formatting", () => {
    const progress = "- Reviewing context\n- Drafting interfaces";
    const latestModelSummary = "- Established the boundary\n- Connected the control loop";

    expect(selectLiveCollaboratorReasoning(progress, "")).toBe("- Drafting interfaces");
    expect(selectLiveCollaboratorReasoning(progress, latestModelSummary)).toBe("- Connected the control loop");
    expect(selectLiveCollaboratorReasoning(progress, latestModelSummary, true)).toBe("- Drafting interfaces");
    expect(selectCurrentCollaboratorReasoningStep("- First milestone\n- Second milestone"))
      .toBe("- Second milestone");
    expect(selectCurrentCollaboratorReasoningStep("- First milestone\n-"))
      .toBe("- First milestone");
    expect(formatCollaboratorReasoningList("Reviewing context\nDrafting interfaces")).toBe(
      "- Reviewing context\n- Drafting interfaces",
    );
  });

  it("turns internal artifact citations into readable in-app source links", () => {
    const artifactId = "artifact:projectData3Ap13AresponseRows3A11:abc123";
    const response = [
      "- **Calibration Verification**",
      "  Acts as an independent release gate.",
      `  [Artifact \`${artifactId}\`; source pointer \`p1:responseRows:11\`]`,
    ].join("\n");

    const formatted = formatCollaboratorSourceCitations(response, [{
      artifactId,
      type: "functional_decomposition_row",
      title: "Calibration Verification -> Parameter Promotion",
      sourceId: "p1:responseRows:11",
      projectId: "p1",
    }]);
    expect(formatted).toContain(
      `[Source: Calibration Verification → Parameter Promotion — Functional Decomposition](#xhandle-artifact=${encodeURIComponent(artifactId)}&`,
    );
    expect(formatted).toContain("sourceId=p1%3AresponseRows%3A11");
    expect(formatted).toContain("projectId=p1");
    expect(formatCollaboratorSourceCitations(response, [{ artifactId: "another-artifact" }]))
      .toContain(`[Source: row 12 — Functional Decomposition](#xhandle-artifact=${encodeURIComponent(artifactId)}&sourceId=p1%3AresponseRows%3A11`);
  });

  it("repairs model-generated hazard links with canonical navigation metadata", () => {
    const artifactId = "artifact:hazard-summary3Ap13A3:hazard";
    const response = `[Trajectory hazard](#xhandle-artifact=${encodeURIComponent(artifactId)})`;
    const formatted = formatCollaboratorSourceCitations(response, [{
      artifactId,
      projectId: "p1",
      type: "hazard_analysis_row",
      title: "Trajectory command provided too late",
      sourceId: "p1:draftHazardRowsByIndex:0:guide:3",
    }]);

    expect(formatted).toContain("Source: Trajectory command provided too late — Hazard Analysis");
    expect(formatted).toContain("sourceId=p1%3AdraftHazardRowsByIndex%3A0%3Aguide%3A3");
    expect(formatted).toContain("type=hazard_analysis_row");
    expect(formatted).toContain("projectId=p1");
  });

  it("forwards the AI Provider modal's active model in request headers", () => {
    const priorKeys = localStorage.getItem("xhandle.aiProvider.keys");
    const priorProvider = localStorage.getItem("xhandle.aiProvider.active");
    const priorModel = localStorage.getItem("xhandle.aiProviderModel.openai");
    localStorage.setItem("xhandle.aiProvider.keys", JSON.stringify({ openai: { apiKey: "sk-proj-test-active-provider-key" } }));
    localStorage.setItem("xhandle.aiProvider.active", "openai");
    localStorage.setItem("xhandle.aiProviderModel.openai", "gpt-4o");

    const { buildAIAuthOpts } = require("./backendConfig");
    const request = buildAIAuthOpts({ "Content-Type": "application/json" });
    expect(request.headers["x-ai-provider"]).toBe("openai");
    expect(request.headers["x-ai-model"]).toBe("gpt-4o");

    if (priorKeys == null) localStorage.removeItem("xhandle.aiProvider.keys"); else localStorage.setItem("xhandle.aiProvider.keys", priorKeys);
    if (priorProvider == null) localStorage.removeItem("xhandle.aiProvider.active"); else localStorage.setItem("xhandle.aiProvider.active", priorProvider);
    if (priorModel == null) localStorage.removeItem("xhandle.aiProviderModel.openai"); else localStorage.setItem("xhandle.aiProviderModel.openai", priorModel);
  });

  it("forwards Claude provider and model headers without OpenAI remapping", () => {
    const priorKeys = localStorage.getItem("xhandle.aiProvider.keys");
    const priorProvider = localStorage.getItem("xhandle.aiProvider.active");
    const priorModel = localStorage.getItem("xhandle.aiProviderModel.anthropic");
    localStorage.setItem("xhandle.aiProvider.keys", JSON.stringify({
      anthropic: { apiKey: "sk-ant-test-active-provider-key" },
    }));
    localStorage.setItem("xhandle.aiProvider.active", "anthropic");
    localStorage.setItem("xhandle.aiProviderModel.anthropic", "claude-sonnet-test");

    const { buildAIAuthOpts } = require("./backendConfig");
    const request = buildAIAuthOpts({ "Content-Type": "application/json" });
    expect(request.headers["x-ai-provider"]).toBe("claude");
    expect(request.headers["x-ai-model"]).toBe("claude-sonnet-test");
    expect(request.headers["x-ai-api-key"]).toBe("sk-ant-test-active-provider-key");

    if (priorKeys == null) localStorage.removeItem("xhandle.aiProvider.keys"); else localStorage.setItem("xhandle.aiProvider.keys", priorKeys);
    if (priorProvider == null) localStorage.removeItem("xhandle.aiProvider.active"); else localStorage.setItem("xhandle.aiProvider.active", priorProvider);
    if (priorModel == null) localStorage.removeItem("xhandle.aiProviderModel.anthropic"); else localStorage.setItem("xhandle.aiProviderModel.anthropic", priorModel);
  });

  it("forwards the global effort preference for supported provider models", () => {
    const priorKeys = localStorage.getItem("xhandle.aiProvider.keys");
    const priorProvider = localStorage.getItem("xhandle.aiProvider.active");
    const priorModel = localStorage.getItem("xhandle.aiProviderModel.anthropic");
    const priorEffort = localStorage.getItem("xhandle.aiProviderEffort.anthropic");
    localStorage.setItem("xhandle.aiProvider.keys", JSON.stringify({
      anthropic: { apiKey: "sk-ant-test-active-provider-key" },
    }));
    localStorage.setItem("xhandle.aiProvider.active", "anthropic");
    localStorage.setItem("xhandle.aiProviderModel.anthropic", "claude-sonnet-5");
    localStorage.setItem("xhandle.aiProviderEffort.anthropic", "high");

    const { buildAIAuthOpts } = require("./backendConfig");
    const request = buildAIAuthOpts({ "Content-Type": "application/json" });
    expect(request.headers["x-ai-provider"]).toBe("claude");
    expect(request.headers["x-ai-model"]).toBe("claude-sonnet-5");
    expect(request.headers["x-ai-effort"]).toBe("high");

    if (priorKeys == null) localStorage.removeItem("xhandle.aiProvider.keys"); else localStorage.setItem("xhandle.aiProvider.keys", priorKeys);
    if (priorProvider == null) localStorage.removeItem("xhandle.aiProvider.active"); else localStorage.setItem("xhandle.aiProvider.active", priorProvider);
    if (priorModel == null) localStorage.removeItem("xhandle.aiProviderModel.anthropic"); else localStorage.setItem("xhandle.aiProviderModel.anthropic", priorModel);
    if (priorEffort == null) localStorage.removeItem("xhandle.aiProviderEffort.anthropic"); else localStorage.setItem("xhandle.aiProviderEffort.anthropic", priorEffort);
  });

  it("leaves model selection to the AI Provider configuration", () => {
    const payload = buildCollaboratorChatPayload([{ role: "user", content: "Hello" }], {
      maxTokens: 2400,
      stream: true,
    });

    expect(payload).not.toHaveProperty("model");
    expect(payload).toEqual(expect.objectContaining({ max_tokens: 2400, stream: true }));
  });

  it("adds effort for supported Claude, OpenAI, and Gemini models", () => {
    const sonnetPayload = buildCollaboratorChatPayload(
      [{ role: "user", content: "Hello" }],
      { provider: "anthropic", model: "claude-sonnet-5", effort: "low" },
    );
    const haikuPayload = buildCollaboratorChatPayload(
      [{ role: "user", content: "Hello" }],
      { provider: "anthropic", model: "claude-haiku-4-5", effort: "low" },
    );
    const openAIPayload = buildCollaboratorChatPayload(
      [{ role: "user", content: "Hello" }],
      { provider: "openai", model: "gpt-5.5", effort: "low" },
    );
    const geminiPayload = buildCollaboratorChatPayload(
      [{ role: "user", content: "Hello" }],
      { provider: "gemini", model: "gemini-3.6-flash", effort: "high" },
    );

    expect(sonnetPayload.effort).toBe("low");
    expect(haikuPayload).not.toHaveProperty("effort");
    expect(openAIPayload.effort).toBe("low");
    expect(geminiPayload.effort).toBe("high");
  });

  it("consumes incremental provider-neutral SSE and reports stream metadata", async () => {
    const priorFetch = global.fetch;
    const chunks = [
      Buffer.from(': connected\n\ndata: "first "\n\n'),
      Buffer.from('data: "second"\n\nevent: metadata\ndata: {"finish_reason":"length"}\n\n'),
      Buffer.from('event: done\ndata: [DONE]\n\n'),
    ];
    let index = 0;
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      headers: { get: (name) => name === "x-ai-request-timeout-ms" ? "300000" : null },
      body: {
        getReader: () => ({
          read: async () => index < chunks.length
            ? { value: chunks[index++], done: false }
            : { value: undefined, done: true },
        }),
      },
    });
    const received = [];

    try {
      const result = await streamChat(
        [{ role: "user", content: "Hello" }],
        { onToken: (token) => received.push(token) },
      );
      expect(result).toEqual({ text: "first second", finishReason: "length" });
      expect(received).toEqual(["first ", "second"]);
      expect(global.fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    } finally {
      global.fetch = priorFetch;
    }
  });

  it("surfaces an SSE error emitted after response headers", async () => {
    const priorFetch = global.fetch;
    let read = false;
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      headers: { get: () => "300000" },
      body: {
        getReader: () => ({
          read: async () => {
            if (read) return { value: undefined, done: true };
            read = true;
            return {
              value: Buffer.from('event: error\ndata: {"error":"provider stream failed"}\n\n'),
              done: false,
            };
          },
        }),
      },
    });

    try {
      await expect(streamChat([{ role: "user", content: "Hello" }]))
        .rejects.toThrow("assistant_stream_failed: provider stream failed");
    } finally {
      global.fetch = priorFetch;
    }
  });

  it("aborts the active provider stream when the caller stops generation", async () => {
    const priorFetch = global.fetch;
    global.fetch = jest.fn((_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => {
        const error = new Error("The operation was aborted.");
        error.name = "AbortError";
        reject(error);
      }, { once: true });
    }));
    const controller = new AbortController();

    try {
      const request = streamChat([{ role: "user", content: "A long request" }], {
        signal: controller.signal,
      });
      controller.abort();
      await expect(request).rejects.toMatchObject({ name: "AbortError" });
      expect(global.fetch.mock.calls[0][1].signal.aborted).toBe(true);
    } finally {
      global.fetch = priorFetch;
    }
  });

  it("recognizes provider output-limit signals and builds a bounded continuation request", () => {
    expect(isCollaboratorLengthFinishReason("length")).toBe(true);
    expect(isCollaboratorLengthFinishReason("MAX_TOKENS")).toBe(true);
    expect(isCollaboratorLengthFinishReason("stop")).toBe(false);

    const initial = [{ role: "user", content: "Create the decomposition" }];
    const continued = buildCollaboratorContinuationMessages(initial, "Partial table row");
    expect(continued).toHaveLength(3);
    expect(continued[1]).toEqual({ role: "assistant", content: "Partial table row" });
    expect(continued[2].content).toContain("Return only the missing continuation");
    expect(continued[2].content).toContain("restart that one incomplete row");

    expect(mergeCollaboratorContinuation(
      "| A | B |\n| --- | --- |\n| complete | row |\n| interrupted",
      "| restarted | row |",
    )).toBe("| A | B |\n| --- | --- |\n| complete | row |\n| restarted | row |");
  });

  it("reconciles multi-level hierarchy coverage and derives audit counts from actual rows", () => {
    const draft = [
      "### Decomposition Hierarchy",
      "L1.1 — Perception",
      "L2.1.1 Acquire observations",
      "L2.1.2 Assess observation quality",
      "L1.2 — Planning",
      "L2.2.1 Select maneuver",
      "",
      "### Functional-Decomposition Table",
      "| Subsystem | Function From | Function From Details | Control Action | Control Action Details | Function To | Function To Details |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      "| Perception | Acquire observations | Collects observations | Publish observations | Provides synchronized observations | Assess observation quality | Evaluates observation validity |",
      "| Perception | Assess observation quality | Evaluates observation validity | Supply qualified observations | Provides observations and confidence | Select maneuver | Chooses an operating maneuver |",
      "",
      "### Interface Direction Audit",
      "Total interfaces: 99",
      "Primary forward/data-processing interfaces: 99",
    ].join("\n");
    const inventory = extractMultiLevelLeafInventory(draft);
    expect(inventory).toEqual([
      { name: "Acquire observations", parent: "Perception" },
      { name: "Assess observation quality", parent: "Perception" },
      { name: "Select maneuver", parent: "Planning" },
    ]);
    expect(extractMultiLevelLeafInventory([
      "### Decomposition Hierarchy",
      "L1.1 — Perception",
      "L2.1.1 — Observation Management",
      "L3.1.1.1 — Acquire observations",
      "### Functional-Decomposition Table",
    ].join("\n"))).toEqual([{ name: "Acquire observations", parent: "Perception" }]);

    const withSupplement = insertSupplementalFunctionalRows(draft, [{
      subsystem: "Planning",
      fromFunction: "Select maneuver",
      fromDetails: "Chooses an operating maneuver",
      controlAction: "Report maneuver decision",
      controlDetails: "Provides the selected maneuver and decision basis",
      toFunction: "Assess observation quality",
      toDetails: "Uses maneuver demand to prioritize observation-quality assessment",
    }]);
    const audited = recalculateFunctionalDirectionAudit(withSupplement, inventory);
    expect(audited).toContain("Total interfaces: 3");
    expect(audited).toContain("Hierarchy leaf coverage: 3/3");
    expect(audited).not.toContain("Total interfaces: 99");

    const envelopedWithoutAudit = [
      "<collaborator_answer>",
      "| Subsystem | Function From | Function From Details | Control Action | Control Action Details | Function To | Function To Details |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      "| Perception | Acquire observations | Collects observations | Publish observations | Provides observations | Assess observation quality | Evaluates validity |",
      "</collaborator_answer>",
    ].join("\n");
    const withAudit = recalculateFunctionalDirectionAudit(envelopedWithoutAudit, inventory.slice(0, 2));
    expect(withAudit.indexOf("Interface Direction Audit")).toBeLessThan(withAudit.indexOf("</collaborator_answer>"));
  });

  it("builds Collaborator model choices for the active provider and preserves custom selections", () => {
    const standard = buildCollaboratorModelOptions("openai", "gpt-4o");
    expect(standard).toEqual(expect.arrayContaining([expect.objectContaining({ value: "gpt-4o" })]));

    const custom = buildCollaboratorModelOptions("openai", "gpt-custom-architecture");
    expect(custom[0]).toEqual({ value: "gpt-custom-architecture", label: "gpt-custom-architecture (custom)" });

    const discovered = buildCollaboratorModelOptions("openai", "gpt-provider-latest", [
      { id: "gpt-provider-latest", displayName: "GPT Provider Latest" },
      { value: "gpt-provider-fast", label: "GPT Provider Fast" },
      { value: "gpt-provider-fast", label: "Duplicate" },
    ]);
    expect(discovered).toEqual([
      { value: "gpt-provider-latest", label: "GPT Provider Latest" },
      { value: "gpt-provider-fast", label: "GPT Provider Fast" },
    ]);
  });
  it("blocks generic control actions at the rendered table boundary", () => {
    const genericTable = [
      "| Subsystem | Function From | Function From Details | Control Action | Control Action Details | Function To | Function To Details |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      "| Example | Acquire Input | Collects input | send | Raw input | Interpret Input | Interprets input |",
    ].join("\n");
    const specificTable = genericTable.replace("| send |", "| Raw Measurement Publication |");

    expect(hasGenericControlActionsInFunctionalTable(genericTable)).toBe(true);
    expect(hasGenericControlActionsInFunctionalTable(specificTable)).toBe(false);
  });
  it("parses the same seven-column table format used for wizard persistence", () => {
    const response = [
      "| Subsystem | Function From | Function From Details | Control Action | Control Action Details | Function To | Function To Details |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      "| State Estimation | Fuse Proprioceptive State | Fuses joint and inertial measurements. | Estimated Body State | Publishes pose, velocity, and uncertainty. | Stabilize Whole-Body Motion | Computes stabilizing motion corrections. |",
    ].join("\n");

    expect(extractFunctionalRowsFromAssistantText(response)).toEqual([
      expect.objectContaining({
        subsystem: "State Estimation",
        fromFunction: "Fuse Proprioceptive State",
        controlAction: "Estimated Body State",
        toFunction: "Stabilize Whole-Body Motion",
      }),
    ]);
  });
  it.each([
    [
      '| Function From | Control Action | Function To | Function To Details |',
      '| --- | --- | --- | --- |',
      '| Estimate pose | Pose update | Plan route |',
    ],
    [
      'Function From\tControl Action\tFunction To\tFunction To Details',
      'Estimate pose\tPose update\tPlan route',
    ],
  ])('recovers draft rows with an omitted trailing details cell', (...lines) => {
    expect(extractFunctionalRowsFromAssistantText(lines.join('\n'))).toEqual([{
      fromFunction: 'Estimate pose', controlAction: 'Pose update', toFunction: 'Plan route', toDetails: '',
    }]);
  });

  it('does not import a second Markdown table as part of the functional draft', () => {
    const response = [
      '| Function From | Control Action | Function To |',
      '| --- | --- | --- |',
      '| Estimate pose | Pose update | Plan route |',
      '',
      '| Option | Cost | Note |',
      '| --- | --- | --- |',
      '| Cache | Low | Local |',
    ].join('\n');
    expect(extractFunctionalRowsFromAssistantText(response)).toEqual([{
      fromFunction: 'Estimate pose', controlAction: 'Pose update', toFunction: 'Plan route',
    }]);
  });
  it('keeps literal pipes in tab-separated draft cells', () => {
    expect(extractFunctionalRowsFromAssistantText([
      'Function From\tControl Action\tFunction To',
      'Estimate pose\tGNSS | IMU update\tPlan route',
    ].join('\n'))).toEqual([{
      fromFunction: 'Estimate pose', controlAction: 'GNSS | IMU update', toFunction: 'Plan route',
    }]);
  });
  it('recognizes a Markdown draft header with tab padding', () => {
    expect(extractFunctionalRowsFromAssistantText([
      '| Function From\t | Control Action | Function To |',
      '| --- | --- | --- |',
      '| Estimate pose | Pose update | Plan route |',
    ].join('\n'))).toEqual([{
      fromFunction: 'Estimate pose', controlAction: 'Pose update', toFunction: 'Plan route',
    }]);
  });
  it("requires a justified closed-loop interface audit and boundary discipline", () => {
    const instructions = FUNCTIONAL_DECOMPOSITION_GENERATION_INSTRUCTIONS;

    expect(instructions).toContain("closed-loop interface audit");
    expect(instructions).toContain("acknowledgement/completion status");
    expect(instructions).toContain("configuration or parameter updates");
    expect(instructions).toContain("health/fault reporting");
    expect(instructions).toContain("reversed endpoints");
    expect(instructions).toContain("Do not mechanically mirror every row");
    expect(instructions).toContain("neighboring systems outside the requested boundary");
    expect(instructions).toContain("do not copy a fixed catalog");
    expect(instructions).toContain("Interface Direction Audit");
    expect(instructions).toContain("intentionally left unidirectional");
  });

  it("detects subsystem generation without matching unrelated subsystem questions", () => {
    expect(isSubsystemGenerationRequest(
      "Generate a functional decomposition for a Localization subsystem",
    )).toBe(true);
    expect(isSubsystemGenerationRequest(
      "Create interfaces and components for the Perception subsystem",
    )).toBe(true);
    expect(isSubsystemGenerationRequest(
      "Generate a Localization subsystem",
    )).toBe(true);
    expect(isSubsystemGenerationRequest(
      "Generate a LiDAR system",
    )).toBe(true);
    expect(isSubsystemGenerationRequest(
      "Design the perception architecture",
    )).toBe(true);
    expect(isSubsystemGenerationRequest(
      "Create an autonomy stack",
    )).toBe(true);
    expect(isSubsystemGenerationRequest(
      "Generate a functional decomposition for LiDAR",
    )).toBe(true);
    expect(isSubsystemGenerationRequest(
      "create a detailed functional decomposition table for a Lidar system",
    )).toBe(true);
    expect(isSubsystemGenerationRequest(
      "Create system requirements for LiDAR",
    )).toBe(false);
    expect(isSubsystemGenerationRequest(
      "Create a system design description",
    )).toBe(false);
    expect(isSubsystemGenerationRequest(
      "Draft an architecture document for the autonomy stack",
    )).toBe(false);
    expect(isSubsystemGenerationRequest(
      "Create a functional decomposition document for LiDAR",
    )).toBe(true);
    expect(isSubsystemGenerationRequest(
      "What functions are currently in the Localization subsystem?",
    )).toBe(false);
  });

  it("routes generated seven-column tables through review even when wording misses intent detection", () => {
    const table = "Subsystem | Function From | Function From Details | Control Action | Control Action Details | Function To | Function To Details";
    expect(isFunctionalDecompositionTableResponse(table)).toBe(true);
    expect(shouldReviewGeneratedFunctionalDecomposition("Lidar please", table)).toBe(true);
    expect(shouldReviewGeneratedFunctionalDecomposition("Show the current saved table", table)).toBe(false);
    expect(shouldReviewGeneratedFunctionalDecomposition("Create a system", table, true)).toBe(false);
  });

  it("asks for abstraction only when a generation request leaves it ambiguous", () => {
    expect(needsFunctionalAbstractionClarification(
      "create a functional decomposition for an autonomy stack",
    )).toBe(true);
    expect(needsFunctionalAbstractionClarification(
      "create a detailed functional decomposition for an autonomy stack",
    )).toBe(false);
    expect(needsFunctionalAbstractionClarification(
      "create a system design description",
    )).toBe(false);
    expect(inferFunctionalAbstractionLevel("Use system-level abstraction")).toBe("system");
    expect(inferFunctionalAbstractionLevel("subsystem level")).toBe("subsystem");
    expect(inferFunctionalAbstractionLevel("3")).toBe("detailed-functional");
    expect(inferFunctionalAbstractionLevel("multi-level please")).toBe("multi-level");
    expect(inferFunctionalAbstractionLevel("create a lidar system")).toBe("");
    expect(resolvePendingFunctionalAbstractionLevel("can you decide this for me?")).toBe("multi-level");
    expect(resolvePendingFunctionalAbstractionLevel("use your judgment")).toBe("multi-level");
    expect(resolvePendingFunctionalAbstractionLevel("I need more information first")).toBe("");
    const reviewDraft = [
      "Subsystem | Function From | Function From Details | Control Action | Control Action Details | Function To | Function To Details",
      "Important review decisions",
      "Confirm coupling ownership and recovery authority.",
    ].join("\n");
    expect(isFunctionalDraftDecisionFollowUp("can you decide this for me?", reviewDraft)).toBe(true);
    expect(isFunctionalDraftDecisionFollowUp("can you decide this for me?", "Which abstraction level?")).toBe(false);
  });

  it("uses the project currently visible in Collaborator instead of a selection from another area", () => {
    expect(resolveCollaboratorProjectBoundary({
      activeView: {
        section: "code-architecture",
        viewedProjectId: "cba-project-7",
        activeProjectId: "functional-project-2",
        activeCodeArchitectureProjectId: "cba-project-7",
      },
      fallbackProjectId: "functional-project-2",
    })).toBe("cba-project-7");

    expect(resolveCollaboratorProjectBoundary({
      activeView: {
        section: "projects",
        viewedProjectId: "functional-project-2",
        activeProjectId: "functional-project-2",
        activeCodeArchitectureProjectId: "cba-project-7",
      },
    })).toBe("functional-project-2");

    expect(resolveCollaboratorProjectBoundary({
      explicitProjectId: "named-project",
      activeView: { viewedProjectId: "visible-project" },
    })).toBe("named-project");
    expect(resolveCollaboratorProjectBoundary({
      workspaceWide: true,
      activeView: { viewedProjectId: "visible-project" },
    })).toBeNull();
  });

  it("does not reinterpret creating a project from pending rows as a new decomposition request", () => {
    const request = "Create a new project called Autonomous Off-Road Haulage System and add this";

    expect(isSubsystemGenerationRequest(request)).toBe(true);
    expect(needsFunctionalAbstractionClarification(request)).toBe(false);
  });

  it("does not mistake domain update terms in a generation inventory for revision commands", () => {
    const request = [
      "Create a functional decomposition for an autonomy stack that maps to the following:",
      "Sensor & Perception Subsystem: sensor calibration, object tracking, world-model generation.",
      "Software & Configuration Update Subsystem: software deployment, configuration update, map update, rollback.",
      "Human-Machine Interface Subsystem: mission-status display, fault indication, operator warnings.",
      "Behavioral Planning Subsystem: gap selection, maneuver evaluation, control functions.",
      "Vehicle Interface Subsystem: command validation, manual/autonomous control switching.",
    ].join("\n");
    expect(isSubsystemGenerationRequest(request)).toBe(true);
    expect(isFunctionalDecompositionRevisionFeedbackRequest(request, { section: "projects", activeTab: "Functional Diagramming" })).toBe(false);
    expect(isFunctionalDecompositionAuditRequest(request)).toBe(false);
    expect(extractSubsystemFunctionLookupRequest(request)).toBeNull();
    expect(needsFunctionalAbstractionClarification(request)).toBe(true);
    expect(isAuthoritativeFunctionalAllocationRequest(request)).toBe(true);
    const allocationContract = authoritativeFunctionalAllocationInstruction(request);
    expect(allocationContract).toContain("required allocation specification");
    expect(allocationContract).toContain("Preserve every user-named subsystem");
    expect(allocationContract).toContain("Preserve every user-listed function under the subsystem where the user placed it");
  });

  it("treats a numbered 'based on this' subsystem inventory as authoritative", () => {
    const request = [
      "create a functional decomposition based on this:",
      "1. Sensor & Perception Subsystem",
      "Sensor interfaces",
      "Cameras",
      "Object detection",
      "2. Localization & State Estimation Subsystem",
      "GNSS localization",
      "Vehicle pose estimation",
      "3. Vehicle / Controlled Process",
      "Steering system",
      "Service braking system",
      "4. External Environment / External Actors",
      "Other vehicles",
      "Pedestrians",
    ].join("\n");

    expect(isAuthoritativeFunctionalAllocationRequest(request)).toBe(true);
    expect(extractAuthoritativeFunctionalAllocationInventory(request)).toEqual([
      { subsystem: "Sensor & Perception Subsystem", functions: ["Sensor interfaces", "Cameras", "Object detection"] },
      { subsystem: "Localization & State Estimation Subsystem", functions: ["GNSS localization", "Vehicle pose estimation"] },
      { subsystem: "Vehicle / Controlled Process", functions: ["Steering system", "Service braking system"] },
      { subsystem: "External Environment / External Actors", functions: ["Other vehicles", "Pedestrians"] },
    ]);
    const instruction = authoritativeFunctionalAllocationInstruction(request);
    expect(instruction).toContain("4 ownership sections and 9 allocated items");
    expect(instruction).toContain("Vehicle / Controlled Process");
    expect(instruction).toContain("do not externalize a supplied section");
  });

  it("extracts a requested project name when 'a new' is typed as 'anew'", () => {
    expect(getPendingFunctionalProjectCreateName("create anew project called LLM and add this to it.")).toBe("LLM");
    expect(getPendingFunctionalProjectCreateName("create a new project called LLM and add this to it.")).toBe("LLM");
    expect(getPendingFunctionalProjectCreateName('Create a new project called "Research and Development" using this draft')).toBe('Research and Development');
    expect(getPendingFunctionalProjectCreateName('Create a new project called Design as Code and add this to it.')).toBe('Design as Code');
    expect(getPendingFunctionalProjectCreateName('Create a new project called AV and add it to the workspace.')).toBe('');
    expect(getPendingFunctionalProjectCreateName('Create a new project called "IT".')).toBe('');
    expect(getPendingFunctionalProjectCreateName('Create a new project called Review and share it.')).toBe('');
    expect(shouldHandlePendingRowsApply('Create a new project called AV and add it to the workspace.')).toBe(false);
    expect(shouldHandlePendingRowsApply('Create a new project called "IT" and update it.')).toBe(false);
  });

  it("recovers the latest parseable draft when project creation follows intervening messages", () => {
    const messages = [
      { role: "assistant", content: "| Subsystem | Function From | Function From Details | Control Action | Control Action Details | Function To | Function To Details |\n|---|---|---|---|---|---|---|\n| Conversation | Manage request | Track it | Request | Carry input | Generate response | Produce output |" },
      { role: "user", content: "create a new project called LLM and add this to it" },
      { role: "assistant", content: "Could you paste it again?" },
    ];
    expect(findLatestFunctionalRowsInMessages(messages)).toEqual(expect.arrayContaining([
      expect.objectContaining({ fromFunction: "Manage request", controlAction: "Request", toFunction: "Generate response" }),
    ]));
  });

  it("revises a pending draft with multiple functions per internal subsystem", () => {
    const feedback = "There should be multiple functions per subsystem, not one function per subsystem.";
    const request = buildPendingFunctionalDraftRevisionRequest(feedback, [{
      subsystem: "Conversation Management",
      fromFunction: "Manage Conversation",
      fromDetails: "Track interaction state.",
      controlAction: "Conversation Request",
      controlDetails: "Carry a user request.",
      toFunction: "Generate Response",
      toDetails: "Produce output.",
    }]);
    expect(isFunctionalDecompositionRevisionFeedbackRequest(feedback, {})).toBe(true);
    expect(request).toContain("multiple distinct behavioral functions");
    expect(request).toContain("one-subsystem/one-function");
    expect(request).toContain("Conversation Management");
    expect(request).toContain("Manage Conversation");
  });

  it("builds a structured radio-choice prompt with a multi-level default", () => {
    const message = buildFunctionalAbstractionChoiceMessage();
    expect(message.role).toBe("assistant");
    expect(message.choicePrompt.type).toBe("functional-abstraction");
    expect(message.choicePrompt.options).toHaveLength(4);
    expect(message.choicePrompt.defaultValue).toBe("multi-level");
    expect(message.choicePrompt.options.find((option) => option.value === "multi-level")?.recommended).toBe(true);
    expect(message.choicePrompt.completed).toBe(false);
  });

  it("recognizes every canonical abstraction value emitted by the radio selector", () => {
    expect(inferFunctionalAbstractionLevel("system")).toBe("system");
    expect(inferFunctionalAbstractionLevel("subsystem")).toBe("subsystem");
    expect(inferFunctionalAbstractionLevel("detailed-functional")).toBe("detailed-functional");
    expect(inferFunctionalAbstractionLevel("multi-level")).toBe("multi-level");
    expect(inferFunctionalAbstractionLevel("multilevel")).toBe("multi-level");
    expect(inferFunctionalAbstractionLevel("detailed level")).toBe("detailed-functional");
    expect(inferFunctionalAbstractionLevel("leaf-function level")).toBe("detailed-functional");
  });

  it("gives each abstraction selection a materially different depth contract", () => {
    expect(functionalAbstractionInstruction("system")).toContain("enclosing system-of-interest boundary");
    expect(functionalAbstractionInstruction("system")).toContain("Do not list that enclosing system itself as a Subsystem");
    expect(functionalAbstractionInstruction("system")).toContain("Subsystem cell must name the major internal subsystem");
    expect(functionalAbstractionInstruction("system")).toContain("not internal capabilities");
    expect(functionalAbstractionInstruction("subsystem")).toContain("internally owned capabilities");
    expect(functionalAbstractionInstruction("detailed-functional")).toContain("implementable leaf functions");
    expect(functionalAbstractionInstruction("multi-level")).toContain("Decomposition Hierarchy");
    expect(functionalAbstractionInstruction("multi-level")).toContain("quality targets rather than hard acceptance criteria");
  });

  it("keeps abstraction metadata out of the user text parsed by local intent handlers", () => {
    const resolved = buildResolvedAbstractionRequest({
      userText: "Create a functional decomposition for an autonomy stack",
      options: {},
    }, "multi-level");

    expect(resolved.userText).toBe("Create a functional decomposition for an autonomy stack");
    expect(resolved.userText).not.toContain("Abstraction level selected by the user");
    expect(resolved.modelUserContent).toContain("Abstraction level selected by the user: multi-level");
  });

  it("preserves attached image model content when resuming after abstraction selection", () => {
    const imagePart = { type: "image_url", image_url: { url: "data:image/png;base64,example" } };
    const resolved = buildResolvedAbstractionRequest({
      userText: "Create a functional decomposition from this diagram",
      options: { modelUserContent: [imagePart, { type: "text", text: "Original diagram request" }] },
    }, "detailed-functional");

    expect(resolved.userText).toBe("Create a functional decomposition from this diagram");
    expect(resolved.modelUserContent[0]).toBe(imagePart);
    expect(resolved.modelUserContent.at(-1).text).toContain("DETAILED FUNCTIONAL abstraction");
    expect(resolved.modelUserContent.at(-1).text).toContain("Do not ask which project should receive it");
  });

  it("removes the UI-only abstraction question before generating the resolved request", () => {
    const history = compactPromptHistory([
      { role: "user", content: "Create a functional decomposition for an Autonomous Air Taxi." },
      {
        role: "assistant",
        content: "What level of abstraction should I use for this functional decomposition?",
        choicePrompt: { type: "functional-abstraction", selectedValue: "multi-level", completed: true },
      },
      { role: "assistant", content: "Earlier engineering context that should remain." },
    ], { excludeChoicePromptTypes: ["functional-abstraction"] });

    expect(history).toHaveLength(2);
    expect(history.some((message) => message.choicePrompt?.type === "functional-abstraction")).toBe(false);
    expect(history.map((message) => message.content)).toContain("Create a functional decomposition for an Autonomous Air Taxi.");
    expect(history.map((message) => message.content)).toContain("Earlier engineering context that should remain.");
  });

  it('keeps request-failure UI messages out of model history without removing the user task or valid assistant evidence', () => {
    const history = compactPromptHistory([
      {role:'user',content:'Generate the localization decomposition.'},
      {role:'assistant',content:'Sorry — I hit an issue generating a reply: assistant_empty_response. Please try again.'},
      {role:'assistant',content:'The AI request failed. Request details: Model: test',requestFailed:true},
      {role:'assistant',content:'Saved engineering evidence to preserve.'},
      {role:'user',content:'Try the requested decomposition again.'},
    ]);
    expect(history.map(message=>message.content)).toEqual(['Generate the localization decomposition.','Saved engineering evidence to preserve.','Try the requested decomposition again.']);
  });

  it("recovers a completed abstraction choice instead of asking the same question again", () => {
    const request = "Create a functional decomposition for an automatic door.";
    const messages = [
      { role: "user", content: request },
      {
        role: "assistant",
        content: "What level of abstraction should I use for this functional decomposition?",
        choicePrompt: { type: "functional-abstraction", selectedValue: "multi-level", completed: true },
      },
    ];

    expect(recoverCompletedFunctionalAbstractionLevel(request, messages)).toBe("multi-level");
    expect(recoverCompletedFunctionalAbstractionLevel(
      "Create a functional decomposition for a different system.",
      messages,
    )).toBe("");
  });

  it("does not reuse a consumed selection when the same request is asked again", () => {
    // Observed: the reviewer typed the same sentence a second time and never saw
    // the picker, because the earlier turn's answer was recovered by text match.
    const request = "Create a functional decomposition for a Warehouse Yard Truck.";
    const messages = [
      { role: "user", content: request },
      {
        role: "assistant",
        content: "What level of abstraction should I use for this functional decomposition?",
        choicePrompt: { type: "functional-abstraction", selectedValue: "multi-level", completed: true },
      },
      { role: "assistant", content: "| Subsystem | Function From | ... |" },
      { role: "user", content: request },
    ];

    expect(recoverCompletedFunctionalAbstractionLevel(request, messages)).toBe("");
    expect(needsFunctionalAbstractionClarification(request)).toBe(true);
  });

  it("still recovers the selection that belongs to the request being run", () => {
    // The selection arrives after the user message it answers, so nothing has
    // consumed it yet and the generation must not ask the question again.
    const request = "Create a functional decomposition for a Warehouse Yard Truck.";
    const messages = [
      { role: "user", content: request },
      {
        role: "assistant",
        content: "What level of abstraction should I use for this functional decomposition?",
        choicePrompt: { type: "functional-abstraction", selectedValue: "subsystem", completed: true },
      },
    ];

    expect(recoverCompletedFunctionalAbstractionLevel(request, messages)).toBe("subsystem");
  });

  it("does not reinterpret a resumed abstraction choice as approval to apply rows", () => {
    const resumed = "create a functional decomposition for an autonomy stack\n\nUse multi-level abstraction";
    expect(shouldHandlePendingRowsApply(resumed)).toBe(true);
    expect(shouldHandlePendingRowsApply(resumed, { abstractionResolved: true })).toBe(false);
  });

  it("recognizes engineering feedback that should revise the active decomposition", () => {
    const focus = { section: "projects", activeTab: "Functional Diagramming" };
    const revisionPrompt = "Revise the current functional decomposition based on this feedback: every Function (To) value is a subsystem/container name. Replace those endpoints with the actual receiving leaf functions embedded in Function (To) Details. Also add the missing perception-to-planning health path. Preserve unrelated rows.";
    expect(isFunctionalDecompositionRevisionFeedbackRequest(
      revisionPrompt,
      focus,
    )).toBe(true);
    expect(needsFunctionalAbstractionClarification(revisionPrompt)).toBe(false);
    expect(shouldHandlePendingRowsApply(revisionPrompt)).toBe(false);
    expect(isFunctionalDecompositionRevisionFeedbackRequest(
      "Function (To) should use the receiving leaf function rather than a subsystem, and the missing feedback interface must be added.",
      focus,
    )).toBe(true);
    expect(isFunctionalDecompositionRevisionFeedbackRequest(
      "Revise the current functional decomposition using this quality review.",
      focus,
    )).toBe(true);
    expect(isFunctionalDecompositionRevisionFeedbackRequest(
      "The main defect is systemic: every Function (To) value in the current table is a subsystem/container name. The receiving leaf function is embedded in Function (To) Details.",
      focus,
    )).toBe(true);
  });

  it("does not route systemic revision feedback through subsystem lookup", () => {
    const request = "Revise the current functional decomposition based on this feedback: complete the same child-function decomposition for every remaining internal subsystem, replace superseded umbrella rows, and prepare targeted changes for review.";
    expect(isFunctionalDecompositionRevisionFeedbackRequest(request)).toBe(true);
    expect(extractSubsystemFunctionLookupRequest(request)).toBeNull();
  });

  it("does not confuse generation, additive audits, or questions with revision feedback", () => {
    const focus = { section: "projects", activeTab: "Functional Diagramming" };
    expect(isFunctionalDecompositionRevisionFeedbackRequest(
      "Create a functional decomposition for a robotaxi autonomy stack.",
      focus,
    )).toBe(false);
    expect(isFunctionalDecompositionRevisionFeedbackRequest(
      "Audit the functional decomposition for missing interfaces.",
      focus,
    )).toBe(false);
    expect(isFunctionalDecompositionRevisionFeedbackRequest(
      "Why is Function (To) blank?",
      focus,
    )).toBe(false);
  });

  it("reviews depth, boundaries, and reverse interfaces without example-domain bias", () => {
    const prompt = SUBSYSTEM_ARCHITECTURE_REVIEW_SYSTEM_PROMPT;

    expect(prompt).toContain("second-pass architecture reviewer");
    expect(prompt).toContain("purpose, operating context, lifecycle, and boundary");
    expect(prompt).toContain("canned reference architecture");
    expect(prompt).toContain("full operational lifecycle");
    expect(prompt).toContain("domain-neutral completeness check");
    expect(prompt).toContain("Do not manufacture symmetry");
    expect(prompt).toContain("Return strict JSON only");
    expect(prompt).toContain("The application derives counts and bidirectional pairs");
    expect(prompt).toContain("Multi-level output must include system context and detailed leaf functions");

    const modelGuidance = `${prompt}\n${FUNCTIONAL_DECOMPOSITION_GENERATION_INSTRUCTIONS}`;
    expect(modelGuidance).not.toMatch(/Perception|Localization|LiDAR|GPS|GNSS|IMU|Planning|Navigation/);
  });

  it("validates structured rows and renders deterministic audit counts", () => {
    const review = {
      requestedSystem: "Example System",
      rows: [
        { subsystem: "External Source", functionFrom: "External Source", functionFromDetails: "Supplies input", controlAction: "Input Delivery", controlActionDetails: "Provides input to A", functionTo: "Function A", functionToDetails: "Accepts input", sourceOwner: "External Source", targetOwner: "Example System", directionClass: "boundary-in" },
        { subsystem: "Example System", functionFrom: "Function A", functionFromDetails: "Produces state", controlAction: "State Delivery", controlActionDetails: "Delivers state to B", functionTo: "Function B", functionToDetails: "Consumes state", sourceOwner: "Example System", targetOwner: "Example System", directionClass: "forward" },
        { subsystem: "Example System", functionFrom: "Function B", functionFromDetails: "Assesses state", controlAction: "Quality Report", controlActionDetails: "Reports quality to A", functionTo: "Function A", functionToDetails: "Adapts production", sourceOwner: "Example System", targetOwner: "Example System", directionClass: "reverse" },
        { subsystem: "Example System", functionFrom: "Function B", functionFromDetails: "Publishes result", controlAction: "Result Delivery", controlActionDetails: "Provides result to consumer", functionTo: "External Consumer", functionToDetails: "Consumes result", sourceOwner: "Example System", targetOwner: "External Consumer", directionClass: "boundary-out" },
      ],
      intentionallyUnidirectional: [],
    };

    expect(validateSubsystemArchitectureReview(review)).toEqual([]);
    const rendered = renderSubsystemArchitectureReview(review);
    expect(rendered).toContain("Forward interface count: 1");
    expect(rendered).toContain("Reverse/feedback interface count: 1");
    expect(rendered).toContain("Function A ↔ Function B");
    expect(rendered).toContain("External boundary interface count: 2");

    const invalid = { ...review, rows: [{ ...review.rows[0], subsystem: "Wrong Owner", functionTo: "External Source" }] };
    expect(validateSubsystemArchitectureReview(invalid)).toEqual(expect.arrayContaining([
      expect.stringContaining("functionFrom and functionTo must differ"),
      expect.stringContaining("subsystem must equal sourceOwner"),
    ]));
  });

  it("rejects disconnected islands and ceremonial acknowledgement loops", () => {
    const invalidReview = {
      requestedSystem: "Example System",
      rows: [
        { subsystem: "External Source", functionFrom: "External Source", functionFromDetails: "Supplies input", controlAction: "Input Delivery", controlActionDetails: "Provides input", functionTo: "Function A", functionToDetails: "Accepts input", sourceOwner: "External Source", targetOwner: "Example System", directionClass: "boundary-in" },
        { subsystem: "Example System", functionFrom: "Function A", functionFromDetails: "Produces state", controlAction: "State Delivery", controlActionDetails: "Provides state", functionTo: "Function B", functionToDetails: "Consumes state", sourceOwner: "Example System", targetOwner: "Example System", directionClass: "forward" },
        { subsystem: "Example System", functionFrom: "Function B", functionFromDetails: "Stores state", controlAction: "Log Acknowledgement", controlActionDetails: "Acknowledges receipt for record-keeping", functionTo: "Function A", functionToDetails: "Produces state", sourceOwner: "Example System", targetOwner: "Example System", directionClass: "reverse" },
        { subsystem: "Example System", functionFrom: "Disconnected Function", functionFromDetails: "Performs separate work", controlAction: "Result Delivery", controlActionDetails: "Provides result", functionTo: "External Consumer", functionToDetails: "Consumes result", sourceOwner: "Example System", targetOwner: "External Consumer", directionClass: "boundary-out" },
      ],
      intentionallyUnidirectional: [],
    };

    expect(validateSubsystemArchitectureReview(invalidReview)).toEqual(expect.arrayContaining([
      expect.stringContaining("ceremonial acknowledgement"),
      expect.stringContaining("Internal function graph is disconnected"),
    ]));
  });

  it("normalizes ownership and removes ceremonial acknowledgement rows before repair", () => {
    const review = {
      requestedSystem: "Example System",
      rows: [
        { subsystem: "Wrong", functionFrom: "Function A", functionFromDetails: "Produces state", controlAction: "State Delivery", controlActionDetails: "Provides state", functionTo: "Function B", functionToDetails: "Consumes state", sourceOwner: "Example", targetOwner: "Example System", directionClass: "forward" },
        { subsystem: "Example System", functionFrom: "Function B", functionFromDetails: "Stores state", controlAction: "Log Acknowledgement", controlActionDetails: "Acknowledges receipt for record-keeping", functionTo: "Function A", functionToDetails: "Produces state", sourceOwner: "Example System", targetOwner: "Example System", directionClass: "reverse" },
      ],
    };

    const normalized = sanitizeSubsystemArchitectureReview(review);
    expect(normalized.rows).toHaveLength(1);
    expect(normalized.rows[0].subsystem).toBe("Example");
    expect(normalized.rows[0].directionClass).toBe("forward");
  });

  it("treats shallow multi-level depth as non-blocking quality guidance", () => {
    const shallowReview = {
      requestedSystem: "Example System",
      rows: [
        { subsystem: "External", functionFrom: "External Input", functionFromDetails: "Supplies input", controlAction: "Input Delivery", controlActionDetails: "Provides input", functionTo: "Capability A", functionToDetails: "Consumes input", sourceOwner: "External", targetOwner: "Example System", directionClass: "boundary-in", functionFromLevel: "external", functionFromParent: "", functionToLevel: "system-element", functionToParent: "" },
        { subsystem: "Example System", functionFrom: "Capability A", functionFromDetails: "Produces state", controlAction: "State Delivery", controlActionDetails: "Provides state", functionTo: "Capability B", functionToDetails: "Consumes state", sourceOwner: "Example System", targetOwner: "Example System", directionClass: "forward", functionFromLevel: "system-element", functionFromParent: "", functionToLevel: "system-element", functionToParent: "" },
        { subsystem: "Example System", functionFrom: "Capability B", functionFromDetails: "Assesses state", controlAction: "Quality Report", controlActionDetails: "Reports quality", functionTo: "Capability A", functionToDetails: "Adapts output", sourceOwner: "Example System", targetOwner: "Example System", directionClass: "reverse", functionFromLevel: "system-element", functionFromParent: "", functionToLevel: "system-element", functionToParent: "" },
        { subsystem: "Example System", functionFrom: "Capability B", functionFromDetails: "Publishes result", controlAction: "Result Delivery", controlActionDetails: "Provides result", functionTo: "External Output", functionToDetails: "Consumes result", sourceOwner: "Example System", targetOwner: "External", directionClass: "boundary-out", functionFromLevel: "system-element", functionFromParent: "", functionToLevel: "external", functionToParent: "" },
      ],
      intentionallyUnidirectional: [],
    };

    expect(validateSubsystemArchitectureReview(shallowReview, "system")).toEqual([]);
    expect(validateSubsystemArchitectureReview(shallowReview, "multi-level")).toEqual([]);
    expect(renderSubsystemArchitectureReview(shallowReview)).toContain("Decomposition Hierarchy");
  });

  it("validates a dedicated multi-level hierarchy before interface generation", () => {
    const hierarchy = {
      requestedSystem: "Example System",
      systemElements: [
        { name: "Element A", responsibility: "Owns input behavior" },
        { name: "Element B", responsibility: "Owns transformation behavior" },
        { name: "Element C", responsibility: "Owns output behavior" },
      ],
      leafFunctions: [
        { name: "A1", parent: "Element A", stage: "input", responsibility: "Validates input", consumes: ["external input"], produces: ["validated input"] },
        { name: "A2", parent: "Element A", stage: "assurance", responsibility: "Monitors input", consumes: ["validated input"], produces: ["input quality"] },
        { name: "B1", parent: "Element B", stage: "transform", responsibility: "Transforms input", consumes: ["validated input"], produces: ["transformed state"] },
        { name: "B2", parent: "Element B", stage: "decision", responsibility: "Selects outcome", consumes: ["transformed state"], produces: ["selected outcome"] },
        { name: "B3", parent: "Element B", stage: "assurance", responsibility: "Monitors quality", consumes: ["transformed state"], produces: ["quality state"] },
        { name: "C1", parent: "Element C", stage: "output", responsibility: "Coordinates output", consumes: ["selected outcome"], produces: ["operational output"] },
        { name: "C2", parent: "Element C", stage: "output", responsibility: "Publishes output", consumes: ["operational output"], produces: ["published output"] },
        { name: "C3", parent: "Element C", stage: "assurance", responsibility: "Monitors delivery", consumes: ["published output"], produces: ["delivery status"] },
      ],
      externalEntities: [
        { name: "External Source", role: "input-source", relationship: "Provides input", provides: ["external input"], receives: [] },
        { name: "External Consumer", role: "operational-output-recipient", relationship: "Consumes output", provides: [], receives: ["operational output"] },
      ],
      missionFlow: ["A1", "B1", "B2", "C1"],
    };

    expect(validateMultiLevelHierarchy(hierarchy)).toEqual([]);
    expect(validateMultiLevelHierarchy({ ...hierarchy, leafFunctions: hierarchy.leafFunctions.slice(0, 2) })).toEqual(expect.arrayContaining([
      expect.stringContaining("missionFlow references unknown leaves"),
    ]));
  });

  it("normalizes legacy hierarchy omissions along the declared mission flow", () => {
    const normalized = normalizeMultiLevelHierarchy({
      leafFunctions: [
        { name: "Acquire", stage: "transform" },
        { name: "Execute", stage: "decision" },
      ],
      externalEntities: [
        { name: "Source", role: "input-source" },
        { name: "Plant", role: "operational-output-recipient" },
      ],
      missionFlow: ["Acquire", "Execute"],
    });

    expect(normalized.leafFunctions[0]).toEqual(expect.objectContaining({ stage: "input", consumes: ["Acquire input"], produces: ["Acquire result"] }));
    expect(normalized.leafFunctions[1]).toEqual(expect.objectContaining({ stage: "output", consumes: ["Acquire result"], produces: ["Execute result"] }));
    expect(normalized.externalEntities[0].provides).toEqual(["Acquire input"]);
    expect(normalized.externalEntities[1].receives).toEqual(["Execute result"]);
  });

  it("turns interface-concept hierarchy labels into behavioral function names", () => {
    const normalized = normalizeMultiLevelHierarchy({
      leafFunctions: [{ name: "Feedback Loop", stage: "assurance" }],
      externalEntities: [],
      missionFlow: ["Feedback Loop"],
    });

    expect(normalized.leafFunctions[0].name).toBe("Evaluate Operational Feedback");
    expect(normalized.missionFlow).toEqual(["Evaluate Operational Feedback"]);
  });

  it("materializes multi-level interfaces from authoritative hierarchy IDs", () => {
    const hierarchy = {
      requestedSystem: "Example System",
      systemElements: [{ id: "SE1", name: "Element A" }],
      leafFunctions: [
        { id: "LF1", name: "Leaf A", parent: "Element A", consumes: ["input"], produces: ["state"] },
        { id: "LF2", name: "Leaf B", parent: "Element A", consumes: ["state"], produces: ["result"] },
      ],
      externalEntities: [{ id: "EX1", name: "External Source", provides: ["input"], receives: [] }],
    };
    const { review, errors } = materializeMultiLevelReview(hierarchy, {
      interfaces: [
        { sourceId: "EX1", targetId: "LF1", sourceDetails: "Provides input", controlAction: "Input Delivery", controlActionDetails: "Supplies input to the leaf", payload: "input", targetDetails: "Consumes input", interactionRole: "primary" },
        { sourceId: "LF1", targetId: "LF2", sourceDetails: "Produces state", controlAction: "State Update", controlActionDetails: "Provides current state", payload: "state", targetDetails: "Coordinates behavior", interactionRole: "return" },
      ],
      intentionallyUnidirectional: [],
    });

    expect(errors).toEqual([]);
    expect(review.rows[0]).toEqual(expect.objectContaining({
      functionFrom: "External Source",
      functionTo: "Leaf A",
      directionClass: "boundary-in",
      functionToLevel: "leaf-function",
      functionToParent: "Element A",
    }));
    expect(review.rows[1]).toEqual(expect.objectContaining({
      subsystem: "Example System",
      functionFrom: "Leaf A",
      functionTo: "Leaf B",
      directionClass: "reverse",
    }));
  });

  it("repairs an interface payload to the endpoints' shared authoritative contract", () => {
    const hierarchy = {
      requestedSystem: "Example System",
      systemElements: [{ id: "SE1", name: "Element A" }],
      leafFunctions: [
        { id: "LF1", name: "Produce State", parent: "Element A", consumes: ["input"], produces: ["validated state"] },
        { id: "LF2", name: "Use State", parent: "Element A", consumes: ["validated state"], produces: ["result"] },
      ],
      externalEntities: [],
    };
    const { review, errors } = materializeMultiLevelReview(hierarchy, {
      interfaces: [{
        sourceId: "LF1", targetId: "LF2", payload: "state", sourceDetails: "Produces state",
        controlAction: "State Publication", controlActionDetails: "Publishes the validated state",
        targetDetails: "Uses state", interactionRole: "primary",
      }],
    });

    expect(errors).toEqual([]);
    expect(review.rows).toHaveLength(1);
  });

  it("keeps a usable interface when payload labels have no exact textual match", () => {
    const hierarchy = {
      requestedSystem: "Example System",
      systemElements: [{ id: "SE1", name: "Element A" }],
      leafFunctions: [
        { id: "LF1", name: "Produce State", parent: "Element A", consumes: ["input"], produces: ["state estimate"] },
        { id: "LF2", name: "Use State", parent: "Element A", consumes: ["current state"], produces: ["result"] },
      ],
      externalEntities: [],
    };
    const { review, errors } = materializeMultiLevelReview(hierarchy, {
      interfaces: [{
        sourceId: "LF1", targetId: "LF2", payload: "estimated state", sourceDetails: "Produces state",
        controlAction: "State Publication", controlActionDetails: "Publishes the estimated state",
        targetDetails: "Uses state", interactionRole: "primary",
      }],
    });

    expect(errors).toEqual([]);
    expect(review.rows).toHaveLength(1);
  });

  it("replaces a generic generated action with a specific contract-based action", () => {
    const hierarchy = {
      requestedSystem: "Example System",
      systemElements: [{ id: "SE1", name: "Element A" }],
      leafFunctions: [
        { id: "LF1", name: "Produce State", parent: "Element A", consumes: ["input"], produces: ["state estimate"] },
        { id: "LF2", name: "Use State", parent: "Element A", consumes: ["state estimate"], produces: ["result"] },
      ],
      externalEntities: [],
    };
    const { review, errors } = materializeMultiLevelReview(hierarchy, {
      interfaces: [{
        sourceId: "LF1", targetId: "LF2", payload: "state estimate", sourceDetails: "Produces state",
        controlAction: "send", controlActionDetails: "Provides the current estimate",
        targetDetails: "Uses state", interactionRole: "primary",
      }],
    });

    expect(errors).toEqual([]);
    expect(review.rows[0].controlAction).toBe("State Estimate Provision");
  });
});

describe("renderCopilotContext", () => {
  it('sends overview and catalog evidence once while preserving citations, coverage and unique fields',()=>{
    const {fitWorkspaceReadEvidence,renderFittedWorkspaceReadEvidence,renderWorkspaceReadEvidence}=require('../features/workspace-graph/workspaceReadSession');
    const row={id:'catalog',projectId:'p',type:'project',title:'Example App',summary:'CATALOG_DESCRIPTION',updatedAt:'v1',structuredData:{name:'Example App'}};
    const citation={artifactId:row.id,projectId:'p',title:'Example App',sourceKey:'saved-project'};
    const overview={rows:[{from:'UNIQUE_OVERVIEW_FROM',to:'UNIQUE_OVERVIEW_TO',description:'Saved relationship'}],sources:[{sourceKey:'cba:p:r'}]};
    const context={relevantArtifacts:[row],projects:[{id:'p',name:'Example App'}],citations:[citation],diagnostics:{overview,migration:{errors:[]}}};
    const evidence={results:[{operation:'overview',rows:[{...row,extra:'TARGET_ONLY_FIELD'}],citations:[citation],excerpt:{text:JSON.stringify(overview)},coverage:{state:'partial',complete:false,reason:'Sample, not an audit'}}]};
    const fitted=fitWorkspaceReadEvidence(evidence);
    const before=renderCopilotContext(context)+renderWorkspaceReadEvidence(evidence);
    const after=renderCopilotContext(context,fitted)+renderFittedWorkspaceReadEvidence(fitted);
    expect(after.split('UNIQUE_OVERVIEW_FROM')).toHaveLength(2);
    expect(after.split('CATALOG_DESCRIPTION')).toHaveLength(2);
    expect(after).toContain('TARGET_ONLY_FIELD');expect(after).toContain('saved-project');expect(after).toContain('Sample, not an audit');
    expect(after.length).toBeLessThan(before.length);
    expect(context.diagnostics.overview).toBe(overview);
  });
  it("keeps social-message context small without touching legacy workspace bodies", () => {
    const context = { conversationOnly: true };
    Object.defineProperty(context, 'functionalDecomposition', { get: () => { throw new Error('Workspace should not be loaded for a greeting'); } });
    const rendered = renderCopilotContext(context);
    expect(rendered).toContain('Saved workspace data has not been loaded');
    expect(rendered.length).toBeLessThan(500);
  });
  it("renders canonical workspace graph context without crashing", () => {
    const rendered = renderCopilotContext({
      scope: {
        workspaceId: "workspace:local",
        projectId: "p1",
        activeView: { section: "code-architecture" },
        query: "review hazards",
      },
      workspaceSummary: {
        projectCount: 1,
        artifactCount: 2,
        relationshipCount: 1,
        relevantArtifactCount: 1,
      },
      projects: [{ id: "p1", name: "Project One" }],
      relevantArtifacts: [
        {
          id: "artifact:hazard-1",
          type: "hazard_analysis_row",
          projectId: "p1",
          title: "Hazard row",
          sourceStore: "indexedDB:xhandle-code-architecture-hazard-analysis/hazardAnalysisRuns",
        },
      ],
      relationships: [
        {
          id: "rel:1",
          type: "derived_from",
          fromArtifactId: "artifact:hazard-1",
          toArtifactId: "run:1",
        },
      ],
      runs: [],
      reviews: [],
      evidence: [],
      sourceFiles: [{ id: "artifact:file-1", path: "src/hazard.ts", title: "src/hazard.ts" }],
      citations: [
        { artifactId: "artifact:hazard-1", type: "hazard_analysis_row" },
        { artifactId: "artifact:file-1", type: "source_file", title: "src/hazard.ts" },
      ],
      diagnostics: {},
    });

    expect(rendered).toContain("canonical xHandle workspace graph");
    expect(rendered).toContain("artifact:hazard-1");
    expect(rendered).toContain("artifact:file-1");
    expect(rendered).toContain("source_file");
    expect(rendered).toContain("derived_from");
    expect(rendered).toContain("Hazard-analysis answering contract");
  });

  it("recognizes hazard-analysis questions without capturing unrelated architecture prompts", () => {
    expect(isHazardAnalysisQuestion("Which guide phrases produced unsafe control actions?")).toBe(true);
    expect(isHazardAnalysisQuestion("Summarize the causal factors and mitigations in the hazard analysis")).toBe(true);
    expect(isHazardAnalysisQuestion("Create a functional decomposition for localization")).toBe(false);
  });
});

describe("diagram functional decomposition prompting", () => {
  const imageContext = [{
    file: { name: "architecture.png", type: "image/png", size: 1234 },
    imageDataUrl: "data:image/png;base64,abc123",
  }];

  it("detects image-grounded functional decomposition requests", () => {
    expect(isDiagramFunctionalDecompositionRequest(
      imageContext,
      "Use this diagram to create a functional decomposition",
    )).toBe(true);
    expect(isDiagramFunctionalDecompositionRequest(
      imageContext,
      "Describe the colors in this image",
    )).toBe(false);
    expect(isDiagramFunctionalDecompositionRequest(
      [],
      "Create a functional decomposition",
    )).toBe(false);
  });

  it("injects the visual inventory and coverage contract before the image", () => {
    const content = buildPromptContentFromContext(
      imageContext,
      "Use this diagram to create a functional decomposition",
    );

    expect(Array.isArray(content)).toBe(true);
    expect(content[0].type).toBe("text");
    expect(content[0].text).toContain("Pass 1 — visual inventory");
    expect(content[0].text).toContain("every visible directed interface");
    expect(content[0].text).toContain("Never use connector text");
    expect(content[0].text).toContain("exactly those seven columns");
    expect(content[0].text).toContain("branched lines");
    expect(content[0].text).toContain("Coverage Check");
    expect(content.some((part) => part.type === "image_url")).toBe(true);
  });
});

describe("a functional decomposition draft is not a workspace edit", () => {
  // The workspace action planner replied to "Create a functional decomposition
  // for a Warehouse Yard Truck." with "new project or existing one?" and
  // returned, so generation never ran. A draft modifies no project.
  const draftRequest = "Create a functional decomposition for a Warehouse Yard Truck.";

  it("routes a draft request away from the workspace action planner", () => {
    expect(isFunctionalDecompositionDraftRequest(draftRequest)).toBe(true);
    // The planner would otherwise claim it: "create" plus the noun
    // "decomposition" is a mutation by its vocabulary.
    expect(isWorkspaceMutationIntent(draftRequest)).toBe(true);
  });

  it("recognizes the other draft phrasings", () => {
    expect(isFunctionalDecompositionDraftRequest("Generate a functional decomposition for an automatic door")).toBe(true);
    expect(isFunctionalDecompositionDraftRequest("Draft the functional architecture for the yard truck")).toBe(true);
  });

  it("leaves a real workspace edit with the planner", () => {
    expect(isFunctionalDecompositionDraftRequest("Add a braking subsystem to the Atoms Transport project")).toBe(false);
    expect(isFunctionalDecompositionDraftRequest("Update the owner cell on the braking risk to Nick")).toBe(false);
  });

  it("leaves applying a draft to a project with the planner", () => {
    expect(isFunctionalDecompositionDraftRequest(
      "Create a new project called Yard Truck using this functional decomposition",
    )).toBe(false);
    expect(isFunctionalDecompositionDraftRequest("Apply those functional decomposition rows")).toBe(false);
  });
});

describe("the generate-now directive reaches the model", () => {
  // generateFunctionalDecompositionWithCollaborator is always called with the
  // thread's prompt history, so the request it builds for itself -- the only
  // copy that carried the directive -- was dead code on the live path.
  it("appends the directive to a supplied prompt history", () => {
    const history = [
      { role: "system", content: "Style: ..." },
      { role: "user", content: "Create a functional decomposition for a Warehouse Yard Truck." },
    ];
    const prepared = withFunctionalDecompositionDirective(history, "multi-level");

    expect(prepared).toHaveLength(3);
    expect(prepared[2].content).toContain(FUNCTIONAL_DECOMPOSITION_DIRECTIVE);
    expect(prepared[2].content).toContain("Abstraction level selected by the user: multi-level.");
  });

  it("does not add a second copy when the history already carries it", () => {
    const history = [
      { role: "user", content: `Create a decomposition.\n\n${FUNCTIONAL_DECOMPOSITION_DIRECTIVE}` },
    ];
    expect(withFunctionalDecompositionDirective(history, "system")).toHaveLength(1);
  });

  it("finds the directive inside multi-part content", () => {
    const history = [
      { role: "user", content: [{ type: "text", text: FUNCTIONAL_DECOMPOSITION_DIRECTIVE }] },
    ];
    expect(withFunctionalDecompositionDirective(history, "system")).toHaveLength(1);
  });
});

describe('pasted text attachments', () => {
  it('attaches a large paste without changing the draft or selection, and includes its full text in the model prompt', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onPasteAttachment = jest.fn();
    const onDraftChange = jest.fn();
    const pasted = 'Important content\n'.repeat(6000) + 'END OF ATTACHMENT';
    try {
      act(() => root.render(<CollaboratorPromptComposer
        textareaRef={React.createRef()} defaultValue="Review this please"
        onPasteAttachment={onPasteAttachment} onDraftChange={onDraftChange}
        menuProps={{provider:'openai',model:'gpt-5.5',effort:'medium'}}
      />));
      const textarea = host.querySelector('textarea');
      textarea.setSelectionRange(7, 11);
      const paste = new Event('paste', {bubbles:true,cancelable:true});
      Object.defineProperty(paste,'clipboardData',{value:{getData:type=>type==='text/plain'?pasted:''}});
      act(() => textarea.dispatchEvent(paste));
      expect(paste.defaultPrevented).toBe(true);
      expect(onPasteAttachment).toHaveBeenCalledTimes(1);
      expect(textarea.value).toBe('Review this please');
      expect(textarea.selectionStart).toBe(7);
      expect(textarea.selectionEnd).toBe(11);
      expect(onDraftChange).not.toHaveBeenCalled();
      const attachment = onPasteAttachment.mock.calls[0][0];
      expect(buildPromptContentFromContext([attachment], textarea.value)).toContain(pasted);
      expect(buildPromptContentFromContext([attachment], textarea.value)).toContain('Review this please');
      const shortPaste = new Event('paste',{bubbles:true,cancelable:true});
      Object.defineProperty(shortPaste,'clipboardData',{value:{getData:type=>type==='text/plain'?'short text':''}});
      act(() => textarea.dispatchEvent(shortPaste));
      expect(shortPaste.defaultPrevented).toBe(true);
      expect(onPasteAttachment).toHaveBeenCalledTimes(2);
    } finally {
      act(() => root.unmount());host.remove();
    }
  });
});

it('waits for pasted files before sending and shows read failures without changing the draft', async () => {
  const host = document.createElement('div');document.body.appendChild(host);
  const root = createRoot(host);
  let rejectRead;
  const onPasteFiles = jest.fn(() => new Promise((resolve,reject)=>{rejectRead=reject;}));
  const onSend = jest.fn();
  try {
    act(()=>root.render(<CollaboratorPromptComposer textareaRef={React.createRef()} defaultValue="Typed prompt" canSend onSend={onSend} onPasteFiles={onPasteFiles} menuProps={{provider:'openai',model:'gpt-5.5',effort:'medium'}} />));
    const file = new File(['image'], 'screenshot.png', {type:'image/png'});
    const event = new Event('paste',{bubbles:true,cancelable:true});
    Object.defineProperty(event,'clipboardData',{value:{files:[file],getData:()=>''}});
    await act(async()=>host.querySelector('textarea').dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(onPasteFiles).toHaveBeenCalledWith([file]);
    expect(host.querySelector('[aria-label="Send message"]').disabled).toBe(true);
    act(()=>host.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})));
    expect(onSend).not.toHaveBeenCalled();
    await act(async()=>rejectRead(new Error('read failed')));
    expect(host.querySelector('[role="alert"]').textContent).toContain('Unable to read');
    expect(host.querySelector('textarea').value).toBe('Typed prompt');
    expect(host.querySelector('[aria-label="Send message"]').disabled).toBe(false);
  } finally {act(()=>root.unmount());host.remove();}
});

describe('sent attachment presentation', () => {
  const { promptDisplayText, revisePromptMessage } = require('../lib/collaboratorMessagePresentation');
  const context = {id:'attachment-1',file:{name:'pasted-content.md',type:'text/markdown',size:123},fileText:'| Action |\n| --- |\n| Stop |'};
  it('keeps display descriptors separate from model content through serialization and edits', () => {
    const message = JSON.parse(JSON.stringify(buildHistoryUserMessage([context], 'Review this')));
    expect(promptDisplayText(message)).toBe('Review this');
    expect(message.attachments).toEqual([{id:'attachment-1',name:'pasted-content.md',kind:'file'}]);
    expect(message.content).toContain(context.fileText);
    const updated = revisePromptMessage(message, 'Review the timing');
    expect(promptDisplayText(updated)).toBe('Review the timing');
    expect(updated.attachments).toEqual(message.attachments);
    expect(updated.content).toContain(context.fileText);
    expect(updated.content.endsWith('Review the timing')).toBe(true);
    const model = buildCollaboratorChatPayload([updated]).messages[0];
    expect(model.content).toBe(updated.content);
    expect(model).not.toHaveProperty('attachments');
    expect(model).not.toHaveProperty('promptText');
    expect(model).not.toHaveProperty('attachmentContentLength');
  });
  it('supports attachment-only prompts and preserves ordinary message rendering', () => {
    const message = buildHistoryUserMessage([context], '');
    expect(promptDisplayText(message)).toBe('');
    expect(message.attachments).toHaveLength(1);
    expect(revisePromptMessage(message, '').content).toContain(context.fileText);
    expect(promptDisplayText({role:'user',content:'Old prompt'})).toBe('Old prompt');
    expect(buildHistoryUserMessage([], 'Plain prompt')).toEqual({role:'user',content:'Plain prompt'});
  });
});


describe('workspace capability scope regressions', () => {
  const { buildScopedContext, parseScopeFromPrompt } = require('./XHandleCopilotView');
  test.each([
    ['What are the software requirements?', 'code_architecture_software_requirement'],
    ['Summarize the system requirements', 'code_architecture_system_requirement'],
    ['Explain these hazards', 'code_architecture_hazard_row'],
    ['Explain this function', 'code_architecture_edge'],
    ['Summarize my saved reports', 'generated_report'],
    ['Which tests failed?', 'test_case'],
  ])('%s keeps relevant %s records', (query, type) => {
    const scope = parseScopeFromPrompt(query);
    const result = buildScopedContext({ relevantArtifacts: [{id:'item',type}], citations:[{artifactId:'item'}] }, scope);
    expect(result.relevantArtifacts).toHaveLength(1);
    expect(result.citations).toHaveLength(1);
  });
  it('never cuts off citation metadata while rendering a large graph sample',()=>{
    const relevantArtifacts=Array.from({length:18},(_,i)=>({id:'item-'+i,type:'requirement',title:'Title '+i,summary:'x'.repeat(900),structuredData:'y'.repeat(900)}));
    const prompt=renderCopilotContext({relevantArtifacts,citations:relevantArtifacts.map(row=>({artifactId:row.id,title:row.title})),scope:{query:'requirements'}});
    const sample=JSON.parse(prompt.split('Canonical graph sample (truncated):\n')[1]);
    expect(sample.coverage.omittedRecords).toBeGreaterThan(0);
    for(const row of sample.relevantArtifacts)expect(sample.citations.some(c=>c.artifactId===row.id)).toBe(true);
  });
});


describe("selected screen region context", () => {
  const imageDataUrl = "data:image/png;base64,selected-region";
  const contexts = [{ id: "region-1", type: "region", imageDataUrl }];

  it.each(["", "   "])("summarizes an image-only selection (%j)", prompt => {
    const content = buildPromptContentFromContext(contexts, prompt);
    expect(content).toContainEqual({ type: "image_url", image_url: { url: imageDataUrl } });
    expect(content[content.length - 1].text).toMatch(/^Summarize the selected screen area/);
    const history = buildHistoryUserMessage(contexts, prompt);
    expect(history.promptText).toBe(content[content.length - 1].text);
    expect(history.attachments).toEqual([{ id: "region-1", name: "Selected screen area", kind: "image" }]);
    expect(JSON.stringify(history)).not.toContain("base64");
    expect(isDiagramFunctionalDecompositionRequest(contexts, history.promptText)).toBe(false);
  });

  it("uses accompanying text with the actual image in the model request", () => {
    const prompt = "Explain the relationships in this diagram.";
    const content = buildPromptContentFromContext(contexts, prompt);
    expect(content[content.length - 1]).toEqual({ type: "text", text: prompt });
    const payload = buildCollaboratorChatPayload([{ role: "user", content }]);
    expect(payload.messages[0].content).toContainEqual({ type: "image_url", image_url: { url: imageDataUrl } });
    expect(buildHistoryUserMessage(contexts, prompt).promptText).toBe(prompt);
  });

  it("does not apply the screen summary default to other attachments", () => {
    expect(buildHistoryUserMessage([{ imageDataUrl }], "").promptText).toBe("");
  });

  it("crops the selected rectangle using document scroll offsets", async () => {
    const html2canvas = require("html2canvas");
    const toDataURL = jest.fn(() => imageDataUrl);
    html2canvas.mockResolvedValueOnce({ toDataURL });
    const previousX = window.scrollX;
    const previousY = window.scrollY;
    window.scrollX = 30;
    window.scrollY = 200;
    try {
      await expect(captureSelectionAsImage({ x: 20, y: 40, width: 120, height: 80 })).resolves.toBe(imageDataUrl);
      expect(html2canvas).toHaveBeenLastCalledWith(document.body, expect.objectContaining({ x: 50, y: 240, width: 120, height: 80 }));
      expect(toDataURL).toHaveBeenCalledWith("image/png");
    } finally {
      window.scrollX = previousX;
      window.scrollY = previousY;
    }
  });
});


it("attaches a selected image to the current Collaborator composer immediately", async () => {
  const previousCrypto = global.crypto;
  global.crypto = require("node:crypto").webcrypto;
  const modelLookup = jest.spyOn(require("../lib/aiProviderConfig"), "fetchProviderModelRecords").mockResolvedValue([]);
  const Copilot = require("./XHandleCopilotView").default;
  const { openRegionSelector } = require("./RegionLassoOverlay");
  require("./utils/copilotContextBus").popAllRegionContext.mockReturnValue([]);
  const html2canvas = require("html2canvas");
  html2canvas.mockResolvedValueOnce({ toDataURL: () => "data:image/png;base64,live-region" });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Copilot docked />));
    act(() => host.querySelector('[aria-label="Open Collaborator options"]').click());
    act(() => Array.from(host.querySelectorAll("button")).find(button => button.textContent.includes("Select screen region")).click());
    const { onDone } = openRegionSelector.mock.calls[openRegionSelector.mock.calls.length - 1][0];
    await act(async () => onDone({ bbox: { x: 10, y: 20, width: 200, height: 100 } }));
    const attachments = host.querySelector('[aria-label="Attachments"]');
    expect(attachments.textContent).toContain("Selected screen area");
    expect(attachments.querySelector('img').getAttribute('src')).toBe("data:image/png;base64,live-region");
    expect(host.textContent).not.toContain("Capturing selected area");
  } finally {
    act(() => root.unmount());
    host.remove();
    global.crypto = previousCrypto;
    modelLookup.mockRestore();
  }
});

it('keeps saved review tables read-only and preserves their DOM during a context rerender', async () => {
  require('./utils/copilotContextBus').popAllRegionContext.mockReturnValue([]);
  const threads = require('./copilotThreads');
  const previous = threads.loadThreads();
  const previousCrypto = global.crypto;
  global.crypto = require('node:crypto').webcrypto;
  const modelLookup = jest.spyOn(require('../lib/aiProviderConfig'), 'fetchProviderModelRecords').mockResolvedValue([]);
  const Copilot = require('./XHandleCopilotView').default;
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = createRoot(host);
  global.__testCollaboratorReviewTable = true;
  threads.saveThreads([{ id: 'review-stability', title: 'Review list', createdAt: Date.now(), updatedAt: Date.now(), messages: [
    { role: 'user', content: 'Which items require review?' },
    { role: 'assistant', content: 'REVIEW_FIXTURE', designReviewResult: { target: { kind: 'artifact', id: 'doc', draft: true }, version: 'draft:1', nextOffset: null } },
  ] }]);
  try {
    await act(async () => root.render(<Copilot docked />));
    const table = host.querySelector('table');
    expect(table).not.toBeNull(); expect(table.querySelector('[contenteditable]')).toBeNull();
    await act(async () => root.render(<Copilot docked appFocus={{ section: 'requirements', design: { title: 'Safety Requirements' } }} />));
    expect(host.querySelector('table')).toBe(table);
    expect(host.querySelector('table a').textContent).toBe('Review object');
    act(() => host.querySelector('table a').dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    expect(threads.loadThreads().find(row => row.id === 'review-stability').messages[1].content).toBe('REVIEW_FIXTURE');
  } finally {
    act(() => root.unmount()); host.remove(); threads.saveThreads(previous);
    delete global.__testCollaboratorReviewTable;
    global.crypto = previousCrypto; modelLookup.mockRestore();
  }
});

it('renders follow-up options and requires text for Something else before sending an answer', async () => {
  const { normalizeFollowUpChoices, SOMETHING_ELSE } = require('../features/collaborator-choices/followUpChoices');
  const host = document.createElement('div'); document.body.appendChild(host); const root = createRoot(host);
  const message = { messageIndex: 4, choicePrompt: { ...normalizeFollowUpChoices({ question: 'Which view would you prefer?', options: ['Table', 'Document'] }), id: 'question-1' } };
  const onContinue = jest.fn();
  try {
    act(() => root.render(<CollaboratorChoicePrompt message={message} onContinue={onContinue} />));
    const radios = host.querySelectorAll('input[type="radio"]'); expect(radios).toHaveLength(3);
    expect(host.querySelector('button').disabled).toBe(true);
    act(() => radios[0].click()); expect(host.querySelector('button').disabled).toBe(false);
    await act(async () => host.querySelector('button').click());
    expect(onContinue).toHaveBeenLastCalledWith('option-1', 4, '', 'question-1');
    act(() => radios[2].click()); expect(host.querySelector('button').disabled).toBe(true);
    const textbox = host.querySelector('textarea[aria-label="Something else"]'); expect(textbox).not.toBeNull();
    act(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(textbox, 'Compare both views side by side.'); textbox.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => host.querySelector('button').click());
    expect(onContinue).toHaveBeenLastCalledWith(SOMETHING_ELSE, 4, 'Compare both views side by side.', 'question-1');
    act(() => root.render(<CollaboratorChoicePrompt message={{ ...message, choicePrompt: { ...message.choicePrompt, completed: true, selectedValue: SOMETHING_ELSE, customValue: 'Compare both views side by side.' } }} onContinue={onContinue} />));
    expect(host.querySelector('fieldset').disabled).toBe(true); expect(host.querySelector('textarea').value).toBe('Compare both views side by side.');
  } finally { act(() => root.unmount()); host.remove(); }
});

it('adds Something else to guided option questions and shows retryable submission errors inline', async () => {
  const host = document.createElement('div'); document.body.appendChild(host); const root = createRoot(host);
  const onContinue = jest.fn().mockRejectedValueOnce(Error('This question is no longer pending.')).mockResolvedValueOnce();
  try {
    act(() => root.render(<CollaboratorChoicePrompt message={{ ...buildFunctionalAbstractionChoiceMessage(), messageIndex: 2 }} onContinue={onContinue} />));
    expect(host.querySelectorAll('input[type="radio"]')).toHaveLength(5);
    expect(host.textContent).toContain('Something else');
    await act(async () => host.querySelector('button').click());
    expect(host.querySelector('[role="alert"]').textContent).toContain('no longer pending');
    expect(host.querySelector('button').disabled).toBe(false);
  } finally { act(() => root.unmount()); host.remove(); }
});

it.each([false, true])('continues a follow-up once using the selected answer (custom=%s)', async custom => {
  require('./utils/copilotContextBus').popAllRegionContext.mockReturnValue([]);
  const { normalizeFollowUpChoices } = require('../features/collaborator-choices/followUpChoices');
  const threads = require('./copilotThreads'); const previous = threads.loadThreads();
  const previousCrypto = global.crypto; global.crypto = require('node:crypto').webcrypto;
  const models = jest.spyOn(require('../lib/aiProviderConfig'), 'fetchProviderModelRecords').mockResolvedValue([]);
  const transport = jest.spyOn(require('../features/collaborator-performance/chatTransport'), 'requestCollaboratorChat').mockResolvedValue({ text: JSON.stringify({ kind: 'answer', text: 'The follow-up answer was received.' }), finishReason: 'stop' });
  const Copilot = require('./XHandleCopilotView').default;
  const prompt = { ...normalizeFollowUpChoices({ question: 'Which presentation would you prefer?', options: ['Table', 'Document'] }), id: 'pending-follow-up', originalPrompt: 'Help me choose a presentation.' };
  threads.saveThreads([{ id: 'follow-up-test', title: 'Follow-up test', createdAt: Date.now(), updatedAt: Date.now(), messages: [{ role: 'user', content: prompt.originalPrompt }, { role: 'assistant', content: prompt.question, choicePrompt: prompt }] }]);
  const host = document.createElement('div'); document.body.appendChild(host); const root = createRoot(host);
  try {
    await act(async () => root.render(<Copilot docked />));
    const fieldset = host.querySelector('fieldset'); const radios = fieldset.querySelectorAll('input[type="radio"]');
    act(() => radios[custom ? 2 : 0].click());
    if (custom) {
      const textarea = fieldset.querySelector('textarea');
      act(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(textarea, 'Explain the tradeoffs instead.'); textarea.dispatchEvent(new Event('input', { bubbles: true })); });
    }
    await act(async () => { fieldset.querySelector('button').click(); fieldset.querySelector('button').click(); await new Promise(resolve => setTimeout(resolve, 20)); });
    for (let attempt = 0; attempt < 15 && !host.textContent.includes('The follow-up answer was received.'); attempt++) await act(async () => new Promise(resolve => setTimeout(resolve, 20)));
    expect(transport).toHaveBeenCalledTimes(1);
    const data = JSON.stringify(transport.mock.calls[0][0]); expect(data).toContain(custom ? 'Explain the tradeoffs instead.' : 'Table'); expect(data).toContain(prompt.question);
    const saved = threads.loadThreads().find(row => row.id === 'follow-up-test');
    expect(saved.messages[1].choicePrompt.completed).toBe(true);
    expect(saved.messages.filter(row => row.role === 'user')).toHaveLength(2);
    expect(saved.messages.at(-1).content).toContain('follow-up answer was received');
    expect(saved.messages.some(row => row.workspaceActionResult?.applied)).toBe(false);
  } finally {
    act(() => root.unmount()); host.remove(); threads.saveThreads(previous); global.crypto = previousCrypto; models.mockRestore(); transport.mockRestore();
  }
});

describe('saving a Collaborator draft into a new project', () => {
  it.each([
    ['in Collaborator', {section: 'copilot'}, '| Navigation | Estimate pose | Fuse sensor observations | Pose update | Carry the latest estimate | Plan route | Calculate a route |', 'Fuse sensor observations', {holdDraft: true}],
    ['with Design Management open', {section: 'requirements'}, '| Navigation | Estimate pose | Fuse sensor observations | Pose update | Carry the latest estimate | Plan route | Calculate a route |', 'Fuse sensor observations'],
    ['with a blank details cell', {section: 'copilot'}, '| Navigation | Estimate pose | | Pose update | Carry the latest estimate | Plan route | Calculate a route |', ''],
    ['with an escaped pipe after reopening the thread', {section: 'copilot'}, '| Navigation | Estimate pose | Fuse odometry \\| map observations | Pose update | Carry the latest estimate | Plan route | Calculate a route |', 'Fuse odometry | map observations', {reopen: true}],
    ['when the initial answer is only an outline', {section: 'copilot'}, '| Navigation | Estimate pose | Fuse sensor observations | Pose update | Carry the latest estimate | Plan route | Calculate a route |', 'Fuse sensor observations', {outline: true}],
    ['when both requests start in Design Management', {section: 'requirements'}, '| Navigation | Estimate pose | Fuse sensor observations | Pose update | Carry the latest estimate | Plan route | Calculate a route |', 'Fuse sensor observations', {startInDesign: true}],
  ])('saves the draft %s', async (_label, destinationView, draftRow, fromDetails, {reopen, outline, startInDesign, holdDraft} = {}) => {
    const threads = require('./copilotThreads');
    const previous = threads.loadThreads();
    const Copilot = require('./XHandleCopilotView').default;
    const models = jest.spyOn(require('../lib/aiProviderConfig'), 'fetchProviderModelRecords').mockResolvedValue([]);
    const transport = jest.spyOn(require('../features/collaborator-performance/chatTransport'), 'requestCollaboratorChat');
    const draft = [
      '| Subsystem | Function From | Function From Details | Control Action | Control Action Details | Function To | Function To Details |',
      '| --- | --- | --- | --- | --- | --- | --- |',
      draftRow,
    ].join('\n');
    const draftResult = {text: JSON.stringify({kind: 'answer', text: draft}), finishReason: 'stop'};
    transport.mockResolvedValue(draftResult);
    let releaseDraft;
    if (holdDraft) transport.mockImplementationOnce(() => new Promise(resolve => {
      releaseDraft = () => resolve(draftResult);
    }));
    if (outline) transport.mockResolvedValueOnce({text: JSON.stringify({kind: 'answer', text: 'Observe, plan, and command.'}), finishReason: 'stop'})
      .mockResolvedValueOnce({text: draft, finishReason: 'stop'});
    const saveProject = jest.fn().mockResolvedValue({projectName: 'AV', addedCount: 1});
    const unregisterFunctional = registerActionProvider('project-functional-diagram', {createProjectFromFunctionalDecompositionRows: saveProject});
    const unregisterDesign = registerActionProvider('design-management', {getState: () => ({})});
    require('./utils/copilotContextBus').popAllRegionContext.mockReturnValue([]);
    threads.saveThreads([{id: 'draft-project-test', title: 'Functional test', updatedAt: Date.now(), messages: []}]);
    const host = document.createElement('div');
    document.body.appendChild(host);
    let root = createRoot(host);
    const render = appFocus => act(async () => root.render(<Copilot docked appFocus={appFocus} />));
    const send = async input => {
      const textarea = host.querySelector('textarea[placeholder="Ask Collaborator"]');
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(textarea, input);
        textarea.dispatchEvent(new Event('input', {bubbles: true}));
      });
      await act(async () => host.querySelector('[aria-label="Send message"]').click());
    };
    try {
      await render(startInDesign ? destinationView : {section: 'copilot'});
      await send('Create a functional decomposition for an autonomy stack.');
      const picker = host.querySelector('fieldset');
      expect(picker).toBeTruthy();
      act(() => picker.querySelector('input[value="subsystem"]').click());
      await act(async () => picker.querySelector('button').click());
      if (holdDraft) {
        expect(releaseDraft).toBeDefined();
        expect(host.querySelector('[aria-label="Stop generating"]')).not.toBeNull();
        expect(host.querySelector('fieldset')).toBeNull();
        const savedChoice = threads.loadThreads().find(thread => thread.id === 'draft-project-test')
          .messages.find(message => message.choicePrompt?.type === 'functional-abstraction');
        expect(savedChoice.choicePrompt).toMatchObject({completed: true, selectedValue: 'subsystem'});
        await act(async () => releaseDraft());
      }
      expect(host.querySelector('fieldset')).toBeNull();
      expect(host.textContent).toContain('Pose update');
      if (reopen) {
        await act(async () => root.unmount());
        root = createRoot(host);
      }
      await render(destinationView);
      await send('Create a new project called AV and add this to it.');
      expect(saveProject).toHaveBeenCalledTimes(1);
      expect(saveProject).toHaveBeenCalledWith(expect.objectContaining({projectName: 'AV', rows: [expect.objectContaining({
        subsystem: 'Navigation', fromFunction: 'Estimate pose', fromDetails, controlAction: 'Pose update', toFunction: 'Plan route',
      })]}));
      expect(host.textContent).toContain('Created project “AV”');
      expect(transport).toHaveBeenCalledTimes(outline ? 2 : 1);
    } finally {
      releaseDraft?.();
      await act(async () => root.unmount());
      host.remove();
      threads.saveThreads(previous);
      unregisterFunctional();
      unregisterDesign();
      models.mockRestore();
      transport.mockRestore();
    }
  });
});

describe('Collaborator composer Prompt Cookbook', () => {
  let host, root, textareaRef, onDraftChange, onSend;
  const button = title => [...document.querySelectorAll('button')].find(node => node.textContent.trim() === title);
  beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); textareaRef = React.createRef(); onDraftChange = jest.fn(); onSend = jest.fn(); });
  afterEach(() => { act(() => root.unmount()); host.remove(); });
  function render(extra = {}) { act(() => root.render(<CollaboratorPromptComposer textareaRef={textareaRef} defaultValue="Keep this original draft" canSend onSend={onSend} onDraftChange={onDraftChange} pendingContext={<div>Attached evidence remains available</div>} menuProps={{provider:'openai',model:'gpt-5.5',effort:'medium'}} {...extra} />)); }
  function choose() { act(() => [...document.querySelectorAll('button')].find(node => node.textContent.startsWith('Check graph connectivity')).click()); }
  test.each(['docked','full-screen'])('the %s composer inserts an editable cookbook prompt without sending or losing the draft and attachments', layout => {
    render({cookbookSessionKey:layout}); act(() => host.querySelector('[aria-label="Open Collaborator options"]').click());
    const cookbook = [...document.querySelectorAll('button')].find(node => node.textContent.startsWith('Prompt Cookbook')); expect(cookbook).toBeTruthy(); act(() => cookbook.click());
    expect(host.querySelector('[aria-label="Collaborator options"]')).toBeNull(); expect(textareaRef.current.value).toBe('Keep this original draft'); choose();
    act(() => button('Use prompt').click()); expect(document.querySelector('[aria-modal=true]')).toBeNull(); expect(textareaRef.current.value).toMatch(/^Keep this original draft\n\nCheck the current functional decomposition/);
    expect(onDraftChange).toHaveBeenCalledWith(textareaRef.current.value); expect(onSend).not.toHaveBeenCalled(); expect(host.textContent).toContain('Attached evidence remains available'); expect(document.activeElement).toBe(textareaRef.current);
  });
  test('the shortcut is composer-scoped, ignores ordinary typing and closes with Escape without editing the draft', () => {
    render(); act(() => document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyP',key:'p',ctrlKey:true,altKey:true,bubbles:true,cancelable:true}))); expect(document.querySelector('[aria-modal=true]')).toBeNull();
    act(() => textareaRef.current.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyP',key:'p',bubbles:true,cancelable:true}))); expect(document.querySelector('[aria-modal=true]')).toBeNull();
    act(() => textareaRef.current.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyP',key:'p',ctrlKey:true,altKey:true,bubbles:true,cancelable:true}))); expect(document.querySelector('[aria-modal=true]')).not.toBeNull();
    act(() => document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))); expect(document.querySelector('[aria-modal=true]')).toBeNull(); expect(onDraftChange).not.toHaveBeenCalled(); expect(onSend).not.toHaveBeenCalled();
  });
  test('a conversation switch closes and cancels pending prompt suggestions', async () => {
    let signal, resolve; const request = jest.fn((_messages,nextSignal)=>{signal=nextSignal;return new Promise(done=>{resolve=done;});});
    render({cookbookSessionKey:'first',onSuggestCookbookPrompt:request}); act(()=>textareaRef.current.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyP',key:'p',metaKey:true,altKey:true,bubbles:true,cancelable:true})));
    act(()=>button('Help me write a prompt').click()); const goal=document.querySelector('textarea[placeholder^="For example"]'); act(()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(goal,'Find missing links');goal.dispatchEvent(new Event('input',{bubbles:true}));});
    await act(async()=>button('Suggest prompt').click()); render({cookbookSessionKey:'second',onSuggestCookbookPrompt:request}); expect(signal.aborted).toBe(true);
    await act(async()=>resolve('{"kind":"suggestion","recipeId":"check-graph-connectivity","prompt":"STALE","explanation":"Old conversation"}')); expect(document.querySelector('[aria-modal=true]')).toBeNull(); expect(onDraftChange).not.toHaveBeenCalled();
  });
});
