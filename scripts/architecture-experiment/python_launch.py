"""Read a small, static subset of ROS launch descriptions without importing them."""
import ast
import posixpath


def launch_actions(path, packages):
    tree = ast.parse(path.read_text())
    function = next((x for x in tree.body if isinstance(x, ast.FunctionDef)
                     and x.name == 'generate_launch_description'), None)
    if not function:
        return
    bindings, additions = {}, {}

    def resolve(x):
        seen = set()
        while isinstance(x, ast.Name) and x.id not in seen:
            seen.add(x.id)
            x = bindings.get(x.id)
        return x

    def text(x, stack=()):
        x = resolve(x)
        if x in stack:
            return None
        if isinstance(x, ast.Constant) and isinstance(x.value, str):
            return x.value
        if isinstance(x, ast.Call):
            fn = ast.unparse(x.func)
            if fn == 'get_package_share_directory' and len(x.args) == 1:
                return packages.get(text(x.args[0], stack+(x,)))
            if fn == 'os.path.join' and x.args:
                values = [text(a, stack+(x,)) for a in x.args]
                if all(values):
                    return posixpath.normpath(posixpath.join(*values))

    def items(x, stack=()):
        x = resolve(x)
        if x in stack:
            return []
        if isinstance(x, (ast.List, ast.Tuple)):
            return x.elts
        if isinstance(x, ast.BinOp) and isinstance(x.op, ast.Add):
            return items(x.left, stack+(x,)) + items(x.right, stack+(x,))
        return []

    def walk(x, stack=()):
        if x in stack:
            return
        if isinstance(x, ast.Name):
            for action in additions.get(x.id, []):
                if action not in stack:
                    yield from walk(action, stack+(x,))
        x = resolve(x)
        if x in stack or not isinstance(x, ast.Call):
            return
        fn = ast.unparse(x.func).split('.')[-1]
        kw = {k.arg:k.value for k in x.keywords}
        if fn in ('LaunchDescription','GroupAction','LoadComposableNodes','ComposableNodeContainer'):
            nested = kw.get('actions') or kw.get('composable_node_descriptions') or next(iter(x.args), None)
            for action in items(nested):
                yield from walk(action, stack+(x,))
        elif fn == 'IncludeLaunchDescription':
            src = resolve(kw.get('launch_description_source') or next(iter(x.args), None))
            if isinstance(src, ast.Call) and src.args:
                yield 'include', x.lineno, text(src.args[0])
        elif fn in ('Node','ComposableNode'):
            pkg = text(kw.get('package'))
            if not pkg:
                return
            remaps = {}
            for pair in items(kw.get('remappings')):
                pair = resolve(pair)
                if isinstance(pair, ast.Tuple) and len(pair.elts) == 2:
                    original, target = map(text, pair.elts)
                    if original:
                        remaps[original] = [target or '$dynamic', pair.lineno]
            yield 'node', x.lineno, dict(pkg=pkg, name=text(kw.get('name')) or '',
                ns=(text(kw['namespace']) or '$dynamic') if 'namespace' in kw else '',
                remaps=remaps, params=[])

    for stmt in function.body:
        if isinstance(stmt, ast.Assign) and isinstance(stmt.targets[0], ast.Name):
            bindings[stmt.targets[0].id] = stmt.value
        if isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Call):
            call = stmt.value
            if (isinstance(call.func, ast.Attribute) and call.func.attr == 'add_action'
                    and isinstance(call.func.value, ast.Name) and call.args):
                additions.setdefault(call.func.value.id, []).append(call.args[0])
        if isinstance(stmt, ast.Return):
            yield from walk(stmt.value)
            break
