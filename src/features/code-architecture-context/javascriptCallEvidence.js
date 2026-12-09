import { parse } from '@babel/parser';

// These are source call sites, not claims about the implementation of a package.
export function javascriptCallEvidence(content, path) {
  try {
    const ast = parse(content, { sourceType: 'unambiguous', plugins: [...(/\.[cm]?tsx?$/i.test(path) ? ['typescript'] : []), 'jsx'] });
    const name = node => node?.type === 'Identifier' ? node.name
      : node?.type === 'MemberExpression' && !node.computed ? [name(node.object), name(node.property)].filter(Boolean).join('.') : '';
    const callbackCalleeName = node => node?.type === 'CallExpression' ? callbackCalleeName(node.callee) : name(node);
    const calls = [];
    function visit(node, parent, scope, bindings) {
      if (!node?.type) return;
      if (node.type === 'Program' || node.type === 'BlockStatement') {
        bindings = new Map(bindings);
        for (const statement of node.body) {
          if (statement.type === 'ImportDeclaration') {
            for (const specifier of statement.specifiers) bindings.set(specifier.local.name, statement.source.value);
          }
          if (statement.type === 'VariableDeclaration') for (const declaration of statement.declarations) {
            if (declaration.id.type !== 'Identifier') continue;
            const init = declaration.init;
            bindings.set(declaration.id.name, init?.type === 'CallExpression' && name(init.callee) === 'require' && init.arguments[0]?.type === 'StringLiteral' ? init.arguments[0].value : null);
          }
        }
      }
      if (/Function/.test(node.type) || /Method$/.test(node.type)) {
        scope = node.id?.name || (parent?.type === 'VariableDeclarator' ? name(parent.id) : '')
          || (parent?.type === 'AssignmentExpression' && parent.right === node ? name(parent.left) : '') || name(node.key)
          || (parent?.type === 'CallExpression' && callbackCalleeName(parent.callee) ? `${callbackCalleeName(parent.callee)} callback` : '');
        bindings = new Map(bindings);
        for (const parameter of node.params || []) if (parameter.type === 'Identifier') bindings.set(parameter.name, null);
      }
      if (node.type === 'CallExpression' || node.type === 'NewExpression') {
        const target = name(node.callee);
        const required = target === 'require' && node.arguments[0]?.type === 'StringLiteral' ? node.arguments[0].value : '';
        const module = required || bindings.get(target.split('.')[0]);
        if (scope && module && !module.startsWith('.') && !module.startsWith('/')) {
          calls.push({ from: scope, to: required || target, module, line: node.loc.start.line });
        }
      }
      for (const [key, value] of Object.entries(node)) {
        if (['loc', 'comments', 'leadingComments', 'trailingComments', 'innerComments', 'extra', 'tokens'].includes(key)) continue;
        if (Array.isArray(value)) value.forEach(child => visit(child, node, scope, bindings));
        else if (value?.type) visit(value, node, scope, bindings);
      }
    }
    visit(ast, null, '(module scope)', new Map());
    return calls;
  } catch { return []; }
}
