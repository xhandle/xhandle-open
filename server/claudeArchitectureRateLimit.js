const { isClaudeArchitectureWorkflow } = require('../src/lib/claudeArchitectureWorkflows');

function createClaudeArchitectureLimiter({ generalLimiter, resolveConfig }) {
  return async (req, res, next) => {
    if (!isClaudeArchitectureWorkflow(req.body)) {
      return generalLimiter(req, res, next);
    }
    try {
      // Use the resolved provider, not a client-supplied claim. Reuse the same
      // configuration in the handler so dispatch cannot resolve differently.
      const config = await resolveConfig(req);
      res.locals.architectureAIConfig = config;
      // Claude architecture is governed by provider capacity feedback, with a
      // bounded client transport queue. Other providers/workflows retain their
      // original shared application limiter.
      return config?.provider === 'claude' ? next() : generalLimiter(req, res, next);
    } catch (error) { next(error); }
  };
}

module.exports = { createClaudeArchitectureLimiter };
