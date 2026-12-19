"""Enrich a verified source snapshot with static endpoint and launch evidence."""
import collections
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path
from cpp_contracts import actions, contracts, index_sources, inherited_contracts
from cyber_rt import cyber_ports
from launch_graph import launch_graph, qualify

def sha(data):
    return hashlib.sha256(data).hexdigest()

def type_name(name):
    return name.split('::')[-1].strip()

def compatible(a,b):
    if not a or not b:
        return False
    if '::' in a and '::' in b:
        return a == b
    return type_name(a) == type_name(b)

def main(root, entry, manifest, source, baseline, destination):
    raw, scan = [json.loads(p.read_text()) for p in (manifest,source)]
    fresh = str(baseline)=='--fresh'
    result = dict(scan,roles=[dict(key=i,callers=[i]) for i,*_ in scan['callers']],edges=[]) if fresh else json.loads(baseline.read_text())
    assert set(raw)=={str(f.relative_to(root)) for f in root.rglob('*') if f.is_file()}
    for path, info in raw.items():
        if sha((root/path).read_bytes())!=info['sha256']:
            raise ValueError('Changed source: '+path)
    assert result['files']==scan['files']
    assert [x['trace'] for x in result['ledger']]==[x['trace'] for x in scan['ledger']]
    packages={x['pkg']:str(Path(p).parent) for p,x in raw.items() if p.endswith('/package.xml') and x.get('pkg')}
    graph=launch_graph(root,entry,packages)
    configs=[p for p,x in raw.items() if p.endswith(('.yaml','.yml')) and not x.get('test') and x.get('pkg')]
    # Safe YAML parser. Keep keys, not arbitrary parameter values, in the model index.
    parser=Path(__file__).with_name('parameter-index.cjs')
    params=json.loads(subprocess.check_output(['node',str(parser),str(root)],input=json.dumps(configs).encode()))
    paths={f['path'] for f in scan['files']}
    code={p:(root/p).read_text(errors='replace') for p in sorted(paths)}
    package=lambda p:raw[p]['pkg']
    sites={s['ref']:s for s in scan['sites']}
    owner={i:r['key'] for r in result['roles'] for i in r['callers']}
    keys={p:owner[i] for i,p,*_ in scan['callers']}
    specs={}; aliases=collections.defaultdict(set); types=collections.defaultdict(set)
    byname=collections.defaultdict(list)
    for p,text in code.items():
        for a,b,n in raw[p]['func']:
            if n:
                byname[n.split('::')[-1]].append((p,n,a,b))
        for m in re.finditer(r'\busing\s+(\w+)\s*=\s*([\w:]+)\s*;',text):
            aliases[package(p),m[1]].add(m[2])
        for m in re.finditer(r'\b([\w:]+)\s+(\w+_)\s*;',text):
            types[package(p),m[2]].add(m[1].split('::')[-1])
        for m in re.finditer(r'\bstruct\s+(\w+)\s*\{[^{}]*?using\s+(?:Service|Message)\s*=\s*([\w:]+);[^{}]*?\bname\[\]\s*=\s*"(/[^"]+)"',text):
            ns=re.findall(r'namespace\s+([\w:]+)\s*\{',text[:m.start()])
            if ns:specs[ns[-1]+'::'+m[1]]=(m[2],m[3],p,text.count('\n',0,m.start())+1)
    package_code={pkg:'\n'.join(text for p,text in code.items() if package(p)==pkg) for pkg in packages}
    def resolve(pkg,t):
        prefix,_,suffix=t.partition('::')
        if suffix in ('Message','Service') and len(aliases[pkg,prefix])==1:
            base=next(iter(aliases[pkg,prefix]))
            if base in specs:return base
        if suffix and re.search(r'\bnamespace\s+'+re.escape(prefix)+r'\s*\{[^{}]*?\busing\s+'+re.escape(suffix)+r'\s*=',package_code[pkg]):
            if len(aliases[pkg,suffix])==1:return next(iter(aliases[pkg,suffix]))
        choices=aliases[pkg,t]
        return next(iter(choices)) if len(choices)==1 else t
    extra=[]; locs={}
    def cite(p,n):
        if (p,n) not in locs:
            ref=len(scan['ledger'])+len(extra)+1
            locs[p,n]=ref
            extra.append(dict(ref=ref,trace='source-'+sha(json.dumps([p,n,raw[p]['sha256']]).encode()),
                evidence=dict(fromFile=p,lines=[n,n],kind='declaration or configuration'),disposition='supporting evidence'))
        return locs[p,n]
    def location(pkg,topic):
        matches=[node for node in graph['nodes'] if node['pkg']==pkg and topic in node['remaps']]
        variants={node['remaps'][topic][0] for node in matches}
        if len(variants)>1:return '',[],['variant remaps']
        if not matches:return (topic if topic.startswith('/') else ''),[],[]
        node=matches[0]
        name,line=node['remaps'][topic]
        if '$' in name or '~' in name:return '',[],['dynamic remap']
        refs=[cite(p,n) for p,n in node['loc']]+[cite(node['loc'][-1][0],line)]
        return name,refs,node['conditions']
    decls=[]; usages=[]
    for item in scan['ledger']:
        e=item['evidence'];p=e['fromFile'];n,end=e['lines'];ref=item['ref']
        if e['kind']!='interface':continue
        expr=e['to']
        m=re.search(r'\bcreate_(publisher|subscription|client|service)\b',expr)
        if not m:
            use=re.search(r'(\w+)\s*(?:->|\.)(publish|take_data|takeData|async_send_request|send_request|call)\b',expr)
            if use:usages.append((p,ref,use[1],use[2]))
            continue
        lines=code[p].splitlines()
        text=' '.join(lines[n-1:end])
        prior=' '.join(lines[max(0,n-3):n-1])
        match=re.search(r'(?:create_\w+|\w*PollingSubscriber)\s*<\s*([\w:]+)\s*>',text)
        if not match:continue
        typ=resolve(package(p),match[1])
        var=re.search(r'(\w+)\s*(?:=|\()\s*(?:[\w.>\-]+)?$',prior+' '+text[:match.start()])
        poll=re.match(r'\s*(\w+)\s*\{',text[match.end():])
        name=poll[1] if poll else var[1] if var else ''
        refs=[ref]
        if typ in specs:
            typ,topic,f,l=specs[typ];refs.append(cite(f,l))
        else:
            token=re.match(r'\s*(?:\(|\w+\s*\{\s*this\s*,)\s*"([\w~/.-]+)"',text[match.end():])
            if not token:continue
            topic=token[1]
        channel,support,conditions=location(package(p),topic)
        callback=re.search(r'&(\w+(?:::\w+)+)',text)
        decls.append(dict(role=keys[p],path=p,member=name,kind=m[1],type=typ,topic=topic,channel=channel,
                          refs=refs+support,conditions=conditions,callback=callback[1] if callback else ''))
    for p,ref,name,action in usages:
        kind='publisher' if action=='publish' else 'subscription' if action.startswith('take') else 'client'
        found=[d for d in decls if d['kind']==kind and d['member']==name and package(d['path'])==package(p)]
        same=[d for d in found if d['path']==p or Path(d['path']).stem==Path(p).stem]
        found=same or found
        if len(found)==1:
            d=found[0]
            if d.get('useRole',keys[p])!=keys[p]:continue
            d['useRole']=keys[p]
            d['refs'].append(ref)
    dispatch=[]
    cyber_configs={}
    unresolved_channels=[]
    if fresh:
        sources,siblings=index_sources(code,keys,package)
        dispatch=list(contracts(scan['ledger'],sources,siblings,keys,cite))
        decls.extend(actions(sources,siblings,keys,cite,location,package))
        dispatch.extend(inherited_contracts(scan['ledger'],sources,siblings,keys,cite,{c['ref'] for c in dispatch}))
        cyber_configs={p:(root/p).read_text(errors='replace') for p,x in raw.items()
                       if p.endswith('.pb.txt') and not x.get('test') and '/conf/' in p}
        ports,unresolved_channels=cyber_ports(scan['ledger'],code,keys,package,cyber_configs,cite)
        decls.extend(ports)
    handled={c['ref'] for c in dispatch}
    links=[]
    for a in decls:
        if not a['channel'] or a['kind'] not in ('publisher','client','action_client'):continue
        expected={'publisher':'subscription','client':'service','action_client':'action_server'}[a['kind']]
        for b in decls:
            if a.get('transport')!=b.get('transport'):continue
            if b['kind']!=expected or a['channel']!=b['channel'] or not compatible(a['type'],b['type']):continue
            if a.get('useRole',a['role'])==b.get('useRole',b['role']):continue
            if a.get('transport')=='cyber_rt':
                guards=set(a['conditions']+b['conditions'])
                if any('!'+flag in guards for flag in guards):continue
            links.append([decls.index(a),decls.index(b)])
    gaps=[]
    for x in scan['ledger']:
        e=x['evidence'];p=e['fromFile'];n=e['lines'][0];k=e['to'];ref=x['ref']
        if ref in sites or ref in handled:continue
        parent=x.get('representative')
        if parent:
            first=scan['ledger'][parent-1]['evidence']
            if first['from']==e['from']:continue
            candidates=sites[parent]['targets']
            if not candidates:continue
            if not re.search(r'update|predict|plan|calculat|control|filter|estimate|validat|correct|measure|integrat',k,re.I):continue
            options=[owner[i] for i in candidates]
            reason='Repeated expression, distinct caller'
        else:
            member=re.fullmatch(r'(\w+_)(?:->|\.)(\w+)',k)
            defs=byname[k]
            if member and len(types[package(p),member[1]])==1:
                cls=next(iter(types[package(p),member[1]]))
                defs=[z for z in byname[member[2]] if z[1]==cls+'::'+member[2] and z[0] in keys]
                if len(defs)!=1:continue
                options=[keys[defs[0][0]]];reason='Receiver type '+cls
            elif re.match(r'^(?:calc|check|validate|estimate|compute|predict|plan|generate|classify|filter|update|convert|transform|solve|optimize|detect|decide|evaluate|project|correct|integrate|interpolate)[A-Z_]',k):
                defs=[z for z in defs if z[0]==p and z[1]!=e['from'] and z[3]-z[2]>=6]
                if len(defs)!=1:continue
                options=[];reason='Distinct local operation '+defs[0][1]
            else:continue
        gaps.append(dict(ref=ref,source=keys[p],targets=options,reason=reason,caller=e['from'],expr=k,
                         excerpt=code[p].splitlines()[n-1].strip()[:175],support=[] if parent else [cite(defs[0][0],defs[0][2])]))
    for x in result['ledger']:
        if x.get('decision',[0,0])[1]!='R':continue
        s=sites[x['ref']]
        gaps.append(dict(ref=x['ref'],source=owner[s['caller']],targets=[owner[i] for i in s['targets']],reason='Prior unresolved',
                         caller=s['hint'],expr=s['expression'],excerpt=s['context'][:300],support=[]))
    config=[]
    for node in graph['nodes']:
        for file,_,_,line in node['params']:
            if file in params and params[file]:
                config.append(dict(pkg=node['pkg'],file=file,keys=params[file],refs=[cite(node['loc'][-1][0],line),cite(file,1)]))
    summary=dict(xml=sum(f.endswith('.xml') for f in graph['visited']),python=sum(f.endswith('.py') for f in graph['visited']),contracts=len(dispatch),yaml=len(params),configs=len(config),declarations=len(decls),
                 channels=sum(bool(d['channel']) for d in decls),pairs=len(links),gaps=len(gaps))
    print(summary)
    data=dict(launch=graph,unresolvedChannels=unresolved_channels,contracts=dispatch,ports=decls,links=links,gaps=gaps,config=config,extra=extra,summary=summary,
              hashes={p:raw[p]['sha256'] for p in sorted(set(graph['visited'])|set(params)|set(cyber_configs))},
              packages={p:package(p) for p in keys})
    bundle = dict(scan, interfaces=data,
                  baseline={k: result[k] for k in ('roles','ledger','edges')})
    if fresh:
        del bundle['baseline']
        bundle['fresh']=True
        contexts={}
        lines={p:text.splitlines() for p,text in code.items()}
        for g in gaps+scan['sites']:
            ev=scan['ledger'][g['ref']-1]['evidence']
            at=ev['lines'][0]
            decls=[extra[i-len(scan['ledger'])-1]['evidence'] for i in g.get('support',[])]
            contexts[g['ref']]=dict(context=' '.join(lines[ev['fromFile']][max(0,at-4):at+3])[:600],
                declaration=[lines[x['fromFile']][x['lines'][0]-1] for x in decls])
        bundle['probeContext']=contexts
    destination.write_text(json.dumps(bundle, separators=(',',':')))

if __name__=='__main__':
    main(Path(sys.argv[1]),sys.argv[2],*map(Path,sys.argv[3:]))
