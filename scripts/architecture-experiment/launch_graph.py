"""Static ROS launch graph. Only follows explicit includes from one entry point."""
import re
from python_launch import launch_actions
from pathlib import Path
from xml.parsers import expat


def parse_xml(path):
    parser = expat.ParserCreate()
    stack = []
    roots = []

    def start(tag, attrs):
        obj = (tag, attrs, parser.CurrentLineNumber, [])
        (stack[-1][3] if stack else roots).append(obj)
        stack.append(obj)

    def reject(*args):
        raise ValueError('External document definitions unsupported')

    parser.StartDoctypeDeclHandler = reject
    parser.StartElementHandler = start
    parser.EndElementHandler = lambda _: stack.pop()
    parser.Parse(path.read_bytes(), True)
    return roots[0][3]


def expand(text, variables, packages):
    for _ in range(10):
        before = text
        text = re.sub(r'\$\(var ([^()]+)\)', lambda m: variables.get(m[1], m[0]), text)
        text = re.sub(r'\$\(find-pkg-share ([^()]+)\)', lambda m: packages.get(m[1], m[0]), text)
        if before == text:
            break
    return text


def qualify(ns, topic):
    return '/' + (topic if topic.startswith('/') else ns + '/' + topic).strip('/').replace('//', '/')


def launch_graph(root, entry, packages):
    nodes, skipped, visited = [], [], set()

    def visit(file, args, ns, chain, conditions):
        if file in [x[0] for x in chain] or '$' in file or not file.endswith(('.xml', '.py')):
            skipped.append(file)
            return
        p = (root / file).resolve()
        if not p.is_relative_to(root.resolve()) or not p.is_file():
            skipped.append(file)
            return
        file = p.relative_to(root.resolve()).as_posix()
        if file in [x[0] for x in chain]:
            skipped.append(file)
            return
        visited.add(file)
        if file.endswith('.py'):
            cond = conditions + ['Python launch candidate, namespace and activation unverified']
            for kind, line, data in launch_actions(p, packages):
                loc = chain + [[file, line]]
                if kind == 'include':
                    if data:
                        visit(data, {}, ns, loc, cond)
                    else:
                        skipped.append(f'{file}:{line} dynamic include')
                else:
                    namespace = qualify(ns, data['ns'])
                    data['remaps'] = {a:[qualify(namespace, b), n] for a,(b,n) in data['remaps'].items()}
                    nodes.append(dict(data, ns=namespace, loc=loc, conditions=cond))
            return
        walk(parse_xml(p), file, args, ns, chain, conditions)

    def walk(items, file, args, ns, chain, conditions):
        for tag, attrs, line, children in items:
            v = lambda text: expand(text, args, packages)
            cond = conditions + [k + ' ' + attrs[k] for k in ('if', 'unless') if k in attrs]
            loc = chain + [[file, line]]
            if tag in ('arg', 'let'):
                name = attrs.get('name')
                if tag == 'let' or name not in args:
                    val = attrs.get('value', attrs.get('default'))
                    if val is not None and 'if' not in attrs and 'unless' not in attrs:
                        args[name] = v(val)
            elif tag in ('push-ros-namespace', 'push_ros_namespace'):
                ns = qualify(ns, v(attrs['namespace']))
            elif tag == 'include':
                passed = {a['name']: v(a['value']) for t,a,_,_ in children if t == 'arg' and 'value' in a}
                visit(v(attrs['file']), passed, ns, loc, cond)
            elif tag in ('node','composable_node','composable-node','node_container'):
                namespace = qualify(ns, v(attrs.get('namespace','')))
                remaps, params = {}, []
                for t,a,n,_ in children:
                    if t == 'remap' and 'from' in a and 'to' in a:
                        remaps[v(a['from'])] = [qualify(namespace, v(a['to'])), n]
                    if t == 'param':
                        params.append([v(a.get('from','')),a.get('name',''),v(a.get('value','')),n])
                nodes.append(dict(pkg=v(attrs.get('pkg','')),name=v(attrs.get('name','')),
                    ns=namespace, loc=loc, conditions=cond, remaps=remaps, params=params))
                walk([c for c in children if 'node' in c[0]],file,args.copy(),namespace,loc,cond)
            elif tag in ('group','load_composable_node','load-composable-node'):
                walk(children, file, args.copy(), ns, loc, cond)

    visit(entry, {}, '', [], [])
    return dict(nodes=nodes, skipped=skipped, visited=sorted(visited))
