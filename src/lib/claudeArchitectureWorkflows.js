const CLAUDE_ARCHITECTURE_WORKFLOWS = new Set([
  'code-architecture-functional-decomposition',
  'code-architecture-assurance',
  'code-architecture-hazard-analysis',
]);
function isClaudeArchitectureWorkflow(body) {
  return CLAUDE_ARCHITECTURE_WORKFLOWS.has(body?.xhandleCapacityWorkflow || body?.xhandleWorkflow);
}
module.exports = { isClaudeArchitectureWorkflow };
