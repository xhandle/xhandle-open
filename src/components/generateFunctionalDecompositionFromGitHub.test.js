const mockDiagramFocus = jest.fn();
const mockDiagramProps = [];
jest.mock("lucide-react", () => {
  const Icon = () => <span />;
  return new Proxy({}, { get: () => Icon });
});
jest.mock("./LiteSummaryDiagramReactFlowGitHub", () => {
  const React = require("react");
  return React.forwardRef(function MockDiagram(props, ref) {
    mockDiagramProps.push(props);
    React.useImperativeHandle(ref, () => ({ fitViewToDiagram: jest.fn(), focusArchitectureTarget: mockDiagramFocus }), []);
    return <div data-testid="code-architecture-diagram">diagram</div>;
  });
});
jest.mock("./ArchitectureReportViewer", () => function MockArchitectureReportViewer() {
  return null;
});
jest.mock("./FilterableTableHeader", () => ({
  FilterableHeaderCell: function MockFilterableHeaderCell() {
    return null;
  },
  useColumnFilters: rows => ({
    filters: {},
    setFilter: jest.fn(),
    filteredRows: rows,
  }),
}));
jest.mock("../features/results-review/ReviewStatusBadge", () => function MockReviewStatusBadge() {
  return null;
});
jest.mock("../features/code-architecture-assurance/codeArchitectureMetrics", () => ({
  createFunctionalDecompositionMetricsRun: jest.fn(),
  finishFunctionalDecompositionMetricsRun: jest.fn(),
  recordFunctionalDecompositionAiCall: jest.fn(),
  saveFunctionalDecompositionMetricsRun: jest.fn(),
}));

const {
  FunctionalDecompositionTable,
  codeArchitectureViewModeForDiagramFocus,
  codeArchitectureViewShowsDiagram,
  buildSourceFileIndexRecord,
  groundFunctionalDecompositionRow,
  updateCodeArchitectureFunctionalCell,
  planFunctionalAnalysisFiles,
} = require("./generateFunctionalDecompositionFromGitHub");

it('does not give robotics filenames priority over equivalent production files under a file cap', () => {
  const files = ['src/localization.py', 'src/perception.py', 'src/planner.py', 'src/aaa.py'].map(path => ({path, size: 100}));
  expect(planFunctionalAnalysisFiles(files, {maxFiles: 1}).files.map(file => file.path)).toEqual(['src/aaa.py']);
  expect(planFunctionalAnalysisFiles(files).files).toHaveLength(4);
});

describe("code architecture functional split view", () => {
  let host;
  let root;

  beforeEach(() => {
    const React = require("react");
    const { createRoot } = require("react-dom/client");
    global.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    const { act } = React;
    mockDiagramProps.length = 0;
    act(() => root.render(
      <FunctionalDecompositionTable
        data={[{
          from: "Select sensor input",
          action: "Selected sensor data",
          to: "Construct model input",
          architecture: { subsystem: "Inference", csci: "Runtime", csc: "Input", csu: "Input Builder" },
        }]}
        repoId="repo"
        branch="main"
      />,
    ));
  });

  afterEach(() => {
    const { act } = require("react");
    act(() => root.unmount());
    host.remove();
  });

  it("shows the architecture diagram and functional table together", () => {
    const { act } = require("react");
    const splitButton = [...host.querySelectorAll("button")]
      .find((button) => button.textContent.trim() === "Split view");
    expect(splitButton).toBeTruthy();

    act(() => splitButton.click());

    expect(host.querySelector('[aria-label="Code architecture diagram"]')).toBeTruthy();
    expect(host.querySelector('[aria-label="Code architecture functional decomposition table"]')).toBeTruthy();
    expect(host.querySelector('[aria-label="Resize code architecture diagram and functional table panes"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="code-architecture-diagram"]')).toBeTruthy();
  });

  it("shows only the detailed diagram scope when switching to Table", async () => {
    const React = require("react");
    const { act } = React;
    const selected = {subsystem: "Synthetic system", csci: "Selected"};
    const other = {subsystem: "Synthetic system", csci: "Other"};
    const rows = [
      {from: "Incoming source", to: "Selected destination", action: "Boundary relationship", fromArchitecture: other, toArchitecture: selected, architecture: other},
      {from: "Unrelated source", to: "Other destination", action: "Unrelated relationship", architecture: other},
    ];
    await act(async () => root.render(<FunctionalDecompositionTable data={rows} repoId="scope-fixture" branch="main" />));
    await act(async () => mockDiagramProps.at(-1).onScopeSelectionChange({scope: JSON.stringify([selected.subsystem, selected.csci]), page: 0}));
    const tableButton = [...host.querySelectorAll("button")].find(button => button.textContent.trim() === "Table");
    act(() => tableButton.click());
    const table = host.querySelector('[aria-label="Code architecture functional decomposition table"]');
    expect(table.textContent).toContain("Boundary relationship");
    expect(table.textContent).not.toContain("Unrelated relationship");
  });

  it("preserves saved CBA layout on ordinary opening without a focus target", () => {
    expect(mockDiagramProps.length).toBeGreaterThan(0);
    const props = mockDiagramProps.at(-1);
    expect(props.preserveLayoutOnMount).toBe(true);
    expect(props.cleanOnceKey).toMatch(/^initial-/);
    expect(props.storageKey).toBe('diagram:github:repo:main');
  });

  it("keeps a controlled table view selected when reviewed row data refreshes", () => {
    const React = require("react");
    const { act } = React;
    const renderTable = (from) => (
      <FunctionalDecompositionTable
        data={[{
          from,
          action: "Selected sensor data",
          to: "Construct model input",
          architecture: { subsystem: "Inference", csci: "Runtime", csc: "Input", csu: "Input Builder" },
        }]}
        repoId="repo"
        branch="main"
        viewMode="table"
      />
    );

    act(() => root.render(renderTable("Select sensor input")));
    expect(host.querySelector('[aria-label="Code architecture functional decomposition table"]')).toBeTruthy();
    expect(host.querySelector('[aria-label="Code architecture diagram"]')).toBeFalsy();

    act(() => root.render(renderTable("Select validated sensor input")));
    expect(host.querySelector('[aria-label="Code architecture functional decomposition table"]')).toBeTruthy();
    expect(host.querySelector('[aria-label="Code architecture diagram"]')).toBeFalsy();
  });

  it("preserves split view when review progression focuses a table row", () => {
    const React = require("react");
    const { act } = React;
    const onViewModeChange = jest.fn();

    act(() => root.render(
      <FunctionalDecompositionTable
        data={[{
          from: "Select sensor input",
          action: "Selected sensor data",
          to: "Construct model input",
          architecture: { subsystem: "Inference", csci: "Runtime", csc: "Input", csu: "Input Builder" },
        }]}
        repoId="repo"
        branch="main"
        viewMode="split"
        onViewModeChange={onViewModeChange}
        forceTableOpenKey="next-review-item"
        highlightedRowIndex={0}
      />,
    ));

    expect(host.querySelector('[aria-label="Code architecture diagram"]')).toBeTruthy();
    expect(host.querySelector('[aria-label="Code architecture functional decomposition table"]')).toBeTruthy();
    expect(onViewModeChange).not.toHaveBeenCalledWith("table");
  });

  it("preserves split view when a table link focuses the diagram", () => {
    expect(codeArchitectureViewModeForDiagramFocus("split")).toBe("split");
    expect(codeArchitectureViewModeForDiagramFocus("table")).toBe("architecture");
    expect(codeArchitectureViewModeForDiagramFocus("architecture")).toBe("architecture");
    expect(codeArchitectureViewShowsDiagram("split")).toBe(true);
    expect(codeArchitectureViewShowsDiagram("architecture")).toBe(true);
    expect(codeArchitectureViewShowsDiagram("table")).toBe(false);
  });

  it("routes an exact hazard relationship trace to the generated Functional diagram", async () => {
    const { act } = require('react');
    const { processFunctionalModel } = require('../features/code-architecture-context/testSupport/functionalHierarchyFixture');
    const { buildFunctionalModelRows } = require('../features/code-architecture-context/functionalModel');
    const { ensureCodeArchitectureTraceIds } = require('../features/code-architecture-hazard-analysis/codeArchitectureHazardUtils');
    const rows = await processFunctionalModel(ensureCodeArchitectureTraceIds([{ from: 'caller', to: 'callee', fromFile: 'a.cpp', toFile: 'b.cpp', action: 'Send', traceId: 'hazard-source' }]), {
      request: async () => ({ function: { name: 'Prepare Output', description: 'Prepare output.' }, relationships: [{ index: 0, disposition: 'interaction', significance: 'meaningful', target: { name: 'Receive Output', description: 'Receive output.' }, action: 'Send output', description: 'Output information.', kind: 'data', rationale: 'Cross-component output.' }] }),
    });
    const traceId = buildFunctionalModelRows(rows).find(row => !row.functionalModel.internal).traceId;
    const target = { traceId, type: 'edge', mode: 'edge' };
    const handled = jest.fn();
    mockDiagramFocus.mockClear().mockReturnValue(true);
    const hazardSummary=[['Trace ID','Hazard'],[traceId,'Fixture hazard']];
    const assuranceArtifacts={softwareRequirements:[{id:'SW-1',sourceArchitectureRefs:[{traceId}]}]};
    const onOpenHazardRow=jest.fn(),onOpenAssuranceArtifactRow=jest.fn();
    act(() => root.render(<FunctionalDecompositionTable data={rows} repoId="repo" branch="main" focusTarget={target} onFocusTargetHandled={handled}
      hazardSummary={hazardSummary} assuranceArtifacts={assuranceArtifacts} onOpenHazardRow={onOpenHazardRow} onOpenAssuranceArtifactRow={onOpenAssuranceArtifactRow} />));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    expect(host.textContent).toContain('Functional');
    expect(mockDiagramFocus.mock.calls.at(-1)[0]).toMatchObject({ traceId, type: 'edge' });
    expect(handled).toHaveBeenCalledWith(target);
    const canvas=mockDiagramProps.at(-1);
    expect(canvas.hazardSummary).toBe(hazardSummary);
    expect(canvas.assuranceArtifacts).toBe(assuranceArtifacts);
    canvas.onOpenHazardRow(0);canvas.onOpenAssuranceArtifactRow('software-requirements','SW-1');
    expect(onOpenHazardRow).toHaveBeenCalledWith(0);
    expect(onOpenAssuranceArtifactRow).toHaveBeenCalledWith('software-requirements','SW-1');
  });
});

describe("code architecture functional table cell editing", () => {
  it("updates interface fields without replacing stable traceability", () => {
    const rows = [{ traceId: "FD-1", from: "Old source", architecture: { csci: "Runtime", csu: "Old unit" } }];
    const updated = updateCodeArchitectureFunctionalCell(rows, 0, "from", "New source");
    expect(updated[0]).toMatchObject({ traceId: "FD-1", from: "New source" });
    expect(updated[0].architecture).toEqual({ csci: "Runtime", csu: "Old unit" });
    expect(rows[0].from).toBe("Old source");
  });

  it("updates hierarchy cells without dropping sibling allocation fields", () => {
    const rows = [{ traceId: "FD-1", architecture: { subsystem: "Planning", csci: "Runtime", csc: "Routing", csu: "Old unit" } }];
    const updated = updateCodeArchitectureFunctionalCell(rows, 0, "csu", "Route Tracker");
    expect(updated[0].architecture).toEqual({ subsystem: "Planning", csci: "Runtime", csc: "Routing", csu: "Route Tracker" });
  });

  it("records eligibility edits as analyst overrides", () => {
    const rows = [{
      traceId: "FD-1",
      hazardAnalysisEligibility: "Needs Review",
      hazardAnalysisEligibilitySource: "deterministic",
    }];
    const updated = updateCodeArchitectureFunctionalCell(rows, 0, "hazardAnalysisEligibility", "Include");
    expect(updated[0]).toMatchObject({
      traceId: "FD-1",
      hazardAnalysisEligibility: "Include",
      hazardAnalysisEligibilitySource: "analyst-override",
    });
  });
});

function makeStats() {
  return {
    accepted: 0,
    rejected: 0,
    normalizedPathCount: 0,
    weakEvidenceCount: 0,
    duplicateRowCount: 0,
    rejectionReasons: {},
    rejectedRows: [],
  };
}

function exactRepoPathResolver() {
  return {
    resolve(path, currentPath) {
      const resolved = path || currentPath || "";
      return resolved
        ? { status: "exact", raw: path, path: resolved }
        : { status: "missing", raw: path, path: "" };
    },
  };
}

function groundPythonRow({ content, row, path = "src/example.py" }) {
  const stats = makeStats();
  const currentFileRecord = buildSourceFileIndexRecord({
    owner: "owner",
    repo: "repo",
    path,
    content,
    branch: "main",
    commitSha: "abc123",
  });
  const result = groundFunctionalDecompositionRow({
    row: {
      fromFile: path,
      toFile: path,
      fromDetails: "Source function from endpoint.",
      controlActionDetails: "Source relationship under review.",
      toDetails: "Source function to endpoint.",
      ...row,
    },
    currentFile: { path },
    currentFileRecord,
    repoPathResolver: exactRepoPathResolver(),
    stats,
    chunkIndex: 1,
  });
  return { result, stats, currentFileRecord };
}

describe("functional decomposition Python edge grounding", () => {
  it("rejects rotation-style sibling transforms with no internal calls", () => {
    const content = [
      "def so3_to_yaw_torch(rot):",
      "    return torch.atan2(rot[..., 1, 0], rot[..., 0, 0])",
      "",
      "def so3_to_yaw_np(rot):",
      "    return np.arctan2(rot[..., 1, 0], rot[..., 0, 0])",
      "",
      "def angle_wrap(radians):",
      "    return (radians + np.pi) % (2 * np.pi) - np.pi",
      "",
      "def round_2pi_torch(radians):",
      "    return torch.atan2(torch.sin(radians), torch.cos(radians))",
    ].join("\n");

    const first = groundPythonRow({
      content,
      row: {
        from: "so3_to_yaw_torch",
        action: "Call numpy yaw conversion",
        to: "so3_to_yaw_np",
      },
    });
    const second = groundPythonRow({
      content,
      row: {
        from: "round_2pi_torch",
        action: "Call angle wrapping",
        to: "angle_wrap",
      },
    });

    expect(first.result).toBeNull();
    expect(first.stats.rejectionReasons.unverified_same_file_python_relationship).toBe(1);
    expect(second.result).toBeNull();
    expect(second.stats.rejectionReasons.unverified_same_file_python_relationship).toBe(1);
  });

  it("keeps verified direct Python calls", () => {
    const { result, stats } = groundPythonRow({
      content: [
        "def caller(value):",
        "    return callee(value)",
        "",
        "def callee(value):",
        "    return value",
      ].join("\n"),
      row: {
        from: "caller",
        action: "Call callee",
        to: "callee",
      },
    });

    expect(result).not.toBeNull();
    expect(result.grounding.relationshipType).toBe("direct_call");
    expect(stats.accepted).toBe(1);
  });

  it("rejects reversed Python call edges", () => {
    const { result, stats } = groundPythonRow({
      content: [
        "def caller(value):",
        "    return callee(value)",
        "",
        "def callee(value):",
        "    return value",
      ].join("\n"),
      row: {
        from: "callee",
        action: "Call caller",
        to: "caller",
      },
    });

    expect(result).toBeNull();
    expect(stats.rejectionReasons.reversed_same_file_python_call).toBe(1);
  });

  it("rejects skipped-level Python edges when only an intermediate function is called", () => {
    const { result, stats } = groundPythonRow({
      content: [
        "def first(value):",
        "    return second(value)",
        "",
        "def second(value):",
        "    return third(value)",
        "",
        "def third(value):",
        "    return value",
      ].join("\n"),
      row: {
        from: "first",
        action: "Call third",
        to: "third",
      },
    });

    expect(result).toBeNull();
    expect(stats.rejectionReasons.unverified_same_file_python_relationship).toBe(1);
  });

  it("does not treat a constructor as calling forward unless forward is actually called", () => {
    const { result, stats } = groundPythonRow({
      content: [
        "class MLPEncoder:",
        "    def __init__(self):",
        "        self.layers = []",
        "",
        "    def forward(self, x):",
        "        return x",
      ].join("\n"),
      row: {
        from: "__init__",
        action: "Call forward",
        to: "forward",
      },
    });

    expect(result).toBeNull();
    expect(stats.rejectionReasons.unverified_same_file_python_relationship).toBe(1);
  });

  it("does not treat an abstract base class as instantiating its subclass", () => {
    const { result, stats } = groundPythonRow({
      content: [
        "from abc import ABC, abstractmethod",
        "",
        "class ActionSpace(ABC):",
        "    @abstractmethod",
        "    def traj_to_action(self, traj):",
        "        raise NotImplementedError",
        "",
        "class UnicycleAccelCurvatureActionSpace(ActionSpace):",
        "    def traj_to_action(self, traj):",
        "        return traj",
      ].join("\n"),
      row: {
        from: "ActionSpace",
        action: "Instantiate ActionSpace",
        to: "UnicycleAccelCurvatureActionSpace",
      },
    });

    expect(result).toBeNull();
    expect(stats.rejectionReasons.reversed_same_file_python_inheritance).toBe(1);
  });

  it("keeps explicit inheritance relationships when the row says it is inheritance", () => {
    const { result } = groundPythonRow({
      content: [
        "class ActionSpace:",
        "    pass",
        "",
        "class UnicycleAccelCurvatureActionSpace(ActionSpace):",
        "    pass",
      ].join("\n"),
      row: {
        from: "UnicycleAccelCurvatureActionSpace",
        action: "Inherit from base class",
        controlActionDetails: "Subclass extends the base class.",
        to: "ActionSpace",
      },
    });

    expect(result).not.toBeNull();
    expect(result.grounding.relationshipType).toBe("inheritance");
  });

  it("keeps class-to-method rows as structural membership instead of direct calls", () => {
    const { result, stats } = groundPythonRow({
      content: [
        "class ActionSpace:",
        "    def get_action_space_dims(self):",
        "        return 3",
      ].join("\n"),
      row: {
        from: "ActionSpace",
        action: "Call get_action_space_dims",
        to: "get_action_space_dims",
      },
    });

    expect(result).not.toBeNull();
    expect(result.action).toBe("Define get_action_space_dims");
    expect(result.grounding.relationshipType).toBe("structural_member");
    expect(stats.accepted).toBe(1);
  });

  it("rejects instance-attribute pseudo-targets that are not callable endpoints", () => {
    const { result, stats } = groundPythonRow({
      content: [
        "class MLPEncoder:",
        "    def __init__(self):",
        "        self.trunk = []",
        "",
        "    def forward(self, x):",
        "        return self.trunk(x)",
        "",
        "class PerWaypointActionInProjV2:",
        "    def __init__(self):",
        "        self.encoder = MLPEncoder()",
      ].join("\n"),
      row: {
        from: "MLPEncoder",
        action: "Call",
        to: "encoder",
      },
    });

    expect(result).toBeNull();
    expect(stats.rejectionReasons.current_file_symbol_mismatch).toBe(1);
  });

  it("rejects class-level helper rows when only a non-constructor method calls the helper", () => {
    const content = [
      "class DeltaTrajectoryTokenizer:",
      "    def __init__(self):",
      "        self.num_bins = 1000",
      "",
      "    def encode(self, value):",
      "        return value",
      "",
      "    def decode(self, tokens):",
      "        return get_yaw_rotation_matrices(tokens)",
      "",
      "def get_yaw_rotation_matrices(tokens):",
      "    return tokens",
    ].join("\n");
    const initRow = groundPythonRow({
      content,
      row: {
        from: "DeltaTrajectoryTokenizer",
        action: "Initialize tokenizer",
        to: "get_yaw_rotation_matrices",
      },
    });
    const encodeRow = groundPythonRow({
      content,
      row: {
        from: "DeltaTrajectoryTokenizer",
        action: "Encode trajectories",
        to: "get_yaw_rotation_matrices",
      },
    });

    expect(initRow.result).toBeNull();
    expect(initRow.stats.rejectionReasons.unverified_class_level_python_relationship).toBe(1);
    expect(encodeRow.result).toBeNull();
    expect(encodeRow.stats.rejectionReasons.unverified_class_level_python_relationship).toBe(1);
  });

  it("keeps method-level helper calls such as decode to get_yaw_rotation_matrices", () => {
    const { result, stats } = groundPythonRow({
      content: [
        "class DeltaTrajectoryTokenizer:",
        "    def decode(self, tokens):",
        "        return get_yaw_rotation_matrices(tokens)",
        "",
        "def get_yaw_rotation_matrices(tokens):",
        "    return tokens",
      ].join("\n"),
      row: {
        from: "decode",
        action: "Decode tokens",
        to: "get_yaw_rotation_matrices",
      },
    });

    expect(result).not.toBeNull();
    expect(result.grounding.relationshipType).toBe("direct_call");
    expect(stats.accepted).toBe(1);
  });

  it("does not redirect an Alpamayo call to a different operation", () => {
    const { result, stats } = groundPythonRow({
      content: [
        "import torch",
        "",
        "def extract_traj_tokens(output_tokens, traj_tokenizer_vocab_size):",
        "    valid_mask = output_tokens > 0",
        "    extracted_tokens = torch.where(valid_mask, output_tokens, torch.zeros_like(output_tokens))",
        "    token_values = extracted_tokens - 1",
        "    invalid_tokens = (token_values < 0) | (token_values > traj_tokenizer_vocab_size)",
        "    if invalid_tokens.any():",
        "        logger.warning('Invalid token ids found')",
        "    token_values = torch.clamp(token_values, min=0, max=traj_tokenizer_vocab_size - 1)",
        "    return token_values",
      ].join("\n"),
      row: {
        from: "extract_traj_tokens",
        action: "Log warnings",
        to: "torch.where",
      },
    });

    expect(result).not.toBeNull();
    expect(result.to).toBe("torch.where");
    expect(result.action).not.toBe("Clamp trajectory token ids");
    expect(result.controlActionDetails || "").not.toMatch(/clamped rather than rejected/i);
    expect(stats.accepted).toBe(1);
  });

  it("aligns primitive call action text with the actual target endpoint", () => {
    const { result, stats } = groundPythonRow({
      content: [
        "import torch",
        "",
        "def replace_padding_after_eos(values):",
        "    return torch.arange(values.shape[0])",
      ].join("\n"),
      row: {
        from: "replace_padding_after_eos",
        action: "Call `torch.where`",
        to: "torch.arange",
      },
    });

    expect(result).not.toBeNull();
    expect(result.action).toBe("Call torch.arange");
    expect(stats.accepted).toBe(1);
  });

  it("rejects reversed Python inheritance even when both classes are concrete", () => {
    const { result, stats } = groundPythonRow({
      content: [
        "class ActionSpace:",
        "    pass",
        "",
        "class UnicycleAccelCurvatureActionSpace(ActionSpace):",
        "    pass",
      ].join("\n"),
      row: {
        from: "ActionSpace",
        action: "Import subclass",
        to: "UnicycleAccelCurvatureActionSpace",
      },
    });

    expect(result).toBeNull();
    expect(stats.rejectionReasons.reversed_same_file_python_inheritance).toBe(1);
  });

  it("rejects rows whose endpoints do not touch the current source file", () => {
    const stats = makeStats();
    const content = [
      "def main():",
      "    load_data()",
      "    create_message()",
    ].join("\n");
    const currentFileRecord = buildSourceFileIndexRecord({
      owner: "owner",
      repo: "repo",
      path: "src/current.py",
      content,
      branch: "main",
      commitSha: "abc123",
    });
    const result = groundFunctionalDecompositionRow({
      row: {
        from: "load_data",
        fromFile: "src/data.py",
        fromDetails: "First sibling call.",
        action: "Prepare messages",
        controlActionDetails: "Sibling functions are called by main.",
        to: "create_message",
        toFile: "src/helper.py",
        toDetails: "Second sibling call.",
      },
      currentFile: { path: "src/current.py" },
      currentFileRecord,
      repoPathResolver: exactRepoPathResolver(),
      stats,
      chunkIndex: 1,
    });

    expect(result).toBeNull();
    expect(stats.rejectionReasons.row_not_grounded_in_current_file).toBe(1);
  });

  it("rejects N/A placeholder endpoints before source grounding", () => {
    const stats = makeStats();
    const result = groundFunctionalDecompositionRow({
      row: {from:"N/A",to:"N/A",action:"none",fromFile:"src/empty.py",toFile:"src/empty.py"},
      currentFile: {path:"src/empty.py"}, currentFileRecord: {},
      repoPathResolver: exactRepoPathResolver(), stats, chunkIndex:1,
    });
    expect(result).toBeNull();
    expect(stats.rejectionReasons.placeholder_endpoint_label).toBe(1);
  });

  it("rejects reversed current-file calls for cross-file rows", () => {
    const stats = makeStats();
    const content = [
      "def get_processor(tokenizer):",
      "    return AutoProcessor.from_pretrained('model')",
    ].join("\n");
    const currentFileRecord = buildSourceFileIndexRecord({
      owner: "owner",
      repo: "repo",
      path: "src/helper.py",
      content,
      branch: "main",
      commitSha: "abc123",
    });
    const result = groundFunctionalDecompositionRow({
      row: {
        from: "AutoProcessor.from_pretrained",
        fromFile: "src/model.py",
        fromDetails: "Framework factory call.",
        action: "Initialize processor",
        controlActionDetails: "Generated edge is reversed.",
        to: "get_processor",
        toFile: "src/helper.py",
        toDetails: "Helper function that performs the call.",
      },
      currentFile: { path: "src/helper.py" },
      currentFileRecord,
      repoPathResolver: exactRepoPathResolver(),
      stats,
      chunkIndex: 1,
    });

    expect(result).toBeNull();
    expect(stats.rejectionReasons.reversed_current_file_python_call).toBe(1);
  });

  it("keeps qualified Python calls such as self.foo and module.foo", () => {
    const selfCall = groundPythonRow({
      content: [
        "def caller(self, value):",
        "    return self.foo(value)",
        "",
        "def foo(value):",
        "    return value",
      ].join("\n"),
      row: {
        from: "caller",
        action: "Call foo",
        to: "foo",
      },
    });
    const moduleCall = groundPythonRow({
      content: [
        "def caller(value):",
        "    return helpers.foo(value)",
        "",
        "def foo(value):",
        "    return value",
      ].join("\n"),
      row: {
        from: "caller",
        action: "Call foo",
        to: "foo",
      },
    });

    expect(selfCall.result).not.toBeNull();
    expect(selfCall.result.grounding.relationshipType).toBe("direct_call");
    expect(moduleCall.result).not.toBeNull();
    expect(moduleCall.result.grounding.relationshipType).toBe("direct_call");
  });
});

it("keeps one external focus request across completion callback rerenders without requesting layout", () => {
  jest.useFakeTimers();
  const React = require("react"), { act } = React;
  const { createRoot } = require("react-dom/client");
  const host = document.createElement("div"); document.body.appendChild(host);
  const root = createRoot(host);
  const rows = [{ traceId: "FD-1", from: "Plan", action: "Stop", to: "Control", fromNodeId: "plan", toNodeId: "control",
    architecture: { subsystem: "Motion" } }];
  const target = { type: "node", mode: "from", traceId: "FD-1", nodeId: "stale" };
  const old = jest.fn(), current = jest.fn();
  const render = callback => act(() => root.render(<FunctionalDecompositionTable data={rows} repoId="test-focus"
    focusTarget={target} onFocusTargetHandled={callback} />));
  mockDiagramFocus.mockReturnValue(false); mockDiagramProps.length = 0;
  try {
    render(old);
    const key = mockDiagramProps[0].cleanOnceKey;
    act(() => jest.advanceTimersByTime(8000));
    expect(old).not.toHaveBeenCalled();
    render(current);
    mockDiagramFocus.mockReturnValue(true);
    act(() => jest.advanceTimersByTime(100));
    expect(old).not.toHaveBeenCalled();
    expect(current).toHaveBeenCalledTimes(1);
    expect(current).toHaveBeenCalledWith(target);
    expect(mockDiagramFocus.mock.calls.at(-1)[0]).toMatchObject({ nodeId: "plan" });
    expect(mockDiagramProps.every(props => props.cleanOnceKey === key)).toBe(true);
  } finally { act(() => root.unmount()); host.remove(); jest.useRealTimers(); mockDiagramFocus.mockReset(); }
});

it('builds local source evidence with snapshot identity and no GitHub links', () => {
  const record = buildSourceFileIndexRecord({ sourceType: 'local', sourceId: 'folder', snapshotId: 'sha', folderName: 'controller', owner: '', repo: '', path: 'control.js', content: 'function brake() { return true; }', branch: '', commitSha: '' });
  expect(record).toMatchObject({ sourceType: 'local', sourceId: 'folder', snapshotId: 'sha' });
  expect(record.sourceFunctions[0]).toMatchObject({ sourceType: 'local', sourceId: 'folder', snapshotId: 'sha', sourceUrl: '', functionName: 'brake' });
});

describe('complete selected-file scheduling', () => {
 const {planFunctionalAnalysisFiles,chunkTextWithOverlap} = require('./generateFunctionalDecompositionFromGitHub');
 it('schedules eligible files that require more than eight chunks', () => {
  const plan=planFunctionalAnalysisFiles([{path:'src/large.py',size:120000},{path:'src/small.py',size:200}]);
  expect(plan.files).toHaveLength(2);
  expect(plan.files.find(file=>file.path==='src/large.py').estimatedChunks).toBeGreaterThan(8);
  expect(plan.skippedForChunkLimit).toEqual([]);
 });
 it('admits large sources while retaining vendor protections', () => {
  expect(planFunctionalAnalysisFiles([{path:'src/huge.py',size:350001},{path:'vendor/code.py',size:20}]).files.map(file=>file.path)).toEqual(['src/huge.py']);
 });
 it('bounds long lines and preserves all source characters with overlap', () => {
  const source='a'.repeat(23000)+'\n'+'b'.repeat(17000);
  const offsets=[];
  const chunks=chunkTextWithOverlap(source,6000,400,offsets);
  expect(offsets[1]).toBe(5600);
  chunks.forEach((chunk,i)=>expect(source.slice(offsets[i],offsets[i]+chunk.length)).toBe(chunk));
  expect(chunks.every(chunk=>chunk.length<=6000)).toBe(true);
  expect(chunks[0]+chunks.slice(1).map(chunk=>chunk.slice(400)).join('')).toBe(source);
 });
});

it('indexes functions beyond 80,000 characters in an admitted source file', () => {
 const content='# context\n'.repeat(10000)+'def late_target():\n    pass\ndef late_caller():\n    late_target()\n';
 const record=buildSourceFileIndexRecord({owner:'fixture',repo:'fixture',path:'large.py',content});
 expect(record.content).toBe(content);
 expect(record.sourceFunctions.map(fn=>fn.functionName)).toEqual(expect.arrayContaining(['late_target','late_caller']));
});

it('allocates the same source rows identically regardless of repository or checkout folder name', () => {
 const { inferArchitectureFallback } = require('./generateFunctionalDecompositionFromGitHub');
 const row={from:'_TinyExpert',to:'torch.nn.Module',fromFile:'tests/test_diffusion_expert_cuda_graph.py',toFile:'tests/test_diffusion_expert_cuda_graph.py'};
 expect(inferArchitectureFallback(row,{repoName:'alpamayo'})).toEqual(inferArchitectureFallback(row,{repoName:'alpamayo-main'}));
});

it('indexes the complete large source and preserves surrogate pairs in model chunks', () => {
 const {buildSourceFileIndexRecord,chunkTextWithOverlap}=require('./generateFunctionalDecompositionFromGitHub');
 const content='// café 车辆 🚗\n'.repeat(40000)+'function final_endpoint() { return downstream(); }\n';
 const record=buildSourceFileIndexRecord({owner:'o',repo:'r',path:'large.js',content});
 expect(record.content).toBe(content);
 expect(record.functions).toContain('final_endpoint');
 const chunks=chunkTextWithOverlap('a🚗'.repeat(500),101,12);
 for(const chunk of chunks) {
  expect(/^[\uDC00-\uDFFF]/.test(chunk)).toBe(false);
  expect(/[\uD800-\uDBFF]$/.test(chunk)).toBe(false);
 }
});

it('dismisses the saved functional error on retry but displays the new attempt failure', async () => {
  const React = require('react');
  const { act } = React;
  const { createRoot } = require('react-dom/client');
  const host = document.createElement('div'), root = createRoot(host);
  const rows = [{ from: 'caller', to: 'callee', action: 'Call' }];
  const meta = { functionalProcessingError: 'Previous HTTP 520 error', runFingerprint: 'run-a' };
  const render = repoMeta => root.render(<FunctionalDecompositionTable data={rows} repoId="error-test" repoMeta={repoMeta} />);
  try {
    act(() => render(meta));
    act(() => [...host.querySelectorAll('button')].find(button => button.textContent.trim() === 'Functional').click());
    expect(host.textContent).toContain('Previous HTTP 520 error');
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent.trim() === 'Generate functional model').click());
    expect(host.textContent).not.toContain('Previous HTTP 520 error');
    expect(host.textContent).toContain('Open a saved project to persist the functional model.');
    act(() => render({ ...meta }));
    expect(host.textContent).not.toContain('Previous HTTP 520 error');
  } finally { act(() => root.unmount()); }
});

it('preserves C++ index metadata and source links for ref-qualified functions and constructors', () => {
  const record = buildSourceFileIndexRecord({owner:'owner',repo:'repo',path:'src/widget.cpp',branch:'main',commitSha:'abc123',content:'Widget::Widget(const Type & first, const Type & second) : member_{first} {}\nvoid Widget::run() && noexcept {}'});
  expect(record.sourceFunctions.map(fn => ({name:fn.functionName,start:fn.startLine,end:fn.endLine,url:fn.sourceUrl}))).toEqual([
    {name:'Widget',start:1,end:1,url:'https://github.com/owner/repo/blob/abc123/src/widget.cpp#L1'},
    {name:'run',start:2,end:2,url:'https://github.com/owner/repo/blob/abc123/src/widget.cpp#L2'},
  ]);
  expect(record.sourceFunctions[0]).toMatchObject({owner:'owner',repo:'repo',filePath:'src/widget.cpp',commitSha:'abc123'});
});

test('diagram forwards the on-demand hazard detail loader without eagerly invoking it',()=>{
 const React=require('react'),{createRoot}=require('react-dom/client');
 const host=document.createElement('div'),root=createRoot(host),request=jest.fn();
 mockDiagramProps.length=0;
 localStorage.setItem('hazard-details-fixture:architecture-abstraction','subsystem');
 try {
  React.act(()=>root.render(<FunctionalDecompositionTable rowsStorageKey="hazard-details-fixture" data={[{from:'a',to:'b',action:'Call',architecture:{subsystem:'Example',csci:'Runtime',csc:'Core',csu:'Unit'}}]} viewMode="architecture" onRequestHazardDetails={request}/>));
  expect(request).not.toHaveBeenCalled();
  const diagram=mockDiagramProps[mockDiagramProps.length-1];
  expect(diagram.onRequestHazardDetails).toBe(request);
  React.act(()=>diagram.onRequestHazardDetails());expect(request).toHaveBeenCalledTimes(1);
 }finally{React.act(()=>root.unmount());}
});


it('cooperative allocation shares one identity for fresh self-references and preserves saved IDs', async () => {
  const {ensureCodeArchitectureTraceIdsCooperative} = require('./generateFunctionalDecompositionFromGitHub');
  const self = {fromFile:'src/helper.js',toFile:'src/helper.js',from:'helper',to:'helper',action:'Return',classificationPolicyVersion:3};
  const rows = await ensureCodeArchitectureTraceIdsCooperative(Array.from({length:105}, () => ({...self})));
  expect(new Set(rows.flatMap(row => [row.fromNodeId,row.toNodeId])).size).toBe(1);
  expect(await ensureCodeArchitectureTraceIdsCooperative(rows)).toEqual(rows);
  const legacy = {...self,fromNodeId:'original-source',toNodeId:'original-target'};
  expect((await ensureCodeArchitectureTraceIdsCooperative([legacy]))[0]).toMatchObject(legacy);
});

test('indexes generator declarations and assigned generators for relationship grounding',()=>{
 const path='src/iterator.js',content='export function*steps() { const walk = function*(value) { yield value; }; return walk(1); }\nexport async function * asyncSteps() { yield 1; }\nfunction run() { return steps(); }\nconst concise = value => value + 1;';
 const record=buildSourceFileIndexRecord({owner:'example',repo:'synthetic',path,content});
 expect(record.sourceFunctions.map(fn=>fn.functionName)).toEqual(expect.arrayContaining(['steps','walk','asyncSteps','run','concise']));
 const stats=makeStats();
 const row=groundFunctionalDecompositionRow({row:{from:'run',to:'steps',action:'Iterate',fromFile:path,toFile:path},currentFile:{path},currentFileRecord:record,repoPathResolver:exactRepoPathResolver(),stats,chunkIndex:1});
 expect(row).not.toBeNull();expect(stats.rejected).toBe(0);
});

describe('JavaScript module external call grounding', () => {
  const content = "const path = require('node:path');\nfunction build() { return path.resolve('.'); }";
  test.each(['cjs', 'mjs', 'cts', 'mts'])('indexes .%s modules', extension => {
    const record = buildSourceFileIndexRecord({ path: `src/build.${extension}`, content });
    expect(record.lang).toBe(extension.endsWith('ts') ? 'ts' : 'js');
    expect(record.sourceFunctions.map(fn => fn.functionName)).toContain('build');
  });
  test.each([
    ['build', 'path.resolve', 'node:path', true],
    ['build', 'path.resolve', 'src/build.cjs', true],
    ['invented', 'path.resolve', 'node:path', false],
    ['build', 'path.remove', 'node:path', false],
    ['build', 'path.resolve', 'invented-package', false],
  ])('grounds %s -> %s at %s only with source evidence', (from, to, toFile, accepted) => {
    const path = 'src/build.cjs';
    const stats = { accepted: 0, rejected: 0, normalizedPathCount: 0, weakEvidenceCount: 0, rejectionReasons: {}, rejectedRows: [] };
    const result = groundFunctionalDecompositionRow({
      row: { from, to, fromFile: path, toFile, action: 'Call' }, currentFile: { path },
      currentFileRecord: buildSourceFileIndexRecord({ path, content }), stats,
      repoPathResolver: { resolve: value => value === path ? { status: 'exact', path } : { status: 'not-found', path: '' } },
    });
    expect(!!result).toBe(accepted);
    if (accepted) {
      expect(result.toFile).toBe(path);
      expect(result.grounding.externalModule).toBe('node:path');
      expect(result.grounding.callSiteLine).toBe(2);
    }
  });
});

test('grounds property-assigned functions and names callbacks from source syntax', () => {
  const path='src/runner.js';
  const content="import api from 'package'; window.runJob = async () => api.start(); queue.run(() => api.finish());";
  const record=buildSourceFileIndexRecord({path,content});
  expect(record.sourceFunctions.map(fn=>fn.functionName)).toEqual(expect.arrayContaining(['window.runJob','queue.run callback']));
  const stats={accepted:0,rejected:0,normalizedPathCount:0,weakEvidenceCount:0,rejectionReasons:{},rejectedRows:[]};
  const result=groundFunctionalDecompositionRow({row:{from:'window.runJob',fromFile:path,to:'api.start',toFile:'package',action:'Call'},currentFile:{path},currentFileRecord:record,stats,repoPathResolver:{resolve:value=>value===path?{status:'exact',path}:{status:'not-found',path:''}}});
  expect(result).not.toBeNull();
  expect(result.grounding.relationshipType).toBe('external_call_site');
});

describe('source-verified declaration line annotations',()=>{
 const path='src/widget.test.jsx';
 const content="import api from 'synthetic-package';\ntest('first', () => {\n  function Capture(){ return api.read(); }\n  Capture();\n});\ntest('second', () => { api.read(); });";
 const record=buildSourceFileIndexRecord({path,content});
 const resolver={resolve:value=>value===path?{status:'exact',path}:value==='src/service.js'?{status:'exact',path:value}:{status:'not-found',path:''}};
 const ground=(from,to='service',toFile='src/service.js')=>{
  const stats={accepted:0,rejected:0,normalizedPathCount:0,weakEvidenceCount:0,rejectionReasons:{},rejectedRows:[]};
  return groundFunctionalDecompositionRow({row:{from,to,fromFile:path,toFile,action:'Call'},currentFile:{path},currentFileRecord:record,repoPathResolver:resolver,stats});
 };
 test.each([['test callback (line 2)','test callback',2],['test callback (line 6)','test callback',6],['Capture (line 3)','Capture',3]])('verifies and canonicalizes %s', (label,name,line)=>{
  expect(ground(label)).toMatchObject({from:name,grounding:{fromSymbolLine:line,fromSymbolGrounded:true}});
 });
 test.each(['test callback (line 3)','test callback (line 99)','Capture (line 6)','Invented (line 3)','Capture (line -3)','Capture (line 3) invented'])('rejects unverified annotation %s',label=>{
  expect(ground(label)).toBeNull();
 });
 test('uses verified annotations for external call evidence without accepting an invented API',()=>{
  expect(ground('Capture (line 3)','api.read','synthetic-package')).toMatchObject({from:'Capture',toFile:path,grounding:{fromSymbolLine:3,externalModule:'synthetic-package'}});
  expect(ground('Capture (line 6)','api.read','synthetic-package')).toBeNull();
  expect(ground('Capture (line 3)','api.destroy','synthetic-package')).toBeNull();
 });
 test('keeps unsupported module-scope targets rejected',()=>{
  expect(ground('test callback (line 2)','(module scope)',path)).toBeNull();
 });
 test('does not canonicalize a label owned by another file from current-file evidence',()=>{
  const result=ground('Capture (line 3)','Capture (line 3)','src/service.js');
  expect(result).toMatchObject({from:'Capture',to:'Capture (line 3)'});
 });
});

test('grounds current-file line locations and curried test callbacks using the source index',()=>{
 const path='src/sample.test.js',content="import api from 'synthetic-api';\ntest.each([1,2])('case', () => { api.read(); });";
 const record=buildSourceFileIndexRecord({path,content});
 expect(record.sourceFunctions.map(fn=>fn.functionName)).toContain('test.each callback');
 expect(record.javascriptCalls).toContainEqual(expect.objectContaining({from:'test.each callback',to:'api.read'}));
 const ground=(fromFile,toFile='synthetic-api',to='api.read')=>groundFunctionalDecompositionRow({row:{from:'test.each callback',to,fromFile,toFile,action:'Call'},currentFile:{path},currentFileRecord:record,stats:makeStats(),repoPathResolver:{resolve:value=>value===path?{status:'exact',path}:{status:'not-found',path:''}}});
 expect(ground(path+':2')).toMatchObject({fromFile:path,toFile:path,grounding:{fromFileLine:2,externalModule:'synthetic-api'}});
 expect(ground(path+':999')).toBeNull();expect(ground(path+':0')).toBeNull();
 expect(ground('src/missing.js:2')).toBeNull();expect(ground(path+':2','src/missing.js:2')).toBeNull();
 expect(ground(path+':2',path+':2','test.each callback')).toMatchObject({fromFile:path,toFile:path,grounding:{fromFileLine:2,toFileLine:2}});
});
