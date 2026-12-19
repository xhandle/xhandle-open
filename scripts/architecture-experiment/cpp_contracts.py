"""Conservative static evidence for ROS action wrappers and C++ virtual dispatch."""
import collections
import re
from pathlib import Path


def clean(text):
    return re.sub(r'//[^\n]*|/\*.*?\*/', lambda m: re.sub('[^\n]', ' ', m[0]), text, flags=re.S)


def line(text, offset):
    return text.count('\n', 0, offset) + 1


def index_sources(code, keys, package):
    sources = {p:clean(code[p]) for p in keys if p.endswith(('.cpp','.hpp','.h','.cc'))}
    siblings = collections.defaultdict(list)
    for p in sources:
        siblings[package(p), Path(p).stem].append(p)
    return sources, {p:siblings[package(p), Path(p).stem] for p in sources}


def contracts(ledger, sources, siblings, keys, cite):
    declarations = collections.defaultdict(list)
    for p, text in sources.items():
        cls = None
        for n, row in enumerate(text.splitlines(), 1):
            match = re.match(r'\s*(?:class|struct)\s+(\w+)\b(?!\s*;)', row)
            if match:
                cls = match[1]
            if re.match(r'^\s*};', row):
                cls = None
            op = re.search(r'\bvirtual\s+[^;()]*?\b(\w+)\s*\(', row)
            if op and cls:
                declarations[op[1]].append((p,n,cls))
    for item in ledger:
        if item['disposition'] != 'not selected by interface or cross-file name filter':
            continue
        e = item['evidence']
        path = e['fromFile']
        call = re.fullmatch(r'(?:\(\*(\w+)\)|(\w+)(?:\[.+\])?)->(\w+)', e['to'])
        if not call or path not in sources or call[3] not in declarations:
            continue
        receiver = call[1] or call[2]
        matches = []
        for header,n,cls in declarations[call[3]]:
            pointer = r'(?:\b'+cls+r'::Ptr\b|(?:shared_ptr|unique_ptr)\s*<\s*(?:\w+::)*'+cls+r'\s*>)'
            for p in siblings[path]:
                text = sources[p]
                for alias in re.finditer(r'\busing\s+(\w+)\s*=\s*([^;]+);',text):
                    if not re.search(pointer,alias[2]):
                        continue
                    member = re.search(r'\b'+alias[1]+r'\s+'+receiver+r'\s*;',text)
                    if member:
                        matches.append((header,n,cls,p,[line(text,alias.start()),line(text,member.start())]))
                for m in re.finditer(pointer+r'\s*(?:>\s*::iterator\s+|\s+)'+receiver+r'\s*[;=]',text):
                    if call[1] and (p!=path or line(text,m.start())>e['lines'][0]):
                        continue
                    matches.append((header,n,cls,p,[line(text,m.start())]))
        if len({x[:3] for x in matches}) != 1:
            continue
        header,n,cls,p,lines = matches[-1]
        if header != path:
            yield dict(source=keys[path],target=keys[header],ref=item['ref'],expr=e['to'],
                       operation=cls+'::'+call[3],support=[cite(header,n)]+[cite(p,i) for i in lines])


def actions(sources, siblings, keys, cite, location, package):
    qualified = r'[\w:]+::action::\w+'
    for p,text in sources.items():
        aliases = collections.defaultdict(list)
        for f in siblings[p]:
            for m in re.finditer(r'\busing\s+(\w+)\s*=\s*([^;]+);',sources[f]):
                aliases[m[1]].append((m[2].strip(),f,line(sources[f],m.start())))

        def resolve(value, refs):
            seen = set()
            while value in aliases:
                if value in seen or len(aliases[value]) != 1:
                    return ''
                seen.add(value)
                value,f,n = aliases[value][0]
                refs.append((f,n))
            return value

        def port(kind, typ, name, refs):
            channel,support,conditions = location(package(p),name)
            if not channel and not conditions and not name.startswith('~'):
                channel = '/'+name.lstrip('/')
            return dict(role=keys[p],path=p,member='',kind='action_'+kind,type=typ,topic=name,
                        channel=channel,refs=list(dict.fromkeys([cite(f,n) for f,n in refs]+support)),
                        conditions=conditions+['Action name and namespace require deployment confirmation'],callback='')

        pattern = (r'\b(rclcpp_action::create_client|rclcpp_action::create_server|std::make_unique|std::make_shared)'
                   r'\s*<\s*([\w:]+)\s*>\s*\(([^;{}"]{0,450}?)"([\w/.-]+)"')
        for m in re.finditer(pattern,text):
            refs = [(p,line(text,m.start())),(p,line(text,m.start(4)))]
            typ = resolve(m[2],refs)
            if m[1].startswith('rclcpp_action'):
                kind = m[1].split('_')[-1]
            else:
                wrapper = re.fullmatch(r'(?:\w+::)*(?:SimpleActionServer|Server)\s*<\s*([\w:]+)\s*>',typ)
                if wrapper:
                    typ = resolve(wrapper[1],refs)
                    kind = 'server'
                else:
                    bases = list(re.finditer(r'\b'+re.escape(m[2].split('::')[-1])+r'::\w+\s*\([^;{}]*?\)\s*:\s*(?:\w+::)*BtActionNode\s*<\s*('+qualified+r')\s*>',text))
                    if len(bases)!=1:
                        continue
                    refs.append((p,line(text,bases[0].start(1))))
                    typ,kind = bases[0][1],'client'
            if re.fullmatch(qualified,typ):
                yield port(kind,typ,m[4],refs)
        for base in re.finditer(r'\bpublic\s+(?:\w+::)*Navigator\s*<\s*('+qualified+r')\s*>',text):
            body = text[base.end():].split('};',1)[0]
            name = re.search(r'\bgetName\s*\(\s*\)[^{;]*\{\s*return\s+(?:std::string\()?\"([\w/.-]+)\"',body)
            if name:
                yield port('server',base[1],name[1],[(p,line(text,base.start())),(p,line(text,base.end()+name.start()))])


def inherited_contracts(ledger, sources, siblings, keys, cite, excluded):
    """Follow a single public base for an inherited smart-pointer field."""
    classes = collections.defaultdict(list)
    for p,text in sources.items():
        for m in re.finditer(r'^\s*class\s+(\w+)\s*(?::\s*public\s+(?:\w+::)*(\w+)\s*)?\{(.*?)^\s*};',
                             text,re.M|re.S):
            classes[m[1]].append((p,m[2],m[3],line(text,m.start(3))))
    def unique(cls):
        rows=classes[cls]
        return rows[0] if len(rows)==1 else None

    for x in ledger:
        e=x['evidence']
        if x['ref'] in excluded or x['disposition']!='not selected by interface or cross-file name filter':
            continue
        call=re.fullmatch(r'(\w+_)->(\w+)',e['to'])
        if not call or '::' not in e['from']:
            continue
        derived=unique(e['from'].split('::')[-2])
        path=e['fromFile']
        if not derived or derived[0] not in siblings.get(path,[]) or not derived[1]:
            continue
        base=unique(derived[1])
        if not base or re.search(r'\b'+call[1]+r'\s*[;=]',derived[2]):
            continue
        fields=list(re.finditer(r'\b(?:shared_ptr|unique_ptr)\s*<\s*(?:\w+::)*(\w+)\s*>\s*'+call[1]+r'\s*;',base[2]))
        if len(fields)!=1:
            continue
        field=fields[0]
        target=unique(field[1])
        if not target or path==target[0]:
            continue
        ops=list(re.finditer(r'\bvirtual\s+[^;(){}]*?\b'+call[2]+r'\s*\(',target[2]))
        if len(ops)!=1:
            continue
        yield dict(source=keys[path],target=keys[target[0]],ref=x['ref'],expr=e['to'],
                   operation=field[1]+'::'+call[2],
                   support=[cite(target[0],target[3]+line(target[2],ops[0].start())-1),
                            cite(base[0],base[3]+line(base[2],field.start())-1),cite(derived[0],derived[3])])
