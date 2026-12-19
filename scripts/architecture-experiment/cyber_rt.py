"""Map typed Cyber RT factories and receiver-owned writes to static ports."""
import re
from collections import defaultdict
from cpp_contracts import clean, line

FACTORY = re.compile(r'\bCreate(Reader|Writer)\s*<\s*([\w:]+)\s*>')
TOPIC = re.compile(r'/[\w.-]+(?:/[\w.-]+)*')


def condition(text, offset):
    """Recognize immediate flag branches, including the alternate branch."""
    stack = []
    previous = None
    for m in re.finditer(r'(?:(?:if\s*\(\s*(!?FLAGS_\w+)\s*\)|\b(else))\s*)?([{}])', text[:offset]):
        if m[3] == '}':
            previous = stack.pop() if stack else None
        else:
            flag = m[1]
            if m[2] and previous:
                flag = previous[0].lstrip('!') if previous[0].startswith('!') else '!'+previous[0]
            stack.append((flag,line(text,m.start())) if flag else None)
    return [x for x in stack if x]


def cyber_ports(ledger, code, keys, package, configs, cite):
    flags, params, writers, writes = defaultdict(list), defaultdict(list), defaultdict(list), []
    ports, rejected = [], []
    for p, text in code.items():
        if 'DEFINE_string' in text:
            text = clean(text)
            for m in re.finditer(r'\bDEFINE_string\(\s*(\w+)\s*,\s*"([^"]+)"', text):
                flags['FLAGS_'+m[1]].append((m[2],p,line(text,m.start())))
    for p, text in configs.items():
        for n, row in enumerate(text.splitlines(),1):
            m = re.match(r'\s*(\w+)\s*:\s*"([^"]+)"', row)
            if m:
                params[m[1]].append((m[2],p,n))

    def lookup(expr, p, prefix, support):
        if re.fullmatch(r'\w+',expr) and not expr.startswith('FLAGS_'):
            assignments = list(re.finditer(r'\b'+expr+r'\s*\.\s*(?:channel_name\s*=|set_channel_name\s*\()\s*([^;]+);',prefix))
            if len(assignments)!=1:
                return ''
            match = assignments[0]
            support.append((p,line(prefix,match.start())))
            expr = match[1].strip()
            if 'set_channel_name' in match[0]:
                expr = expr.removesuffix(')').strip()
        if re.fullmatch(r'"[^"]+"',expr):
            return expr[1:-1]
        if expr.startswith('FLAGS_'):
            candidates = flags[expr]
        else:
            field = re.fullmatch(r'[\w.()>-]+(?:\.|->)(\w+)\(\)',expr)
            if not field or not package(p):
                return ''
            candidates = [(v,f,n) for v,f,n in params[field[1]]
                          if (package(f)==package(p) if package(f)
                              else '/conf/' in f and p.startswith(f.split('/conf/')[0]+'/'))]
        if len({v for v,_,_ in candidates}) != 1:
            return ''
        support.extend((file,n) for _,file,n in candidates)
        return candidates[0][0]

    files = {}
    for item in ledger:
        e,ref = item['evidence'],item['ref']
        p,expr = e['fromFile'],e['to']
        if p not in keys or not p.endswith(('.cc','.cpp','.hpp','.h')):
            continue
        owner = e['from'].rsplit('::',1)[0] if '::' in e['from'] else e['from']
        use = re.fullmatch(r'(?:this->)?(\w+)(?:->|\.)Write',expr)
        if use:
            writes.append(((p,owner,use[1]),ref))
            continue
        factory = FACTORY.search(expr)
        if not factory:
            continue
        if p not in files:
            files[p] = clean(code[p]).splitlines()
        rows = files[p]
        start,end = e['lines'][:2]
        body = '\n'.join(rows[start-1:end])
        matches = list(re.finditer(re.escape(factory[0])+r'\s*\(\s*([^,;]+)',body))
        if len(matches)!=1:
            rejected.append(ref)
            continue
        m = matches[0]
        prefix = '\n'.join(rows[:start-1]+[body[:m.start()]])
        member = re.search(r'\b(\w+)\s*=\s*[\w.>\-():]*\s*$',prefix)
        name = member[1] if member else ''
        arg = m[1].strip()
        if arg.count(')') > arg.count('(') and arg.endswith(')'):
            arg = arg[:-1].strip()
        guards = condition(prefix,len(prefix))
        support = [(p,n) for _,n in guards]
        channel = lookup(arg,p,prefix,support)
        if not TOPIC.fullmatch(channel):
            channel = ''
            rejected.append(ref)
        kind = 'publisher' if factory[1]=='Writer' else 'subscription'
        port = dict(role=keys[p],path=p,member=name,kind=kind,type=factory[2],transport='cyber_rt',
                    topic=channel or 'unresolved channel at '+str(start),channel=channel,
                    refs=list(dict.fromkeys([ref]+[cite(f,n) for f,n in support])),
                    conditions=[flag for flag,_ in guards]+['Cyber RT configuration and activation unverified'],
                    callback='',operations=[ref])
        ports.append(port)
        if kind=='publisher' and name:
            writers[p,owner,name].append(port)
    for key,ref in writes:
        if len(writers[key])==1:
            port=writers[key][0]
            port['refs'].append(ref)
            port['operations'].append(ref)
    return ports, rejected
