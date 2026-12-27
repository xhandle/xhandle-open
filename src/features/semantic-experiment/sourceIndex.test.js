import {inspectUnit,sourceIndex} from './sourceIndex';

test('Python source coverage ignores known benign recovery and retains actual syntax errors', () => {
  expect(inspectUnit('empty.py','# Example comment-only module\n','one').errors).toEqual([]);
  const generator=inspectUnit('generator.py','def emit_values():\n    if available():\n        yield\n    deliver()\n','two');
  expect(generator.errors).toEqual([]);
  expect(generator.calls.map(call=>call.expression)).toEqual(['available','deliver']);
  expect(inspectUnit('invalid.py','yield\n','three').errors).not.toHaveLength(0);
  expect(inspectUnit('invalid.py','def sample():\n    class Example:\n        yield\n','four').errors).not.toHaveLength(0);
  expect(inspectUnit('invalid.py','def sample():\n    yield (\n','five').errors).not.toHaveLength(0);
});
import {semanticGenerationEnabled} from './generationPolicy';
jest.mock('../../components/LiteSummaryDiagramReactFlowGitHub',()=>()=>null);
const scan=files=>sourceIndex(Object.entries(files).map(([p,t])=>inspectUnit(p,t,p)));

test('default generation and explicit internal rollback are independent of user options',()=>{
  const prior=process.env.REACT_APP_ARCHITECTURE_ENGINE;
  try{
    delete process.env.REACT_APP_ARCHITECTURE_ENGINE;
    expect(semanticGenerationEnabled({engine:'legacy'})).toBe(true);
    process.env.REACT_APP_ARCHITECTURE_ENGINE='legacy';
    expect(semanticGenerationEnabled({})).toBe(false);
  }finally{
    if(prior===undefined)delete process.env.REACT_APP_ARCHITECTURE_ENGINE;
    else process.env.REACT_APP_ARCHITECTURE_ENGINE=prior;
  }
});

test('binds typed messages to actual writer calls and rejects incompatible readers',()=>{
  const index=scan({
    'unit/out.cc':'void Source::init(){writer_=node_->CreateWriter<Event>(cfg.topics().feed());}\nvoid Source::send(){writer_->Write(event);file_->Write(bytes);}',
    'unit/conf/settings.pb.txt':'feed: "/sample"',
    'in.cc':'DEFINE_string(feed,"/sample",""); void Sink::read(){if(FLAGS_on){ input.channel_name=FLAGS_feed; reader_=node_->CreateReader<Event>(input,handler); }}',
    'other.cc':'void run(){node_->CreateReader<Other>("/sample",cb); node_->create_subscription<Event>("/sample",cb);}',
  });
  expect(index.interfaces.links).toEqual([[0,1]]);
  const [out,input]=index.interfaces.ports;
  expect(out.operations.map(n=>index.ledger[n-1].evidence.to)).toEqual(['node_->CreateWriter<Event>','writer_->Write']);
  expect(input.conditions).toContain('FLAGS_on');
  expect(index.interfaces.extra.map(x=>x.evidence.fromFile)).toContain('unit/conf/settings.pb.txt');
});

test('binds only uniquely declared inherited contracts',()=>{
  const files={'unit.cc':'void Unit::run(){worker_->process();}',
    'unit.h':'class Device; class Unit: public Base {}; class Base { std::shared_ptr<Device> worker_; };',
    'device.h':'class Device {public: virtual void process() = 0;};'};
  expect(scan(files).interfaces.contracts[0].operation).toBe('Device::process');
  expect(scan({...files,'copy.h':files['device.h']}).interfaces.contracts).toEqual([]);
});

test('extracts language-specific call sites and preserves trace identity',()=>{
  const files={'a.py':'def start():\n  compute()\n','b.ts':'export function compute(){ emit(1); }','c.jsx':'const render=()=>compute()'};
  const index=scan(files);
  expect(index.sites.map(x=>x.expression)).toEqual(['compute','emit','compute']);
  expect(index.sites[0].targets).toEqual([2]);
  expect(scan(files).ledger).toEqual(index.ledger);
  expect(()=>scan({'file.xyz':'fn run(){}'})).toThrow(/parser/);
  const controller=new AbortController();
  controller.abort();
  expect(()=>sourceIndex([inspectUnit('a.py',files['a.py'],'a')],controller.signal)).toThrow();
});

test('ambiguous channel defaults and opposing flags do not create handoffs',()=>{
  const result=scan({
    'input.cc':'void read(){if(FLAGS_enabled){node_->CreateReader<Sample>("/sample",cb);}}',
    'output.cc':'void send(){if(!FLAGS_enabled){node_->CreateWriter<Sample>("/sample");}}',
    'unit/x.cc':'void send(){node_->CreateWriter<Sample>(cfg.topics().name());}',
    'unit/conf/a.pb.txt':'name: "/sample"',
    'unit/conf/b.pb.txt':'name: "/other"',
  });
  expect(result.interfaces.ports).toHaveLength(3);
  expect(result.interfaces.ports[2].channel).toBe('');
  expect(result.interfaces.links).toEqual([]);
});

test('lexical candidates remain distinguishable from parsed syntax',()=>{
  const unit=inspectUnit('lib.rs','fn deliver() { send(value); /* ignore(fake); */ }','abc');
  expect(unit.supported).toBe(false);
  expect(unit.calls.map(c=>c.expression)).toEqual(['send']);
});
